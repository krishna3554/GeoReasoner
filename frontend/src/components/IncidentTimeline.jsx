import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { getIncidentEvents } from "../api/responseAssistant";

export default function IncidentTimeline({ incidentId }) {
  const [state, setState] = useState({ events: [], loading: true, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    getIncidentEvents(incidentId, controller.signal)
      .then((data) => setState({ events: data.events || [], loading: false, error: "" }))
      .catch((error) => {
        if (!controller.signal.aborted) setState({ events: [], loading: false, error: error.message });
      });
    return () => controller.abort();
  }, [incidentId]);
  return <div className="incident-event-history">
    <p className="panel-kicker">INCIDENT TIMELINE</p>
    {state.loading && <p role="status">Loading recorded events…</p>}
    {state.error && <p role="alert">Event history unavailable: {state.error}</p>}
    {!state.loading && !state.error && !state.events.length && <p>No event history recorded yet.</p>}
    {state.events.map((event) => <article key={event.id}>
      <Clock size={14} aria-hidden="true" />
      <div><strong>{event.message || event.event_type}</strong><small>{event.actor_name || event.source || "System"}{event.created_at ? ` · ${new Date(event.created_at).toLocaleString()}` : ""}</small></div>
    </article>)}
  </div>;
}
