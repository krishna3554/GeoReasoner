"""Live emergency resource lookup via OpenStreetMap Overpass API matched to incident type."""

import logging
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException
import httpx

from app.routing import haversine_m
from app.overpass import endpoints_for_point

logger = logging.getLogger(__name__)

# Data-driven affinity table mapping normalized incident types to OSM facility types and GeoReasoner categories.
INCIDENT_RESOURCE_PROFILE: Dict[str, Dict[str, Any]] = {
    "flood": {
        "preferred_osm_types": ("water_rescue", "lifeguard", "shelter", "community_centre", "hospital", "fire_station", "ambulance_station", "police"),
        "preferred_categories": ("Rescue Teams", "Shelters", "Supplies", "Vehicles"),
        "label": "Flood",
    },
    "cyclone": {
        "preferred_osm_types": ("shelter", "community_centre", "hospital", "fire_station", "ambulance_station", "police"),
        "preferred_categories": ("Shelters", "Rescue Teams", "Supplies", "Vehicles"),
        "label": "Cyclone",
    },
    "fire": {
        "preferred_osm_types": ("fire_station", "ambulance_station", "hospital", "clinic", "police"),
        "preferred_categories": ("Vehicles", "Rescue Teams", "Supplies"),
        "label": "Fire",
    },
    "structural": {
        "preferred_osm_types": ("fire_station", "hospital", "ambulance_station", "police", "shelter", "community_centre"),
        "preferred_categories": ("Rescue Teams", "Vehicles", "Supplies", "Shelters"),
        "label": "Structural",
    },
    "earthquake": {
        "preferred_osm_types": ("hospital", "fire_station", "ambulance_station", "shelter", "community_centre", "police"),
        "preferred_categories": ("Rescue Teams", "Shelters", "Vehicles", "Supplies"),
        "label": "Earthquake",
    },
    "infrastructure": {
        "preferred_osm_types": ("fire_station", "police", "ambulance_station", "hospital", "community_centre"),
        "preferred_categories": ("Vehicles", "Rescue Teams", "Supplies"),
        "label": "Infrastructure",
    },
    "shelter": {
        "preferred_osm_types": ("shelter", "community_centre", "hospital", "police"),
        "preferred_categories": ("Shelters", "Supplies", "Rescue Teams"),
        "label": "Shelter",
    },
    "medical": {
        "preferred_osm_types": ("hospital", "ambulance_station", "clinic", "fire_station"),
        "preferred_categories": ("Supplies", "Vehicles", "Rescue Teams"),
        "label": "Medical",
    },
}

_OSM_TAG_METADATA: Dict[str, Tuple[str, str]] = {
    "water_rescue": ("Rescue Teams", "Water Rescue Station"),
    "lifeguard": ("Rescue Teams", "Lifeguard / Coastal Rescue"),
    "fire_station": ("Vehicles", "Fire & Heavy Rescue Station"),
    "ambulance_station": ("Vehicles", "Ambulance Dispatch Post"),
    "hospital": ("Supplies", "Hospital & Trauma Care"),
    "clinic": ("Supplies", "Medical Clinic"),
    "shelter": ("Shelters", "Emergency Relief Shelter"),
    "community_centre": ("Shelters", "Community Relief Center"),
    "police": ("Rescue Teams", "Police & Traffic Control Post"),
}


def _overpass_endpoints(latitude=None, longitude=None) -> List[str]:
    return endpoints_for_point(latitude, longitude)


def _normalize_incident_type(incident_type: Optional[str]) -> str:
    raw = (incident_type or "").strip().lower()
    if "flood" in raw:
        return "flood"
    if "cyclone" in raw or "storm" in raw:
        return "cyclone"
    if "fire" in raw:
        return "fire"
    if "quake" in raw or "seismic" in raw:
        return "earthquake"
    if "struct" in raw or "collapse" in raw or "building" in raw:
        return "structural"
    if "infra" in raw or "road" in raw or "bridge" in raw or "power" in raw:
        return "infrastructure"
    if "shelter" in raw or "relief" in raw:
        return "shelter"
    if "med" in raw or "trauma" in raw:
        return "medical"
    return "structural"


def _extract_osm_kind(tags: Dict[str, Any]) -> str:
    emergency_tag = str(tags.get("emergency") or "").lower()
    if emergency_tag in _OSM_TAG_METADATA:
        return emergency_tag
    if str(tags.get("social_facility") or "").lower() == "shelter":
        return "shelter"
    amenity = str(tags.get("amenity") or "").lower()
    if amenity in _OSM_TAG_METADATA:
        return amenity
    return "hospital"


def _format_location(tags: Dict[str, Any], lat: float, lon: float) -> str:
    parts = [
        tags.get("addr:street"),
        tags.get("addr:suburb") or tags.get("addr:neighbourhood"),
        tags.get("addr:city") or tags.get("addr:district") or tags.get("addr:state"),
    ]
    clean = [str(p).strip() for p in parts if p and str(p).strip()]
    if clean:
        return ", ".join(clean)
    return f"{lat:.4f}, {lon:.4f} (OpenStreetMap)"


def _build_overpass_query(latitude: float, longitude: float, radius_m: int) -> str:
    return (
        "[out:json][timeout:12];"
        "("
        f'nwr["amenity"~"^(fire_station|hospital|clinic|police|shelter|community_centre)$"](around:{radius_m},{latitude},{longitude});'
        f'nwr["emergency"~"^(ambulance_station|water_rescue|lifeguard)$"](around:{radius_m},{latitude},{longitude});'
        f'nwr["social_facility"="shelter"](around:{radius_m},{latitude},{longitude});'
        ");"
        "out center tags 80;"
    )


def _fetch_overpass_json(query: str, latitude=None, longitude=None) -> Tuple[Dict[str, Any], str]:
    last_error = "No Overpass endpoint reachable"
    for base_url in _overpass_endpoints(latitude, longitude):
        interpreter_url = base_url if base_url.endswith("/interpreter") else f"{base_url}/interpreter"
        try:
            with httpx.Client(timeout=14.0, headers={"User-Agent": "GeoReasoner/1.0"}) as client:
                resp = client.post(interpreter_url, data={"data": query})
                resp.raise_for_status()
                data = resp.json()
                if not isinstance(data, dict) or not isinstance(data.get("elements"), list) or data.get("remark"):
                    raise ValueError("Incomplete or invalid Overpass response")
                return data, interpreter_url
        except Exception as exc:
            last_error = str(exc)
            logger.warning("Overpass live-resource query failed at %s: %s", interpreter_url, exc)
    raise HTTPException(
        status_code=503,
        detail=f"Live OpenStreetMap Overpass query unavailable: {last_error}. Existing database resources remain usable.",
    )


def fetch_live_osm_resources(
    latitude: float,
    longitude: float,
    incident_type: str = "structural",
    radius_m: int = 5000,
    limit: int = 20,
) -> Dict[str, Any]:
    """Fetch live emergency infrastructure from OSM Overpass ranked by incident type and distance."""
    norm_type = _normalize_incident_type(incident_type)
    profile = INCIDENT_RESOURCE_PROFILE[norm_type]
    preferred_osm = profile["preferred_osm_types"]

    clamped_radius = max(500, min(25000, int(radius_m)))
    query = _build_overpass_query(float(latitude), float(longitude), clamped_radius)
    payload, endpoint_used = _fetch_overpass_json(query, latitude, longitude)

    seen_keys = set()
    items: List[Dict[str, Any]] = []

    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        center = el.get("center") or {}
        el_lat = el.get("lat") if el.get("lat") is not None else center.get("lat")
        el_lon = el.get("lon") if el.get("lon") is not None else center.get("lon")
        if el_lat is None or el_lon is None:
            continue

        el_lat_f = float(el_lat)
        el_lon_f = float(el_lon)
        osm_kind = _extract_osm_kind(tags)
        category, label_type = _OSM_TAG_METADATA.get(osm_kind, ("Supplies", "Emergency Facility"))
        raw_name = str(tags.get("name") or tags.get("operator") or "").strip()
        display_name = raw_name or f"{label_type} ({el.get('type', 'osm')}/{el.get('id')})"

        dedupe_key = (display_name.lower(), round(el_lat_f, 4), round(el_lon_f, 4))
        if dedupe_key in seen_keys:
            continue
        seen_keys.add(dedupe_key)

        dist_km = round(haversine_m(float(latitude), float(longitude), el_lat_f, el_lon_f) / 1000.0, 3)
        type_rank = preferred_osm.index(osm_kind) if osm_kind in preferred_osm else len(preferred_osm)
        is_direct_match = osm_kind in preferred_osm[:4]

        items.append(
            {
                "osm_id": f"{el.get('type', 'node')}/{el.get('id')}",
                "name": display_name,
                "category": category,
                "type": label_type,
                "osm_tag": osm_kind,
                "location": _format_location(tags, el_lat_f, el_lon_f),
                "latitude": round(el_lat_f, 6),
                "longitude": round(el_lon_f, 6),
                "distance_km": dist_km,
                "incident_type_match": is_direct_match,
                "type_rank": type_rank,
                "match_reason": (
                    f"Primary {profile['label']} match ({label_type})"
                    if is_direct_match
                    else f"General emergency support ({label_type})"
                ),
                "phone": tags.get("phone") or tags.get("contact:phone") or None,
                "source": "openstreetmap_overpass",
            }
        )

    # Sort primarily by whether the facility matches top types for this incident, then shortest distance
    items.sort(key=lambda r: (0 if r["incident_type_match"] else 1, r["distance_km"], r["type_rank"]))
    trimmed = items[: max(1, min(50, int(limit)))]

    return {
        "source": "openstreetmap_overpass",
        "overpass_endpoint": endpoint_used,
        "query_center": {"latitude": float(latitude), "longitude": float(longitude)},
        "radius_m": clamped_radius,
        "incident_type": profile["label"],
        "total_found": len(items),
        "resources": trimmed,
        "nearest_match": trimmed[0] if trimmed else None,
    }
