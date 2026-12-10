"""FastAPI entrypoint for GeoReasoner Stage-1 ML, Rule Rescue Plans, Routing, and Allocation."""

from collections import Counter
from contextlib import asynccontextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Request
from fastapi.responses import JSONResponse

_ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(_ROOT_DIR / ".env", override=False)
load_dotenv(_ROOT_DIR.parent / "backend" / ".env", override=False)
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from app.imagery import load_image_pair, prepare_image_pair

from app.allocate import solve_allocation
from app.certainty import aggregate_confidence_and_certainty, weakest_certainty
from app.live_resources import fetch_live_osm_resources
from app.data_providers import fetch_context_data, geocode_location
from app.response_assistant import parse_incident_intake, reason_about_incident
from app.population import estimate_population_worldpop
from app.geo_utils import (
    Bounds,
    crop_for_geometry,
    fetch_aoi_features,
    geometry_to_geojson,
    validate_bounds,
)
from app.model import DamageModelRunner
from app.protocol_rag import check_protocol_compliance
from app.rescue_plan import get_rescue_plan, load_rescue_plan_table
from app.routing import compute_safe_route
from app.schemas import (
    AllocateRequest,
    AssistantIntakeRequest,
    AssistantIntakeResponse,
    AssistantReasonRequest,
    AssistantReasonResponse,
    ContextDataRequest,
    GeocodeRequest,
    LiveResourcesRequest,
    PopulationEstimateRequest,
    ProtocolCheckRequest,
    ProtocolCheckResponse,
    RescuePlanRequest,
    RouteBBoxDict,
    RouteRequest,
    SituationReportRequest,
    SituationReportResponse,
)
from app.situation_report import generate_situation_report

_STATE: Dict[str, Any] = {
    "model_runner": None,
    "rescue_plans": None,
}


def get_model_runner() -> DamageModelRunner:
    if _STATE["model_runner"] is None:
        _STATE["model_runner"] = DamageModelRunner()
    return _STATE["model_runner"]


def get_plans_table() -> Dict[str, Any]:
    if _STATE["rescue_plans"] is None:
        _STATE["rescue_plans"] = load_rescue_plan_table()
    return _STATE["rescue_plans"]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_model_runner()
    get_plans_table()
    yield


app = FastAPI(
    title="GeoReasoner ML & Geospatial Service",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.getenv("ML_CORS_ORIGINS", "").split(",") if origin.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-GeoReasoner-Service-Token"],
)


def _internal_service_token():
    explicit = os.getenv("ML_SERVICE_TOKEN", "").strip()
    if explicit:
        return explicit
    shared_secret = os.getenv("JWT_SECRET", "")
    if shared_secret:
        return hmac.new(shared_secret.encode(), b"georeasoner-ml-service-v1", hashlib.sha256).hexdigest()
    return None


@app.middleware("http")
async def require_internal_service_token(request: Request, call_next):
    if request.method == "GET" and request.url.path == "/health":
        return await call_next(request)
    expected = _internal_service_token()
    if not expected:
        return JSONResponse(status_code=503, content={"detail": "Internal ML service authentication is not configured. Configure ML_SERVICE_TOKEN or the shared backend JWT_SECRET."})
    supplied = request.headers.get("X-GeoReasoner-Service-Token", "")
    if not hmac.compare_digest(supplied.encode(), expected.encode()):
        return JSONResponse(status_code=401, content={"detail": "Internal ML service authentication required."})
    return await call_next(request)


def _parse_bounds(
    bbox: Optional[str],
    min_lat: Optional[float],
    min_lon: Optional[float],
    max_lat: Optional[float],
    max_lon: Optional[float],
) -> Bounds:
    if bbox:
        try:
            parsed = json.loads(bbox)
            if isinstance(parsed, dict):
                return validate_bounds(
                    float(parsed["min_lon"]),
                    float(parsed["min_lat"]),
                    float(parsed["max_lon"]),
                    float(parsed["max_lat"]),
                )
            if isinstance(parsed, (list, tuple)) and len(parsed) == 4:
                return validate_bounds(
                    float(parsed[0]),
                    float(parsed[1]),
                    float(parsed[2]),
                    float(parsed[3]),
                )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid bbox parameter: {exc}") from exc

    if None in (min_lat, min_lon, max_lat, max_lon):
        raise HTTPException(
            status_code=400,
            detail="Provide either bbox JSON or min_lat, min_lon, max_lat, max_lon",
        )
    try:
        return validate_bounds(float(min_lon), float(min_lat), float(max_lon), float(max_lat))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/health")
def health():
    runner = get_model_runner()
    return {
        "status": "ok",
        "model_loaded": runner.model is not None,
        "model_metadata": runner.metadata,
        "certainty": "confirmed",
    }


def _classify_image_pair(pair, hazard_type):
    prediction = get_model_runner().predict_pair(pair.pre, pair.post)
    plan = get_rescue_plan(prediction["damage_class"], hazard_type, prediction["confidence"])
    return {
        "type": "FeatureCollection", "features": [], **prediction, "rescue_plan": plan,
        "summary": {
            **pair.metadata, "bounds": {}, "georeferenced": False, "geometry_source": "image_pair",
            "total_features": 0, "image_pairs_assessed": 1,
            "dominant_damage_class": prediction["damage_class"],
            "counts_by_damage_class": {}, "counts_by_certainty": {},
            "image_pair_prediction": prediction,
            "warning": "Whole-image classification only. No localized damage footprint or building count is available."
        }, **pair.previews,
    }


@app.post("/classify-pair")
async def classify_pair(
    pre_image: UploadFile = File(...), post_image: UploadFile = File(...),
    hazard_type: str = Form(default="unknown"),
):
    pair = await run_in_threadpool(load_image_pair, await pre_image.read(), await post_image.read())
    return await run_in_threadpool(_classify_image_pair, pair, hazard_type)


@app.post("/assess-pair")
@app.post("/damage-analysis")
async def damage_analysis(
    request: Request,
    pre_image: UploadFile = File(...), post_image: UploadFile = File(...),
    bbox: Optional[str] = Form(default=None),
    pre_metadata: Optional[UploadFile] = File(default=None), post_metadata: Optional[UploadFile] = File(default=None),
    min_lat: Optional[float] = Form(default=None), min_lon: Optional[float] = Form(default=None),
    max_lat: Optional[float] = Form(default=None), max_lon: Optional[float] = Form(default=None),
    hazard_type: str = Form(default="unknown"),
    padding_px: int = Form(default=12, ge=0, le=128),
    cell_size_m: float = Form(default=50.0, ge=10, le=1000),
    min_footprints: int = Form(default=5, ge=1, le=200),
):
    supplied = [min_lat, min_lon, max_lat, max_lon]
    bounds = _parse_bounds(bbox, *supplied) if bbox or any(v is not None for v in supplied) else None
    try:
        metadata = [json.loads(await file.read()) if file else None for file in (pre_metadata, post_metadata)]
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail="xBD metadata files must contain valid JSON.") from exc
    pair = await run_in_threadpool(prepare_image_pair, await pre_image.read(), await post_image.read(), bounds,
                                   *metadata, pre_image.filename, post_image.filename)
    if pair.bounds is None:
        if request.url.path == "/damage-analysis":
            raise HTTPException(status_code=400, detail="Supply full-image WGS84 bounds or a georeferenced RGB GeoTIFF pair.")
        return await run_in_threadpool(_classify_image_pair, pair, hazard_type)
    return await run_in_threadpool(_analyze_georeferenced_pair, pair, hazard_type, padding_px, cell_size_m, min_footprints)


def _analyze_georeferenced_pair(pair, hazard_type, padding_px, cell_size_m, min_footprints):
    bounds, pre_pil, post_pil = pair.bounds, pair.pre, pair.post
    runner = get_model_runner()
    aoi_items, geo_meta = fetch_aoi_features(
        bounds,
        min_footprints=max(1, min_footprints),
        cell_size_m=max(10.0, cell_size_m),
    )

    features = []
    damage_counts: Counter = Counter()
    certainty_counts: Counter = Counter()
    confidences = []

    for item in aoi_items:
        geom = item["geometry"]
        pre_crop = crop_for_geometry(pre_pil, geom, bounds, padding_px=padding_px)
        post_crop = crop_for_geometry(post_pil, geom, bounds, padding_px=padding_px)
        pred = runner.predict_pair(pre_crop, post_crop)

        damage_counts[pred["damage_class"]] += 1
        certainty_counts[pred["certainty"]] += 1
        confidences.append(pred["confidence"])

        features.append(
            {
                "type": "Feature",
                "id": item["feature_id"],
                "geometry": geometry_to_geojson(geom),
                "properties": {
                    "feature_id": item["feature_id"],
                    "geometry_source": item["geometry_source"],
                    "osm_id": item["osm_id"],
                    "name": item["name"],
                    "building_type": item["building_type"],
                    "damage_class": pred["damage_class"],
                    "confidence": pred["confidence"],
                    "certainty": pred["certainty"],
                    "confidence_tier": pred.get("confidence_tier"),
                    "verification_status": "unverified",
                    "assessment_source": "image_model",
                    "class_probabilities": pred["class_probabilities"],
                },
            }
        )

    avg_confidence, agg_certainty = aggregate_confidence_and_certainty(confidences)
    severity_rank = {"destroyed": 4, "major-damage": 3, "minor-damage": 2, "no-damage": 1}
    if damage_counts:
        # Dominant severe damage class present, weighted by severity and count
        dominant_damage = max(
            damage_counts.keys(),
            key=lambda k: (severity_rank.get(k, 0), damage_counts[k]),
        )
    else:
        dominant_damage = "no-damage"

    rescue_plan = get_rescue_plan(
        damage_class=dominant_damage,
        hazard_type=hazard_type,
        confidence=avg_confidence,
        plans_table=get_plans_table(),
    )

    population_estimate = None
    population_error = None
    try:
        population_estimate = estimate_population_worldpop(bounds=bounds)
    except Exception as exc:
        population_error = getattr(exc, "detail", str(exc))

    return {
        "type": "FeatureCollection",
        "features": features,
        "confidence": avg_confidence,
        "certainty": agg_certainty,
        "verification_status": "unverified",
        "assessment_source": "image_model",
        "summary": {
            **pair.metadata,
            "total_features": len(features),
            "counts_by_damage_class": {
                cls: damage_counts.get(cls, 0) for cls in runner.class_names
            },
            "counts_by_certainty": {
                tier: certainty_counts.get(tier, 0)
                for tier in ("confirmed", "likely", "unknown")
            },
            "dominant_damage_class": dominant_damage,
            "average_confidence": avg_confidence,
            "population_estimate": population_estimate,
            "population_error": population_error,
            "bounds": {
                "min_lon": bounds[0],
                "min_lat": bounds[1],
                "max_lon": bounds[2],
                "max_lat": bounds[3],
            },
            **geo_meta,
        },
        "rescue_plan": rescue_plan,
        **pair.previews,
    }


@app.post("/rescue-plan")
def rescue_plan_endpoint(payload: RescuePlanRequest):
    try:
        return get_rescue_plan(
            damage_class=payload.damage_class,
            hazard_type=payload.hazard_type,
            confidence=payload.confidence,
            certainty=payload.certainty,
            plans_table=get_plans_table(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/route")
def route_endpoint(payload: RouteRequest):
    bbox_tuple: Optional[Bounds] = None
    if payload.bbox is not None:
        if isinstance(payload.bbox, RouteBBoxDict):
            bbox_tuple = validate_bounds(
                payload.bbox.min_lon,
                payload.bbox.min_lat,
                payload.bbox.max_lon,
                payload.bbox.max_lat,
            )
        elif isinstance(payload.bbox, list) and len(payload.bbox) == 4:
            bbox_tuple = validate_bounds(
                payload.bbox[0],
                payload.bbox[1],
                payload.bbox[2],
                payload.bbox[3],
            )
        else:
            raise HTTPException(status_code=400, detail="Invalid bbox format")

    start = (float(payload.start[0]), float(payload.start[1]))
    end = (float(payload.end[0]), float(payload.end[1]))

    return compute_safe_route(
        start=start,
        end=end,
        bbox=bbox_tuple,
        damage_geojson=payload.damage_geojson,
        algorithm=payload.algorithm,
        fallback_on_osm_error=False,
    )


@app.post("/allocate")
def allocate_endpoint(payload: AllocateRequest):
    units = [u.model_dump() for u in payload.units]
    incidents = [i.model_dump() for i in payload.incidents]
    return solve_allocation(
        units=units,
        incidents=incidents,
        damage_geojson=payload.damage_geojson,
    )


@app.post("/situation-report", response_model=SituationReportResponse)
def situation_report_endpoint(payload: SituationReportRequest):
    return generate_situation_report(payload)


@app.post("/protocol-check", response_model=ProtocolCheckResponse)
def protocol_check_endpoint(payload: ProtocolCheckRequest):
    return check_protocol_compliance(payload)


@app.post("/assistant/intake", response_model=AssistantIntakeResponse)
def assistant_intake_endpoint(payload: AssistantIntakeRequest):
    return parse_incident_intake(payload)


@app.post("/assistant/reason", response_model=AssistantReasonResponse)
def assistant_reason_endpoint(payload: AssistantReasonRequest):
    return reason_about_incident(payload)


@app.post("/geocode")
def geocode_endpoint(payload: GeocodeRequest):
    return geocode_location(payload)


@app.post("/context-data")
def context_data_endpoint(payload: ContextDataRequest):
    return fetch_context_data(payload)


@app.post("/live-resources")
def live_resources_endpoint(payload: LiveResourcesRequest):
    return fetch_live_osm_resources(
        latitude=payload.latitude,
        longitude=payload.longitude,
        incident_type=payload.incident_type,
        radius_m=payload.radius_m,
        limit=payload.limit,
    )


@app.post("/population-estimate")
def population_estimate_endpoint(payload: PopulationEstimateRequest):
    bounds_tuple: Optional[Bounds] = None
    if payload.bbox is not None:
        if isinstance(payload.bbox, RouteBBoxDict):
            bounds_tuple = validate_bounds(
                payload.bbox.min_lon,
                payload.bbox.min_lat,
                payload.bbox.max_lon,
                payload.bbox.max_lat,
            )
        elif isinstance(payload.bbox, list) and len(payload.bbox) == 4:
            bounds_tuple = validate_bounds(
                payload.bbox[0],
                payload.bbox[1],
                payload.bbox[2],
                payload.bbox[3],
            )
        else:
            raise HTTPException(status_code=400, detail="Invalid bbox format")
    try:
        return estimate_population_worldpop(
            geojson=payload.geojson,
            bounds=bounds_tuple,
            latitude=payload.latitude,
            longitude=payload.longitude,
            radius_m=payload.radius_m,
            year=payload.year,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
