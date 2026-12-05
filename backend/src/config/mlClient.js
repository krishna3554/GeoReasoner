const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, "");

async function parseMlError(response) {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text);
    return parsed.detail || parsed.message || text;
  } catch {
    return text || `ML service responded with status ${response.status}`;
  }
}

async function callMlJson(path, body, method = "POST") {
  const response = await fetch(`${ML_SERVICE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const msg = await parseMlError(response);
    const err = new Error(msg);
    err.status = response.status;
    throw err;
  }

  return response.json();
}

async function callMlMultipart(path, formData) {
  const response = await fetch(`${ML_SERVICE_URL}${path}`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const msg = await parseMlError(response);
    const err = new Error(msg);
    err.status = response.status;
    throw err;
  }

  return response.json();
}

module.exports = {
  ML_SERVICE_URL,
  callMlJson,
  callMlMultipart,
};
