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
    assert clear_route["certainty"] == "confirmed"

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
    assert res_vrp["certainty"] == "likely"  # weakest of confirmed (INC-1) and likely (INC-2)
