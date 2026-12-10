const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeCapabilities, inferCapabilities, isAssignableResource, isResourceCompatible, decorateResource } = require("../src/services/resourceCapabilities");

test("facility discovery cannot be treated as deployable inventory", () => {
  const facility = { name: "Emergency Hospital", category: "Supplies", status: "Available", source: "openstreetmap_overpass", quantity: 100, availability_verified: false };
  assert.equal(isAssignableResource(facility), false);
  assert.equal(decorateResource(facility).availability_basis, "unverified_facility");
  assert.equal(isAssignableResource({ ...facility, availability_verified: true }), true);
});

test("legacy registry-reported stock remains usable without claiming field verification", () => {
  const stock = { name: "Rescue Team", category: "Rescue Teams", status: "Available", quantity: 2, availability_verified: false };
  assert.equal(isAssignableResource(stock), true);
  assert.equal(decorateResource(stock).availability_basis, "registry_reported");
  assert.equal(isAssignableResource({ ...stock, quantity: 0 }), false);
});

test("explicit capabilities constrain matching rather than broad category names", () => {
  const boat = { name: "Boat", category: "Vehicles", capabilities: ["water_rescue"] };
  assert.equal(isResourceCompatible(boat, { type: "Flood" }), true);
  assert.equal(isResourceCompatible(boat, { type: "Medical" }), false);
  assert.deepEqual(inferCapabilities({ name: "Ambulance", capabilities: ["medical_transport"] }), ["medical_transport"]);
  assert.throws(() => normalizeCapabilities(["invented_capability"]), /Capabilities/);
  assert.deepEqual(normalizeCapabilities(["supplies", "supplies"]), ["supplies"]);
});
