"""Offline ingestion script: extract, section-chunk, embed, and store protocol PDFs in Chroma."""

import argparse
from pathlib import Path
import re
from typing import Dict, List, Tuple

import chromadb
from pypdf import PdfReader
from sentence_transformers import SentenceTransformer

DEFAULT_PROTOCOLS_DIR = Path(__file__).resolve().parent / "protocols"
DEFAULT_DB_DIR = Path(__file__).resolve().parent / "protocol_db"
COLLECTION_NAME = "disaster_protocols"
EMBEDDING_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"

_SPACED_HEADER_RE = re.compile(r"(?:\b[A-Za-z]\s+){4,}[A-Za-z]\b")
_SECTION_BOUNDARY_RE = re.compile(
    r"^(?:chapter\s+\d+|section\s+\d+|\d+(?:\.\d+){0,3}\s+[A-Z]|[a-z]\)|[ivxlcdm]+\)|•|-)\s+",
    flags=re.IGNORECASE,
)


def infer_hazard_type(filename: str, text_sample: str = "") -> str:
    """Infer hazard category from PDF filename and leading text."""
    combined = f"{filename} {text_sample[:400]}".lower()
    if "flood" in combined:
        return "flood"
    if "earthquake" in combined or "seismic" in combined:
        return "earthquake"
    if "cyclone" in combined:
        return "cyclone"
    if "fire" in combined:
        return "fire"
    return "general"


def clean_pdf_page_text(raw_text: str) -> str:
    """Strip spaced-out PDF running headers and normalize line breaks while keeping sections."""
    if not raw_text:
        return ""
    cleaned_lines: List[str] = []
    for line in raw_text.splitlines():
        stripped = line.strip()
        if not stripped:
            cleaned_lines.append("")
            continue
        # Drop PDF decorative spaced-letter running headers
        if _SPACED_HEADER_RE.search(stripped) and len(stripped) < 140:
            continue
        # Drop isolated page numbers / roman numerals
        if re.fullmatch(r"(?:\d{1,4}|[ivxlcdm]{1,6})", stripped, flags=re.IGNORECASE):
            continue
        cleaned_lines.append(stripped)

    # Rejoin wrapped lines within paragraphs, preserving blank-line and section boundaries
    paragraphs: List[str] = []
    current: List[str] = []
    for line in cleaned_lines:
        if not line:
            if current:
                paragraphs.append(" ".join(current))
                current = []
            continue
        if _SECTION_BOUNDARY_RE.match(line) and current:
            paragraphs.append(" ".join(current))
            current = [line]
        else:
            current.append(line)
    if current:
        paragraphs.append(" ".join(current))

    normalized = [re.sub(r"\s{2,}", " ", p).strip() for p in paragraphs if len(p.strip()) >= 20]
    return "\n\n".join(normalized)


def chunk_paragraphs(
    paragraphs: List[str],
    target_words: int = 340,
    max_words: int = 440,
    overlap_words: int = 50,
) -> List[str]:
    """Chunk paragraphs at section/paragraph boundaries with sentence-level fallback."""
    expanded: List[str] = []
    for para in paragraphs:
        words = para.split()
        if len(words) <= max_words:
            expanded.append(para)
        else:
            sentences = re.split(r"(?<=[.!?])\s+", para)
            buf: List[str] = []
            buf_words = 0
            for sent in sentences:
                sw = len(sent.split())
                if buf and buf_words + sw > target_words:
                    expanded.append(" ".join(buf))
                    buf = [sent]
                    buf_words = sw
                else:
                    buf.append(sent)
                    buf_words += sw
            if buf:
                expanded.append(" ".join(buf))

    chunks: List[str] = []
    current_parts: List[str] = []
    current_words = 0

    for unit in expanded:
        u_words = len(unit.split())
        if current_parts and current_words + u_words > max_words:
            chunk_text = "\n\n".join(current_parts).strip()
            if len(chunk_text.split()) >= 25:
                chunks.append(chunk_text)

            # Build overlap from trailing words at boundary
            overlap_parts: List[str] = []
            ov_count = 0
            for prev_unit in reversed(current_parts):
                pw = len(prev_unit.split())
                if ov_count + pw <= overlap_words or not overlap_parts:
                    overlap_parts.insert(0, prev_unit)
                    ov_count += pw
                if ov_count >= overlap_words:
                    break

            current_parts = overlap_parts + [unit]
            current_words = sum(len(p.split()) for p in current_parts)
        else:
            current_parts.append(unit)
            current_words += u_words

    if current_parts:
        final_chunk = "\n\n".join(current_parts).strip()
        if len(final_chunk.split()) >= 25:
            chunks.append(final_chunk)

    return chunks


def extract_chunks_from_pdf(pdf_path: Path) -> List[Tuple[str, Dict]]:
    """Extract cleaned, section-chunked passages with metadata from a PDF file."""
    reader = PdfReader(str(pdf_path))
    source_name = pdf_path.name
    results: List[Tuple[str, Dict]] = []

    for page_idx, page in enumerate(reader.pages, start=1):
        raw_text = page.extract_text() or ""
        cleaned = clean_pdf_page_text(raw_text)
        if not cleaned:
            continue

        paragraphs = [p for p in cleaned.split("\n\n") if p.strip()]
        # Skip pure table-of-contents pages with heavy dot leaders
        if sum(1 for p in paragraphs if "...." in p) > len(paragraphs) / 2:
            continue

        page_chunks = chunk_paragraphs(paragraphs)
        hazard = infer_hazard_type(source_name, cleaned)
        for c_idx, chunk in enumerate(page_chunks):
            results.append(
                (
                    chunk,
                    {
                        "source": source_name,
                        "page": page_idx,
                        "hazard_type": hazard,
                        "chunk_index": c_idx,
                    },
                )
            )
    return results


def ingest_directory(
    input_dir: Path = DEFAULT_PROTOCOLS_DIR,
    db_dir: Path = DEFAULT_DB_DIR,
    reset: bool = True,
) -> Dict[str, int]:
    """Ingest all PDFs from input_dir into the local persistent Chroma vector DB."""
    if not input_dir.exists():
        raise FileNotFoundError(f"Protocols directory does not exist: {input_dir}")

    pdf_files = sorted(input_dir.glob("*.pdf"))
    if not pdf_files:
        raise FileNotFoundError(f"No PDF files found in {input_dir}")

    all_docs: List[str] = []
    all_metas: List[Dict] = []
    all_ids: List[str] = []

    for pdf_file in pdf_files:
        items = extract_chunks_from_pdf(pdf_file)
        print(f"Extracted {len(items)} chunks from {pdf_file.name}")
        for text, meta in items:
            doc_id = f"{meta['source']}:p{meta['page']}:c{meta['chunk_index']}"
            all_docs.append(text)
            all_metas.append(meta)
            all_ids.append(doc_id)

    if not all_docs:
        raise RuntimeError("No extractable text chunks found across PDFs.")

    print(f"Loading embedding model {EMBEDDING_MODEL_NAME}...")
    embedder = SentenceTransformer(EMBEDDING_MODEL_NAME)
    embeddings = embedder.encode(
        all_docs,
        batch_size=64,
        show_progress_bar=False,
        normalize_embeddings=True,
    ).tolist()

    db_dir.mkdir(parents=True, exist_ok=True)
    client = chromadb.PersistentClient(path=str(db_dir))
    if reset:
        try:
            client.delete_collection(COLLECTION_NAME)
        except Exception:
            pass

    collection = client.get_or_create_collection(
        name=COLLECTION_NAME,
        metadata={"hnsw:space": "cosine"},
    )

    batch_size = 256
    for start in range(0, len(all_docs), batch_size):
        end = start + batch_size
        collection.upsert(
            ids=all_ids[start:end],
            documents=all_docs[start:end],
            metadatas=all_metas[start:end],
            embeddings=embeddings[start:end],
        )

    print(f"Ingested {len(all_docs)} chunks from {len(pdf_files)} PDFs into {db_dir}")
    return {"files": len(pdf_files), "chunks": len(all_docs)}


def main():
    parser = argparse.ArgumentParser(description="Ingest disaster-response PDFs into ChromaDB.")
    parser.add_argument("--input-dir", type=Path, default=DEFAULT_PROTOCOLS_DIR)
    parser.add_argument("--db-dir", type=Path, default=DEFAULT_DB_DIR)
    parser.add_argument("--no-reset", action="store_true")
    args = parser.parse_args()
    ingest_directory(input_dir=args.input_dir, db_dir=args.db_dir, reset=not args.no_reset)


if __name__ == "__main__":
    main()
