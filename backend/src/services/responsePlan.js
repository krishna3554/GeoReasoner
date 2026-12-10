const { randomUUID } = require("node:crypto");

const CAPABILITIES = Object.freeze({
  flood: ["water_rescue", "medical_transport", "shelter", "supplies"],
  cyclone: ["search_rescue", "shelter", "medical_transport", "supplies"],
  fire: ["fire_response", "medical_transport", "medical_care"],
  earthquake: ["search_rescue", "medical_transport", "engineering", "shelter"],
  structural: ["search_rescue", "engineering", "medical_transport"],
  infrastructure: ["engineering", "supplies"],
  medical: ["medical_transport", "medical_care"],
  shelter: ["shelter", "supplies"],
  unknown: [],
});

function httpError(status, message) { return Object.assign(new Error(message), { status }); }
function validPoint(value) {
  return value && value.latitude != null && value.longitude != null &&
    value.latitude !== "" && value.longitude !== "" &&
    Number.isFinite(Number(value.latitude)) && Number.isFinite(Number(value.longitude)) &&
    Math.abs(Number(value.latitude)) <= 90 && Math.abs(Number(value.longitude)) <= 180;
}
function explicitPoint(message) {
  const patterns = [/(?:latitude|lat)\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?)\s*[,; ]+\s*(?:longitude|lon|lng)\s*[:=]?\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /(?<![\w.])(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})(?![\w.])/];
  for (const pattern of patterns) {
    const match = String(message).match(pattern);
    if (match) { const point = { latitude: Number(match[1]), longitude: Number(match[2]) }; if (validPoint(point)) return point; }
  }
  return null;
}
function withinJurisdictionCoverage(point, country) {
  if (!validPoint(point)) return false;
  const lat = Number(point.latitude), lon = Number(point.longitude);
  // Coarse supported-coverage guard only; this is not an administrative boundary lookup.
  if (country === "IN") return lat >= 6 && lat <= 38 && lon >= 68 && lon <= 98;
  if (country === "US") return (lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66) ||
    (lat >= 50 && lat <= 72 && (lon >= 172 || lon <= -129)) ||
    (lat >= 18 && lat <= 23 && lon >= -161 && lon <= -154) ||
    (lat >= 17 && lat <= 19 && lon >= -68 && lon <= -64) ||
    (lat >= 13 && lat <= 21 && lon >= 144 && lon <= 146) ||
    (lat >= -15 && lat <= -10 && lon >= -173 && lon <= -168);
  return false;
}
function validateMessage(body = {}) {
  if (typeof body.message !== "string" || !body.message.trim() || body.message.length > 8000) {
    throw httpError(400, "A message of 1–8000 characters is required.");
  }
  if (body.country != null && !["IN", "US"].includes(body.country)) throw httpError(400, "Country must be IN or US.");
  if (body.location != null && !validPoint(body.location)) throw httpError(400, "Valid latitude and longitude are required.");
  if (body.radius_m != null && (!Number.isFinite(Number(body.radius_m)) || Number(body.radius_m) < 100 || Number(body.radius_m) > 25000)) {
    throw httpError(400, "Planning radius must be between 100 and 25000 metres.");
  }
  if (body.idempotency_key != null && (typeof body.idempotency_key !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.idempotency_key))) {
    throw httpError(400, "Invalid request key.");
  }
  return { message: body.message.trim(), country: body.country || null,
    location: body.location ? { latitude: Number(body.location.latitude), longitude: Number(body.location.longitude) } : null,
    radius_m: Number(body.radius_m || 500), idempotency_key: body.idempotency_key || randomUUID() };
}
function planningArea(latitude, longitude, radiusM = 500) {
  const latScale = radiusM / 111320;
  const lonScale = radiusM / Math.max(111320 * Math.cos(latitude * Math.PI / 180), 1000);
  const coordinates = Array.from({ length: 49 }, (_, i) => {
    const angle = (i % 48) * Math.PI * 2 / 48;
    return [longitude + lonScale * Math.cos(angle), latitude + latScale * Math.sin(angle)];
  });
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [coordinates] }, properties: {
    basis: "reported_radius", radius_m: radiusM, label: `${radiusM} m planning area; damage extent unverified`,
  } };
}
function requiredCapabilities(type) { return CAPABILITIES[String(type || "unknown").toLowerCase()] || []; }
function defaultRequirements(type) {
  return requiredCapabilities(type).map(capability => ({ capability, quantity: null,
    unit: capability === "shelter" ? "beds" : capability === "supplies" ? "supply packages" : "units",
    basis: "Initial capability checklist for the reported hazard. Quantities require assessment; this is not a dispatch order.", evidence_ids: ["incident"] }));
}
function sanitizeReasoning(reason, evidence, type) {
  const ids = new Set(evidence.map(item => item.id));
  const allowed = new Set(Object.values(CAPABILITIES).flat());
  const references = values => Array.isArray(values) ? values.filter(id => ids.has(id)) : [];
  return {
    summary: String(reason.summary || "Response evidence has been collected."),
    actions: (reason.recommended_actions || []).map(action => ({ priority: action.priority, action: String(action.action),
      rationale: String(action.rationale), evidence_ids: references(action.evidence_ids) })),
    requirements: (reason.resource_requirements || []).filter(item => allowed.has(item.capability)).map(item => ({
      ...item, quantity: null, basis: `${item.basis} Quantity requires assessment.`, evidence_ids: references(item.evidence_ids),
    })),
    caveats: (reason.caveats || []).map(String), questions: (reason.questions || []).map(String),
    defaults: defaultRequirements(type),
  };
}
function buildProposals(registry, routes, requirements) {
  const selected = new Set();
  const proposals = [];
  for (const requirement of requirements) {
    if (["shelter", "supplies", "medical_care"].includes(requirement.capability)) continue;
    const options = routes.filter(route => route.reachable && Array.isArray(route.coordinates) && route.coordinates.length > 1)
      .map(route => ({ route, resource: registry.find(resource => String(resource.id) === String(route.resource_id)) }))
      .filter(({ resource }) => resource && !selected.has(String(resource.id)) && resource.availability_verified === true &&
        resource.capabilities?.includes(requirement.capability) && Number(resource.available_quantity) >= 1)
      .sort((a, b) => a.route.distance_km - b.route.distance_km);
    if (options[0]) {
      const { resource, route } = options[0];
      selected.add(String(resource.id));
      proposals.push({ resource_id: resource.id, resource_name: resource.name, capability: requirement.capability,
        quantity: 1, unit: resource.inventory_unit || "units", route_id: route.resource_id,
        basis: "One available response unit proposed for review; total incident demand remains unconfirmed." });
    }
  }
  return proposals;
}
function chooseRouteCandidates(registry, requirements, limit = 3) {
  const selected = new Map();
  const priorities = requirements.map(item => item.capability).sort((a, b) =>
    Number(["shelter", "supplies", "medical_care"].includes(a)) - Number(["shelter", "supplies", "medical_care"].includes(b)));
  for (const capability of priorities) {
    const candidate = registry.find(item => item.capabilities?.includes(capability) && !selected.has(String(item.id)));
    if (candidate) selected.set(String(candidate.id), candidate);
    if (selected.size >= limit) break;
  }
  for (const item of registry) { if (selected.size >= limit) break; selected.set(String(item.id), item); }
  return [...selected.values()];
}
function evidenceRecord(id, label, source, data, status = "available", sourceUrl = null) {
  return { id, label, source, status, source_url: sourceUrl, fetched_at: data?.fetched_at || new Date().toISOString(), data };
}
function reasoningEvidence(records) {
  function compact(value, depth = 0) {
    if (depth > 9) return { omitted: "nested detail retained in evidence snapshot" };
    if (typeof value === "string") return value.length > 3000 ? `${value.slice(0, 3000)} [truncated; full text in source record]` : value;
    if (Array.isArray(value)) return value.slice(0, 24).map(item => compact(item, depth + 1));
    if (!value || typeof value !== "object") return value;
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (["coordinates", "geometry", "geojson", "features"].includes(key)) {
        result[`${key}_detail`] = { retained_in_snapshot: true, ...(Array.isArray(item) ? { count: item.length } : {}) };
      } else result[key] = compact(item, depth + 1);
    }
    return result;
  }
  return records.map(record => ({ ...record, data: compact(record.data) }));
}
function sameRequest(a, b) {
  return a.message === b.message && a.country === b.country && a.radius_m === b.radius_m &&
    JSON.stringify(a.location) === JSON.stringify(b.location);
}
module.exports = { CAPABILITIES, httpError, validPoint, explicitPoint, withinJurisdictionCoverage, validateMessage, planningArea, requiredCapabilities,
  defaultRequirements, sanitizeReasoning, buildProposals, chooseRouteCandidates, evidenceRecord, reasoningEvidence, sameRequest };
