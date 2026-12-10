"""Grounding, provider failures and routing regressions for the incident workflow."""

import hashlib
import hmac
import json
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
import httpx
import networkx as nx
import pytest
from shapely.geometry import LineString, box, mapping, shape

from app.allocate import solve_allocation
from app.data_providers import _parse_cap, _request, _CACHE, fetch_context_data, geocode_location
from app.main import app
from app.population import _extract_geometry, estimate_population_worldpop
from app.protocol_rag import retrieve_protocol_excerpts
from app.routing import compute_safe_route
from app.schemas import AssistantIntakeRequest, AssistantReasonRequest, ContextDataRequest, GeocodeRequest
from app.response_assistant import parse_incident_intake, reason_about_incident


def intake_json(**updates):
    return json.dumps({"title": "Reported flood", "type": "flood", "severity": "HIGH", "location_query": "Mumbai",
                       "latitude": 19.076, "longitude": 72.877, "country": "IN", "reported_affected_people": None,
                       "reported_at": None, "summary": "User reports flooding; conditions unverified.", "clarification": None, **updates})


def reason_json(**updates):
    return json.dumps({"summary": "A flood is reported; facility stock is unverified.",
                       "recommended_actions": [{"priority": 1, "action": "Verify reported flooding", "rationale": "Field confirmation is needed", "evidence_ids": ["incident"]}],
                       "resource_requirements": [{"capability": "water_rescue", "quantity": None, "unit": "teams", "basis": "Reported flood", "evidence_ids": ["incident"]}],
                       "caveats": ["Road passability unknown"], "questions": [], **updates})


def test_intake_discards_model_geolocation_and_unreported_counts():
    with patch("app.response_assistant.call_llm", return_value=intake_json(reported_affected_people=23000)):
        result = parse_incident_intake(AssistantIntakeRequest(message="Flooding in Mumbai", country="IN"))
    assert result.latitude is None and result.longitude is None
    assert result.reported_affected_people is None


def test_intake_accepts_explicit_coordinates_and_country_override():
    with patch("app.response_assistant.call_llm", return_value=intake_json(reported_affected_people=1200)):
        result = parse_incident_intake(AssistantIntakeRequest(message="1,200 people affected at 38.4400, -122.7200", country="US"))
    assert (result.latitude, result.longitude, result.country) == (38.44, -122.72, "US")
    assert result.reported_affected_people == 1200


@pytest.mark.parametrize("source_text", [" ", "\t\r\n", "Flooding in Mumbai", "Send 25 rescue teams"])
def test_intake_filters_blank_and_unquoted_update_provenance(source_text):
    message = "Correction: this is a wildfire in Santa Rosa, severity CRITICAL; 1,200 people are affected."
    updates = [{"field": field, "source_text": source_text} for field in
               ("location", "type", "severity", "reported_affected_people")]
    context = {"incident": {"summary": "Flooding in Mumbai", "reported_affected_people": 23000},
               "messages": ["Send 25 rescue teams"]}
    output = intake_json(location_query="Santa Rosa", type="fire", severity="CRITICAL",
                         reported_affected_people=1200, updates=updates)
    with patch("app.response_assistant.call_llm", return_value=output) as model:
        result = parse_incident_intake(AssistantIntakeRequest(message=message, country="US", context=context))
    assert result.updates == []
    assert model.call_count == 1


def test_intake_preserves_exact_quoted_corrections_for_all_mutable_facts():
    message = "Correction: this is a wildfire in Santa Rosa, severity CRITICAL; 1,200 people are affected."
    updates = [
        {"field": "location", "source_text": "in Santa Rosa"},
        {"field": "type", "source_text": "this is a wildfire"},
        {"field": "severity", "source_text": "severity CRITICAL"},
        {"field": "reported_affected_people", "source_text": "1,200 people are affected"},
    ]
    output = intake_json(location_query="Santa Rosa", type="fire", severity="CRITICAL",
                         reported_affected_people=1200, updates=updates)
    context = {"incident": {"location_name": "Mumbai", "type": "flood", "severity": "HIGH",
                            "reported_affected_people": 23000}}
    with patch("app.response_assistant.call_llm", return_value=output) as model:
        result = parse_incident_intake(AssistantIntakeRequest(message=message, country="US", context=context))
    assert [update.model_dump() for update in result.updates] == updates
    assert result.location_query == "Santa Rosa"
    assert result.type == "fire" and result.severity == "CRITICAL"
    assert result.reported_affected_people == 1200
    assert model.call_count == 1


def test_intake_rejects_empty_update_provenance_after_schema_retry():
    output = intake_json(updates=[{"field": "location", "source_text": ""}])
    with patch("app.response_assistant.call_llm", return_value=output) as model:
        with pytest.raises(HTTPException) as error:
            parse_incident_intake(AssistantIntakeRequest(message="Flooding in Mumbai", country="IN"))
    assert error.value.status_code == 502
    assert model.call_count == 2


def test_intake_retries_schema_failure_once_and_does_not_echo_output():
    with patch("app.response_assistant.call_llm", return_value="PRIVATE malformed output") as model:
        response = TestClient(app).post("/assistant/intake", json={"message": "flood"})
    assert response.status_code == 502 and model.call_count == 2
    assert "PRIVATE" not in response.text


def test_intake_missing_model_is_clear_error_without_fabricated_fallback():
    with patch("app.response_assistant.call_llm", side_effect=HTTPException(status_code=501, detail="LLM not configured")):
        response = TestClient(app).post("/assistant/intake", json={"message": "flood in Mumbai"})
    assert response.status_code == 501


def test_internal_api_auth_rejects_missing_and_wrong_tokens():
    assert TestClient(app, headers={}).post("/assistant/intake", json={"message": "flood"}).status_code == 401
    assert TestClient(app, headers={"X-GeoReasoner-Service-Token": "incorrect"}).post("/assistant/intake", json={"message": "flood"}).status_code == 401
    with patch("app.response_assistant.call_llm", return_value=intake_json()):
        assert TestClient(app).post("/assistant/intake", json={"message": "flood in Mumbai"}).status_code == 200


def test_internal_api_auth_derives_same_hmac_as_backend(monkeypatch):
    monkeypatch.delenv("ML_SERVICE_TOKEN")
    monkeypatch.setenv("JWT_SECRET", "synthetic-backend-shared-secret")
    token = hmac.new(b"synthetic-backend-shared-secret", b"georeasoner-ml-service-v1", hashlib.sha256).hexdigest()
    with patch("app.response_assistant.call_llm", return_value=intake_json()):
        response = TestClient(app, headers={"X-GeoReasoner-Service-Token": token}).post("/assistant/intake", json={"message": "flood in Mumbai"})
    assert response.status_code == 200


def test_internal_api_auth_requires_configuration(monkeypatch):
    monkeypatch.delenv("ML_SERVICE_TOKEN")
    monkeypatch.delenv("JWT_SECRET", raising=False)
    assert TestClient(app, headers={}).post("/geocode", json={"query": "Mumbai"}).status_code == 503


def test_reason_rejects_invented_citation():
    output = reason_json(recommended_actions=[{"priority": 1, "action": "Go", "rationale": "source", "evidence_ids": ["fabricated"]}])
    with patch("app.response_assistant.call_llm", return_value=output) as model:
        with pytest.raises(HTTPException) as error:
            reason_about_incident(AssistantReasonRequest(message="Respond", evidence={"records": [{"id": "incident", "data": {}}]}))
    assert error.value.status_code == 502 and model.call_count == 2


def test_reason_withholds_unsupported_resource_quantity():
    output = reason_json(resource_requirements=[{"capability": "water_rescue", "quantity": 25, "unit": "teams", "basis": "Reported flood", "evidence_ids": ["incident"]}])
    with patch("app.response_assistant.call_llm", return_value=output):
        result = reason_about_incident(AssistantReasonRequest(message="Respond", evidence={"records": [{"id": "incident", "data": {"population": 2500}}]}))
    assert result.resource_requirements[0].quantity is None
    assert any("withheld" in caveat for caveat in result.caveats)


def test_reason_preserves_documented_requirement_quantity():
    requirement = {"capability": "water_rescue", "quantity": 2, "unit": "teams", "basis": "Command request", "evidence_ids": ["incident"]}
    with patch("app.response_assistant.call_llm", return_value=reason_json(resource_requirements=[requirement])):
        result = reason_about_incident(AssistantReasonRequest(message="Respond", evidence={"records": [{"id": "incident", "data": {"requirements": [requirement]}}]}))
    assert result.resource_requirements[0].quantity == 2


def test_geocoder_country_filter_and_invalid_coordinates():
    def feature(country, coords):
        return {"geometry": {"type": "Point", "coordinates": coords}, "properties": {"countrycode": country, "name": "Springfield"}}
    data = {"features": [feature("US", [-89.65, 39.78]), feature("IN", [72.8, 19.0]), feature("US", [-200, 39])]}
    with patch("app.data_providers._request", return_value=(data, "2026-12-10T00:00:00Z")) as request:
        result = geocode_location(GeocodeRequest(query="Springfield", country="US"))
    assert len(result["candidates"]) == 1
    assert result["candidates"][0]["country"] == "US"
    assert request.call_args.kwargs["params"]["countrycode"] == "US"


def test_geocoder_failure_is_not_a_no_match():
    with patch("app.data_providers._request", side_effect=httpx.ConnectError("offline")):
        with pytest.raises(HTTPException) as error:
            geocode_location(GeocodeRequest(query="Mumbai", country="IN"))
    assert error.value.status_code == 503


def test_context_preserves_partial_provider_failure():
    def request(method, url, **kwargs):
        if "weather.gov" in url:
            raise httpx.ConnectError("offline")
        return {"features": []}, "2026-12-10T00:00:00Z"
    with patch("app.data_providers._request", side_effect=request):
        result = fetch_context_data(ContextDataRequest(latitude=38.44, longitude=-122.72, country="US", hazard_type="flood"))
    assert result["alerts"]["status"] == "unavailable"
    assert result["imagery"]["status"] == "available"
    assert result["imagery"]["items"] == []


def test_cap_polygon_excludes_unrelated_area_and_preserves_unknown_area():
    xml = '<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>a</identifier><status>Actual</status><info><language>en-IN</language><event>Flood</event><area><polygon>18,70 18,71 19,71 19,70 18,70</polygon></area></info></alert>'
    payload = ContextDataRequest(latitude=20, longitude=73, country="IN")
    assert _parse_cap(xml, "https://sachet.ndma.gov.in/cap", payload) == []
    xml = xml.replace('<polygon>18,70 18,71 19,71 19,70 18,70</polygon>', '<areaDesc>District</areaDesc>')
    assert _parse_cap(xml, "https://sachet.ndma.gov.in/cap", payload)[0]["spatial_match"] == "unknown"


def test_provider_etag_cached_body_used_on_304():
    _CACHE.clear()
    first = MagicMock(status_code=200, content=b"<xml/>", text="<xml/>", headers={"ETag": '"version1"'})
    second = MagicMock(status_code=304)
    client = MagicMock()
    client.request.side_effect = [first, second]
    with patch("app.data_providers.httpx.Client") as factory:
        factory.return_value.__enter__.return_value = client
        assert _request("GET", "https://example.test/feed", xml=True, ttl=0)[0] == "<xml/>"
        assert _request("GET", "https://example.test/feed", xml=True, ttl=0)[0] == "<xml/>"
    assert factory.call_args.kwargs["headers"]["If-None-Match"] == '"version1"'


def test_population_feature_union_does_not_drop_or_double_count_features():
    collection = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": mapping(box(72, 19, 73, 20))},
        {"type": "Feature", "geometry": mapping(box(72.5, 19, 73.5, 20))},
    ]}
    assert shape(_extract_geometry(collection)).area == pytest.approx(1.5)


@pytest.mark.parametrize("response", [{}, {"total_population": None}, {"total_population": -1}, {"total_population": float("nan")}])
def test_population_missing_or_invalid_total_never_becomes_zero(response):
    client = MagicMock()
    client.post.return_value.json.return_value = response
    with patch("app.population.httpx.Client") as factory:
        factory.return_value.__enter__.return_value = client
        with pytest.raises(HTTPException) as error:
            estimate_population_worldpop(latitude=19.07, longitude=72.87)
    assert error.value.status_code == 503


def test_population_real_zero_and_unknown_dataset_metadata_are_preserved():
    client = MagicMock()
    client.post.return_value.json.return_value = {"total_population": 0}
    with patch("app.population.httpx.Client") as factory:
        factory.return_value.__enter__.return_value = client
        result = estimate_population_worldpop(latitude=19.07, longitude=72.87)
    assert result["estimated_population"] == 0
    assert result["data_year"] is None and result["area_km2"] is None


def test_protocol_jurisdiction_is_per_request(monkeypatch, tmp_path):
    monkeypatch.setenv("PROTOCOL_JURISDICTION", "US")
    assert retrieve_protocol_excerpts("flood", "major-damage", "flooded roads", jurisdiction="US")
    with pytest.raises(HTTPException) as error:
        retrieve_protocol_excerpts("flood", "major-damage", "flooded roads", jurisdiction="IN", db_dir=tmp_path / "missing")
    assert error.value.status_code == 501
    assert retrieve_protocol_excerpts("flood", "major-damage", "flooded roads", jurisdiction="US")


def graph():
    result = nx.MultiDiGraph()
    for node, lon in ((1, 72.870), (2, 72.872), (3, 72.874)):
        result.add_node(node, x=lon, y=19.07)
    for a, b in ((1, 2), (2, 1), (2, 3), (3, 2)):
        result.add_edge(a, b, length=200)
    return result


def test_disconnected_road_graph_does_not_claim_confirmed_blockage():
    roads = graph()
    roads.remove_edges_from(list(roads.edges(keys=True)))
    result = compute_safe_route((19.07, 72.870), (19.07, 72.874), raw_graph=roads)
    assert not result["reachable"]
    assert result["certainty"] == "unknown" and result["road_status"] == "No Route Found"
    assert "confirmed road blockages" not in result["message"]


def test_image_model_confidence_does_not_confirm_road_closure():
    damage = {"type": "FeatureCollection", "features": [{"type": "Feature",
        "geometry": mapping(box(72.871, 19.069, 72.873, 19.071)),
        "properties": {"damage_class": "destroyed", "certainty": "confirmed", "verification_status": "unverified", "assessment_source": "image_model"}}]}
    result = compute_safe_route((19.07, 72.870), (19.07, 72.874), raw_graph=graph(), damage_geojson=damage)
    assert result["reachable"] is True
    assert result["blocked_edges_avoided"] == 0
    assert result["certainty"] == "unknown"


def test_route_orients_reversed_osm_edge_geometry():
    roads = graph()
    roads[1][2][0]["geometry"] = LineString([(72.872, 19.07), (72.870, 19.07)])
    result = compute_safe_route((19.07, 72.870), (19.07, 72.874), raw_graph=roads)
    assert result["coordinates"] == [[19.07, 72.87], [19.07, 72.872], [19.07, 72.874]]


@pytest.mark.parametrize("capacity", [1, 3])
def test_allocation_rejects_incompatible_capability(capacity):
    result = solve_allocation(
        [{"id": "unit", "latitude": 19.07, "longitude": 72.87, "capacity": capacity, "capabilities": ["fire_response"]}],
        [{"id": "incident", "latitude": 19.07, "longitude": 72.874, "demand": 1, "required_capabilities": ["medical_transport"]}],
        raw_graph=graph(),
    )
    assert result["assignments"] == [] and len(result["unassigned_incidents"]) == 1


def test_multistop_route_geometry_starts_at_previous_stop():
    result = solve_allocation(
        [{"id": "unit", "latitude": 19.07, "longitude": 72.87, "capacity": 3}],
        [{"id": "near", "latitude": 19.07, "longitude": 72.872, "demand": 1},
         {"id": "far", "latitude": 19.07, "longitude": 72.874, "demand": 1}], raw_graph=graph(),
    )
    first, second = sorted(result["assignments"], key=lambda item: item["stop_order"])
    assert second["route_coordinates"][0] == [first["incident_lat"], first["incident_lon"]]
    assert second["route_start_lon"] == first["incident_lon"]
    assert second["route_distance_km"] == pytest.approx(.2)
