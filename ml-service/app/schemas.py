"""Pydantic schemas for the GeoReasoner FastAPI ML & Geospatial Service."""

from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional, Union
from pydantic import BaseModel, ConfigDict, Field


CertaintyTier = Literal["confirmed", "likely", "unknown"]
DamageClass = Literal["no-damage", "minor-damage", "major-damage", "destroyed"]
HazardType = Literal["flood", "fire", "earthquake", "cyclone", "structural", "infrastructure", "medical", "shelter", "unknown"]
Country = Literal["IN", "US"]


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
    capabilities: List[str] = Field(default_factory=list, max_length=50)
    country: Optional[Country] = None
    availability_verified: Optional[bool] = None
    source: Optional[str] = None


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
    required_capabilities: List[str] = Field(default_factory=list, max_length=50)
    country: Optional[Country] = None
    type: Optional[str] = Field(default=None, max_length=100)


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
    jurisdiction: Optional[Country] = None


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
    jurisdiction: Optional[Country] = None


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


class LiveResourcesRequest(BaseModel):
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    incident_type: str = Field(default="structural", min_length=1)
    radius_m: int = Field(default=5000, ge=500, le=25000)
    limit: int = Field(default=20, ge=1, le=50)


class PopulationEstimateRequest(BaseModel):
    geojson: Optional[Dict[str, Any]] = None
    bbox: Optional[Union[List[float], RouteBBoxDict]] = None
    latitude: Optional[float] = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    radius_m: float = Field(default=500.0, ge=100.0, le=25000.0)
    year: int = Field(default_factory=lambda: datetime.now(timezone.utc).year, ge=2015, le=2100)


class AssistantIntakeRequest(BaseModel):
    message: str = Field(min_length=1, max_length=20000)
    country: Optional[Country] = None
    context: Dict[str, Any] = Field(default_factory=dict)


class AssistantFactUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    field: Literal["location", "type", "severity", "reported_affected_people"]
    source_text: str = Field(min_length=1, max_length=1000)


class AssistantIntakeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    title: str = Field(min_length=1, max_length=300)
    type: HazardType
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    location_query: Optional[str] = Field(default=None, max_length=1000)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    country: Optional[Country] = None
    reported_affected_people: Optional[int] = Field(default=None, ge=0)
    reported_at: Optional[str] = None
    summary: str = Field(min_length=1, max_length=6000)
    clarification: Optional[str] = None
    updates: List[AssistantFactUpdate] = Field(default_factory=list, max_length=4)


class AssistantReasonRequest(BaseModel):
    message: str = Field(min_length=1, max_length=20000)
    context: Dict[str, Any] = Field(default_factory=dict)
    evidence: Dict[str, Any] = Field(default_factory=dict)


class AssistantAction(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    priority: int = Field(ge=1, le=100)
    action: str = Field(min_length=1, max_length=2000)
    rationale: str = Field(min_length=1, max_length=4000)
    evidence_ids: List[str] = Field(max_length=30)


class AssistantResourceRequirement(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    capability: str = Field(min_length=1, max_length=200)
    quantity: Optional[float] = Field(ge=0, allow_inf_nan=False)
    unit: str = Field(min_length=1, max_length=100)
    basis: str = Field(min_length=1, max_length=3000)
    evidence_ids: List[str] = Field(max_length=30)


class AssistantReasonResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    summary: str = Field(min_length=1, max_length=10000)
    recommended_actions: List[AssistantAction] = Field(max_length=30)
    resource_requirements: List[AssistantResourceRequirement] = Field(max_length=30)
    caveats: List[str] = Field(max_length=30)
    questions: List[str] = Field(max_length=20)


class GeocodeRequest(BaseModel):
    query: str = Field(min_length=2, max_length=1000)
    country: Optional[Country] = None


class ContextDataRequest(BaseModel):
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    country: Country
    hazard_type: HazardType = "unknown"
    occurred_at: Optional[str] = Field(default=None, max_length=100)
