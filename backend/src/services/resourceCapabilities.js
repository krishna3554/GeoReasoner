const CAPABILITIES = Object.freeze([
  "fire_response", "water_rescue", "medical_transport", "medical_care",
  "search_rescue", "shelter", "supplies", "engineering",
]);

function normalizeCapabilities(value) {
  let items = value;
  if (typeof value === "string") {
    try { items = JSON.parse(value); } catch { items = value.split(",").map((item) => item.trim()); }
  }
  if (!Array.isArray(items) || items.some((item) => !CAPABILITIES.includes(item))) {
    throw Object.assign(new Error(`Capabilities must be an array containing: ${CAPABILITIES.join(", ")}`), { status: 400 });
  }
  return [...new Set(items)];
}

function inferCapabilities(resource = {}) {
  if (resource.capabilities != null) {
    try { const explicit = normalizeCapabilities(resource.capabilities); if (explicit.length) return explicit; } catch { /* Legacy metadata is not trusted. */ }
  }
  const text = `${resource.name || ""} ${resource.type || ""} ${resource.category || ""}`.toLowerCase();
  const found = [];
  if (/fire|tender|hazmat/.test(text)) found.push("fire_response");
  if (/boat|water rescue|swift|lifeguard/.test(text)) found.push("water_rescue");
  if (/ambulance|medical transport/.test(text)) found.push("medical_transport");
  if (/hospital|clinic|trauma|medical|paramedic/.test(text)) found.push("medical_care");
  if (/rescue|usar|search|team/.test(text)) found.push("search_rescue");
  if (/shelter|relief cent|community cent/.test(text)) found.push("shelter");
  if (/supplies|water|food|ration|kit/.test(text)) found.push("supplies");
  if (/engineer|crane|excavator|pump|infrastructure/.test(text)) found.push("engineering");
  return [...new Set(found)];
}

function requiredCapabilitiesForIncident(incident = {}) {
  if (Array.isArray(incident.required_capabilities) && incident.required_capabilities.length) return normalizeCapabilities(incident.required_capabilities);
  const kind = String(incident.type || incident.hazard_type || incident.incident_type || "structural").toLowerCase();
  if (kind.includes("fire")) return ["fire_response", "medical_transport", "medical_care", "search_rescue", "supplies"];
  if (kind.includes("flood")) return ["water_rescue", "search_rescue", "medical_transport", "medical_care", "shelter", "supplies", "engineering"];
  if (kind.includes("medical")) return ["medical_transport", "medical_care", "supplies"];
  if (kind.includes("shelter")) return ["shelter", "supplies", "medical_care"];
  if (kind.includes("infrastructure")) return ["engineering", "search_rescue", "supplies"];
  return ["search_rescue", "engineering", "medical_transport", "medical_care", "shelter", "supplies"];
}

function isResourceCompatible(resource, incident) {
  const capabilities = inferCapabilities(resource);
  return requiredCapabilitiesForIncident(incident).some((capability) => capabilities.includes(capability));
}

function isAssignableResource(resource = {}) {
  const knownInventory = resource.availability_verified === true || (resource.source || "registry") === "registry";
  return knownInventory && Number(resource.quantity) > 0 && ["Available", "Active", "Limited", "En Route", "Deployed"].includes(resource.status);
}

function decorateResource(resource) {
  return {
    ...resource,
    capabilities: inferCapabilities(resource),
    availability_basis: resource.availability_verified ? "verified_inventory" : (resource.source || "registry") === "registry" ? "registry_reported" : "unverified_facility",
    is_assignable: isAssignableResource(resource),
  };
}

module.exports = { CAPABILITIES, normalizeCapabilities, inferCapabilities, requiredCapabilitiesForIncident, isResourceCompatible, isAssignableResource, decorateResource };
