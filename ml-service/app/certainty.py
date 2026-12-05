"""Shared confidence-to-certainty mapping and aggregation utilities."""

from typing import Iterable, Tuple

VALID_CERTAINTIES = ("confirmed", "likely", "unknown")

_CERTAINTY_RANK = {
    "unknown": 0,
    "likely": 1,
    "confirmed": 2,
}

_DEFAULT_CONFIDENCE_FOR_CERTAINTY = {
    "confirmed": 0.88,
    "likely": 0.60,
    "unknown": 0.30,
}


def normalize_confidence(confidence: float) -> float:
    """Normalize confidence into [0.0, 1.0] (supports 0-100 percentage inputs too)."""
    val = float(confidence)
    if val > 1.0:
        val = val / 100.0
    return max(0.0, min(1.0, round(val, 4)))


def confidence_to_certainty(confidence: float) -> str:
    """Map confidence score in [0, 1] to confirmed / likely / unknown."""
    score = normalize_confidence(confidence)
    if score >= 0.75:
        return "confirmed"
    if score >= 0.45:
        return "likely"
    return "unknown"


def resolve_confidence_and_certainty(
    confidence: float | None = None,
    certainty: str | None = None,
    default_confidence: float = 0.85,
) -> Tuple[float, str]:
    """Resolve consistent (confidence, certainty) pair from optional inputs."""
    if confidence is not None:
        norm = normalize_confidence(confidence)
        return norm, confidence_to_certainty(norm)
    if certainty is not None and certainty.lower() in VALID_CERTAINTIES:
        c = certainty.lower()
        return _DEFAULT_CONFIDENCE_FOR_CERTAINTY[c], c
    norm = normalize_confidence(default_confidence)
    return norm, confidence_to_certainty(norm)


def aggregate_confidence_and_certainty(confidences: Iterable[float]) -> Tuple[float, str]:
    """Aggregate multiple confidence values by mean and map to certainty."""
    vals = [normalize_confidence(c) for c in confidences]
    if not vals:
        return 0.0, "unknown"
    avg = round(sum(vals) / len(vals), 4)
    return avg, confidence_to_certainty(avg)


def weakest_certainty(certainties: Iterable[str]) -> str:
    """Return the lowest-certainty tier among an iterable of certainties."""
    cleaned = [c.lower() for c in certainties if c and c.lower() in VALID_CERTAINTIES]
    if not cleaned:
        return "unknown"
    return min(cleaned, key=lambda c: _CERTAINTY_RANK[c])
