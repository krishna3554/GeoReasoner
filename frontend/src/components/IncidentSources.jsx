export function SourceLinks({ sources = [] }) {
  return <ul style={{ margin: '10px 0', paddingLeft: 20, display: 'grid', gap: 8 }}>
    {sources.map(source => <li key={source.url}>
      <a href={source.url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent, #087e8b)' }}>{source.agency} · {source.title}</a>
      <small style={{ display: 'block', color: 'var(--muted, #64748b)' }}>{source.published_at} · {source.scope}</small>
    </li>)}
  </ul>;
}

export function DocumentedDeployments({ deployments = [] }) {
  return <section>
    <h3 style={{ fontSize: 14, marginBottom: 8 }}>Documented historical resource deployments ({deployments.length})</h3>
    <p style={{ fontSize: 12, color: 'var(--muted, #64748b)', marginBottom: 12 }}>Archived agency activity, not current stock or app-issued dispatches. Regional missions are not attributed to the satellite tile.</p>
    {!deployments.length && <p style={{ fontSize: 12 }}>No quantities established from the selected source. This does not mean no resources responded.</p>}
    <div style={{ display: 'grid', gap: 12 }}>
      {deployments.map(d => <article key={d.id || d.source_id} style={{ border: '1px solid var(--line, #cbd5e1)', padding: 12, borderRadius: 8 }}>
        <strong>{d.quantity} {d.unit} · {d.resource_name}</strong>
        <p style={{ fontSize: 12, margin: '5px 0' }}>{String(d.deployed_on).slice(0, 10)} · {d.organization}{d.personnel != null ? ` · ${d.personnel} personnel` : ''}</p>
        {d.incident_title && <p style={{ fontSize: 12 }}>{d.incident_title}</p>}
        <p style={{ fontSize: 12 }}>{d.location}. {d.mission}</p>
        <a href={d.source_url} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--accent, #087e8b)' }}>Official deployment report ↗</a>
      </article>)}
    </div>
  </section>;
}

export default function IncidentSources({ incident, deployments = [] }) {
  if (!incident?.is_historical) return null;
  return <section className="operation-panel" style={{ margin: '12px 0' }}>
    <h3>Historical evidence · {new Date(incident.occurred_at).toLocaleDateString()}</h3>
    <p style={{ fontSize: 12 }}>Not a current emergency. “Resolved” is an archival classification, not an official closure date. HIGH severity is an app triage label.</p>
    <SourceLinks sources={incident.source_reports} />
    <dl style={{ display: 'grid', gap: 8, fontSize: 12 }}>
      {(incident.report_facts || []).map(fact => <div key={fact.label}>
        <dt style={{ fontWeight: 600 }}>{fact.label}: {Number(fact.value).toLocaleString()} {fact.unit}</dt>
        <dd style={{ marginLeft: 0 }}>{fact.scope}{fact.as_of ? ` · ${fact.as_of}` : ''} · <a href={fact.source_url} target="_blank" rel="noreferrer">Source ↗</a></dd>
      </div>)}
    </dl>
    <p style={{ fontSize: 12, margin: '12px 0' }}>Map location: {incident.location_basis}</p>
    <DocumentedDeployments deployments={deployments} />
  </section>;
}
