"""Coverage-aware Overpass selection and serialization of OSMnx global settings.

Regional endpoint coverage: https://wiki.openstreetmap.org/wiki/Overpass_API
The /api-as extract covers Asia; /api-na covers North America.
"""
from functools import wraps
from contextlib import contextmanager
import os
import threading

import osmnx as ox

_OSMNX_LOCK = threading.RLock()


def _raise_http_error(response, *args, **kwargs):
    # requests hooks run before OSMnx's recursive 429/502/504 retry loop.
    response.raise_for_status()


@contextmanager
def bounded_overpass(endpoint, timeout=10):
    """Fail one mirror promptly and restore process-wide OSMnx settings afterward."""
    keys = ("overpass_url", "requests_timeout", "overpass_rate_limit", "requests_kwargs", "http_user_agent")
    with _OSMNX_LOCK:
        previous = {key: getattr(ox.settings, key) for key in keys}
        try:
            ox.settings.overpass_url = endpoint
            ox.settings.requests_timeout = timeout
            ox.settings.overpass_rate_limit = False
            ox.settings.http_user_agent = "GeoReasoner/1.0"
            kwargs = dict(previous["requests_kwargs"])
            hooks = dict(kwargs.get("hooks") or {})
            response_hooks = hooks.get("response", [])
            hooks["response"] = ([response_hooks] if callable(response_hooks) else list(response_hooks)) + [_raise_http_error]
            ox.settings.requests_kwargs = {**kwargs, "hooks": hooks}
            yield
        finally:
            for key, value in previous.items():
                setattr(ox.settings, key, value)


def endpoints_for_point(latitude=None, longitude=None):
    endpoints = []
    custom = os.getenv("OVERPASS_URL", "").strip().rstrip("/")
    if custom:
        endpoints.append(custom.removesuffix("/interpreter"))
    if latitude is not None and longitude is not None:
        lat, lon = float(latitude), float(longitude)
        if lat >= 0 and (lon <= -50 or lon >= 170):
            endpoints.append("https://ovp.dresel.systems/api-na")
        elif lat >= 0 and 60 <= lon <= 180:
            endpoints.append("https://ovp.dresel.systems/api-as")
    endpoints.extend(["https://overpass-api.de/api", "https://overpass.private.coffee/api"])
    return list(dict.fromkeys(endpoints))


def serialized_osmnx(function):
    """OSMnx settings are process-global, so protect updates across route/footprint jobs."""
    @wraps(function)
    def wrapped(*args, **kwargs):
        with _OSMNX_LOCK:
            return function(*args, **kwargs)
    return wrapped
