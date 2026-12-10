"""LLM-powered structured situation report generation (prompting only, no training)."""

import json
import os
from pathlib import Path
import re
from typing import Any, Dict

from dotenv import load_dotenv
from fastapi import HTTPException
import httpx

from app.schemas import SituationReportRequest, SituationReportResponse

_SERVICE_DIR = Path(__file__).resolve().parent.parent

DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-lightning:free"

SYSTEM_PROMPT = """You are generating a situation report for emergency responders coordinating a
disaster response in India or the United States, following the supplied jurisdiction. You will be given structured data about building damage
assessment, route accessibility, and rescue-resource allocation for one incident area.

Rules:
- Base every claim ONLY on the structured data provided. Do not invent casualty
  figures, locations, or details not present in the input. When `population_impact` or
  `estimated_population_exposed` is provided in `damage_summary`, include that figure
  and explicitly note whether it is a modeled residential baseline (e.g., WorldPop 100 m)
  versus reported_affected_people from a field report. Exposure is never a casualty count.
- Distinguish clearly between "confirmed", "likely", and "unknown" certainty levels
  when describing damage or route status — never state an "unknown" or "likely" item
  as if it were confirmed fact.
- Write for a responder scanning quickly under time pressure: short sentences, no
  filler, no hedging language beyond what the certainty levels already convey.
- Prioritize recommended actions by a combination of damage severity and route
  accessibility — a severely damaged site with a blocked route needs a different
  immediate action (e.g., alternate routing, air support) than one with major damage
  but a clear route.
- Return ONLY valid JSON matching this schema, no prose outside the JSON:
  {"situation_summary": string, "recommended_actions": [{"priority": int, "action": string, "rationale": string}], "confidence_caveats": string}"""


def build_situation_prompt(payload: Dict[str, Any], strict_retry: bool = False) -> str:
    """Format the structured situation data into the user prompt."""
    serialized = json.dumps(payload, indent=2)
    base = f"Structured input:\n{serialized}"
    if strict_retry:
        return (
            f"{base}\n\n"
            "STRICT REQUIREMENT: Your previous output was not valid JSON matching the required schema. "
            "Return ONLY a single raw JSON object with keys "
            '"situation_summary", "recommended_actions", and "confidence_caveats". '
            "Do not include markdown code fences or any explanatory text."
        )
    return base


def _resolve_provider_and_key() -> tuple[str, str]:
    load_dotenv(_SERVICE_DIR / ".env", override=False)
    load_dotenv(_SERVICE_DIR.parent / "backend" / ".env", override=False)

    explicit_provider = os.getenv("LLM_PROVIDER", "").strip().lower()
    llm_key = os.getenv("LLM_API_KEY", "").strip()
    openrouter_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    anthropic_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    openai_base = os.getenv("OPENAI_BASE_URL", "").strip().lower()

    if explicit_provider:
        provider = explicit_provider
    elif openrouter_key or "openrouter.ai" in openai_base or (llm_key or openai_key).startswith("sk-or-"):
        provider = "openrouter"
    elif anthropic_key and not openai_key and not llm_key:
        provider = "anthropic"
    else:
        provider = "openai"

    if provider == "openrouter":
        api_key = llm_key or openrouter_key or openai_key
    elif provider == "openai":
        api_key = llm_key or openai_key
    elif provider == "anthropic":
        api_key = llm_key or anthropic_key
    else:
        raise HTTPException(
            status_code=501,
            detail=(
                f"Unsupported LLM_PROVIDER '{provider}'. "
                "Expected 'openrouter', 'openai', or 'anthropic'."
            ),
        )

    if not api_key:
        raise HTTPException(
            status_code=501,
            detail=(
                "LLM situation report generation is not configured: "
                "set OPENROUTER_API_KEY, OPENAI_API_KEY, or LLM_API_KEY."
            ),
        )

    return provider, api_key


def call_llm(prompt: str, system_prompt: str = SYSTEM_PROMPT) -> str:
    """Call the configured LLM provider (openrouter, openai, or anthropic) over plain HTTP."""
    provider, api_key = _resolve_provider_and_key()

    if provider in ("openai", "openrouter"):
        is_openrouter = provider == "openrouter"
        default_model = DEFAULT_OPENROUTER_MODEL if is_openrouter else "gpt-4o-mini"
        default_base = "https://openrouter.ai/api/v1" if is_openrouter else "https://api.openai.com/v1"

        model = (
            os.getenv("LLM_MODEL", "").strip()
            or os.getenv("OPENROUTER_MODEL", "").strip()
            or os.getenv("OPENAI_MODEL", "").strip()
            or default_model
        )
        base_url = (
            (os.getenv("OPENROUTER_BASE_URL", "").strip() if is_openrouter else "")
            or os.getenv("OPENAI_BASE_URL", "").strip()
            or default_base
        )
        url = base_url.rstrip("/") + "/chat/completions"
        headers: Dict[str, str] = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        if is_openrouter:
            headers["HTTP-Referer"] = os.getenv("OPENROUTER_SITE_URL", "http://localhost:5173")
            headers["X-Title"] = os.getenv("OPENROUTER_APP_NAME", "GeoReasoner")

        body: Dict[str, Any] = {
            "model": model,
            "temperature": 0.1,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": prompt},
            ],
        }
        if not is_openrouter:
            body["response_format"] = {"type": "json_object"}

        try:
            resp = httpx.post(url, headers=headers, json=body, timeout=45.0)
            if resp.status_code in (400, 422) and "response_format" in resp.text:
                body.pop("response_format", None)
                resp = httpx.post(url, headers=headers, json=body, timeout=45.0)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail="LLM provider request failed or timed out.") from exc

        if resp.status_code >= 400:
            label = "OpenRouter" if is_openrouter else "OpenAI"
            raise HTTPException(
                status_code=502,
                detail=f"{label} API error ({resp.status_code}). Check server-side provider configuration, access, quota and rate limits.",
            )

        try:
            data = resp.json()
            return str(data["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise HTTPException(
                status_code=502,
                detail="Unexpected LLM provider response structure.",
            ) from exc

    # Anthropic branch
    model = (
        os.getenv("LLM_MODEL", "").strip()
        or os.getenv("ANTHROPIC_MODEL", "").strip()
        or "claude-3-5-sonnet-latest"
    )
    url = os.getenv("ANTHROPIC_BASE_URL", "https://api.anthropic.com").rstrip("/") + "/v1/messages"
    headers = {
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
    }
    body = {
        "model": model,
        "max_tokens": 1024,
        "temperature": 0.1,
        "system": system_prompt,
        "messages": [{"role": "user", "content": prompt}],
    }
    try:
        resp = httpx.post(url, headers=headers, json=body, timeout=45.0)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="LLM provider request failed or timed out.") from exc

    if resp.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"Anthropic API error ({resp.status_code}). Check server-side provider configuration, access, quota and rate limits.",
        )

    try:
        data = resp.json()
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="Unexpected LLM provider response structure.") from exc
    blocks = data.get("content") or []
    text_parts = [
        b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text"
    ]
    content = "".join(text_parts).strip()
    if not content:
        raise HTTPException(
            status_code=502,
            detail="Empty Anthropic response.",
        )
    return content


def _extract_json_candidate(raw_text: str) -> str:
    cleaned = re.sub(r"<think>.*?</think>", "", raw_text, flags=re.DOTALL | re.IGNORECASE).strip()
    fence_match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        return fence_match.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        return cleaned[start : end + 1]
    return cleaned


def _parse_and_validate(raw_text: str) -> SituationReportResponse:
    candidate = _extract_json_candidate(raw_text)
    parsed = json.loads(candidate)
    report = SituationReportResponse.model_validate(parsed)
    report.recommended_actions.sort(key=lambda item: item.priority)
    return report


def generate_situation_report(request_data: SituationReportRequest) -> SituationReportResponse:
    """Generate and validate a structured situation report from aggregated incident data."""
    payload = request_data.model_dump()
    prompt = build_situation_prompt(payload, strict_retry=False)

    try:
        raw_first = call_llm(prompt)
    except HTTPException as exc:
        if exc.status_code != 501:
            raise
        summary = request_data.damage_summary
        count = summary.get("features_assessed", summary.get("buildings_assessed", 0))
        by_class = summary.get("by_class", {})
        class_text = ", ".join(f"{key}: {value}" for key, value in by_class.items()) or "no recorded classifications"
        image_prediction = summary.get("image_pair_prediction") or {}
        image_note = (f" Whole-image model classification: {image_prediction.get('damage_class')}; no localized damage footprint is available." if image_prediction else "")
        pop_info = summary.get("population_impact") or summary.get("population_estimate") or {}
        pop_count = pop_info.get("estimated_population_exposed", pop_info.get("estimated_population"))
        if pop_count is None:
            pop_count = pop_info.get("estimated_population_affected")  # legacy modeled exposure
        reported_count = pop_info.get("reported_affected_people")
        pop_note = (
            f" Estimated residential exposure: ~{int(pop_count):,} people ({pop_info.get('source') or pop_info.get('data_source') or 'baseline estimate'})."
            if pop_count is not None
            else ""
        )
        if reported_count is not None:
            pop_note += f" Reported affected people: {int(reported_count):,} (field report, subject to verification)."
        return SituationReportResponse(
            situation_summary=(f"Recorded assessment for {request_data.incident_id}: {count} assessed features ({class_text}). "
                               f"{len(request_data.route_status)} saved route plans and {len(request_data.allocation)} recorded resource assignments.{pop_note} "
                               "These counts describe saved records, not live disaster conditions." + image_note),
            recommended_actions=[{
                "priority": 1,
                "action": "Review assessment coverage and verify current conditions with incident command before dispatch.",
                "rationale": "Image classifications and planned routes do not establish current road access or live occupancy."
            }],
            confidence_caveats=(
                "Template-generated from the supplied structured records; no LLM used because one is not configured. Missing records are not evidence of no damage. "
                + (
                    f"Population exposure (~{int(pop_count):,}) is a {pop_info.get('source') or pop_info.get('data_source') or 'WorldPop 100 m'} modeled residential baseline, not real-time headcount or casualty count."
                    if pop_count is not None
                    else "Population and casualty counts are not inferred where missing."
                )
            ),
        )
    try:
        return _parse_and_validate(raw_first)
    except Exception:
        retry_prompt = build_situation_prompt(payload, strict_retry=True)
        raw_retry = call_llm(retry_prompt)
        try:
            return _parse_and_validate(raw_retry)
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail={
                    "message": f"LLM returned invalid situation report JSON after retry: {exc}",
                    "raw_text": raw_retry,
                },
            ) from exc
