"""Tests for GeoReasoner FastAPI ML & Geospatial Service."""

import io
from unittest.mock import patch

from fastapi.testclient import TestClient
import geopandas as gpd
import networkx as nx
from PIL import Image
import pytest
from shapely.geometry import Polygon, box

from app.allocate import solve_allocation
from app.certainty import confidence_to_certainty
from app.main import app
from app.routing import compute_safe_route


def _make_png_bytes(color=(120, 140, 160), size=(256, 256)) -> bytes:
    img = Image.new("RGB", size, color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_sample_road_graph() -> nx.MultiDiGraph:
    """
    Create a small Mumbai-area MultiDiGraph with two paths from A to C:
      Path 1 (direct, short): A -> B -> C (total 400m)
      Path 2 (detour, longer): A -> D -> C (total 800m)
    """
    G = nx.MultiDiGraph()
    G.add_node(1, x=72.8700, y=19.0700)  # A (start)
    G.add_node(2, x=72.8720, y=19.0700)  # B (middle of short road)
    G.add_node(3, x=72.8740, y=19.0700)  # C (end)
    G.add_node(4, x=72.8720, y=19.0740)  # D (detour north)

    # Short path A -> B -> C (200m each)
    G.add_edge(1, 2, length=200.0)
    G.add_edge(2, 1, length=200.0)
    G.add_edge(2, 3, length=200.0)
    G.add_edge(3, 2, length=200.0)

    # Detour path A -> D -> C (400m each)
    G.add_edge(1, 4, length=400.0)
    G.add_edge(4, 1, length=400.0)
    G.add_edge(4, 3, length=400.0)
    G.add_edge(3, 4, length=400.0)
    return G


def test_certainty_thresholds():
    assert confidence_to_certainty(0.75) == "confirmed"
    assert confidence_to_certainty(0.95) == "confirmed"
    assert confidence_to_certainty(0.749) == "likely"
    assert confidence_to_certainty(0.45) == "likely"
    assert confidence_to_certainty(0.449) == "unknown"
    assert confidence_to_certainty(0.10) == "unknown"


def test_health_loads_checkpoint():
    with TestClient(app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ok"
        assert data["model_loaded"] is True
        assert data["model_metadata"]["class_names"] == [
            "no-damage",
            "minor-damage",
            "major-damage",
            "destroyed",
        ]


def test_damage_analysis_with_osm_footprints():
    # 6 synthetic building footprints inside AOI
    polys = [
        box(72.870 + i * 0.0005, 19.070, 72.8704 + i * 0.0005, 19.0705)
        for i in range(6)
    ]
    gdf = gpd.GeoDataFrame(
        {"building": ["residential"] * 6, "name": [f"Bldg {i}" for i in range(6)]},
        geometry=polys,
        crs="EPSG:4326",
    )

    pre_bytes = _make_png_bytes((110, 120, 130))
    post_bytes = _make_png_bytes((200, 80, 70))

    with patch("app.geo_utils.ox.features_from_bbox", return_value=gdf):
        with TestClient(app) as client:
            res = client.post(
                "/damage-analysis",
                data={
                    "min_lon": "72.869",
                    "min_lat": "19.069",
                    "max_lon": "72.874",
                    "max_lat": "19.072",
                    "hazard_type": "flood",
                },
                files={
                    "pre_image": ("pre.png", pre_bytes, "image/png"),
                    "post_image": ("post.png", post_bytes, "image/png"),
                },
            )

    assert res.status_code == 200
    body = res.json()
    assert body["type"] == "FeatureCollection"
    assert len(body["features"]) == 6
    assert body["summary"]["geometry_source"] == "osm_building"
    assert body["summary"]["fallback_triggered"] is False
    assert body["certainty"] in ("confirmed", "likely", "unknown")
    assert "rescue_plan" in body

    for feat in body["features"]:
        props = feat["properties"]
        assert props["damage_class"] in ["no-damage", "minor-damage", "major-damage", "destroyed"]
        assert 0.0 <= props["confidence"] <= 1.0
        assert props["certainty"] in ("confirmed", "likely", "unknown")
        assert abs(sum(props["class_probabilities"].values()) - 1.0) < 0.02


def test_damage_analysis_grid_fallback_when_sparse():
    empty_gdf = gpd.GeoDataFrame({"building": []}, geometry=[], crs="EPSG:4326")
    pre_bytes = _make_png_bytes((90, 100, 110))
    post_bytes = _make_png_bytes((180, 90, 90))

    with patch("app.geo_utils.ox.features_from_bbox", return_value=empty_gdf):
        with TestClient(app) as client:
            res = client.post(
                "/damage-analysis",
                data={
                    "min_lon": "72.8700",
                    "min_lat": "19.0700",
                    "max_lon": "72.8710",
                    "max_lat": "19.0710",
                    "hazard_type": "structural",
                    "cell_size_m": "50",
                },
                files={
                    "pre_image": ("pre.png", pre_bytes, "image/png"),
                    "post_image": ("post.png", post_bytes, "image/png"),
                },
            )

    assert res.status_code == 200
    body = res.json()
    assert body["summary"]["geometry_source"] == "grid_fallback"
    assert body["summary"]["fallback_triggered"] is True
    assert len(body["features"]) >= 4
    assert body["features"][0]["geometry"]["type"] == "Polygon"


def test_rescue_plan_deterministic():
    with TestClient(app) as client:
        res = client.post(
            "/rescue-plan",
            json={"damage_class": "destroyed", "hazard_type": "flood", "confidence": 0.88},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["priority"] == "critical"
        assert data["certainty"] == "confirmed"
        assert data["deterministic"] is True
        assert any("Boat" in u for u in data["recommended_units"])

        res_unk = client.post(
            "/rescue-plan",
            json={"damage_class": "major-damage", "hazard_type": "unknown", "confidence": 0.52},
        )
        assert res_unk.status_code == 200
        assert res_unk.json()["certainty"] == "likely"


def test_routing_blocks_destroyed_confirmed_and_penalizes_likely():
    G = _make_sample_road_graph()

    # Zone overlapping node 2 (short path A->B->C)
    zone_geom = Polygon(
        [
            (72.8715, 19.0695),
            (72.8725, 19.0695),
            (72.8725, 19.0705),
            (72.8715, 19.0705),
        ]
    )

    # 1) Clear graph takes short 400m route
    clear_route = compute_safe_route(
        (19.0700, 72.8700), (19.0700, 72.8740), raw_graph=G, algorithm="astar"
    )
    assert clear_route["reachable"] is True
    assert clear_route["distance_km"] == pytest.approx(0.4, abs=0.05)
    assert clear_route["certainty"] == "unknown"  # topology alone cannot confirm passability

    # 2) Destroyed + confirmed blocks A->B and B->C, forcing 800m detour A->D->C
    blocked_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [list(zone_geom.exterior.coords)],
                },
                "properties": {"damage_class": "destroyed", "certainty": "confirmed"},
            }
        ],
    }
    detour_astar = compute_safe_route(
        (19.0700, 72.8700),
        (19.0700, 72.8740),
        damage_geojson=blocked_geojson,
        raw_graph=G,
        algorithm="astar",
    )
    detour_dijkstra = compute_safe_route(
        (19.0700, 72.8700),
        (19.0700, 72.8740),
        damage_geojson=blocked_geojson,
        raw_graph=G,
        algorithm="dijkstra",
    )
    assert detour_astar["reachable"] is True
    assert detour_astar["distance_km"] == pytest.approx(0.8, abs=0.05)
    assert detour_astar["blocked_edges_avoided"] >= 2
    assert detour_dijkstra["distance_km"] == pytest.approx(0.8, abs=0.05)

    # 3) Major-damage + likely applies 3x penalty (400m * 3 = 1200 > 800), so detour is also chosen!
    likely_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [list(zone_geom.exterior.coords)],
                },
                "properties": {"damage_class": "major-damage", "certainty": "likely"},
            }
        ],
    }
    penalized_route = compute_safe_route(
        (19.0700, 72.8700),
        (19.0700, 72.8740),
        damage_geojson=likely_geojson,
        raw_graph=G,
        algorithm="astar",
    )
    assert penalized_route["distance_km"] == pytest.approx(0.8, abs=0.05)


def test_allocate_hungarian_and_ortools_vrp():
    G = _make_sample_road_graph()

    # One-to-one matching -> Hungarian
    units_1to1 = [
        {"id": "U1", "name": "Unit 1", "latitude": 19.0700, "longitude": 72.8700, "capacity": 1},
        {"id": "U2", "name": "Unit 2", "latitude": 19.0740, "longitude": 72.8720, "capacity": 1},
    ]
    incidents = [
        {
            "id": "INC-1",
            "title": "South Collapse",
            "latitude": 19.0700,
            "longitude": 72.8720,
            "damage_class": "destroyed",
            "confidence": 0.90,
            "demand": 1,
        },
        {
            "id": "INC-2",
            "title": "East Flood",
            "latitude": 19.0700,
            "longitude": 72.8740,
            "damage_class": "minor-damage",
            "confidence": 0.55,
            "demand": 1,
        },
    ]

    res_hungarian = solve_allocation(units_1to1, incidents, raw_graph=G)
    assert res_hungarian["solver_used"] == "scipy_hungarian"
    assert len(res_hungarian["assignments"]) == 2
    assert res_hungarian["certainty"] in ("confirmed", "likely", "unknown")

    # Multi-stop capacitated -> OR-Tools VRP (1 unit with capacity 3 serving 2 sites)
    units_vrp = [
        {"id": "U1", "name": "Heavy Team", "latitude": 19.0700, "longitude": 72.8700, "capacity": 3},
    ]
    res_vrp = solve_allocation(units_vrp, incidents, raw_graph=G)
    assert res_vrp["solver_used"] == "ortools_vrp"
    assert len(res_vrp["assignments"]) == 2
    assert {a["stop_order"] for a in res_vrp["assignments"]} == {1, 2}
    assert res_vrp["certainty"] == "unknown"  # road passability remains unverified


_SAMPLE_SITREP_PAYLOAD = {
    "incident_id": "INC-101",
    "damage_summary": {
        "buildings_assessed": 42,
        "by_class": {"no-damage": 10, "minor-damage": 8, "major-damage": 12, "destroyed": 12},
        "certainty_breakdown": {"confirmed": 30, "likely": 9, "unknown": 3},
    },
    "route_status": [
        {"route_id": "r1", "from": "unit-3", "to": "site-A", "status": "passable", "distance_km": 4.2},
        {"route_id": "r2", "from": "unit-1", "to": "site-B", "status": "blocked", "reason": "destroyed bridge, confirmed"},
    ],
    "allocation": [
        {"unit": "unit-3", "assigned_to": "site-A", "eta_min": 18},
        {"unit": "unit-1", "assigned_to": "site-C", "eta_min": 25},
    ],
    "rescue_plans": [
        {"site": "site-A", "plan": "heavy rescue team + medical unit, high priority"}
    ],
}


def test_situation_report_uses_grounded_template_without_api_key(monkeypatch):
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with patch("app.situation_report.load_dotenv"):
        with TestClient(app) as client:
            res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
            assert res.status_code == 200
            assert "Template-generated" in res.json()["confidence_caveats"]
            assert "42" in res.json()["situation_summary"]

            payload_with_pop = {
                **_SAMPLE_SITREP_PAYLOAD,
                "damage_summary": {
                    **_SAMPLE_SITREP_PAYLOAD["damage_summary"],
                    "population_impact": {
                        "estimated_population_affected": 4853,
                        "source": "WorldPop Global2 R2025A, 100 m",
                    },
                },
            }
            res_pop = client.post("/situation-report", json=payload_with_pop)
            assert res_pop.status_code == 200
            assert "4,853" in res_pop.json()["situation_summary"]
            assert "WorldPop" in res_pop.json()["confidence_caveats"]


def test_situation_report_openrouter_nemotron(monkeypatch):
    import json
    from unittest.mock import MagicMock

    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.setenv("LLM_PROVIDER", "openrouter")
    monkeypatch.setenv("LLM_MODEL", "nvidia/nemotron-3.5-lightning:free")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-v1-test")

    valid_json = json.dumps(
        {
            "situation_summary": "42 buildings assessed; 12 destroyed.",
            "recommended_actions": [{"priority": 1, "action": "Dispatch unit-3", "rationale": "Route r1 passable."}],
            "confidence_caveats": "3 assessments remain unknown.",
        }
    )
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {"choices": [{"message": {"content": valid_json}}]}

    with patch("app.situation_report.load_dotenv"):
        with patch("app.situation_report.httpx.post", return_value=mock_resp) as mock_post:
            with TestClient(app) as client:
                res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
                assert res.status_code == 200
                assert mock_post.call_args.args[0] == "https://openrouter.ai/api/v1/chat/completions"
                assert mock_post.call_args.kwargs["json"]["model"] == "nvidia/nemotron-3.5-lightning:free"
                assert mock_post.call_args.kwargs["headers"]["Authorization"] == "Bearer sk-or-v1-test"


def test_situation_report_accepts_openai_api_key_directly(monkeypatch):
    import json
    from unittest.mock import MagicMock

    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-openai-direct-test")

    valid_json = json.dumps(
        {
            "situation_summary": "42 buildings assessed; 12 destroyed.",
            "recommended_actions": [{"priority": 1, "action": "Dispatch unit-3", "rationale": "Route r1 passable."}],
            "confidence_caveats": "3 assessments remain unknown.",
        }
    )
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {"choices": [{"message": {"content": valid_json}}]}

    with patch("app.situation_report.load_dotenv"):
        with patch("app.situation_report.httpx.post", return_value=mock_resp) as mock_post:
            with TestClient(app) as client:
                res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
                assert res.status_code == 200
                sent_headers = mock_post.call_args.kwargs["headers"]
                assert sent_headers["Authorization"] == "Bearer sk-openai-direct-test"
                assert mock_post.call_args.kwargs["json"]["response_format"] == {"type": "json_object"}


def test_situation_report_openai_and_anthropic(monkeypatch):
    import json
    from unittest.mock import MagicMock

    valid_json = json.dumps(
        {
            "situation_summary": "42 buildings were assessed, with 12 destroyed and 12 showing major damage.",
            "recommended_actions": [
                {"priority": 2, "action": "Reroute unit-1 away from blocked r2", "rationale": "Bridge on r2 is confirmed destroyed."},
                {"priority": 1, "action": "Dispatch unit-3 to site-A", "rationale": "Route r1 is passable (4.2 km) with 18 min ETA."},
            ],
            "confidence_caveats": "30 assessments are confirmed, while 9 are likely and 3 remain unknown.",
        }
    )

    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_PROVIDER", "openai")

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {"choices": [{"message": {"content": valid_json}}]}

    with patch("app.situation_report.httpx.post", return_value=mock_resp) as mock_post:
        with TestClient(app) as client:
            res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
            assert res.status_code == 200
            data = res.json()
            assert data["situation_summary"].startswith("42 buildings")
            assert [a["priority"] for a in data["recommended_actions"]] == [1, 2]
            assert "unknown" in data["confidence_caveats"]
            assert mock_post.call_count == 1

    # Anthropic provider branch
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    mock_anth = MagicMock()
    mock_anth.status_code = 200
    mock_anth.json.return_value = {"content": [{"type": "text", "text": f"```json\n{valid_json}\n```"}]}

    with patch("app.situation_report.httpx.post", return_value=mock_anth):
        with TestClient(app) as client:
            res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
            assert res.status_code == 200
            assert res.json()["recommended_actions"][0]["priority"] == 1


def test_situation_report_retry_and_502_on_persistent_bad_json(monkeypatch):
    import json
    from unittest.mock import MagicMock

    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setenv("LLM_PROVIDER", "openai")

    valid_json = json.dumps(
        {
            "situation_summary": "Summary grounded in input.",
            "recommended_actions": [{"priority": 1, "action": "Act now", "rationale": "High severity."}],
            "confidence_caveats": "9 likely and 3 unknown items remain.",
        }
    )

    bad_resp = MagicMock()
    bad_resp.status_code = 200
    bad_resp.json.return_value = {"choices": [{"message": {"content": "Here is my prose answer without JSON"}}]}

    good_resp = MagicMock()
    good_resp.status_code = 200
    good_resp.json.return_value = {"choices": [{"message": {"content": valid_json}}]}

    # Fails first, succeeds on retry
    with patch("app.situation_report.httpx.post", side_effect=[bad_resp, good_resp]) as mock_post:
        with TestClient(app) as client:
            res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
            assert res.status_code == 200
            assert mock_post.call_count == 2

    # Fails twice -> 502 with raw_text visible
    with patch("app.situation_report.httpx.post", side_effect=[bad_resp, bad_resp]):
        with TestClient(app) as client:
            res = client.post("/situation-report", json=_SAMPLE_SITREP_PAYLOAD)
            assert res.status_code == 502
            detail = res.json()["detail"]
            assert "raw_text" in detail
            assert "prose answer without JSON" in detail["raw_text"]


def test_protocol_check_missing_corpus_returns_501(tmp_path, monkeypatch):
    monkeypatch.setenv("PROTOCOL_JURISDICTION", "IN")
    with patch("app.protocol_rag.DEFAULT_DB_DIR", tmp_path / "missing_db"):
        with TestClient(app) as client:
            res = client.post(
                "/protocol-check",
                json={
                    "hazard_type": "flood",
                    "damage_class": "major-damage",
                    "proposed_action": "deploy ground vehicle rescue team to site-A",
                },
            )
            assert res.status_code == 501
            assert "not ingested" in res.json()["detail"].lower()


def test_protocol_check_low_relevance_returns_insufficient():
    from app.schemas import RetrievedProtocol

    low_excerpts = [
        RetrievedProtocol(
            source="NDMA_Flood_Guidelines.pdf",
            page=4,
            excerpt="General foreword text.",
            relevance_score=0.18,
        )
    ]
    with patch("app.protocol_rag.retrieve_protocol_excerpts", return_value=low_excerpts):
        with patch("app.protocol_rag.call_llm") as mock_llm:
            with TestClient(app) as client:
                res = client.post(
                    "/protocol-check",
                    json={
                        "hazard_type": "flood",
                        "damage_class": "major-damage",
                        "proposed_action": "unrelated action",
                    },
                )
                assert res.status_code == 200
                body = res.json()
                assert body["compliance"]["status"] == "insufficient_protocol_match"
                assert mock_llm.call_count == 0


def test_protocol_check_consistent_and_flagged_with_citations():
    import json
    from app.schemas import RetrievedProtocol

    excerpts = [
        RetrievedProtocol(
            source="NDMA_Flood_Guidelines.pdf",
            page=14,
            excerpt="Flood rescue teams should use boats in inundated zones and avoid unverified submerged roads.",
            relevance_score=0.81,
        )
    ]
    llm_json = json.dumps(
        {
            "status": "flagged",
            "notes": "NDMA_Flood_Guidelines.pdf (Page 14) advises using boats in inundated zones rather than sending ground vehicles onto submerged roads.",
        }
    )

    with patch("app.protocol_rag.retrieve_protocol_excerpts", return_value=excerpts):
        with patch("app.protocol_rag.call_llm", return_value=llm_json) as mock_llm:
            with TestClient(app) as client:
                res = client.post(
                    "/protocol-check",
                    json={
                        "hazard_type": "flood",
                        "damage_class": "major-damage",
                        "proposed_action": "deploy ground vehicle rescue team to site-A",
                    },
                )
                assert res.status_code == 200
                body = res.json()
                assert body["compliance"]["status"] == "flagged"
                assert body["retrieved_protocols"][0]["source"] == "NDMA_Flood_Guidelines.pdf"
                assert body["retrieved_protocols"][0]["page"] == 14
                assert mock_llm.call_count == 1


def test_real_chroma_retrieval_against_ingested_ndma_corpus():
    from pathlib import Path
    from app.protocol_rag import retrieve_protocol_excerpts

    db_dir = Path(__file__).resolve().parent.parent / "protocol_db"
    if not db_dir.exists():
        pytest.skip("protocol_db not ingested")

    excerpts = retrieve_protocol_excerpts(
        hazard_type="flood",
        damage_class="major-damage",
        proposed_action="evacuate low-lying urban residential area and deploy emergency boats",
        top_k=4,
        db_dir=db_dir,
    )
    assert len(excerpts) == 4
    assert all("Flood" in item.source for item in excerpts)
    assert excerpts[0].relevance_score >= 0.30
    assert excerpts[0].page >= 1


def test_live_resources_ranks_by_incident_type_and_distance():
    mock_overpass = {
        "elements": [
            {
                "type": "node",
                "id": 101,
                "lat": 19.0720,
                "lon": 72.8780,
                "tags": {"amenity": "fire_station", "name": "Kurla Fire Station"},
            },
            {
                "type": "way",
                "id": 202,
                "center": {"lat": 19.0750, "lon": 72.8800},
                "tags": {"amenity": "shelter", "name": "BMC Flood Relief Shelter"},
            },
            {
                "type": "node",
                "id": 303,
                "lat": 19.0900,
                "lon": 72.8900,
                "tags": {"amenity": "police", "name": "Kurla Police Chowky"},
            },
        ]
    }

    with patch("app.live_resources._fetch_overpass_json", return_value=(mock_overpass, "https://overpass-api.de/api/interpreter")):
        with TestClient(app) as client:
            flood_res = client.post(
                "/live-resources",
                json={"latitude": 19.0710, "longitude": 72.8775, "incident_type": "Flood", "radius_m": 5000},
            )
            assert flood_res.status_code == 200
            flood_body = flood_res.json()
            assert flood_body["incident_type"] == "Flood"
            assert flood_body["nearest_match"]["name"] == "BMC Flood Relief Shelter"
            assert flood_body["nearest_match"]["incident_type_match"] is True

            fire_res = client.post(
                "/live-resources",
                json={"latitude": 19.0710, "longitude": 72.8775, "incident_type": "Fire", "radius_m": 5000},
            )
            assert fire_res.status_code == 200
            fire_body = fire_res.json()
            assert fire_body["incident_type"] == "Fire"
            assert fire_body["nearest_match"]["name"] == "Kurla Fire Station"


def test_live_resources_returns_503_when_overpass_unreachable():
    from fastapi import HTTPException

    with patch(
        "app.live_resources._fetch_overpass_json",
        side_effect=HTTPException(status_code=503, detail="Overpass unreachable"),
    ):
        with TestClient(app) as client:
            res = client.post(
                "/live-resources",
                json={"latitude": 19.0710, "longitude": 72.8775, "incident_type": "Flood"},
            )
            assert res.status_code == 503


def test_allocate_multiregion_keeps_city_clusters_isolated():
    mumbai_graph = _make_sample_road_graph()

    with patch("app.allocate.get_road_graph", return_value=mumbai_graph):
        result = solve_allocation(
            units=[
                {"id": "u-mum", "name": "Mumbai Rescue", "latitude": 19.0700, "longitude": 72.8700, "capacity": 2},
            ],
            incidents=[
                {"id": "inc-mum", "title": "Mumbai Flood", "latitude": 19.0700, "longitude": 72.8740, "severity": "HIGH", "demand": 1},
                {"id": "inc-chn", "title": "Chennai Flood", "latitude": 12.9785, "longitude": 80.2205, "severity": "HIGH", "demand": 1},
            ],
        )

    assert len(result["assignments"]) == 1
    assert result["assignments"][0]["incident_id"] == "inc-mum"
    assert result["assignments"][0]["unit_lat"] == pytest.approx(19.07)
    assert result["assignments"][0]["incident_lat"] == pytest.approx(19.07)
    assert len(result["assignments"][0]["route_coordinates"]) >= 2
    assert any(u["incident_id"] == "inc-chn" for u in result["unassigned_incidents"])


def test_population_estimate_worldpop_and_503_guardrail():
    from unittest.mock import MagicMock

    mock_worldpop = {
        "total_population": 4853.09,
        "area_km2": 0.233,
        "population_density": 20828.47,
        "data_year": 2026,
        "data_source": "WorldPop Global2 R2025A, 100 m",
        "processing_time_ms": 21,
        "task_id": "test-task",
    }

    with patch("app.population.httpx.Client") as mock_client_cls:
        mock_resp = MagicMock()
        mock_resp.json.return_value = mock_worldpop
        mock_resp.raise_for_status.return_value = None
        mock_client = MagicMock()
        mock_client.post.return_value = mock_resp
        mock_client_cls.return_value.__enter__.return_value = mock_client

        with TestClient(app) as client:
            res = client.post(
                "/population-estimate",
                json={"latitude": 19.0710, "longitude": 72.8775, "radius_m": 500, "year": 2026},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["estimated_population"] == 4853
            assert body["area_km2"] == pytest.approx(0.233)
            assert body["data_year"] == 2026
            assert body["estimation_type"] == "residential_baseline_estimate"

    with patch("app.population.httpx.Client", side_effect=RuntimeError("WorldPop offline")):
        with TestClient(app) as client:
            res_fail = client.post(
                "/population-estimate",
                json={"latitude": 19.0710, "longitude": 72.8775, "radius_m": 500},
            )
            assert res_fail.status_code == 503
