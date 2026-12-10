const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseRouteCandidates, defaultRequirements, buildProposals } = require("../src/services/responsePlan");

const unit = (id, capability, distance) => ({
  id, name: id, capabilities: [capability], distance_km: distance,
  availability_verified: true, available_quantity: 2, inventory_unit: "units",
});

test("flood routing reaches rescue and transport stock beyond the nearest shelters", () => {
  const registry = [
    unit("shelter-a", "shelter", 0.1), unit("shelter-b", "shelter", 0.2),
    unit("shelter-c", "shelter", 0.3), unit("boat", "water_rescue", 1),
    unit("ambulance", "medical_transport", 2), unit("supplies", "supplies", 3),
  ];
  const requirements = defaultRequirements("Flood");
  const candidates = chooseRouteCandidates(registry, requirements);
  assert.equal(candidates.length, 3, "Route calls remain bounded");
  assert.ok(candidates.some(({ id }) => id === "boat"));
  assert.ok(candidates.some(({ id }) => id === "ambulance"));
  const routes = candidates.map(resource => ({
    resource_id: resource.id, reachable: true, distance_km: resource.distance_km,
    coordinates: [[18.52, 73.85], [18.53, 73.86]],
  }));
  const proposals = buildProposals(registry, routes, requirements);
  assert.deepEqual(proposals.map(proposal => proposal.capability).sort(), ["medical_transport", "water_rescue"]);
  assert.ok(proposals.every(proposal => proposal.quantity === 1));
});

test("routing respects an explicit provider budget and does not duplicate a multi-capability unit", () => {
  const registry = [
    { ...unit("combined", "search_rescue", 1), capabilities: ["search_rescue", "engineering"] },
    unit("ambulance", "medical_transport", 2), unit("shelter", "shelter", 3),
  ];
  const candidates = chooseRouteCandidates(registry, defaultRequirements("Earthquake"), 2);
  assert.equal(candidates.length, 2);
  assert.equal(new Set(candidates.map(resource => resource.id)).size, 2);
  assert.ok(candidates.some(resource => resource.id === "combined"));
  assert.ok(candidates.some(resource => resource.id === "ambulance"));
});

test("empty operational inventories produce no synthetic route candidates", () => {
  assert.deepEqual(chooseRouteCandidates([], defaultRequirements("Fire")), []);
});
