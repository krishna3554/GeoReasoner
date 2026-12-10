"""RAG protocol compliance verification over ingested NDMA/SDMA/NDRF ChromaDB."""

import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from app.schemas import (
    ProtocolCheckRequest,
    ProtocolCheckResponse,
    ProtocolCompliance,
    RetrievedProtocol,
)
from app.situation_report import _extract_json_candidate, call_llm

DEFAULT_DB_DIR = Path(__file__).resolve().parent.parent / "protocol_db"
COLLECTION_NAME = "disaster_protocols"
EMBEDDING_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"
MIN_RELEVANCE_THRESHOLD = 0.30

_HAZARD_FILTER_MAP = {
    "flood": ["flood", "general"],
    "earthquake": ["earthquake", "general"],
    "structural": ["earthquake", "general"],
    "cyclone": ["cyclone", "general"],
    "fire": ["fire", "general"],
}

PROTOCOL_SYSTEM_PROMPT = """You are verifying whether a proposed disaster-response action complies with
the supplied official guidance for the incident's jurisdiction (India or the United States).
This is an advisory consistency review, not operational clearance or certification.

Rules:
- Base your judgment ONLY on the retrieved protocol excerpts provided.
- Never invent a protocol rule, threshold, or constraint that is not explicitly present in the retrieved excerpts.
- If the retrieved excerpts do not clearly address the proposed action or hazard/damage context, return status "insufficient_protocol_match".
- If the proposed action aligns with the retrieved excerpts, return status "consistent".
- If the proposed action violates or conflicts with a constraint, safety check, or prerequisite in the retrieved excerpts, return status "flagged" and cite the exact constraint.
- Return ONLY valid JSON matching this schema, no prose outside the JSON:
  {"status": "consistent" | "flagged" | "insufficient_protocol_match", "notes": "1-3 sentence explanation grounded only in the retrieved excerpts"}"""

_EMBEDDER_CACHE: Dict[str, Any] = {}

_STOP_WORDS = {"the", "and", "for", "with", "from", "that", "this", "into", "are", "was", "will", "should", "would", "our", "their", "have", "has", "its", "not", "only", "before", "after"}
_TERMS = {"flooded": "flood", "floodwater": "flood", "floodwaters": "flood", "flooding": "flood", "roads": "road", "driving": "drive", "vehicles": "vehicle", "evacuation": "evacuate", "evacuating": "evacuate", "officials": "official", "buildings": "building", "damaged": "damage", "structural": "damage", "returning": "return", "warnings": "warning", "instructions": "instruction", "ordered": "order"}


def guidance_terms(text):
    return {_TERMS.get(term, term) for term in re.findall(r"[a-z]{3,}", text.lower()) if term not in _STOP_WORDS}


def get_embedder():
    from sentence_transformers import SentenceTransformer
    if EMBEDDING_MODEL_NAME not in _EMBEDDER_CACHE:
        _EMBEDDER_CACHE[EMBEDDING_MODEL_NAME] = SentenceTransformer(EMBEDDING_MODEL_NAME)
    return _EMBEDDER_CACHE[EMBEDDING_MODEL_NAME]


def _load_collection(db_dir: Optional[Path] = None):
    resolved_dir = Path(db_dir or DEFAULT_DB_DIR)
    if not resolved_dir.exists():
        raise HTTPException(
            status_code=501,
            detail="Protocol corpus not ingested: protocol_db directory does not exist. Run ingest_protocols.py first.",
        )

    import chromadb
    client = chromadb.PersistentClient(path=str(resolved_dir))
    try:
        collection = client.get_collection(COLLECTION_NAME)
    except Exception as exc:
        raise HTTPException(
            status_code=501,
            detail="Protocol corpus not ingested: Chroma collection missing. Run ingest_protocols.py first.",
        ) from exc

    if collection.count() == 0:
        raise HTTPException(
            status_code=501,
            detail="Protocol corpus not ingested: Chroma collection is empty. Run ingest_protocols.py first.",
        )

    return collection


def retrieve_protocol_excerpts(
    hazard_type: str,
    damage_class: str,
    proposed_action: str,
    top_k: int = 4,
    db_dir: Optional[Path] = None,
    jurisdiction: Optional[str] = None,
) -> List[RetrievedProtocol]:
    """Embed query and retrieve top-k relevant protocol excerpts from Chroma."""
    selected_jurisdiction = (jurisdiction or os.getenv("PROTOCOL_JURISDICTION", "IN")).upper()
    if selected_jurisdiction in ("US", "USA"):
        corpus = json.loads((Path(__file__).parent / "us_guidance.json").read_text())
        hazard = {"structural": "earthquake", "wildfire": "fire", "hurricane": "cyclone"}.get(hazard_type.lower(), hazard_type.lower())
        query_terms = guidance_terms(proposed_action)
        results = []
        for item in corpus:
            if hazard not in item["hazards"] and "general" not in item["hazards"]:
                continue
            terms = guidance_terms(item["excerpt"])
            score = len(query_terms & terms) / max(1, len(query_terms))
            results.append(RetrievedProtocol(source=item["source"], page=0, excerpt=item["excerpt"], relevance_score=round(score, 4)))
        return sorted(results, key=lambda item: item.relevance_score, reverse=True)[:top_k]
    collection = _load_collection(db_dir=db_dir)
    embedder = get_embedder()

    query_text = (
        f"Hazard type: {hazard_type}. Damage severity: {damage_class}. "
        f"Proposed action: {proposed_action}"
    )
    query_embedding = embedder.encode([query_text], normalize_embeddings=True).tolist()

    norm_hazard = (hazard_type or "").strip().lower()
    allowed_hazards = _HAZARD_FILTER_MAP.get(norm_hazard)

    raw_res = None
    if allowed_hazards:
        try:
            raw_res = collection.query(
                query_embeddings=query_embedding,
                n_results=top_k,
                where={"hazard_type": {"$in": allowed_hazards}},
                include=["documents", "metadatas", "distances"],
            )
        except Exception:
            raw_res = None

    if not raw_res or not raw_res.get("documents") or not raw_res["documents"][0]:
        raw_res = collection.query(
            query_embeddings=query_embedding,
            n_results=top_k,
            include=["documents", "metadatas", "distances"],
        )

    docs = (raw_res.get("documents") or [[]])[0]
    metas = (raw_res.get("metadatas") or [[]])[0]
    distances = (raw_res.get("distances") or [[]])[0]

    excerpts: List[RetrievedProtocol] = []
    for doc, meta, dist in zip(docs, metas, distances):
        score = round(max(0.0, min(1.0, 1.0 - float(dist))), 4)
        excerpts.append(
            RetrievedProtocol(
                source=str((meta or {}).get("source", "unknown.pdf")),
                page=int((meta or {}).get("page", 1)),
                excerpt=str(doc),
                relevance_score=score,
            )
        )
    return excerpts


def _build_compliance_prompt(
    request_data: ProtocolCheckRequest,
    excerpts: List[RetrievedProtocol],
    strict_retry: bool = False,
) -> str:
    formatted_excerpts = "\n\n".join(
        f"[{idx + 1}] Source: {item.source} (Page {item.page}, relevance={item.relevance_score})\n{item.excerpt}"
        for idx, item in enumerate(excerpts)
    )
    base = (
        f"Hazard type: {request_data.hazard_type}\n"
        f"Damage class: {request_data.damage_class}\n"
        f"Proposed action: {request_data.proposed_action}\n\n"
        f"Retrieved protocol excerpts:\n{formatted_excerpts}"
    )
    if strict_retry:
        return (
            f"{base}\n\n"
            "STRICT REQUIREMENT: Return ONLY a raw JSON object with keys "
            '"status" ("consistent" | "flagged" | "insufficient_protocol_match") and "notes" (string).'
        )
    return base


def _parse_compliance_json(raw_text: str) -> ProtocolCompliance:
    candidate = _extract_json_candidate(raw_text)
    parsed = json.loads(candidate)
    return ProtocolCompliance.model_validate(parsed)


def check_protocol_compliance(
    request_data: ProtocolCheckRequest,
    db_dir: Optional[Path] = None,
) -> ProtocolCheckResponse:
    """Retrieve relevant protocol excerpts and evaluate proposed action compliance."""
    excerpts = retrieve_protocol_excerpts(
        hazard_type=request_data.hazard_type,
        damage_class=request_data.damage_class,
        proposed_action=request_data.proposed_action,
        top_k=request_data.top_k,
        db_dir=db_dir,
        jurisdiction=request_data.jurisdiction,
    )

    max_rel = max((item.relevance_score for item in excerpts), default=0.0)
    if not excerpts or max_rel < MIN_RELEVANCE_THRESHOLD:
        return ProtocolCheckResponse(
            retrieved_protocols=excerpts,
            compliance=ProtocolCompliance(
                status="insufficient_protocol_match",
                notes=(
                    f"Highest retrieved protocol relevance ({max_rel:.2f}) is below the {MIN_RELEVANCE_THRESHOLD:.2f} "
                    "grounding threshold; no protocol verdict can be verified from the corpus."
                ),
            ),
        )

    prompt = _build_compliance_prompt(request_data, excerpts, strict_retry=False)
    try:
        raw_first = call_llm(prompt, system_prompt=PROTOCOL_SYSTEM_PROMPT)
    except HTTPException as exc:
        if exc.status_code != 501:
            raise
        return ProtocolCheckResponse(retrieved_protocols=excerpts, compliance=ProtocolCompliance(
            status="insufficient_protocol_match",
            notes="Source guidance retrieved, but automated review is not configured. A qualified responder must review the cited guidance and local incident command instructions."
        ))
    try:
        compliance = _parse_compliance_json(raw_first)
    except Exception:
        retry_prompt = _build_compliance_prompt(request_data, excerpts, strict_retry=True)
        raw_retry = call_llm(retry_prompt, system_prompt=PROTOCOL_SYSTEM_PROMPT)
        try:
            compliance = _parse_compliance_json(raw_retry)
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail={
                    "message": f"LLM returned invalid protocol compliance JSON after retry: {exc}",
                    "raw_text": raw_retry,
                },
            ) from exc

    return ProtocolCheckResponse(
        retrieved_protocols=excerpts,
        compliance=compliance,
    )
