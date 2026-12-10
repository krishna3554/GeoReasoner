import { useEffect } from "react";
import { CircleMarker, GeoJSON, MapContainer, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import { coordinates } from "../utils/coordinates";
import { getGeoJsonFeatureStyle } from "../utils/certainty";
import "leaflet/dist/leaflet.css";

function FitPlan({ plan, country }) {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize();
    const points = [plan?.incident, ...(plan?.resources?.registry || []), ...(plan?.resources?.facilities || [])].map(coordinates).filter(Boolean);
    const bounds = L.latLngBounds(points);
    for (const route of plan?.routes || []) {
      for (const point of route.coordinates || []) {
        if (Array.isArray(point) && point.length >= 2 && point.every(Number.isFinite)) bounds.extend(point);
      }
    }
    for (const geometry of [plan?.area, plan?.damage?.features]) {
      if (!geometry) continue;
      try {
        const areaBounds = L.geoJSON(geometry).getBounds();
        if (areaBounds.isValid()) bounds.extend(areaBounds);
      } catch { /* Missing provider geometry is represented in the plan status. */ }
    }
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [32, 32], maxZoom: 14 });
    else map.setView(country === "US" ? [39.5, -98.35] : [20.59, 78.96], country === "US" ? 4 : 5);
  }, [map, plan, country]);
  return null;
}

export default function AssistantMap({ plan, country }) {
  const incident = coordinates(plan?.incident);
  return <section className="assistant-map-card" aria-label="Incident response map">
    <div className="assistant-map-heading"><div><p className="panel-kicker">RESPONSE GEOGRAPHY</p><h2>{plan?.incident?.location || (country === "US" ? "United States response view" : "India response view")}</h2></div><span className="assistant-badge">{plan?.area?.properties?.basis?.replaceAll("_", " ") || "Area pending"}</span></div>
    <div className="assistant-map">
      <MapContainer center={country === "US" ? [39.5, -98.35] : [20.59, 78.96]} zoom={4} scrollWheelZoom={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
        <FitPlan plan={plan} country={country} />
        {plan?.area?.geometry && <GeoJSON key={`area-${plan.generated_at}`} data={plan.area} style={{ color: "#C4591F", fillOpacity: 0.1, weight: 2, dashArray: plan.area.properties?.basis === "reported_radius" ? "6 5" : undefined }} />}
        {plan?.damage?.features?.features?.length > 0 && <GeoJSON key={`damage-${plan.generated_at}`} data={plan.damage.features} style={getGeoJsonFeatureStyle} />}
        {incident && <CircleMarker center={incident} radius={9} pathOptions={{ color: "#9B2E1F", fillColor: "#D9541F", fillOpacity: 0.9 }}><Popup><strong>{plan.incident.title}</strong><br />{plan.incident.verification_status || "Reported incident"}</Popup></CircleMarker>}
        {(plan?.resources?.registry || []).filter(coordinates).map((resource) => <CircleMarker key={resource.id} center={coordinates(resource)} radius={6} pathOptions={{ color: "#1E5C45", fillOpacity: 0.85 }}><Popup><strong>{resource.name}</strong><br />Registry unit · {resource.available_quantity ?? "Unknown"} available</Popup></CircleMarker>)}
        {(plan?.resources?.facilities || []).filter(coordinates).map((facility, index) => <CircleMarker key={facility.osm_id || index} center={coordinates(facility)} radius={5} pathOptions={{ color: "#64748B", fillOpacity: 0.5 }}><Popup><strong>{facility.name}</strong><br />Mapped facility · availability unverified</Popup></CircleMarker>)}
        {(plan?.routes || []).filter((route) => route.coordinates?.length > 1).map((route, index) => <Polyline key={`${route.resource_id}-${index}`} positions={route.coordinates} pathOptions={{ color: route.reachable === false ? "#9B2E1F" : "#1E5C45", weight: 4, dashArray: route.certainty === "confirmed" ? undefined : "7 5" }}><Popup><strong>{route.resource_name || "Response route"}</strong><br />{route.distance_km ?? "Unknown"} km · {route.eta_minutes ?? "Unknown"} min<br />{route.road_status || "Road clearance unverified"}</Popup></Polyline>)}
      </MapContainer>
    </div>
    <div className="assistant-map-key"><span><i className="key-area" />Reported / assessed area</span><span><i className="key-route" />Advisory road route</span><span><i className="key-facility" />Unverified facility</span></div>
    <p className="assistant-caption">The street basemap is contextual. The affected-area boundary shows its stated basis; imagery availability and acquisition dates appear in the evidence below.</p>
  </section>;
}
