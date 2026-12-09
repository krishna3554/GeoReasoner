"""Pydantic schemas for the GeoReasoner FastAPI ML & Geospatial Service."""

from typing import Any, Dict, List, Literal, Optional, Union
from pydantic import BaseModel, Field


CertaintyTier = Literal["confirmed", "likely", "unknown"]
DamageClass = Literal["no-damage", "minor-damage", "major-damage", "destroyed"]
HazardType = Literal["flood", "fire", "structural", "unknown"]


class RescuePlanRequest(BaseModel):
    damage_class: DamageClass
    hazard_type: HazardType = "unknown"
    confidence: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    certainty: Optional[CertaintyTier] = None


class RouteBBoxDict(BaseModel):
    min_lat: float
    min_lon: float
    max_lat: float
    max_lon: float


class RouteRequest(BaseModel):
    start: List[float] = Field(..., min_length=2, max_length=2, description="[lat, lon]")
    end: List[float] = Field(..., min_length=2, max_length=2, description="[lat, lon]")
    bbox: Optional[Union[List[float], RouteBBoxDict]] = None
    damage_geojson: Optional[Dict[str, Any]] = None
    algorithm: Literal["astar", "dijkstra"] = "astar"


class AllocationUnit(BaseModel):
    id: Union[str, int]
    name: Optional[str] = None
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    capacity: int = Field(default=1, ge=1)
    status: Optional[str] = "Available"
    category: Optional[str] = None


class AllocationIncident(BaseModel):
    id: Union[str, int]
    title: Optional[str] = None
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    damage_class: Optional[DamageClass] = None
    severity: Optional[str] = "MEDIUM"
    certainty: Optional[CertaintyTier] = None
    confidence: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    demand: int = Field(default=1, ge=1)


class AllocateRequest(BaseModel):
    units: List[AllocationUnit]
    incidents: List[AllocationIncident]
    damage_geojson: Optional[Dict[str, Any]] = None


class SituationReportRequest(BaseModel):
    incident_id: str
    damage_summary: Dict[str, Any] = Field(default_factory=dict)
    route_status: List[Dict[str, Any]] = Field(default_factory=list)
    allocation: List[Dict[str, Any]] = Field(default_factory=list)
    rescue_plans: List[Dict[str, Any]] = Field(default_factory=list)


class RecommendedAction(BaseModel):
    priority: int = Field(..., ge=1)
    action: str = Field(..., min_length=1)
    rationale: str = Field(..., min_length=1)


class SituationReportResponse(BaseModel):
    situation_summary: str = Field(..., min_length=1)
    recommended_actions: List[RecommendedAction]
    confidence_caveats: str = Field(..., min_length=1)


class ProtocolCheckRequest(BaseModel):
    hazard_type: str = Field(..., min_length=1)
    damage_class: str = Field(..., min_length=1)
    proposed_action: str = Field(..., min_length=1)
    top_k: int = Field(default=4, ge=1, le=10)


class RetrievedProtocol(BaseModel):
    source: str
    page: int
    excerpt: str
    relevance_score: float


class ProtocolCompliance(BaseModel):
    status: Literal["consistent", "flagged", "insufficient_protocol_match"]
    notes: str = Field(..., min_length=1)


class ProtocolCheckResponse(BaseModel):
    retrieved_protocols: List[RetrievedProtocol]
    compliance: ProtocolCompliance
