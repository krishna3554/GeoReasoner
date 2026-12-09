"""FastAPI entrypoint for GeoReasoner Stage-1 ML, Rule Rescue Plans, Routing, and Allocation."""

from collections import Counter
from contextlib import asynccontextmanager
import io
import json
from pathlib import Path
from typing import Any, Dict, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile

_ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(_ROOT_DIR / ".env", override=False)
load_dotenv(_ROOT_DIR.parent / "backend" / ".env", override=False)
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image

from app.allocate import solve_allocation
from app.certainty import aggregate_confidence_and_certainty, weakest_certainty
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
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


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


@app.post("/classify-pair")
async def classify_pair(
    pre_image: UploadFile = File(...),
    post_image: UploadFile = File(...),
    hazard_type: str = Form(default="unknown"),
):
    """Classify an image pair without inventing a geographic footprint or building count."""
    try:
        pre = Image.open(io.BytesIO(await pre_image.read())).convert("RGB")
        post = Image.open(io.BytesIO(await post_image.read())).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid pre/post image file") from exc
    if pre.size != post.size:
        raise HTTPException(status_code=400, detail="Pre/post images must have matching dimensions and be spatially aligned.")
    prediction = get_model_runner().predict_pair(pre, post)
    plan = get_rescue_plan(prediction["damage_class"], hazard_type, prediction["confidence"])
    return {
        "type": "FeatureCollection", "features": [], **prediction, "rescue_plan": plan,
        "summary": {
            "bounds": {}, "georeferenced": False, "geometry_source": "image_pair",
            "total_features": 0, "image_pairs_assessed": 1,
            "dominant_damage_class": prediction["damage_class"],
            "counts_by_damage_class": {}, "counts_by_certainty": {},
            "image_pair_prediction": prediction,
            "warning": "Whole-image classification only, not building-level localization. No image bounds supplied; this assessment cannot be drawn on a map or used as road damage evidence."
        }
    }


@app.post("/damage-analysis")
async def damage_analysis(
    pre_image: UploadFile = File(...),
    post_image: UploadFile = File(...),
    bbox: Optional[str] = Form(default=None),
    min_lat: Optional[float] = Form(default=None),
    min_lon: Optional[float] = Form(default=None),
    max_lat: Optional[float] = Form(default=None),
    max_lon: Optional[float] = Form(default=None),
    hazard_type: str = Form(default="unknown"),
    padding_px: int = Form(default=12),
    cell_size_m: float = Form(default=50.0),
    min_footprints: int = Form(default=5),
):
    bounds = _parse_bounds(bbox, min_lat, min_lon, max_lat, max_lon)

    try:
        pre_bytes = await pre_image.read()
        post_bytes = await post_image.read()
        pre_pil = Image.open(io.BytesIO(pre_bytes)).convert("RGB")
        post_pil = Image.open(io.BytesIO(post_bytes)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid pre/post image file: {exc}") from exc

    if pre_pil.size != post_pil.size:
        raise HTTPException(status_code=400, detail="Pre/post images must have matching dimensions and be spatially aligned. Resample and register images before uploading.")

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
                    "class_probabilities": pred["class_probabilities"],
                },
            }
        )

    avg_confidence, agg_certainty = aggregate_confidence_and_certainty(confidences)
    # If grid fallback was triggered due to missing OSM footprints, cap top-level certainty at likely
    # unless per-cell confidence is high? Wait: keep confidence-based rule consistent, or record metadata.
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

    return {
        "type": "FeatureCollection",
        "features": features,
        "confidence": avg_confidence,
        "certainty": agg_certainty,
        "summary": {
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
            "bounds": {
                "min_lon": bounds[0],
                "min_lat": bounds[1],
                "max_lon": bounds[2],
                "max_lat": bounds[3],
            },
            **geo_meta,
        },
        "rescue_plan": rescue_plan,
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
