import { authFetch } from "./session";
const API_URL = "http://localhost:5000/api/resources";

const getAuthHeaders = () => ({
  Authorization: `Bearer ${localStorage.getItem("token")}`,
  "Content-Type": "application/json",
});

export const getResources = async () => {
  const response = await authFetch(API_URL, {
    headers: getAuthHeaders(),
  });

  if (!response.ok) {
    throw new Error("Failed to fetch resources");
  }

  return response.json();
};

export const getResourceById = async (id) => {
  const response = await authFetch(`${API_URL}/${id}`, {
    headers: getAuthHeaders(),
  });

  if (!response.ok) {
    throw new Error("Failed to fetch resource");
  }

  return response.json();
};

export const createResource = async (resource) => {
  const response = await authFetch(API_URL, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(resource),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to create resource");
  }

  return data;
};

export const updateResource = async (id, resource) => {
  const response = await authFetch(`${API_URL}/${id}`, {
    method: "PATCH",
    headers: getAuthHeaders(),
    body: JSON.stringify(resource),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to update resource");
  }

  return data;
};

export const deleteResource = async (id) => {
  const response = await authFetch(`${API_URL}/${id}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to delete resource");
  }

  return data;
};

export const getResourceAssignments = async (resourceId) => {
  const response = await authFetch(
    `http://localhost:5000/api/resource-assignments/resource/${resourceId}`,
    {
      headers: getAuthHeaders(),
    }
  );

  if (!response.ok) {
    throw new Error("Failed to fetch resource assignments");
  }

  return response.json();
};

export const createResourceAssignment = async (assignment) => {
  const response = await authFetch(
    "http://localhost:5000/api/resource-assignments",
    {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(assignment),
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to create assignment");
  }

  return data;
};

export const getAllAssignments = async () => {
  const response = await authFetch("http://localhost:5000/api/resource-assignments", {
    headers: getAuthHeaders(),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch assignments");
  }
  return data;
};

export const getDocumentedDeployments = async () => {
  const response = await authFetch('http://localhost:5000/api/resource-assignments/documented-deployments', { headers: getAuthHeaders() });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Failed to load historical deployments');
  return data.deployments || [];
};

export const autoAllocateResources = async (payload = {}) => {
  const response = await authFetch(
    "http://localhost:5000/api/resource-assignments/auto-allocate",
    {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to compute optimal resource allocation");
  }
  return data;
};

export const updateResourceAssignment = async (id, payload) => {
  const response = await authFetch(
    `http://localhost:5000/api/resource-assignments/${id}`,
    {
      method: "PATCH",
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to update assignment");
  }
  return data;
};

export const matchNearestResources = async (payload) => {
  const response = await authFetch(`${API_URL}/nearest`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to match nearest resources");
  }
  return data;
};

export const fetchLiveOsmResources = async (payload) => {
  const response = await authFetch(`${API_URL}/live-osm`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch live OpenStreetMap resources");
  }
  return data;
};

export const importOsmResources = async (resources) => {
  const response = await authFetch(`${API_URL}/import-osm`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ resources }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to import live resources");
  }
  return data;
};
