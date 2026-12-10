"""Public data adapters with bounded requests and explicit freshness/coverage.

Provider failures never mean that no hazard, imagery, or affected people exist.
URLs are configured on the server; report text cannot select arbitrary hosts.
"""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import json
import math
import os
import threading
import time
from typing import Any, Dict, Optional
from urllib.parse import urlparse
from xml.etree import ElementTree as ET

from fastapi import HTTPException
import httpx
from shapely.geometry import Point, Polygon, shape

from app.schemas import ContextDataRequest, GeocodeRequest

PHOTON_URL = "https://photon.komoot.io/api"
SACHET_RSS_URL = "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml"
STAC_URL = "https://stac.dataspace.copernicus.eu/v1/search"
_CACHE: Dict[str, Any] = {}
_LOCK = threading.Lock()


def _now():
    return datetime.now(timezone.utc).isoformat()


def _headers():
    return {"User-Agent": os.getenv("PROVIDER_USER_AGENT", "GeoReasoner/1.0 (incident planning)"), "Accept": "application/json"}


def _request(method, url, *, params=None, body=None, xml=False, ttl=180):
    key = json.dumps([method, url, params, body], sort_keys=True)
    with _LOCK:
        saved = _CACHE.get(key)
        if saved and time.monotonic() - saved[0] < ttl:
            return deepcopy(saved[1]), saved[3]
    headers = _headers()
    if xml:
        headers["Accept"] = "application/xml, application/rss+xml, text/xml, text/html"
    if saved and saved[2]:
        headers["If-None-Match"] = saved[2]
    with httpx.Client(timeout=httpx.Timeout(10.0, connect=5.0), headers=headers, follow_redirects=False) as client:
        response = client.request(method, url, params=params, json=body)
        fetched_at = _now()
        if response.status_code == 304 and saved:
            data, etag = saved[1], saved[2]
        else:
            response.raise_for_status()
            if len(response.content) > 8_000_000:
                raise ValueError("Provider response exceeds size limit")
            data = response.text if xml else response.json()
            etag = response.headers.get("ETag")
    with _LOCK:
        if len(_CACHE) >= 256:
            _CACHE.pop(next(iter(_CACHE)))
        _CACHE[key] = (time.monotonic(), deepcopy(data), etag, fetched_at)
    return data, fetched_at


def _result(source, items=None, status="available", fetched_at=None, **extra):
    return {"status": status, "items": items or [], "source": source, "fetched_at": fetched_at or _now(), **extra}


def _error_result(source, exc):
    # Avoid surfacing full URLs, tokens or arbitrary remote HTML in error details.
    kind = "timeout" if isinstance(exc, httpx.TimeoutException) else "provider_error"
    return _result(source, status="unavailable", error=kind)


def geocode_location(payload: GeocodeRequest):
    url = os.getenv("GEOCODING_URL", PHOTON_URL).strip() or PHOTON_URL
    params = {"q": payload.query.strip(), "limit": 8, "lang": "en"}
    if payload.country:
        params["countrycode"] = payload.country
    try:
        data, fetched_at = _request("GET", url, params=params, ttl=3600)
        if not isinstance(data, dict) or not isinstance(data.get("features"), list):
            raise ValueError("Missing geocoder features")
        candidates, seen = [], set()
        for feature in data["features"]:
            props, geom = feature.get("properties") or {}, feature.get("geometry") or {}
            country = str(props.get("countrycode") or "").upper()
            if country not in ("IN", "US") or (payload.country and payload.country != country):
                continue
            coords = geom.get("coordinates") or []
            if geom.get("type") != "Point" or len(coords) != 2:
                continue
            lon, lat = map(float, coords)
            if not math.isfinite(lat) or not math.isfinite(lon) or not (-90 <= lat <= 90 and -180 <= lon <= 180):
                continue
            unique = (round(lat, 5), round(lon, 5))
            if unique in seen:
                continue
            seen.add(unique)
            label = ", ".join(dict.fromkeys(str(props[key]) for key in ("name", "street", "district", "city", "county", "state", "country") if props.get(key)))
            candidates.append({"label": label or payload.query, "latitude": lat, "longitude": lon,
                               "country": country, "source": "Photon / OpenStreetMap", "source_url": url})
        return {"candidates": candidates, "source": "Photon / OpenStreetMap", "source_url": url,
                "fetched_at": fetched_at, "status": "available" if candidates else "no_match"}
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=503, detail="Geocoding provider unavailable or returned invalid data. Location remains unresolved.") from exc


def _nws_alerts(payload):
    source = "NOAA National Weather Service"
    url = os.getenv("NWS_ALERTS_URL", "https://api.weather.gov/alerts/active")
    try:
        data, fetched_at = _request("GET", url, params={"point": f"{payload.latitude},{payload.longitude}"})
        if not isinstance(data.get("features"), list):
            raise ValueError("Missing alerts array")
        items = []
        for feature in data["features"][:25]:
            p = feature.get("properties") or {}
            items.append({"id": str(feature.get("id") or p.get("id") or ""), "title": p.get("headline") or p.get("event"),
                          "event": p.get("event"), "severity": p.get("severity"), "description": p.get("description"),
                          "instructions": p.get("instruction"), "observed_at": p.get("sent"), "expires_at": p.get("expires"),
                          "geometry": feature.get("geometry"), "spatial_match": "provider_point_filter",
                          "source": source, "source_url": p.get("web") or feature.get("id") or url})
        return _result(source, items, fetched_at=fetched_at, source_url=url,
                       coverage="Active weather alerts for the supplied point; not a complete incident feed.")
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        return _error_result(source, exc)


def _quakes(payload):
    source = "USGS Earthquake Hazards Program"
    url = os.getenv("USGS_EVENTS_URL", "https://earthquake.usgs.gov/fdsnws/event/1/query")
    try:
        end = datetime.now(timezone.utc)
        params = {"format": "geojson", "latitude": payload.latitude, "longitude": payload.longitude,
                  "maxradiuskm": 100, "starttime": (end - timedelta(days=7)).isoformat(), "limit": 20, "orderby": "time"}
        data, fetched_at = _request("GET", url, params=params)
        if not isinstance(data.get("features"), list):
            raise ValueError("Missing earthquake features")
        items = []
        for feature in data["features"]:
            props = feature.get("properties") or {}
            timestamp = props.get("time")
            observed = datetime.fromtimestamp(timestamp / 1000, timezone.utc).isoformat() if isinstance(timestamp, (int, float)) else None
            items.append({"id": feature.get("id"), "title": props.get("title"), "event": "earthquake",
                          "magnitude": props.get("mag"), "observed_at": observed, "geometry": feature.get("geometry"),
                          "source_url": props.get("url"), "source": source, "spatial_match": "within_100km",
                          "caveat": "A nearby recorded earthquake does not establish damage at the reported incident."})
        return _result(source, items, fetched_at=fetched_at, source_url=url)
    except (httpx.HTTPError, ValueError, TypeError, KeyError, OverflowError) as exc:
        return _error_result(source, exc)


class _FeedLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href", "")
        if tag == "a" and urlparse(href).hostname == "sachet.ndma.gov.in" and "/FetchXMLFile" in href:
            self.links.append(href)


def _cap_text(node, tag):
    found = node.find(f".//{{*}}{tag}")
    return (found.text or "").strip() if found is not None else None


def _parse_cap(text, url, payload):
    if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
        raise ValueError("Unsupported XML entities")
    root = ET.fromstring(text)
    if (_cap_text(root, "status") or "Actual") != "Actual" or _cap_text(root, "msgType") == "Cancel":
        return []
    items = []
    for info in root.findall(".//{*}info"):
        language = _cap_text(info, "language") or "en"
        if not language.lower().startswith("en"):
            continue
        expires = _cap_text(info, "expires")
        if expires:
            try:
                if datetime.fromisoformat(expires.replace("Z", "+00:00")) < datetime.now(timezone.utc):
                    continue
            except (ValueError, TypeError):
                pass
        polygons, spatial = [], "unknown"
        for node in info.findall(".//{*}polygon"):
            try:
                ring = [[float(pair.split(",")[1]), float(pair.split(",")[0])] for pair in (node.text or "").split()]
                polygon = Polygon(ring)
                if polygon.is_valid and not polygon.is_empty:
                    polygons.append(polygon)
            except (ValueError, IndexError):
                continue
        if polygons:
            spatial = "polygon_contains_point" if any(p.covers(Point(payload.longitude, payload.latitude)) for p in polygons) else "outside_area"
            if spatial == "outside_area":
                continue
        geometry = {"type": "MultiPolygon", "coordinates": [[list(p.exterior.coords)] for p in polygons]} if polygons else None
        items.append({"id": _cap_text(root, "identifier"), "title": _cap_text(info, "headline") or _cap_text(info, "event"),
                      "event": _cap_text(info, "event"), "severity": _cap_text(info, "severity"),
                      "description": _cap_text(info, "description"), "instructions": _cap_text(info, "instruction"),
                      "observed_at": _cap_text(root, "sent"), "expires_at": expires,
                      "area_description": _cap_text(info, "areaDesc"), "geometry": geometry,
                      "spatial_match": spatial, "source": "NDMA SACHET CAP", "source_url": url})
    return items


def _sachet_alerts(payload):
    source = "NDMA SACHET RSS / CAP"
    url = os.getenv("SACHET_RSS_URL", SACHET_RSS_URL)
    try:
        text, fetched_at = _request("GET", url, xml=True)
        parser = _FeedLinks()
        parser.feed(text)
        links = list(dict.fromkeys(parser.links))
        if not links:
            if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
                raise ValueError("Unsupported feed XML")
            root = ET.fromstring(text)
            for item in root.findall(".//item"):
                href = item.findtext("link") or ""
                if urlparse(href).hostname == "sachet.ndma.gov.in" and "/FetchXMLFile" in href:
                    links.append(href)
        limit = 8
        errors = []
        def fetch_cap(href):
            try:
                xml, _ = _request("GET", href, xml=True)
                return _parse_cap(xml, href, payload)
            except (httpx.HTTPError, ValueError, ET.ParseError, TypeError):
                errors.append("CAP detail unavailable")
                return []
        with ThreadPoolExecutor(max_workers=4) as pool:
            items = [item for group in pool.map(fetch_cap, links[:limit]) for item in group]
        incomplete = len(links) > limit or bool(errors) or any(item["spatial_match"] == "unknown" for item in items)
        return _result(source, items[:25], status="partial" if incomplete else "available", fetched_at=fetched_at,
                       source_url=url, coverage="National RSS feed, latest 8 CAP documents. Alerts without geometry have unverified local relevance. Missing matches do not establish no alerts.",
                       checked_alerts=min(len(links), limit), total_feed_alerts=len(links))
    except (httpx.HTTPError, ValueError, ET.ParseError, TypeError) as exc:
        return _error_result(source, exc)


def _imagery(payload):
    source = "Copernicus Data Space STAC"
    url = os.getenv("IMAGERY_STAC_URL", STAC_URL)
    now = datetime.now(timezone.utc)
    start = now - timedelta(days=30)
    if payload.occurred_at:
        try:
            start = datetime.fromisoformat(payload.occurred_at.replace("Z", "+00:00"))
            if start.tzinfo is None:
                start = start.replace(tzinfo=timezone.utc)
        except ValueError:
            return _result(source, status="unavailable", error="invalid_incident_time")
    if start > now:
        return _result(source, status="unavailable", error="incident_time_is_in_future")
    bbox = [max(-180, payload.longitude - .03), max(-90, payload.latitude - .03),
            min(180, payload.longitude + .03), min(90, payload.latitude + .03)]
    body = {"collections": ["sentinel-2-l2a"], "bbox": bbox, "datetime": f"{start.isoformat()}/{now.isoformat()}",
            "limit": 6, "sortby": [{"field": "datetime", "direction": "desc"}]}
    try:
        data, fetched_at = _request("POST", url, body=body, ttl=900)
        if not isinstance(data.get("features"), list):
            raise ValueError("Missing STAC features")
        items = []
        for feature in data["features"]:
            props, assets = feature.get("properties") or {}, feature.get("assets") or {}
            acquired = props.get("datetime") or props.get("start_datetime")
            if not acquired:
                continue
            observed = datetime.fromisoformat(acquired.replace("Z", "+00:00"))
            if not (start <= observed <= now) or not feature.get("geometry") or not shape(feature["geometry"]).covers(Point(payload.longitude, payload.latitude)):
                continue
            thumbnail = next((a.get("href") for a in assets.values() if "thumbnail" in (a.get("roles") or []) and str(a.get("href", "")).startswith("https://")), None)
            source_url = next((link.get("href") for link in feature.get("links", []) if link.get("rel") == "self" and str(link.get("href", "")).startswith("https://")), url)
            items.append({"id": feature.get("id"), "title": props.get("title") or feature.get("id"), "acquired_at": acquired,
                          "cloud_cover_percent": props.get("eo:cloud_cover"), "collection": feature.get("collection"),
                          "geometry": feature.get("geometry"), "thumbnail_url": thumbnail, "source_url": source_url,
                          "source": source, "assessment_status": "catalog_only",
                          "caveat": "Catalog discovery only. Resolution, clouds, alignment, access and compatibility with the damage model require validation."})
        return _result(source, items, fetched_at=fetched_at, source_url=url,
                       search_start=start.isoformat(), search_end=now.isoformat(), coverage="Sentinel-2 L2A catalog covering the incident point; no damage inference performed.")
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        return _error_result(source, exc)


def fetch_context_data(payload: ContextDataRequest):
    alert_provider = _sachet_alerts if payload.country == "IN" else _nws_alerts
    with ThreadPoolExecutor(max_workers=3) as pool:
        alerts_future = pool.submit(alert_provider, payload)
        imagery_future = pool.submit(_imagery, payload)
        quake_future = pool.submit(_quakes, payload) if payload.hazard_type in ("earthquake", "structural", "unknown") else None
        alerts = alerts_future.result()
        imagery = imagery_future.result()
        if quake_future:
            quakes = quake_future.result()
            alerts["providers"] = [{key: value for key, value in alerts.items() if key != "items"},
                                   {key: value for key, value in quakes.items() if key != "items"}]
            alerts["items"].extend(quakes["items"])
            if alerts["status"] != "available" or quakes["status"] != "available":
                alerts["status"] = "unavailable" if alerts["status"] == quakes["status"] == "unavailable" else "partial"
            alerts["source"] += " / USGS"
    return {"alerts": alerts, "imagery": imagery}
