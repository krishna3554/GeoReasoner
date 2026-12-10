"""WorldPop v3 REST API integration for 100 m gridded residential population estimates."""

import logging
import math
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException
import httpx
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

logger = logging.getLogger(__name__)

DEFAULT_WORLDPOP_URL = "https://api.worldpop.org/v3/population"


def _circle_polygon(latitude: float, longitude: float, radius_m: float, steps: int = 24) -> Dict[str, Any]:
    """Build a closed WGS84 GeoJSON Polygon ([lon, lat]) approximating a circle around (lat, lon)."""
    r_m = max(100.0, min(25000.0, float(radius_m)))
    lat_rad = math.radians(float(latitude))
    d_lat = r_m / 111320.0
    d_lon = r_m / max(111320.0 * math.cos(lat_rad), 1e-3)

    ring: List[List[float]] = []
    for i in range(steps):
        theta = (2.0 * math.pi * i) / steps
        lon_pt = round(float(longitude) + d_lon * math.cos(theta), 6)
        lat_pt = round(float(latitude) + d_lat * math.sin(theta), 6)
        ring.append([lon_pt, lat_pt])
    ring.append(ring[0])

    return {"type": "Polygon", "coordinates": [ring]}


def _bbox_polygon(min_lon: float, min_lat: float, max_lon: float, max_lat: float) -> Dict[str, Any]:
    return {
        "type": "Polygon",
        "coordinates": [
            [
                [float(min_lon), float(min_lat)],
                [float(max_lon), float(min_lat)],
                [float(max_lon), float(max_lat)],
                [float(min_lon), float(max_lat)],
                [float(min_lon), float(min_lat)],
            ]
        ],
    }


def _extract_geometry(geojson: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(geojson, dict):
        raise ValueError("geojson must be a GeoJSON object")
    gtype = geojson.get("type")
    if gtype == "Feature" and geojson.get("geometry"):
        return _extract_geometry(geojson["geometry"])
    if gtype == "FeatureCollection":
        features = geojson.get("features") or []
        if not features:
            raise ValueError("FeatureCollection contains no geometry")
        geometries = [shape(_extract_geometry(feature)) for feature in features]
        # A union prevents overlapping assessed footprints from counting residents twice.
        return dict(mapping(unary_union(geometries)))
    if gtype in ("Polygon", "MultiPolygon") and geojson.get("coordinates"):
        try:
            geom = shape(geojson)
            if geom.is_empty or not geom.is_valid or geom.area <= 0:
                raise ValueError("Population boundary must be a valid, non-empty polygon")
            min_lon, min_lat, max_lon, max_lat = geom.bounds
            if not all(math.isfinite(v) for v in geom.bounds) or not (-180 <= min_lon < max_lon <= 180 and -90 <= min_lat < max_lat <= 90):
                raise ValueError("Population boundary coordinates are outside WGS84 bounds")
            return dict(mapping(geom))
        except (TypeError, KeyError, IndexError) as exc:
            raise ValueError("Invalid population boundary coordinates") from exc
    raise ValueError("Unsupported GeoJSON geometry; expected Polygon, MultiPolygon, Feature, or FeatureCollection")


def estimate_population_worldpop(
    *,
    geojson: Optional[Dict[str, Any]] = None,
    bounds: Optional[tuple[float, float, float, float]] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    radius_m: float = 500.0,
    year: Optional[int] = None,
) -> Dict[str, Any]:
    """Query WorldPop v3 API to estimate residential population within a boundary (never real-time mobility)."""
    if geojson is not None:
        polygon = _extract_geometry(geojson)
        geometry_kind = "custom_geojson"
    elif bounds is not None:
        polygon = _bbox_polygon(bounds[0], bounds[1], bounds[2], bounds[3])
        geometry_kind = "aoi_bbox"
    elif latitude is not None and longitude is not None:
        polygon = _circle_polygon(float(latitude), float(longitude), radius_m=radius_m)
        geometry_kind = f"radius_{int(max(100, min(25000, radius_m)))}m"
    else:
        raise ValueError("Provide geojson, bounds, or (latitude, longitude) to estimate population")

    polygon = _extract_geometry(polygon)
    requested_year = int(year if year is not None else datetime.now(timezone.utc).year)
    if requested_year < 2015 or requested_year > 2100:
        raise ValueError("Population dataset year is outside the supported request range")
    api_url = os.getenv("WORLDPOP_API_URL", DEFAULT_WORLDPOP_URL).strip() or DEFAULT_WORLDPOP_URL

    try:
        with httpx.Client(timeout=12.0, headers={"User-Agent": "GeoReasoner/1.0"}) as client:
            resp = client.post(api_url, json={"geojson": polygon, "year": requested_year})
            resp.raise_for_status()
            data = resp.json()
    except Exception as exc:
        logger.warning("WorldPop population lookup failed (%s): %s", api_url, exc)
        raise HTTPException(
            status_code=503,
            detail=f"WorldPop population service unavailable: {exc}. Population remains unestimated rather than fabricated.",
        ) from exc

    raw_value = data.get("total_population") if isinstance(data, dict) else None
    if not isinstance(raw_value, (int, float)) or isinstance(raw_value, bool) or not math.isfinite(raw_value) or raw_value < 0:
        raise HTTPException(status_code=503, detail="WorldPop returned no valid population total. Population remains unestimated.")
    raw_total = float(raw_value)
    def optional_number(key, digits):
        value = data.get(key)
        return round(float(value), digits) if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0 else None
    data_year = data.get("data_year")
    if not isinstance(data_year, int) or isinstance(data_year, bool) or not 1900 <= data_year <= 2100:
        data_year = None
    return {
        "estimated_population": int(round(raw_total)),
        "raw_total_population": round(raw_total, 2),
        "area_km2": optional_number("area_km2", 4),
        "population_density_per_km2": optional_number("population_density", 2),
        "data_year": data_year,
        "requested_year": requested_year,
        "data_source": data.get("data_source") or "WorldPop API (dataset metadata not supplied)",
        "source_url": api_url,
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "estimation_type": "residential_baseline_estimate",
        "geometry_kind": geometry_kind,
        "processing_time_ms": data.get("processing_time_ms"),
        "task_id": data.get("task_id"),
        "geojson": polygon,
        "disclaimer": (
            "Modeled residential baseline within the supplied area, not confirmed affected people, casualties, or real-time occupancy. Dataset year is unknown unless returned by the provider."
        ),
    }
