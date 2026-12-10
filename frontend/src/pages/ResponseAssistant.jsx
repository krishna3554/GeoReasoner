import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bot, Check, Download, LoaderCircle, MapPin, Plus, Send, Square, Truck } from "lucide-react";
import AssistantMap from "../components/AssistantMap";
import { getIncidents } from "../api/incidents";
import { applyAssistantRun, cancelAssistantRun, createAssistantSession, getAssistantMap, getAssistantRun, getAssistantSession, listAssistantSessions, sendAssistantMessage } from "../api/responseAssistant";
import "../components/operations.css";
import "./responseAssistant.css";

const ACTIVE = ["queued", "running"];
const CAN_WRITE = ["ADMIN", "INCIDENT_COMMANDER", "ANALYST", "RESPONSE_TEAM"];
const CAN_APPLY = ["ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"];
const display = (value, suffix = "") => value === null || value === undefined ? "Unknown" : `${Number(value).toLocaleString()}${suffix}`;
const readable = (value) => String(value || "unknown").replaceAll("_", " ");
const safeUrl = (url) => typeof url === "string" && /^https?:\/\//i.test(url);

function saveFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function EvidenceLinks({ ids = [] }) {
  return ids.length ? <span className="assistant-citations">{ids.map((id) => <a key={id} href={`#evidence-${id}`}>[{id}]</a>)}</span> : null;
}

function ContextFeed({ label, feed }) {
  return <details className="assistant-details"><summary>{label}<span className="assistant-badge">{readable(feed?.status || "not requested")}</span></summary>
    <p className="assistant-caption">{feed?.source || "Source pending"}{feed?.fetched_at ? ` · Fetched ${new Date(feed.fetched_at).toLocaleString()}` : ""}</p>
    {feed?.coverage && <p className="assistant-notice"><strong>Source coverage:</strong> {typeof feed.coverage === "string" ? feed.coverage : feed.coverage.note || JSON.stringify(feed.coverage)}</p>}
    {feed?.error && <p className="assistant-notice">{feed.error}</p>}
    {(feed?.items || []).map((item, index) => <article className="assistant-feed-item" key={item.id || index}>
      <strong>{item.title || item.headline || item.collection || item.platform || item.id || `${label} ${index + 1}`}</strong>
      <p>{item.description || item.summary || item.event || item.note}</p>
      <small>{item.observed_at || item.acquired_at || item.datetime || item.effective || item.published_at || "Observation date unavailable"}{(item.cloud_cover_percent ?? item.cloud_cover) != null ? ` · Cloud ${item.cloud_cover_percent ?? item.cloud_cover}%` : ""}</small>
      {item.spatial_match && <small>Spatial relevance: {readable(item.spatial_match)}</small>}
      {item.assessment_status && <small>Assessment: {readable(item.assessment_status)}</small>}
      {item.caveat && <p className="assistant-notice">{item.caveat}</p>}
      {safeUrl(item.url || item.source_url) && <a href={item.url || item.source_url} target="_blank" rel="noreferrer">View source ↗</a>}
    </article>)}
    {!feed?.items?.length && <p className="assistant-caption">No matching records returned. Availability does not establish observed damage.</p>}
  </details>;
}

function ResponsePlan({ plan, run, country, canApply, applying, onApply, onDownloadMap, onPickLocation }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const interval = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(interval); }, []);
  const resources = plan.resources || {};
  const population = plan.population || {};
  const routes = plan.routes || [];
  const applicable = (plan.proposed_allocations || []).length > 0;
  const stale = Boolean(plan.generated_at && now - new Date(plan.generated_at).getTime() > 30 * 60 * 1000);
  return <div className="assistant-plan">
    <section className="assistant-plan-summary">
      <div className="assistant-section-heading"><div><p className="panel-kicker">INCIDENT RESPONSE PLAN</p><h2>{plan.incident?.title || "Response assessment"}</h2></div><span className="assistant-badge">{readable(run?.status || "saved")}</span></div>
      <p>{plan.summary || "The response workflow has returned the source records below."}</p>
      <div className="assistant-tags"><span>{plan.incident?.country || "Jurisdiction unknown"}</span><span>{plan.incident?.type || "Hazard unknown"}</span><span>{plan.incident?.severity || "Severity unknown"}</span><span>{readable(plan.incident?.verification_status || "reported")}</span></div>
      <div className="assistant-plan-actions">
        <button type="button" className="operations-btn" onClick={onDownloadMap} disabled={!run?.id}><Download size={14} />Map SVG</button>
        <button type="button" className="operations-btn" onClick={() => saveFile(new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" }), `response-plan-${run?.id || "saved"}.json`)}><Download size={14} />Plan JSON</button>
        {plan.incident?.id && <Link className="operations-btn" to={`/map?incident=${encodeURIComponent(plan.incident.id)}`}>Open operational map</Link>}
      </div>
      {stale && <p className="assistant-notice">This plan is more than 30 minutes old. Send a follow-up to refresh resources and routes before applying allocations.</p>}
    </section>
    <AssistantMap plan={plan} country={plan.incident?.country || country} />
    {plan.questions?.length > 0 && <section className="assistant-notice" role="status"><strong>Clarification needed</strong><ul>{plan.questions.map((question, index) => <li key={index}>{typeof question === "string" ? question : question.question || question.message}</li>)}</ul><p>Reply in the conversation to continue.</p>{(plan.location_candidates || []).map((candidate, index) => <button type="button" className="operations-btn" key={index} onClick={() => onPickLocation(candidate)}>{candidate.label || `${candidate.latitude}, ${candidate.longitude}`}</button>)}</section>}
    <div className="assistant-stat-grid">
      <section className="assistant-data-card"><p className="panel-kicker">POPULATION EXPOSURE</p><strong className="assistant-stat">{display(population.estimated_population)}</strong><p>Estimated residents within the selected area</p><small>{population.data_source || "Source unavailable"}{population.data_year ? ` · Dataset ${population.data_year}` : ""} · {readable(population.status)}</small><p className="assistant-caption">{population.disclaimer || "Exposure is a residential baseline, not a verified casualty or affected-person count."}</p>{population.reported_affected_people != null && <p>Reported affected: <strong>{display(population.reported_affected_people)}</strong></p>}{population.error && <p className="assistant-notice">{population.error}</p>}</section>
      <section className="assistant-data-card"><p className="panel-kicker">RESPONSE COVERAGE</p><strong className="assistant-stat">{resources.registry?.length || 0}</strong><p>Matching registry units</p><small>{resources.facilities?.length || 0} mapped facilities · {routes.filter((route) => route.reachable).length} reachable routes</small><p className="assistant-caption">Mapped facilities require contact and availability verification. Dispatch applies to eligible registry units only.</p><p>{display(population.area_km2, " km²")} selected area · {readable(population.geometry_kind || plan.area?.properties?.basis)}</p></section>
    </div>
    <section className="assistant-data-card"><div className="assistant-section-heading"><h2>Recommended actions</h2><span className="assistant-badge">Evidence linked</span></div>{!plan.actions?.length && <p className="assistant-caption">No grounded recommendations available yet.</p>}<ol className="assistant-action-list">{(plan.actions || []).map((action, index) => <li key={index}><strong>{action.action}</strong><EvidenceLinks ids={action.evidence_ids} /><p>{action.rationale}</p></li>)}</ol></section>
    <section className="assistant-data-card"><h2>Resource requirements</h2><div className="assistant-table-wrap"><table><thead><tr><th>Capability</th><th>Quantity</th><th>Basis</th></tr></thead><tbody>{(resources.requirements || []).map((requirement, index) => <tr key={index}><td>{readable(requirement.capability)}</td><td>{requirement.quantity == null ? "Needs assessment" : `${display(requirement.quantity)} ${requirement.unit || ""}`}</td><td>{requirement.basis}<EvidenceLinks ids={requirement.evidence_ids} /></td></tr>)}</tbody></table></div>{!resources.requirements?.length && <p className="assistant-caption">Requirements await sufficient incident evidence.</p>}{resources.shortfalls?.length > 0 && <div className="assistant-notice"><strong>Unmet needs</strong><ul>{resources.shortfalls.map((shortfall, index) => <li key={index}>{typeof shortfall === "string" ? shortfall : shortfall.message || `${readable(shortfall.capability)}: ${shortfall.quantity ?? shortfall.shortfall ?? "quantity unknown"}`}</li>)}</ul></div>}</section>
    <section className="assistant-data-card"><div className="assistant-section-heading"><h2>Units and road routes</h2>{canApply && <button type="button" className="operations-btn operations-btn-primary" disabled={applying || stale || !applicable || !["completed", "partial"].includes(run?.status) || Boolean(run?.applied_at || run?.plan?.applied_at)} onClick={onApply}><Truck size={14} />{applying ? "Applying…" : run?.applied_at || run?.plan?.applied_at ? "Allocation applied" : `Apply ${plan.proposed_allocations?.length || 0} eligible allocation(s)`}</button>}</div><p className="assistant-caption">Review route clearance and capacity before applying. Travel times are planning estimates. Only availability-verified units with eligible proposals can be applied.</p>{plan.proposed_allocations?.length > 0 && <div className="assistant-proposals"><strong>Proposed initial reservations</strong>{plan.proposed_allocations.map((proposal, index) => <p key={index}>{resources.registry?.find((resource) => String(resource.id) === String(proposal.resource_id))?.name || proposal.resource_id}: {display(proposal.quantity)} {proposal.unit || "unit"} · {readable(proposal.capability)}</p>)}</div>}<div className="assistant-table-wrap"><table><thead><tr><th>Registry unit</th><th>Available</th><th>Route</th><th>Distance / ETA</th></tr></thead><tbody>{(resources.registry || []).map((resource) => { const route = routes.find((item) => String(item.resource_id) === String(resource.id)); return <tr key={resource.id}><td><strong>{resource.name}</strong><small>{Array.isArray(resource.capabilities) ? resource.capabilities.join(", ") : resource.category || resource.type}</small><small>{resource.availability_verified ? "Availability verified" : "Availability requires verification"}</small></td><td>{display(resource.available_quantity)}</td><td>{route ? route.reachable ? readable(route.road_status || "advisory") : "Unreachable" : "Not computed"}{route?.error && <small>{route.error}</small>}</td><td>{route?.reachable ? `${display(route.distance_km, " km")} / ${display(route.eta_minutes, " min")}` : "Unknown"}</td></tr>; })}</tbody></table></div>{!resources.registry?.length && <p className="assistant-caption">No eligible registered units found. No units have been invented.</p>}
      {resources.facilities?.length > 0 && <details className="assistant-details"><summary>Nearby mapped facilities ({resources.facilities.length})<span className="assistant-badge">Availability unknown</span></summary>{resources.facilities.map((facility, index) => { const route = routes.find((item) => String(item.resource_id) === `osm:${facility.osm_id}`); return <article className="assistant-feed-item" key={facility.osm_id || index}><strong>{facility.name || "Unnamed facility"}</strong><p>{facility.type || facility.category} · {display(facility.distance_km, " km")} away</p>{route && <p>{route.reachable ? `Advisory route: ${display(route.distance_km, " km")} / ${display(route.eta_minutes, " min")} · ${readable(route.road_status)}` : `No reachable road route${route.error ? `: ${route.error}` : ""}`}</p>}<small>OpenStreetMap facility record; staffing, supplies, capacity, and accessibility unverified. Facility routes do not authorize allocation.</small></article>; })}</details>}
    </section>
    <ContextFeed label="Official alerts" feed={plan.context?.alerts} /><ContextFeed label="Imagery catalogue" feed={plan.context?.imagery} />
    <section className="assistant-data-card"><h2>Sources and freshness</h2><div className="assistant-evidence-list">{(plan.evidence || []).map((evidence) => <article id={`evidence-${evidence.id}`} key={evidence.id}><div><strong>[{evidence.id}] {evidence.label || evidence.source}</strong><span className="assistant-badge">{readable(evidence.status)}</span></div><small>{evidence.source}{evidence.fetched_at ? ` · Fetched ${new Date(evidence.fetched_at).toLocaleString()}` : " · Fetch time unavailable"}</small>{safeUrl(evidence.source_url) && <a href={evidence.source_url} target="_blank" rel="noreferrer">Open source ↗</a>}</article>)}</div>{!plan.evidence?.length && <p className="assistant-caption">No external evidence available for this plan.</p>}{plan.caveats?.length > 0 && <ul className="assistant-caveats">{plan.caveats.map((caveat, index) => <li key={index}>{typeof caveat === "string" ? caveat : caveat.message}</li>)}</ul>}<p className="assistant-caption">Generated {plan.generated_at ? new Date(plan.generated_at).toLocaleString() : "at an unknown time"}. Reassess as field conditions change.</p></section>
  </div>;
}

export default function ResponseAssistant() {
  const [params, setParams] = useSearchParams();
  const user = JSON.parse(localStorage.getItem("user") || "null");
  const canWrite = CAN_WRITE.includes(user?.role);
  const canReportNew = ["ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"].includes(user?.role);
  const canApply = CAN_APPLY.includes(user?.role);
  const storageKey = `georeasoner:assistant:${user?.id || user?.email || "current"}`;
  const [sessionId, setSessionId] = useState(() => params.get("session") || (params.get("incident") ? "" : localStorage.getItem(storageKey) || ""));
  const [sessions, setSessions] = useState([]);
  const [messages, setMessages] = useState([]);
  const [run, setRun] = useState(null);
  const [plan, setPlan] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [incidentId, setIncidentId] = useState(params.get("incident") || "");
  const [country, setCountry] = useState("IN");
  const [message, setMessage] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [showCoordinates, setShowCoordinates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const bottom = useRef(null);
  const skipHydration = useRef(false);
  const pendingSubmission = useRef(null);
  const active = ACTIVE.includes(run?.status);

  const refreshSessions = useCallback(async () => {
    const data = await listAssistantSessions(); setSessions(data.sessions || []);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    listAssistantSessions(controller.signal).then((data) => {
      setSessions(data.sessions || []);
      const linkedIncident = new URLSearchParams(window.location.search).get("incident");
      const existing = linkedIncident && (data.sessions || []).find((session) => String(session.incident_id) === linkedIncident);
      if (existing) { setSessionId(existing.id); localStorage.setItem(storageKey, existing.id); setParams({ session: existing.id }); }
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    getIncidents().then((data) => { if (!controller.signal.aborted) {
      setIncidents(data.incidents || []);
      const linkedIncident = new URLSearchParams(window.location.search).get("incident");
      const chosen = (data.incidents || []).find((incident) => String(incident.id) === linkedIncident);
      if (["IN", "US"].includes(chosen?.country)) setCountry(chosen.country);
    } }).catch(() => {});
    return () => controller.abort();
  }, [setParams, storageKey]);

  useEffect(() => {
    if (!sessionId) return;
    if (skipHydration.current) { skipHydration.current = false; return; }
    const controller = new AbortController();
    getAssistantSession(sessionId, controller.signal).then((data) => {
      setMessages(data.messages || []);
      const latestRun = [...(data.runs || [])].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null;
      setRun(latestRun); setPlan(data.latest_plan || latestRun?.plan || null);
      if (data.session?.incident_id) setIncidentId(String(data.session.incident_id));
      const savedCountry = data.latest_plan?.incident?.country || latestRun?.plan?.incident?.country;
      if (["IN", "US"].includes(savedCountry)) setCountry(savedCountry);
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [sessionId]);

  useEffect(() => {
    if (!run?.id || !active) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const data = await getAssistantRun(run.id, controller.signal);
        if (controller.signal.aborted) return;
        setRun(data.run);
        if (data.run.plan) setPlan(data.run.plan);
        if (ACTIVE.includes(data.run.status)) timer = setTimeout(poll, 2000);
        else {
          const detail = await getAssistantSession(sessionId, controller.signal);
          if (!controller.signal.aborted) { setMessages(detail.messages || []); if (detail.latest_plan) setPlan(detail.latest_plan); }
          refreshSessions().catch(() => {});
        }
      } catch (failure) {
        if (!controller.signal.aborted) { setError(failure.message); timer = setTimeout(poll, 5000); }
      }
    }
    timer = setTimeout(poll, 500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [run?.id, active, sessionId, refreshSessions]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [messages.length, run?.stage]);

  function selectSession(id) {
    setSessionId(id); setMessages([]); setRun(null); setPlan(null); setError(""); setNotice("");
    if (id) { localStorage.setItem(storageKey, id); setParams({ session: id }); }
    else { localStorage.removeItem(storageKey); setIncidentId(""); setParams({}); }
  }

  async function send(event) {
    event.preventDefault();
    if (!canWrite || !message.trim() || busy || active) return;
    if (!sessionId && !incidentId && !canReportNew) { setError("Analysts can assess existing incidents. Select an incident context before sending."); return; }
    let location;
    if (latitude !== "" || longitude !== "") {
      const lat = Number(latitude), lon = Number(longitude);
      if (latitude === "" || longitude === "" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { setError("Enter valid latitude (-90 to 90) and longitude (-180 to 180), or clear both fields."); return; }
      location = { latitude: lat, longitude: lon };
    }
    setBusy(true); setError(""); setNotice("");
    const text = message.trim();
    try {
      let id = sessionId;
      if (!id) {
        const created = await createAssistantSession({ incident_id: incidentId || undefined, title: text.slice(0, 100) });
        id = created.session.id; setSessions((previous) => [created.session, ...previous]); skipHydration.current = true; setSessionId(id); localStorage.setItem(storageKey, id); setParams({ session: id });
      }
      const fingerprint = JSON.stringify({ id, text, country, location });
      if (pendingSubmission.current?.fingerprint !== fingerprint) pendingSubmission.current = { fingerprint, key: crypto.randomUUID() };
      const submitted = await sendAssistantMessage(id, { message: text, country, ...(location ? { location } : {}), idempotency_key: pendingSubmission.current.key });
      pendingSubmission.current = null;
      setMessages((previous) => [...previous, { id: `pending-${submitted.run_id}`, role: "user", content: text, created_at: new Date().toISOString() }]);
      setRun({ id: submitted.run_id, status: "queued", stage: "Preparing response", steps: [] });
      setMessage(""); refreshSessions().catch(() => {});
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function cancel() {
    try { const data = await cancelAssistantRun(run.id); setRun(data.run || { ...run, status: "cancelled" }); setNotice("Response workflow cancelled."); }
    catch (failure) { setError(failure.message); }
  }

  async function apply() {
    setApplying(true); setError("");
    try {
      const result = await applyAssistantRun(run.id);
      setRun(result.run || { ...run, applied_at: new Date().toISOString() });
      if (result.run?.plan) setPlan(result.run.plan);
      setNotice(result.message || `Applied ${result.assignments?.length || 0} eligible allocation(s).`);
      window.dispatchEvent(new Event("operations:changed"));
    } catch (failure) { setError(failure.message); }
    finally { setApplying(false); }
  }

  async function downloadMap() {
    try { saveFile(await getAssistantMap(run.id), `incident-response-${run.id}.svg`); }
    catch (failure) { setError(failure.message); }
  }

  return <div className="dashboard-page operations-page assistant-page">
    <header className="topbar"><div className="topbar-center"><Bot size={16} /><span>RESPONSE ASSISTANT</span></div><div className="topbar-actions"><span className="assistant-region">INDIA + UNITED STATES</span></div></header>
    <div className="assistant-content"><header className="operations-heading"><div><p className="eyebrow">FROM INCIDENT REPORT TO RESPONSE PLAN</p><h1>Coordinate with context.</h1><p>Report an incident. Review grounded resources, population exposure, routes, and mapped evidence in one place.</p></div><button type="button" className="operations-btn" disabled={active || busy} onClick={() => selectSession("")}><Plus size={15} />New conversation</button></header>
      {error && <div className="operation-error" role="alert">{error}</div>}{notice && <div className="assistant-success" role="status"><Check size={16} />{notice}</div>}
      <div className="assistant-layout"><section className="assistant-conversation" aria-label="Incident conversation">
        <div className="assistant-conversation-header"><h2><Bot size={18} />Response conversation</h2><label className="operation-field">Saved conversations<select aria-label="Saved conversations" value={sessionId} disabled={active || busy} onChange={(event) => selectSession(event.target.value)}><option value="">New conversation</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.title || `Conversation ${session.id}`}</option>)}</select></label></div>
        <div className="assistant-messages" aria-live="polite" aria-relevant="additions text">
          {!messages.length && <div className="assistant-welcome"><div className="assistant-welcome-icon"><Bot size={28} /></div><h3>What is happening on the ground?</h3><p>Include the location, hazard, time, and any observed impact. The assistant checks available records and asks for missing details.</p><button type="button" disabled={!canWrite} onClick={() => setMessage(country === "IN" ? "Flooding has been reported near Pune, India. Assess available rescue resources, exposed population, and road access. Ask me for any location details you need." : "Flooding has been reported near Houston, Texas, United States. Assess available rescue resources, exposed population, and road access. Ask me for any location details you need.")}>Try an incident report →</button></div>}
          {messages.map((item, index) => <article key={item.id || index} className={`assistant-message ${item.role === "user" ? "is-user" : "is-assistant"}`}><div><strong>{item.role === "user" ? "You" : "GeoReasoner"}</strong><small>{item.created_at ? new Date(item.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</small></div><p>{typeof item.content === "string" ? item.content : item.message || item.content?.text || "Structured response available in the plan."}</p></article>)}
          {run && <section className="assistant-progress" role="status"><strong>{active ? <LoaderCircle className="assistant-spinner" size={15} /> : <Check size={15} />}{readable(run.stage || run.status)}</strong><span className="assistant-caption">{readable(run.status)}</span>{(Array.isArray(run.steps) ? run.steps : Object.entries(run.steps || {}).map(([name, step]) => ({ name, ...(typeof step === "object" ? step : { status: step }) }))).map((step, index) => <div key={step.id || index}><span>{readable(step.label || step.name || step.stage || `Step ${index + 1}`)}</span><small>{readable(step.status)}</small></div>)}{run.error && <p className="assistant-notice">{typeof run.error === "string" ? run.error : run.error.message}</p>}{active && canWrite && <button type="button" className="operations-btn" onClick={cancel}><Square size={12} />Cancel workflow</button>}</section>}
          <div ref={bottom} />
        </div>
        {canWrite ? <form className="assistant-composer" onSubmit={send}>
          <div className="assistant-composer-fields" role="region" aria-label="Incident report fields" tabIndex={0}>
            <div className="assistant-composer-options">
              <label>Jurisdiction<select value={country} disabled={active || busy} onChange={(event) => setCountry(event.target.value)}><option value="IN">India</option><option value="US">United States</option></select></label>
              {!sessionId && <label>Incident context<select value={incidentId} onChange={(event) => { setIncidentId(event.target.value); const chosen = incidents.find((incident) => String(incident.id) === event.target.value); if (["IN", "US"].includes(chosen?.country)) setCountry(chosen.country); }}><option value="">{canReportNew ? "New incident report" : "Select an existing incident"}</option>{incidents.map((incident) => <option key={incident.id} value={incident.id}>{incident.incident_code} · {incident.title}</option>)}</select></label>}
            </div>
            <button type="button" className="assistant-location-toggle" aria-expanded={showCoordinates} onClick={() => setShowCoordinates(!showCoordinates)}><MapPin size={13} />{showCoordinates ? "Hide coordinate fields" : "Add precise coordinates (optional)"}</button>
            {showCoordinates && <div className="assistant-coordinate-fields"><label>Latitude<input type="number" step="any" min="-90" max="90" value={latitude} onChange={(event) => setLatitude(event.target.value)} placeholder="e.g. 18.52" /></label><label>Longitude<input type="number" step="any" min="-180" max="180" value={longitude} onChange={(event) => setLongitude(event.target.value)} placeholder="e.g. 73.86" /></label></div>}
            <label className="assistant-message-label" htmlFor="assistant-message">Incident report or follow-up</label>
            <textarea id="assistant-message" rows={4} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Describe the incident or clarify the location…" disabled={busy || active} maxLength={8000} aria-describedby="assistant-message-help" required />
          </div>
          <div className="assistant-composer-footer">
            <small id="assistant-message-help">{!canReportNew && !sessionId && !incidentId ? "Analyst access: select an existing incident above." : "AI recommendations are advisory. Unknown information stays visible."}</small>
            <button className="operations-btn operations-btn-primary" type="submit" disabled={busy || active || !message.trim() || (!canReportNew && !sessionId && !incidentId)}>{busy || active ? <LoaderCircle className="assistant-spinner" size={15} /> : <Send size={15} />}{busy ? "Sending…" : active ? "Working…" : "Assess incident"}</button>
          </div>
        </form> : <div className="assistant-notice">Viewer access: inspect saved conversations and response plans. A response team, analyst, commander, or administrator can report incidents.</div>}
      </section><div className="assistant-results">{plan ? <ResponsePlan plan={plan} run={run} country={country} onPickLocation={(candidate) => { setLatitude(String(candidate.latitude)); setLongitude(String(candidate.longitude)); if (["IN", "US"].includes(candidate.country)) setCountry(candidate.country); setShowCoordinates(true); setMessage(`Use the selected location: ${candidate.label || "the coordinates provided"}. Continue the incident assessment.`); }} canApply={canApply} applying={applying} onApply={apply} onDownloadMap={downloadMap} /> : <><AssistantMap country={country} /><section className="assistant-plan-placeholder"><h2>Your incident response plan appears here</h2><p>The workflow gathers available evidence, estimates population exposure, finds resource candidates, and computes road routes. Source failures and missing information remain visible.</p><div><span>01 · Incident & location</span><span>02 · Population & evidence</span><span>03 · Resources & routes</span><span>04 · Response plan</span></div></section></>}</div></div>
    </div>
  </div>;
}
