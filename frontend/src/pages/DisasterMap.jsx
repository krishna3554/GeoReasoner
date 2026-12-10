import { useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { coordinates } from "../utils/coordinates";
import OperationalMap from "../components/OperationalMap";
import FeedFreshness from "../components/FeedFreshness";
import useOperations from "../hooks/useOperations";
import { planRoute } from "../api/routes";
import "../components/operations.css";

const CAN_PLAN_ROLES = ["ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"];

export default function DisasterMap() {
  const [params] = useSearchParams();
  const data = useOperations();
  const user = JSON.parse(localStorage.getItem("user") || "null");
  const canPlan = CAN_PLAN_ROLES.includes(user?.role);

  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(params.get("incident") || "");
  const [unit, setUnit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const incident = data.incidents.find((i) => String(i.id) === selected);
  const resource = data.resources.find((r) => String(r.id) === unit);
  const visible = data.incidents.filter((i) =>
    `${i.title || i.name || ""} ${i.location || ""}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );
  const eligible = data.resources.filter(
    (r) => coordinates(r) && ["Available", "Active", "Limited"].includes(r.status)
  );

  async function route() {
    if (!canPlan || !incident || !resource) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await planRoute({
        start: coordinates(resource),
        end: coordinates(incident),
        incident_id: incident.id,
        source: resource.name,
        destination: incident.location,
        name: `${resource.name} → ${incident.title || incident.incident_code}`,
        damage_geojson: {
          type: "FeatureCollection",
          features: data.analyses
            .filter((a) => String(a.incident_id) === String(incident.id))
            .flatMap((a) => a.geojson?.features || []),
        },
        persist: true,
      });
      await data.refresh();
      setNotice(`Saved advisory route ${saved?.route?.id || ""}`.trim());
    } catch (e) {
      setError(e.message || "Failed to plan route");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dashboard-page operations-page">
      <header className="topbar">
        <div className="topbar-brand">
          <span className="brand-mark">G</span>
          <div>
            <strong>GeoReasoner</strong>
            <span>Disaster Map</span>
          </div>
        </div>
        <div className="topbar-center">
          <span className="live-dot" />
          <span>GEOSPATIAL DISPATCH</span>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className="outline-button"
            disabled={data.loading}
            onClick={data.refresh}
          >
            <RefreshCw size={14} />
            {data.loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </header>

      <div className="dashboard-content">
        <header className="operations-heading">
          <div>
            <p className="eyebrow">GEOSPATIAL COMMAND VIEW</p>
            <h1>Disaster operations map</h1>
            <p>
              Georeferenced damage footprints, located units, and advisory road-network corridors.
            </p>
          </div>
          <Link className="operations-btn" to={selected ? `/assistant?incident=${encodeURIComponent(selected)}` : "/assistant"}>Open Response Assistant →</Link>
        </header>

        {(error || data.errors.length > 0) && (
          <div className="operation-error" role="alert">
            {error || data.errors.join(" · ")}
          </div>
        )}
        {notice && (
          <div className="operation-caveat" role="status" style={{ marginBottom: 16 }}>
            {notice}
          </div>
        )}

        <FeedFreshness feeds={data.feedStatus} />
        <div className="map-layout">
          <OperationalMap
            {...data}
            incidents={visible}
            focus={incident ? coordinates(incident) : null}
            title={incident?.location || "India + United States response view"}
            onSelectIncident={(inc) => setSelected(String(inc.id))}
          />

          <aside className="context-panel">
            <p className="panel-kicker">ROUTE PLANNER</p>
            <h2>Plan response corridor</h2>

            <label className="operation-field" style={{ marginTop: 14 }}>
              Search incidents
              <input
                aria-label="Search incidents"
                placeholder="Search location or title"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>

            <label className="operation-field">
              Target incident
              <select value={selected} onChange={(e) => setSelected(e.target.value)}>
                <option value="">Choose an incident</option>
                {visible.map((i) => (
                  <option value={i.id} key={i.id}>
                    {i.incident_code ? `${i.incident_code} · ` : ""}
                    {i.title || i.name} — {i.location}
                  </option>
                ))}
              </select>
            </label>

            <label className="operation-field">
              Available located unit
              <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="">Choose a located unit</option>
                {eligible.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.status})
                  </option>
                ))}
              </select>
            </label>

            {canPlan ? (
              <button
                type="button"
                className="action-button"
                disabled={busy || !incident || incident.is_historical || !coordinates(incident) || !resource}
                onClick={route}
              >
                {incident?.is_historical ? 'Historical case — no live dispatch route' : busy ? "Computing road route…" : "Plan and save route"}
              </button>
            ) : (
              <div className="operation-caveat" role="note">
                Read-only role ({user?.role || "VIEWER"}): route creation requires Response Team, Incident Commander, or Admin access.
              </div>
            )}

            <div className="operation-caveat">
              Routing requires verified coordinates on both endpoints and reachable OpenStreetMap road topology. Computed routes are advisory and require local clearance confirmation.
            </div>
            <p className="lede" style={{ fontSize: 12, marginTop: 12 }}>
              {data.incidents.filter((i) => !coordinates(i)).length} incident(s) and{" "}
              {data.resources.filter((r) => !coordinates(r)).length} resource(s) lack WGS84 coordinates and are hidden from the map.
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}
