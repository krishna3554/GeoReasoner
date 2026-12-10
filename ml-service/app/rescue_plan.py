"""Deterministic rule-based rescue plan lookup."""

import json
from pathlib import Path
from typing import Any, Dict, Optional

from app.certainty import resolve_confidence_and_certainty

CONFIG_PATH = Path(__file__).resolve().parent.parent / "config" / "rescue_plans.json"

VALID_DAMAGE_CLASSES = ("no-damage", "minor-damage", "major-damage", "destroyed")
VALID_HAZARD_TYPES = ("flood", "fire", "earthquake", "cyclone", "structural", "infrastructure", "medical", "shelter", "unknown")


def load_rescue_plan_table(config_path: Optional[Path] = None) -> Dict[str, Any]:
    path = Path(config_path or CONFIG_PATH)
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)["plans"]


def get_rescue_plan(
    damage_class: str,
    hazard_type: str = "unknown",
    confidence: Optional[float] = None,
    certainty: Optional[str] = None,
    plans_table: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Look up deterministic rescue plan for (damage_class, hazard_type) with certainty."""
    table = plans_table or load_rescue_plan_table()

    norm_damage = (damage_class or "no-damage").strip().lower()
    if norm_damage not in VALID_DAMAGE_CLASSES:
        raise ValueError(
            f"Invalid damage_class '{damage_class}'. Must be one of {VALID_DAMAGE_CLASSES}"
        )

    norm_hazard = (hazard_type or "unknown").strip().lower()
    if norm_hazard not in VALID_HAZARD_TYPES:
        norm_hazard = "unknown"

    rule_hazard = "structural" if norm_hazard in ("earthquake", "infrastructure") else norm_hazard
    plan = table[norm_damage].get(rule_hazard) or table[norm_damage]["unknown"]

    default_conf = 0.0
    resolved_conf, resolved_cert = resolve_confidence_and_certainty(
        confidence=confidence,
        certainty=certainty,
        default_confidence=default_conf,
    )

    return {
        "rule_id": plan["rule_id"],
        "damage_class": norm_damage,
        "hazard_type": norm_hazard,
        "priority": plan["priority"],
        "recommended_units": list(plan["recommended_units"]),
        "equipment": list(plan["equipment"]),
        "actions": list(plan["actions"]),
        "response_window_minutes": plan["response_window_minutes"],
        "summary": plan["summary"],
        "confidence": resolved_conf,
        "certainty": resolved_cert,
        "deterministic": True,
        "advisory": True,
        "provenance": "Project rule table; not an official response protocol or deployment authorization.",
    }
