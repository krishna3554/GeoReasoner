const API_BASE_URL = "http://localhost:5000/api";

const getAuthHeaders = (isJson = true) => {
  const headers = {
    Authorization: `Bearer ${localStorage.getItem("token")}`,
  };
  if (isJson) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
};

export const getDamageAnalyses = async () => {
  const response = await fetch(`${API_BASE_URL}/damage-analysis`, {
    headers: getAuthHeaders(),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch damage analyses");
  }
  return data;
};

export const runDamageAnalysis = async (formData) => {
  const response = await fetch(`${API_BASE_URL}/damage-analysis`, {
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
  const response = await fetch(`${API_BASE_URL}/damage-analysis/rescue-plan`, {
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
