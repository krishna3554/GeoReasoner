import { useEffect, useState } from "react";
import { MapContainer, TileLayer, GeoJSON, CircleMarker, Popup, Polyline, useMap } from "react-leaflet";
import { RotateCcw } from "lucide-react";
import L from "leaflet";
import { coordinates } from "../utils/coordinates";
import { getGeoJsonFeatureStyle } from "../utils/certainty";
import "leaflet/dist/leaflet.css";
import "./operations.css";

const DEFAULT_INDIA_CENTER = [20.5937, 78.9629];
const DEFAULT_INDIA_ZOOM = 5;

function Focus({ analyses, focus, fit, reset }) {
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
    if (reset) map.setView(DEFAULT_INDIA_CENTER, DEFAULT_INDIA_ZOOM);
  }, [map, reset]);

  return null;
}

export default function OperationalMap({
  incidents = [],
  resources = [],
  analyses = [],
  routes = [],
  focus = null,
  onSelectIncident = null,
  kicker = "LIVE DAMAGE MAP",
  title = "India / Maharashtra response view",
}) {
  const [fit, setFit] = useState(0);
  const [reset, setReset] = useState(0);
  const [satellite, setSatellite] = useState(false);
  const [layers, setLayers] = useState({
    damage: true,
    incidents: true,
    resources: true,
    routes: true,
  });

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
          <button type="button" onClick={() => setReset((n) => n + 1)}>
            India view
          </button>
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

      <div className="map-toolbar" style={{ borderBottom: "1px solid var(--line)", background: "#FAF8F4" }}>
        {Object.keys(layers).map((key) => (
          <label key={key} style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={layers[key]}
              onChange={(e) => setLayers({ ...layers, [key]: e.target.checked })}
            />
            {key}
          </label>
        ))}
      </div>

      <div className="map-wrap">
        <MapContainer center={DEFAULT_INDIA_CENTER} zoom={DEFAULT_INDIA_ZOOM} className="response-map">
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
          <Focus analyses={analyses} focus={focus} fit={fit} reset={reset} />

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
                    content.textContent = `${a.title || "Assessment"}: ${p.damage_class || "Unclassified"} · ${p.certainty || "unknown"}. Model estimate; field verification required.`;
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
                pathOptions={{ color: "#D9541F", fillColor: "#D9541F", fillOpacity: 0.7 }}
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
                  <br />
                  {inc.location}
                  <br />
                  {inc.severity} · {inc.status}
                </Popup>
              </CircleMarker>
            ))}

          {layers.resources &&
            resources.filter(coordinates).map((r) => (
              <CircleMarker
                key={r.id}
                center={coordinates(r)}
                radius={6}
                pathOptions={{ color: "#1E5C45", fillColor: "#1E5C45", fillOpacity: 0.8 }}
              >
                <Popup>
                  <strong>{r.name}</strong>
                  <br />
                  {r.category} · {r.status}
                </Popup>
              </CircleMarker>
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
