const test = require("node:test");
const assert = require("node:assert/strict");
const { validateMessage, sameRequest, planningArea, buildProposals, sanitizeReasoning } = require("../src/services/responsePlan");
const { renderResponseMap } = require("../src/services/responseMap");

test("message validation normalizes explicit coordinates and preserves idempotency semantics", () => {
  const first = validateMessage({ message: "  Flood at the pin  ", country: "IN", location: { latitude: "0", longitude: "0" }, idempotency_key: "request-1234" });
  const second = validateMessage({ message: "Flood at the pin", country: "IN", location: { latitude: 0, longitude: 0 }, idempotency_key: "request-1234" });
  assert.equal(sameRequest(first, second), true);
  assert.equal(sameRequest(first, { ...second, country: "US" }), false);
  assert.throws(() => validateMessage({ message: "Fire", location: { latitude: 91, longitude: 0 } }), /latitude and longitude/);
  assert.throws(() => validateMessage({ message: "Fire", radius_m: 0 }), /radius/);
});

test("planning area remains an explicitly unverified closed GeoJSON buffer", () => {
  const area = planningArea(18.52, 73.85, 500);
  const ring = area.geometry.coordinates[0];
  assert.deepEqual(ring[0], ring.at(-1));
  assert.equal(area.properties.radius_m, 500);
  assert.match(area.properties.label, /damage extent unverified/);
});

test("model quantities never become deployment counts and unknown citations are excluded", () => {
  const reason = sanitizeReasoning({ summary: "Assess", recommended_actions: [{ priority: 1, action: "Review", rationale: "Reported fire", evidence_ids: ["incident", "invented"] }], resource_requirements: [{ capability: "fire_response", quantity: 500, basis: "Model estimate", evidence_ids: ["incident"] }], caveats: [], questions: [] }, [{ id: "incident" }], "fire");
  assert.equal(reason.requirements[0].quantity, null);
  assert.deepEqual(reason.actions[0].evidence_ids, ["incident"]);
});

test("proposals require compatible verified stock and an actual road route", () => {
  const registry = [{ id: "engine", name: "Engine", availability_verified: false, available_quantity: 3, capabilities: ["fire_response"] }];
  const routes = [{ resource_id: "engine", reachable: true, coordinates: [[18.52, 73.85], [18.53, 73.86]], distance_km: 2 }];
  const requirements = [{ capability: "fire_response", quantity: null }];
  assert.deepEqual(buildProposals(registry, routes, requirements), []);
  assert.deepEqual(buildProposals([{ ...registry[0], availability_verified: true }], [{ ...routes[0], coordinates: [] }], requirements), []);
  const proposals = buildProposals([{ ...registry[0], availability_verified: true }], routes, requirements);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].quantity, 1);
  assert.match(proposals[0].basis, /demand remains unconfirmed/);
});

test("map labels escape user text and distinguish the planning buffer from observed extent", () => {
  const svg = renderResponseMap({ incident: { incident_code: "INC-TEST", title: '<script>alert("x")</script>', latitude: 18.52, longitude: 73.85 }, area: planningArea(18.52, 73.85), resources: { registry: [] }, routes: [], generated_at: "2026-12-10T00:00:00Z" });
  assert.equal(svg.includes("<script>"), false);
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /damage extent unverified/);
  assert.match(svg, /Geographic schematic/);
});
