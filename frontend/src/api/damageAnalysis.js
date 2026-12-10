import { authFetch, getAuthHeaders } from "./session";

const API_BASE_URL = "http://localhost:5000/api";

export const getDamageAnalyses = async () => {
  const response = await authFetch(`${API_BASE_URL}/damage-analysis`, {
    headers: getAuthHeaders(),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch damage analyses");
  }
  return data;
};

export const runDamageAnalysis = async (formData) => {
  const response = await authFetch(`${API_BASE_URL}/damage-analysis`, {
    method: "POST",
    headers: getAuthHeaders(false),
    body: formData,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to run damage analysis");
  }
  return data;
};

export const getRescuePlan = async (payload) => {
  const response = await authFetch(`${API_BASE_URL}/damage-analysis/rescue-plan`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch rescue plan");
  }
  return data;
};

export const estimateAnalysisPopulation = async (analysisId) => {
  const response = await authFetch(
    `${API_BASE_URL}/damage-analysis/${analysisId}/estimate-population`,
    {
      method: "POST",
      headers: getAuthHeaders(),
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to estimate population for damage analysis");
  }
  return data;
};
