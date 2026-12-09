"""Regression checks: infrastructure failure must never fabricate a result."""
from unittest.mock import patch
import pytest
from fastapi import HTTPException
from app.routing import compute_safe_route
from app.allocate import solve_allocation
from app.protocol_rag import retrieve_protocol_excerpts
from app.rescue_plan import get_rescue_plan


def test_road_api_failure_does_not_create_straight_line_route():
    with patch("app.routing.get_road_graph", side_effect=RuntimeError("offline")):
        with pytest.raises(HTTPException) as error:
            compute_safe_route((38.44, -122.72), (38.45, -122.71))
    assert error.value.status_code == 503


def test_allocation_requires_road_network():
    with patch("app.allocate.get_road_graph", side_effect=RuntimeError("offline")):
        with pytest.raises(HTTPException) as error:
            solve_allocation(
                [{"id": "unit", "latitude": 38.44, "longitude": -122.72, "capacity": 1}],
                [{"id": "incident", "latitude": 38.45, "longitude": -122.71, "demand": 1}],
            )
    assert error.value.status_code == 503


def test_us_guidance_has_real_sources_and_no_unsupported_hazard_match(monkeypatch):
    monkeypatch.setenv("PROTOCOL_JURISDICTION", "US")
    results = retrieve_protocol_excerpts("flood", "major-damage", "drive on flooded roads")
    assert results and all(r.source.startswith("https://www.cdc.gov/") for r in results)
    assert retrieve_protocol_excerpts("unsupported", "major-damage", "deploy") == []


def test_rule_lookup_does_not_invent_confidence():
    plan = get_rescue_plan("destroyed", "flood")
    assert plan["certainty"] == "unknown"
    assert plan["advisory"] is True


def test_real_us_image_pair_without_metadata_has_no_map_features():
    from pathlib import Path
    from fastapi.testclient import TestClient
    from app.main import app
    samples = Path(__file__).resolve().parent.parent / "sample_data"
    with TestClient(app) as client:
        with (samples / "santa-rosa-wildfire_00000007_pre_disaster.png").open("rb") as pre:
            with (samples / "santa-rosa-wildfire_00000007_post_disaster.png").open("rb") as post:
                response = client.post("/classify-pair", files={
                    "pre_image": ("pre.png", pre, "image/png"),
                    "post_image": ("post.png", post, "image/png"),
                }, data={"hazard_type": "fire"})
    assert response.status_code == 200
    result = response.json()
    assert result["features"] == []
    assert result["summary"]["bounds"] == {}
    assert result["summary"]["georeferenced"] is False
    assert result["summary"]["total_features"] == 0
    assert result["summary"]["image_pairs_assessed"] == 1
    assert result["damage_class"] in {"no-damage", "minor-damage", "major-damage", "destroyed"}
