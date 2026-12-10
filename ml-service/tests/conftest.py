"""Authenticate internal API test clients using a synthetic service credential."""

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(autouse=True)
def authenticated_internal_clients(monkeypatch):
    token = "georeasoner-synthetic-test-service-token"
    monkeypatch.setenv("ML_SERVICE_TOKEN", token)
    original = TestClient.__init__
    def authenticated_init(self, *args, **kwargs):
        # Explicit headers={} is retained for authentication rejection tests.
        kwargs.setdefault("headers", {"X-GeoReasoner-Service-Token": token})
        original(self, *args, **kwargs)
    monkeypatch.setattr(TestClient, "__init__", authenticated_init)
