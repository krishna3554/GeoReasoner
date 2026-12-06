import { authFetch, getAuthHeaders } from "./session";

const API_BASE_URL = "http://localhost:5000/api";

export const getRoutes = async () => {
  const response = await authFetch(`${API_BASE_URL}/routes`, {
    headers: getAuthHeaders(),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch routes");
  }
  return data;
};

export const planRoute = async (payload) => {
  const response = await authFetch(`${API_BASE_URL}/routes/plan`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to plan route");
  }
  return data;
};

export const deleteRoute = async (id) => {
  const response = await authFetch(`${API_BASE_URL}/routes/${id}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to delete route");
  }
  return data;
};
