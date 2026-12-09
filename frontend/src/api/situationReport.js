import { authFetch, getAuthHeaders } from "./session";

const API_BASE_URL = "http://localhost:5000/api";

export const getLatestSituationReport = async () => {
  const response = await authFetch(`${API_BASE_URL}/situation-report/latest`, {
    headers: getAuthHeaders(),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to load latest situation report");
  }
  return data;
};

export const generateSituationReport = async (payload = {}) => {
  const response = await authFetch(`${API_BASE_URL}/situation-report`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data.message || "Failed to generate situation report");
    err.status = response.status;
    err.detail = data.detail;
    throw err;
  }
  return data;
};

export const listSituationReports = async () => {
  const response = await authFetch(`${API_BASE_URL}/situation-report`, { headers: getAuthHeaders() });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Failed to load report history");
  return data;
};
