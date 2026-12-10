from concurrent.futures import ThreadPoolExecutor
import time

import osmnx as ox

from app.overpass import endpoints_for_point, serialized_osmnx


def test_rate_limited_mirror_raises_before_unbounded_osmnx_retry():
    import requests
    from app.overpass import bounded_overpass
    previous = ox.settings.requests_kwargs
    response = requests.Response()
    response.status_code = 429
    response.url = "https://example.test/interpreter"
    with bounded_overpass("https://example.test", timeout=2):
        assert ox.settings.requests_timeout == 2
        import pytest
        with pytest.raises(requests.HTTPError):
            ox.settings.requests_kwargs["hooks"]["response"][-1](response)
    assert ox.settings.requests_kwargs is previous


def test_us_and_india_use_the_correct_regional_extract(monkeypatch):
    monkeypatch.delenv("OVERPASS_URL", raising=False)
    assert endpoints_for_point(38.44, -122.72)[0].endswith("/api-na")
    assert endpoints_for_point(18.52, 73.85)[0].endswith("/api-as")
    assert all("api-as" not in url for url in endpoints_for_point(38.44, -122.72))


def test_explicit_overpass_override_keeps_priority(monkeypatch):
    monkeypatch.setenv("OVERPASS_URL", "https://example.test/overpass/interpreter")
    assert endpoints_for_point(38.44, -122.72)[0] == "https://example.test/overpass"


def test_concurrent_osmnx_jobs_cannot_change_each_others_endpoint():
    previous = ox.settings.overpass_url

    @serialized_osmnx
    def operation(endpoint):
        ox.settings.overpass_url = endpoint
        time.sleep(0.025)
        return ox.settings.overpass_url

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            jobs = [executor.submit(operation, endpoint) for endpoint in ("north-america", "asia")]
            assert [job.result() for job in jobs] == ["north-america", "asia"]
    finally:
        ox.settings.overpass_url = previous
