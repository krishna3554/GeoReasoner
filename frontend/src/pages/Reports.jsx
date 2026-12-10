import { useEffect, useState } from "react";
import { Download, FileText } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { SourceLinks, DocumentedDeployments } from "../components/IncidentSources";
import { getIncidents } from "../api/incidents";
import { generateSituationReport, listSituationReports } from "../api/situationReport";
import "../components/operations.css";

const CAN_GENERATE_ROLES = ["ADMIN", "INCIDENT_COMMANDER", "ANALYST"];

export default function Reports() {
  const [searchParams] = useSearchParams();
  const requestedIncident = searchParams.get("incident");
  const user = JSON.parse(localStorage.getItem("user") || "null");
  const canGenerate = CAN_GENERATE_ROLES.includes(user?.role);

  const [reports, setReports] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [selected, setSelected] = useState(null);
  const [incidentId, setIncidentId] = useState(requestedIncident || "ALL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([listSituationReports(), getIncidents()])
      .then(([r, i]) => {
        if (active) {
          setReports(r.reports || []);
          setIncidents(i.incidents || []);
          const requested = (i.incidents || []).find(item => item.id === requestedIncident);
          setSelected((r.reports || []).find(report => requested && [requested.id, requested.incident_code].includes(report.incident_id)) || (r.reports || [])[0] || null);
        }
      })
      .catch((e) => {
        if (active) setError(e.message || "Failed to load situation reports");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestedIncident]);

  async function generate() {
    if (!canGenerate) return;
    setBusy(true);
    setError("");
    try {
      const report = await generateSituationReport({ incident_id: incidentId });
      setSelected(report);
      setReports((prev) => [report, ...prev]);
    } catch (e) {
      setError(e.message || "Failed to generate situation report");
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!selected) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(selected, null, 2)], { type: "application/json" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `situation-report-${selected.id || "draft"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="dashboard-page operations-page">
      <header className="topbar">
        <div className="topbar-brand">
          <span className="brand-mark">G</span>
          <div>
            <strong>GeoReasoner</strong>
            <span>Reports</span>
          </div>
        </div>
        <div className="topbar-center">
          <span className="live-dot" />
          <span>SITUATION BRIEFINGS</span>
        </div>
      </header>

      <div className="dashboard-content">
        <header className="operations-heading">
          <div>
            <p className="eyebrow">GROUNDED AI REPORTING</p>
            <h1>Situation reports</h1>
            <p>
              Persisted briefings synthesized directly from saved damage assessments, route plans, and applied resource allocations.
            </p>
          </div>
        </header>

        {error && (
          <div role="alert" className="operation-error">
            {error}
          </div>
        )}

        <section className="operation-panel" style={{ marginBottom: 18 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
            <label className="operation-field" style={{ marginBottom: 0, flex: "1 1 280px" }}>
              Report scope
              <select value={incidentId} onChange={(e) => setIncidentId(e.target.value)}>
                <option value="ALL">Latest operational overview</option>
                {incidents.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.incident_code ? `${i.incident_code} · ` : ""}
                    {i.title}
                  </option>
                ))}
              </select>
            </label>

            {canGenerate ? (
              <button
                type="button"
                className="operations-btn operations-btn-primary"
                disabled={busy || loading}
                onClick={generate}
              >
                <FileText size={15} />
                {busy ? "Generating…" : "Generate situation report"}
              </button>
            ) : (
              <span className="lede" style={{ fontSize: 12, margin: 0 }}>
                Read-only role ({user?.role || "VIEWER"}): report generation requires Analyst, Incident Commander, or Admin access.
              </span>
            )}
          </div>
          <p className="lede" style={{ fontSize: 12, marginTop: 12 }}>
            AI-assisted summaries and action rankings are advisory. Verify underlying damage certainty and field conditions before dispatch.
          </p>
        </section>

        <div className="operations-grid-2">
          <article className="operation-panel">
            {selected ? (
              <>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                    flexWrap: "wrap",
                    paddingBottom: 14,
                    borderBottom: "1px solid var(--line)",
                    marginBottom: 16,
                  }}
                >
                  <div>
                    <p className="panel-kicker">REPORT #{selected.id} · SCOPE {selected.incident_id}</p>
                    <h2 style={{ margin: 0 }}>{selected.structured_input?.report_kind === 'historical_evidence_digest' ? 'Historical Evidence Digest' : 'Incident Situation Briefing'}</h2>
                    <small style={{ color: "var(--muted)" }}>
                      {selected.created_at ? new Date(selected.created_at).toLocaleString() : ""}
                    </small>
                  </div>
                  <button type="button" className="operations-btn" onClick={download}>
                    <Download size={14} />
                    Download JSON
                  </button>
                </div>

                {selected.structured_input?.official_records && <>
                  <p className="operation-caveat">Historical case · deterministic source digest, not an agency-issued report or a current dispatch recommendation.</p>
                  <SourceLinks sources={selected.structured_input.official_records.source_reports} />
                </>}

                <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.6, marginBottom: 16 }}>
                  {selected.situation_summary}
                </p>

                {selected.structured_input?.damage_summary?.population_impact && (
                  <div
                    style={{
                      border: "1px solid var(--line)",
                      background: "#FAF8F4",
                      borderRadius: 8,
                      padding: "12px 14px",
                      marginBottom: 18,
                    }}
                  >
                    <p className="panel-kicker" style={{ marginBottom: 4 }}>
                      POPULATION EXPOSURE BASELINE
                    </p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "baseline" }}>
                      <strong style={{ fontSize: 20 }}>
                        ~{Number(
                          selected.structured_input.damage_summary.population_impact.estimated_population_affected || 0
                        ).toLocaleString()}{" "}
                        residents
                      </strong>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>
                        {selected.structured_input.damage_summary.population_impact.source}
                        {selected.structured_input.damage_summary.population_impact.area_km2 != null
                          ? ` · ${selected.structured_input.damage_summary.population_impact.area_km2} km²`
                          : ""}
                        {selected.structured_input.damage_summary.population_impact.density_per_km2 != null
                          ? ` · ${Math.round(
                              selected.structured_input.damage_summary.population_impact.density_per_km2
                            ).toLocaleString()}/km²`
                          : ""}
                      </span>
                    </div>
                    <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, marginBottom: 0 }}>
                      {selected.structured_input.damage_summary.population_impact.note}
                    </p>
                  </div>
                )}

                {selected.structured_input?.report_kind === 'historical_evidence_digest' && <DocumentedDeployments deployments={selected.structured_input.documented_deployments} />}

                <h2 style={{ marginBottom: 10 }}>Recommended actions</h2>
                <ol style={{ paddingLeft: 20, margin: 0, display: "grid", gap: 10 }}>
                  {[...(selected.recommended_actions || [])]
                    .sort((a, b) => Number(a.priority || 99) - Number(b.priority || 99))
                    .map((a, i) => (
                      <li key={i} style={{ lineHeight: 1.5 }}>
                        <strong>
                          P{a.priority ?? i + 1}: {a.action}
                        </strong>
                        <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 3 }}>
                          {a.rationale}
                        </p>
                      </li>
                    ))}
                </ol>

                {selected.confidence_caveats && (
                  <p className="operation-caveat">
                    <strong>Confidence caveats:</strong> {selected.confidence_caveats}
                  </p>
                )}

                <details style={{ marginTop: 16 }}>
                  <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
                    Structured source records
                  </summary>
                  <pre
                    style={{
                      overflow: "auto",
                      background: "#FAF8F4",
                      border: "1px solid var(--line)",
                      borderRadius: 5,
                      padding: 12,
                      marginTop: 8,
                      fontSize: 12,
                    }}
                  >
                    {JSON.stringify(selected.structured_input, null, 2)}
                  </pre>
                </details>
              </>
            ) : (
              <p className="lede">
                {loading
                  ? "Loading saved situation reports…"
                  : "No saved reports yet. Select an incident scope above to generate a grounded report."}
              </p>
            )}
          </article>

          <aside className="operation-panel">
            <p className="panel-kicker">HISTORY ({reports.length})</p>
            <h2>Saved reports</h2>
            {reports.length === 0 && !loading && (
              <p className="lede" style={{ fontSize: 13 }}>
                Generated reports will appear here automatically.
              </p>
            )}
            {reports.map((r) => (
              <button
                type="button"
                className={`operation-row ${selected?.id === r.id ? "active" : ""}`}
                key={r.id}
                onClick={() => setSelected(r)}
              >
                <strong>
                  Report #{r.id} · {r.incident_id}
                </strong>
                <small>{r.created_at ? new Date(r.created_at).toLocaleString() : ""}</small>
              </button>
            ))}
          </aside>
        </div>
      </div>
    </div>
  );
}
