"""Geospatial utilities for AOI footprints, grid fallback, and lat/lon-to-pixel cropping."""

import logging
import math
import os
from typing import Any, Dict, List, Tuple

from PIL import Image
import osmnx as ox
from shapely.geometry import Polygon, box, mapping

logger = logging.getLogger(__name__)

Bounds = Tuple[float, float, float, float]  # (min_lon, min_lat, max_lon, max_lat)
MAX_AOI_FOOTPRINTS = 200


def validate_bounds(min_lon: float, min_lat: float, max_lon: float, max_lat: float) -> Bounds:
    """Validate geographic bounding box coordinates."""
    if not (-180.0 <= min_lon < max_lon <= 180.0):
        raise ValueError("Invalid longitude bounds: require -180 <= min_lon < max_lon <= 180")
    if not (-90.0 <= min_lat < max_lat <= 90.0):
        raise ValueError("Invalid latitude bounds: require -90 <= min_lat < max_lat <= 90")
    return (float(min_lon), float(min_lat), float(max_lon), float(max_lat))


def generate_grid_cells(
    bounds: Bounds,
    cell_size_m: float = 50.0,
    max_cells: int = 256,
) -> Tuple[List[Dict[str, Any]], float]:
    """Tile the AOI into fixed metric grid cells when OSM footprints are sparse."""
    min_lon, min_lat, max_lon, max_lat = bounds
    mid_lat = (min_lat + max_lat) / 2.0

    meters_per_deg_lat = 111320.0
    meters_per_deg_lon = max(111320.0 * math.cos(math.radians(mid_lat)), 1e-3)

    width_m = (max_lon - min_lon) * meters_per_deg_lon
    height_m = (max_lat - min_lat) * meters_per_deg_lat

    actual_cell_m = max(10.0, float(cell_size_m))
    cols = max(1, math.ceil(width_m / actual_cell_m))
    rows = max(1, math.ceil(height_m / actual_cell_m))

    if cols * rows > max_cells:
        scale = math.sqrt((cols * rows) / max_cells)
        actual_cell_m = round(actual_cell_m * scale, 1)
        cols = max(1, math.ceil(width_m / actual_cell_m))
        rows = max(1, math.ceil(height_m / actual_cell_m))

    d_lon = (max_lon - min_lon) / cols
    d_lat = (max_lat - min_lat) / rows

    cells: List[Dict[str, Any]] = []
    idx = 0
    for r in range(rows):
        lat_bottom = min_lat + r * d_lat
        lat_top = min(max_lat, lat_bottom + d_lat)
        for c in range(cols):
            lon_left = min_lon + c * d_lon
            lon_right = min(max_lon, lon_left + d_lon)
            poly = box(lon_left, lat_bottom, lon_right, lat_top)
            idx += 1
            cells.append(
                {
                    "feature_id": f"CELL-{idx:04d}",
                    "geometry": poly,
                    "geometry_source": "grid_fallback",
                    "osm_id": None,
                    "name": f"Grid Cell {r + 1}-{c + 1}",
                    "building_type": "grid_cell",
                }
            )
    return cells, actual_cell_m


def fetch_aoi_features(
    bounds: Bounds,
    min_footprints: int = 5,
    cell_size_m: float = 50.0,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """
    Fetch OSM building footprints via OSMnx for the AOI.
    Falls back to a fixed grid when footprint count < min_footprints or OSM fails.
    """
    min_lon, min_lat, max_lon, max_lat = bounds
    aoi_box = box(min_lon, min_lat, max_lon, max_lat)

    footprints: List[Dict[str, Any]] = []
    osm_error: str | None = None

    endpoints = []
    custom_url = os.getenv("OVERPASS_URL")
    if custom_url:
        endpoints.append(custom_url)
    for ep in ("https://ovp.dresel.systems/api-as", "https://overpass-api.de/api"):
        if ep not in endpoints:
            endpoints.append(ep)

    prev_url = getattr(ox.settings, "overpass_url", "https://overpass-api.de/api")
    try:
        ox.settings.requests_timeout = 8
        ox.settings.timeout = 8
        ox.settings.overpass_rate_limit = False
        gdf = None
        for ep in endpoints:
            try:
                ox.settings.overpass_url = ep
                gdf = ox.features_from_bbox(bbox=bounds, tags={"building": True})
                osm_error = None
                break
            except Exception as exc:
                osm_error = str(exc)
                logger.warning("OSMnx building footprint fetch failed via %s for %s: %s", ep, bounds, exc)

        if gdf is not None and not gdf.empty:
            for idx, (osm_index, row) in enumerate(gdf.iterrows(), start=1):
                if len(footprints) >= MAX_AOI_FOOTPRINTS:
                    break
                geom = row.geometry
                if geom is None or geom.is_empty:
                    continue
                if geom.geom_type not in ("Polygon", "MultiPolygon"):
                    continue
                clipped = geom.intersection(aoi_box)
                if clipped.is_empty or clipped.geom_type not in ("Polygon", "MultiPolygon"):
                    continue

                osm_id = str(osm_index[1]) if isinstance(osm_index, tuple) and len(osm_index) > 1 else str(osm_index)
                b_name = row.get("name") if "name" in row and isinstance(row.get("name"), str) else None
                b_type = row.get("building") if "building" in row and isinstance(row.get("building"), str) else "yes"

                footprints.append(
                    {
                        "feature_id": f"BLD-{idx:04d}",
                        "geometry": clipped,
                        "geometry_source": "osm_building",
                        "osm_id": osm_id,
                        "name": b_name,
                        "building_type": b_type,
                    }
                )
    except Exception as exc:
        osm_error = str(exc)
        logger.warning("OSMnx building footprint fetch failed for %s: %s", bounds, exc)
    finally:
        ox.settings.overpass_url = prev_url

    if len(footprints) >= min_footprints:
        return footprints, {
            "geometry_source": "osm_building",
            "osm_footprint_count": len(footprints),
            "fallback_triggered": False,
            "osm_error": None,
            "grid_cell_size_m": None,
        }

    grid_cells, actual_cell_m = generate_grid_cells(bounds, cell_size_m=cell_size_m)
    return grid_cells, {
        "geometry_source": "grid_fallback",
        "osm_footprint_count": len(footprints),
        "fallback_triggered": True,
        "osm_error": osm_error,
        "grid_cell_size_m": actual_cell_m,
    }


def crop_for_geometry(
    image: Image.Image,
    geom: Any,
    bounds: Bounds,
    padding_px: int = 12,
    min_crop_px: int = 16,
) -> Image.Image:
    """Crop an image patch centered on the polygon footprint using AOI geo bounds."""
    width, height = image.size
    min_lon, min_lat, max_lon, max_lat = bounds
    lon_span = max_lon - min_lon
    lat_span = max_lat - min_lat

    g_min_lon, g_min_lat, g_max_lon, g_max_lat = geom.bounds

    x0 = (g_min_lon - min_lon) / lon_span * width
    x1 = (g_max_lon - min_lon) / lon_span * width
    y0 = (max_lat - g_max_lat) / lat_span * height
    y1 = (max_lat - g_min_lat) / lat_span * height

    cx = (x0 + x1) / 2.0
    cy = (y0 + y1) / 2.0
    box_w = max(x1 - x0 + 2 * padding_px, float(min_crop_px))
    box_h = max(y1 - y0 + 2 * padding_px, float(min_crop_px))

    left = max(0, int(math.floor(cx - box_w / 2.0)))
    top = max(0, int(math.floor(cy - box_h / 2.0)))
    right = min(width, int(math.ceil(cx + box_w / 2.0)))
    bottom = min(height, int(math.ceil(cy + box_h / 2.0)))

    if right <= left:
        right = min(width, left + min_crop_px)
        left = max(0, right - min_crop_px)
    if bottom <= top:
        bottom = min(height, top + min_crop_px)
        top = max(0, bottom - min_crop_px)

    return image.crop((left, top, right, bottom))


def geometry_to_geojson(geom: Any) -> Dict[str, Any]:
    """Convert Shapely Polygon/MultiPolygon to clean RFC 7946 GeoJSON geometry dict."""
    if isinstance(geom, Polygon):
        return mapping(geom)
    return mapping(geom)
