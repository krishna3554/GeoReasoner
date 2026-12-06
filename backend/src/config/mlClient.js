const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, "");

async function parseMlError(response) {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text);
    const rawDetail = parsed.detail !== undefined ? parsed.detail : parsed.message;
    const message =
      typeof rawDetail === "string"
        ? rawDetail
        : rawDetail?.message || text || `ML service responded with status ${response.status}`;
    return { message, detail: rawDetail };
  } catch {
    return {
      message: text || `ML service responded with status ${response.status}`,
      detail: text,
    };
  }
}

async function callMlJson(path, body, method = "POST") {
  const response = await fetch(`${ML_SERVICE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const { message, detail } = await parseMlError(response);
    const err = new Error(message);
    err.status = response.status;
    err.detail = detail;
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
    const { message, detail } = await parseMlError(response);
    const err = new Error(message);
    err.status = response.status;
    err.detail = detail;
    throw err;
  }

  return response.json();
}

module.exports = {
  ML_SERVICE_URL,
  callMlJson,
  callMlMultipart,
};
