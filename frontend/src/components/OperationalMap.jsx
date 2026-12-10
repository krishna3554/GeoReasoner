import { useEffect, useState } from "react";
import { MapContainer, TileLayer, GeoJSON, CircleMarker, Popup, Polyline, useMap } from "react-leaflet";
import { RotateCcw } from "lucide-react";
import L from "leaflet";
import { coordinates } from "../utils/coordinates";
import { getGeoJsonFeatureStyle } from "../utils/certainty";
import "leaflet/dist/leaflet.css";
import "./operations.css";
import AssessmentImagery from "./AssessmentImagery";

const DEFAULT_INDIA_CENTER = [20.5937, 78.9629];
const DEFAULT_INDIA_ZOOM = 5;
const DEFAULT_US_CENTER = [39.5, -98.35];

function Focus({ analyses, focus, fit, reset, region }) {
  const map = useMap();
  const lat = focus?.[0];
  const lon = focus?.[1];

  useEffect(() => {
    if (lat !== undefined && lon !== undefined) {
      map.flyTo([lat, lon], 14);
      return;
    }
    if (!fit) return;
    const features = analyses.flatMap((a) => a.geojson?.features || []);
    if (features.length) {
      const bounds = L.geoJSON({ type: "FeatureCollection", features }).getBounds();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
    }
  }, [map, analyses, lat, lon, fit]);

  useEffect(() => {
    if (reset) map.setView(region === "US" ? DEFAULT_US_CENTER : DEFAULT_INDIA_CENTER, region === "US" ? 4 : DEFAULT_INDIA_ZOOM);
  }, [map, reset, region]);

  return null;
}

export default function OperationalMap({
  incidents = [],
  resources = [],
  liveResources = [],
  assignments = [],
  matchLinks = [],
  analyses = [],
  routes = [],
  focus = null,
  onSelectIncident = null,
  kicker = "OPERATIONAL ASSESSMENT MAP",
  title = "India + United States response view",
}) {
  const [fit, setFit] = useState(0);
  const [reset, setReset] = useState(0);
  const [region, setRegion] = useState("US");
  const [satellite, setSatellite] = useState(false);
  const [imageryId, setImageryId] = useState("");
  const [imageryDate, setImageryDate] = useState("post");
  const [imageOpacity, setImageOpacity] = useState(0.85);
  const [imageryStatus, setImageryStatus] = useState("");
  const [layers, setLayers] = useState({
    damage: true,
    incidents: true,
    resources: true,
    routes: true,
  });

  const activeAssignedByResource = new Map();
  for (const a of assignments) {
    const status = String(a.status || "Assigned");
    if (["Assigned", "Dispatched"].includes(status)) {
      activeAssignedByResource.set(String(a.resource_id || a.unit_id), a);
    }
  }

  return (
    <section className="map-panel">
      <div className="map-header" style={{ height: "auto", minHeight: 68, flexWrap: "wrap", gap: 10 }}>
        <div>
          <p className="panel-kicker">
            <span className="live-dot" />
            {kicker}
          </p>
          <h2>{title}</h2>
        </div>
        <div className="map-actions" style={{ flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" onClick={() => { setRegion("IN"); setReset((n) => n + 1); }}>
            India view
          </button>
          <button type="button" onClick={() => { setRegion("US"); setReset((n) => n + 1); }}>US view</button>
          <button
            type="button"
            disabled={!analyses.some((a) => a.geojson?.features?.length)}
            onClick={() => setFit((n) => n + 1)}
          >
            Fit assessments
          </button>
          <button
            type="button"
            className={!satellite ? "active" : ""}
            onClick={() => setSatellite(false)}
          >
            Street
          </button>
          <button
            type="button"
            className={satellite ? "active" : ""}
            onClick={() => setSatellite(true)}
          >
            Satellite
          </button>
        </div>
      </div>

      <div className="map-toolbar" style={{ display: "flex", gap: 16, flexWrap: "wrap", padding: "10px 14px", borderBottom: "1px solid var(--line)", background: "#FAF8F4" }}>
        {Object.keys(layers).map((key) => (
          <label key={key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={layers[key]}
              onChange={(e) => setLayers({ ...layers, [key]: e.target.checked })}
            />
            {key}
          </label>
        ))}
      </div>

      <div className="assessment-imagery-controls">
        <label>Assessment image<select value={imageryId} onChange={e => setImageryId(e.target.value)}><option value="">Basemap only</option>{analyses.filter(a => a.geojson?.features?.length && a.bbox?.min_lat != null && a.bbox?.max_lat != null).map(a => <option key={a.id} value={a.id}>{a.title || a.id}</option>)}</select></label>
        {imageryId && <><label>Date<select value={imageryDate} onChange={e => setImageryDate(e.target.value)}><option value="post">Post-disaster</option><option value="pre">Pre-disaster</option></select></label><label>Image opacity<input type="range" min="0.2" max="1" step="0.05" value={imageOpacity} onChange={e => setImageOpacity(Number(e.target.value))} /></label><small role="status">{imageryStatus}</small></>}
      </div>
      <div className="map-wrap">
        <MapContainer center={DEFAULT_US_CENTER} zoom={4} className="response-map">
          <TileLayer
            key={String(satellite)}
            url={
              satellite
                ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                : "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            }
            attribution={
              satellite
                ? "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community"
                : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            }
          />
          <Focus analyses={analyses} focus={focus} fit={fit} reset={reset} region={region} />
          {imageryId && <AssessmentImagery analysis={analyses.find(a => String(a.id) === imageryId)} date={imageryDate} opacity={imageOpacity} onStatus={setImageryStatus} />}

          {layers.damage &&
            analyses
              .filter((a) => a.geojson?.features?.length)
              .map((a) => (
                <GeoJSON
                  key={`${a.id}-${a.created_at}`}
                  data={a.geojson}
                  style={getGeoJsonFeatureStyle}
                  onEachFeature={(feature, layer) => {
                    const p = feature.properties || {};
                    const content = document.createElement("div");
                    const popText = a.affected != null ? ` · Est. AOI population: ~${Number(a.affected).toLocaleString()} residents` : "";
                    content.textContent = `${a.title || "Assessment"}: ${p.damage_class || "Unclassified"} · ${p.certainty || "unknown"}${popText}. Model estimate; field verification required.`;
                    layer.bindPopup(content);
                  }}
                />
              ))}

          {layers.incidents &&
            incidents.filter(coordinates).map((inc) => (
              <CircleMarker
                key={inc.id}
                center={coordinates(inc)}
                radius={8}
                pathOptions={{ color: inc.is_historical ? '#476bb0' : '#D9541F', fillColor: inc.is_historical ? '#476bb0' : '#D9541F', fillOpacity: 0.7 }}
                eventHandlers={
                  onSelectIncident
                    ? {
                        click: () => onSelectIncident(inc),
                      }
                    : undefined
                }
              >
                <Popup>
                  <strong>{inc.title || inc.name || inc.incident_code}</strong>
                  {inc.is_historical && <><br /><strong>Historical case · {new Date(inc.occurred_at).toLocaleDateString()}</strong><br />Satellite sample center, not the full disaster footprint.</>}
                  <br />
                  {inc.location}
                  <br />
                  {inc.severity} · {inc.status}
                  {inc.affected_people != null ? (
                    <>
                      <br />
                      Reported affected: {Number(inc.affected_people).toLocaleString()} people
                    </>
                  ) : null}
                  {inc.exposed_population != null && <><br />Population in area: ~{Number(inc.exposed_population).toLocaleString()} residents</>}
                </Popup>
              </CircleMarker>
            ))}

          {layers.resources &&
            resources.filter(coordinates).map((r) => {
              const assigned = activeAssignedByResource.get(String(r.id)) || activeAssignedByResource.get(String(r.resourceUuid));
              const isAllocated = Boolean(assigned) || r.status === "Deployed";
              return (
                <CircleMarker
                  key={r.id}
                  center={coordinates(r)}
                  radius={isAllocated ? 8 : 6}
                  pathOptions={{
                    color: isAllocated ? "#D9541F" : "#1E5C45",
                    weight: isAllocated ? 3 : 2,
                    fillColor: "#1E5C45",
                    fillOpacity: 0.9,
                  }}
                >
                  <Popup>
                    <strong>{r.name}</strong>
                    <br />
                    {r.category} · {r.status}
                    {r.distance_km != null ? ` · ${r.distance_km} km` : ""}
                    {assigned ? (
                      <>
                        <br />
                        Allocated → {assigned.incident_title || assigned.incident_code}
                      </>
                    ) : null}
                  </Popup>
                </CircleMarker>
              );
            })}

          {layers.resources &&
            liveResources.filter(coordinates).map((lr) => (
              <CircleMarker
                key={`osm-${lr.osm_id || lr.name}-${lr.latitude}-${lr.longitude}`}
                center={coordinates(lr)}
                radius={6}
                pathOptions={{
                  color: lr.incident_type_match ? "#1D4ED8" : "#64748B",
                  fillColor: lr.incident_type_match ? "#2563EB" : "#94A3B8",
                  fillOpacity: 0.85,
                }}
              >
                <Popup>
                  <strong>{lr.name}</strong>
                  <br />
                  {lr.type} · {lr.distance_km} km away
                  <br />
                  {lr.match_reason} (OpenStreetMap · availability unverified)
                </Popup>
              </CircleMarker>
            ))}

          {layers.routes &&
            matchLinks.map((link, idx) => (
              <Polyline
                key={`match-${idx}`}
                positions={link.positions}
                pathOptions={{
                  color: "#B7791F",
                  weight: 3,
                  dashArray: "6 6",
                }}
              >
                <Popup>
                  <strong>{link.label}</strong>
                </Popup>
              </Polyline>
            ))}

          {layers.routes &&
            routes
              .filter((r) => r.coordinates?.length > 1)
              .map((r) => (
                <Polyline
                  key={r.dbId || r.id}
                  positions={r.coordinates}
                  pathOptions={{
                    color: r.roadStatus === "Blocked" ? "#9B2E1F" : "#1E5C45",
                    weight: 4,
                    dashArray: r.certainty === "confirmed" ? undefined : "6 4",
                  }}
                >
                  <Popup>
                    <strong>{r.name}</strong>
                    <br />
                    {r.roadStatus || "Route"} · {r.distance || "N/A"} · Advisory only
                    {r.created_at ? (
                      <>
                        <br />
                        {new Date(r.created_at).toLocaleString()}
                      </>
                    ) : null}
                  </Popup>
                </Polyline>
              ))}
        </MapContainer>

        <button
          type="button"
          className="map-control"
          title="Reset map view"
          aria-label="Reset map view"
          onClick={() => setReset((n) => n + 1)}
        >
          <RotateCcw size={15} />
        </button>

        <div className="map-legend">
          <div>
            <span className="legend-fill" />
            Damage footprint
          </div>
          <div>
            <span className="legend-route" />
            Planned route
          </div>
          <div>
            <span className="legend-dashed" />
            Unverified / likely
          </div>
        </div>

        <div className="map-status">
          <span className="live-dot" />
          <span>{analyses.length} saved assessment(s)</span>
        </div>
      </div>

      <p className="map-caption">
        Markers reflect saved coordinates only. Unlocated records are excluded rather than estimated; basemap tiles are not live post-disaster imagery.
      </p>
    </section>
  );
}
