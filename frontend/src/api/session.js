export const clearSession = () => {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
};

export const isTokenExpired = (token) => {
  if (!token || typeof token !== "string") return true;
  const parts = token.split(".");
  if (parts.length !== 3) return true;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64));
    if (typeof payload.exp !== "number") return false;
    return payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
};

export const getAuthHeaders = (isJson = true) => {
  const headers = {
    Authorization: `Bearer ${localStorage.getItem("token")}`,
  };
  if (isJson) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
};

export const authFetch = async (url, options = {}) => {
  const { expectJson = true, ...fetchOptions } = options;
  const base = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");
  const target = url.replace("http://localhost:5000/api", base);
  let response;
  try {
    response = await fetch(target, { ...fetchOptions, signal: fetchOptions.signal || AbortSignal.timeout(180000) });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" ? "Request timed out. Please retry." : "Cannot reach the API. Check the backend connection and retry.", { cause: error });
  }
  if (expectJson && response.status !== 204 && !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`API returned a non-JSON response (HTTP ${response.status}). Check the API URL and reverse proxy configuration.`);
  }
  if (response.status === 401) {
    clearSession();
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      window.location.assign("/login?expired=1");
    }
  }
  return response;
};
