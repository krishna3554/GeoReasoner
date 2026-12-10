import { authFetch, getAuthHeaders } from "./session";

const BASE = "http://localhost:5000/api/response-assistant";

async function request(path, { method = "GET", body, signal } = {}) {
  const response = await authFetch(`${BASE}${path}`, {
    method,
    headers: getAuthHeaders(),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || data.error || `Assistant request failed (${response.status})`);
  return data;
}

export const listAssistantSessions = (signal) => request("/sessions", { signal });
export const createAssistantSession = (body) => request("/sessions", { method: "POST", body });
export const getAssistantSession = (id, signal) => request(`/sessions/${encodeURIComponent(id)}`, { signal });
export const sendAssistantMessage = (id, body) => request(`/sessions/${encodeURIComponent(id)}/messages`, { method: "POST", body });
export const getAssistantRun = (id, signal) => request(`/runs/${encodeURIComponent(id)}`, { signal });
export const cancelAssistantRun = (id) => request(`/runs/${encodeURIComponent(id)}/cancel`, { method: "POST" });
export const applyAssistantRun = (id) => request(`/runs/${encodeURIComponent(id)}/apply`, { method: "POST" });
export const getIncidentEvents = (id, signal) => request(`/incidents/${encodeURIComponent(id)}/events`, { signal });
export const getAssistantHealth = (signal) => request("/health", { signal });

export async function getAssistantMap(id) {
  const response = await authFetch(`${BASE}/runs/${encodeURIComponent(id)}/map.svg`, {
    headers: getAuthHeaders(false), expectJson: false,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message || "Unable to export the incident map");
  }
  return response.blob();
}
