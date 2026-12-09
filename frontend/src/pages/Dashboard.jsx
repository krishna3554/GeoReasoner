import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  Filter,
  MapPin,
  RefreshCw,
  Route as RouteIcon,
  ShieldCheck,
  Truck,
} from "lucide-react";
import OperationalMap from "../components/OperationalMap";
import useOperations from "../hooks/useOperations";
import { coordinates } from "../utils/coordinates";
import { getCertaintyMeta } from "../utils/certainty";
import "../components/operations.css";

function severityColor(sev) {
  switch ((sev || "").toUpperCase()) {
    case "HIGH":
    case "SEVERE":
      return "var(--sev-destroyed)";
    case "MEDIUM":
      return "var(--sev-major)";
    default:
      return "var(--sev-minor)";
  }
}

export default function Dashboard() {
  const data = useOperations();
  const [selectedId, setSelectedId] = useState(null);
  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const filteredIncidents = useMemo(() => {
    return data.incidents.filter((inc) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        `${inc.title || ""} ${inc.location || ""} ${inc.incident_code || ""}`
          .toLowerCase()
          .includes(q);
      const matchesSev = severityFilter === "ALL" || inc.severity === severityFilter;
      const matchesStatus = statusFilter === "ALL" || inc.status === statusFilter;
      return matchesSearch && matchesSev && matchesStatus;
    });
  }, [data.incidents, search, severityFilter, statusFilter]);

  const selectedIncident =
    filteredIncidents.find((i) => String(i.id) === String(selectedId)) ||
    filteredIncidents[0] ||
    null;

  const activeIncidents = data.incidents.filter(
    (i) => !["Closed", "Resolved"].includes(i.status)
  ).length;

  const blockedRoutes = data.routes.filter(
    (r) => r.roadStatus && r.roadStatus !== "Clear"
  ).length;

  const deployedResources = data.resources.filter(
    (r) => ["Deployed", "En Route"].includes(r.status)
  ).length;

  const certaintyStats = useMemo(() => {
    let confirmed = 0;
    let likely = 0;
    let unknown = 0;
    let confSum = 0;
    let confCount = 0;

    for (const a of data.analyses) {
      const breakdown = a.summary?.counts_by_certainty;
      if (breakdown) {
        confirmed += Number(breakdown.confirmed || 0);
        likely += Number(breakdown.likely || 0);
        unknown += Number(breakdown.unknown || 0);
      } else if (a.certainty === "confirmed") {
        confirmed += 1;
      } else if (a.certainty === "likely") {
        likely += 1;
      } else {
        unknown += 1;
      }
      if (a.confidence_score !== undefined && a.confidence_score !== null) {
        confSum += Number(a.confidence_score);
        confCount += 1;
      }
    }

    const total = confirmed + likely + unknown;
    const avgPct =
      confCount > 0
        ? Math.round((confSum / confCount) * 100)
        : null;
    const barPct = total > 0 ? Math.round(((confirmed + likely * 0.5) / total) * 100) : 0;
    return { confirmed, likely, unknown, avgPct, barPct };
  }, [data.analyses]);

  const selectedCert = selectedIncident
    ? getCertaintyMeta(
        selectedIncident.confidence == null
          ? "unknown"
          : Number(selectedIncident.confidence) >= 75
          ? "confirmed"
          : Number(selectedIncident.confidence) >= 45
          ? "likely"
          : "unknown",
        selectedIncident.confidence == null
          ? null
          : Number(selectedIncident.confidence) / 100
      )
    : null;

  return (
    <div className="dashboard-page">
      <header className="topbar">
        <div className="topbar-brand">
          <span className="brand-mark">G</span>
          <div>
            <strong>GeoReasoner</strong>
            <span>Response Workspace</span>
          </div>
        </div>
        <div className="topbar-center">
          <span className="live-dot" />
          <span>SAVED OPERATIONS</span>
          <span className="topbar-divider" />
          <span className="mono">
            {data.updated ? `SYNCED ${data.updated.toLocaleTimeString()}` : "SYNCING…"}
          </span>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className="outline-button"
            disabled={data.loading}
            onClick={data.refresh}
          >
            <RefreshCw size={14} />
            {data.loading ? "Refreshing…" : "Refresh data"}
          </button>
        </div>
      </header>

      <div className="dashboard-content">
        <section className="page-heading">
          <div>
            <p className="eyebrow">
              <span className="live-dot" />
              INDIA / REGIONAL RESPONSE CELL
            </p>
            <h1>Situation overview</h1>
            <p className="lede">
              Live database telemetry across recorded incidents, bi-temporal assessments, road plans, and response units.
            </p>
          </div>
          <Link className="outline-button" style={{ textDecoration: "none" }} to="/reports">
            Situation reports →
          </Link>
        </section>

        {data.errors.length > 0 && (
          <div role="alert" className="operation-error">
            Some operational feeds could not be loaded: {data.errors.join(" · ")}
          </div>
        )}

        <section className="metric-grid">
          <article className="metric-card">
            <div className="metric-icon metric-action">
              <AlertTriangle size={18} />
            </div>
            <div>
              <p>Active incidents</p>
              <strong>{data.loading ? "—" : activeIncidents}</strong>
              <small>{data.incidents.length} total recorded</small>
            </div>
          </article>

          <article className="metric-card">
            <div className="metric-icon metric-major">
              <Building2 size={18} />
            </div>
            <div>
              <p>Damage analyses</p>
              <strong>{data.loading ? "—" : data.analyses.length}</strong>
              <small>Model footprints saved</small>
            </div>
          </article>

          <article className="metric-card">
            <div className="metric-icon metric-route">
              <Truck size={18} />
            </div>
            <div>
              <p>Registered units</p>
              <strong>{data.loading ? "—" : data.resources.length}</strong>
              <small>{deployedResources} deployed / en route</small>
            </div>
          </article>

          <article className="metric-card">
            <div className="metric-icon metric-minor">
              <RouteIcon size={18} />
            </div>
            <div>
              <p>Saved routes</p>
              <strong>{data.loading ? "—" : data.routes.length}</strong>
              <small>{blockedRoutes} flagged / blocked</small>
            </div>
          </article>

          <article className="confidence-summary">
            <div className="summary-top">
              <ShieldCheck size={17} />
              <span>Assessment confidence</span>
              <strong>
                {data.loading
                  ? "—"
                  : certaintyStats.avgPct !== null
                  ? `${certaintyStats.avgPct}%`
                  : "N/A"}
              </strong>
            </div>
            <div className="confidence-bar">
              <span style={{ width: `${certaintyStats.barPct}%` }} />
            </div>
            <div className="summary-foot">
              <span>{certaintyStats.confirmed} confirmed</span>
              <span>{certaintyStats.likely} likely</span>
              <span>{certaintyStats.unknown} unknown</span>
            </div>
          </article>
        </section>

        <section className="map-layout">
          <OperationalMap
            {...data}
            incidents={filteredIncidents}
            focus={selectedIncident ? coordinates(selectedIncident) : null}
            onSelectIncident={(inc) => setSelectedId(inc.id)}
          />

          <aside className="context-panel">
            {selectedIncident ? (
              <>
                <div className="context-heading">
                  <div>
                    <p className="panel-kicker">SELECTED INCIDENT · {selectedIncident.incident_code}</p>
                    <h2>{selectedIncident.title || selectedIncident.incident_code}</h2>
                  </div>
                </div>
                <p className="location">
                  <MapPin size={14} />
                  <span>{selectedIncident.location || "Location unspecified"}</span>
                </p>

                <div className="incident-tags">
                  <span
                    className="severity-tag"
                    style={{
                      borderColor: severityColor(selectedIncident.severity),
                      color: severityColor(selectedIncident.severity),
                    }}
                  >
                    {selectedIncident.severity || "LOW"}
                  </span>
                  {selectedCert && (
                    <span className={selectedCert.badgeClass}>
                      <span className="confidence-dot" />
                      {selectedCert.label}
                    </span>
                  )}
                </div>

                <div className="incident-time">
                  <span>Recorded</span>
                  <span className="mono">
                    {selectedIncident.created_at
                      ? new Date(selectedIncident.created_at).toLocaleString()
                      : "Unknown"}
                  </span>
                </div>

                <div className="detail-grid">
                  <div>
                    <span>Status</span>
                    <strong>{selectedIncident.status}</strong>
                  </div>
                  <div>
                    <span>Hazard type</span>
                    <strong>{selectedIncident.type || "Unspecified"}</strong>
                  </div>
                  <div>
                    <span>AI damage</span>
                    <strong>{selectedIncident.ai_damage_level || "Not assessed"}</strong>
                  </div>
                  <div>
                    <span>Coordinates</span>
                    <strong>
                      {coordinates(selectedIncident)
                        ? coordinates(selectedIncident).map((c) => Number(c).toFixed(3)).join(", ")
                        : "Unlocated"}
                    </strong>
                  </div>
                </div>

                <div className="recommendation">
                  <div className="recommendation-label">RECOMMENDED NEXT STEP</div>
                  <p>
                    {selectedIncident.ai_recommendation ||
                      "Run pre/post imagery assessment or verify road access before dispatch."}
                  </p>
                  <Link
                    to="/damage-analysis"
                    className="action-button"
                    style={{ textDecoration: "none" }}
                  >
                    Open Damage Analysis →
                  </Link>
                </div>
              </>
            ) : (
              <div>
                <p className="panel-kicker">INCIDENT CONTEXT</p>
                <h2>No matching incidents</h2>
                <p className="lede" style={{ marginBottom: 14 }}>
                  {data.loading
                    ? "Loading recorded incidents…"
                    : "Record an incident or adjust filters to inspect operational details."}
                </p>
                <Link
                  to="/incidents"
                  className="action-button"
                  style={{ textDecoration: "none" }}
                >
                  Open Incidents →
                </Link>
              </div>
            )}

            <div className="context-divider" />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="panel-kicker" style={{ margin: 0 }}>
                RECORDED INCIDENTS <span className="count">{filteredIncidents.length}</span>
              </span>
              <Link to="/incidents" style={{ fontSize: 12, color: "var(--action)" }}>
                Manage all
              </Link>
            </div>

            <div className="incident-list">
              {filteredIncidents.slice(0, 5).map((inc) => (
                <button
                  type="button"
                  key={inc.id}
                  className={`incident-row ${
                    selectedIncident?.id === inc.id ? "selected" : ""
                  }`}
                  onClick={() => setSelectedId(inc.id)}
                >
                  <span
                    className="incident-severity"
                    style={{ background: severityColor(inc.severity) }}
                  />
                  <div>
                    <strong>{inc.title || inc.incident_code}</strong>
                    <small>
                      {inc.location} · {inc.status}
                    </small>
                  </div>
                  <span className="incident-row-time mono">{inc.incident_code}</span>
                </button>
              ))}
            </div>
          </aside>
        </section>

        <section className="filter-strip">
          <div className="filter-title">
            <Filter size={14} />
            <span>FILTER FEED</span>
          </div>
          <div className="filter-group" style={{ flexWrap: "wrap" }}>
            <input
              aria-label="Filter incidents by title or location"
              placeholder="Search title or location…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ padding: "6px 10px", fontSize: 12 }}
            />
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
            >
              <option value="ALL">Severity: All</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">Status: All</option>
              <option value="Active">Active</option>
              <option value="Investigating">Investigating</option>
              <option value="Monitoring">Monitoring</option>
              <option value="Resolved">Resolved</option>
            </select>
            {(search || severityFilter !== "ALL" || statusFilter !== "ALL") && (
              <button
                type="button"
                className="filter-chip"
                onClick={() => {
                  setSearch("");
                  setSeverityFilter("ALL");
                  setStatusFilter("ALL");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          <div className="filter-end">
            <span className="mono">
              Showing {filteredIncidents.length} of {data.incidents.length} incidents
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
