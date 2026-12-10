// Opt-in integration test against configured PostgreSQL. Test rows are rolled back.
process.env.SKIP_AUTO_WORLDPOP = "1";
process.env.SKIP_AUTO_RESPONSE = "1";
const assert = require("node:assert/strict");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");
const resources = require("../src/controllers/resourceController");
const incidents = require("../src/controllers/incidentController");
const assignments = require("../src/controllers/resourceAssignmentController");
const { importLiveResourcesToRegistry, findNearestRegistryResources } = require("../src/services/resourceMatcher");
const { buildStructuredInputFromDb } = require("../src/controllers/situationReportController");

async function invoke(handler, body, userId, params = {}) {
  let status = 200, payload;
  const res = { status(code) { status = code; return this; }, json(data) { payload = data; return this; } };
  await handler({ body, user: { id: userId, userId, role: "ADMIN" }, params }, res);
  return { status, payload };
}

(async () => {
  await ensureMlTables();
  const client = await pool.connect();
  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  try {
    await client.query("BEGIN");
    pool.query = client.query.bind(client);
    pool.connect = async () => ({
      query: (sql, params) =>
        /^(BEGIN|COMMIT|ROLLBACK)$/i.test(String(sql).trim())
          ? Promise.resolve()
          : client.query(sql, params),
      release: () => {},
    });
    const user = (await client.query("SELECT id FROM users WHERE is_active = true LIMIT 1")).rows[0];
    assert.ok(user, "An active test workspace user is required");
    const created = await invoke(resources.createResource, { name: "Integration test — rolled back", category: "Rescue Teams", type: "Team", location: "Santa Rosa, CA", quantity: 2, latitude: 38.44, longitude: -122.72 }, user.id);
    assert.equal(created.status, 201, JSON.stringify(created.payload));
    assert.equal(Number(created.payload.latitude), 38.44);
    const updated = await invoke(resources.updateResource, { longitude: -122.73 }, user.id, { id: created.payload.id });
    assert.equal(updated.status, 200);
    assert.equal(Number(updated.payload.longitude), -122.73);
    await client.query("UPDATE resources SET capabilities='[]'::jsonb WHERE id=$1", [created.payload.id]);
    const verified = await invoke(resources.updateResource, { availability_verified: true }, user.id, { id: created.payload.id });
    assert.equal(verified.status, 200, JSON.stringify(verified.payload));
    assert.equal(verified.payload.availability_verified, true);
    assert.equal((await client.query("SELECT capabilities FROM resources WHERE id=$1", [created.payload.id])).rows[0].capabilities.includes("search_rescue"), true);
    const bad = await invoke(resources.createResource, { latitude: 999 }, user.id);
    assert.equal(bad.status, 400);
    const incident = await invoke(incidents.createIncident, { title: "Integration test — rolled back", type: "Structural", severity: "LOW", country: "US", location: "Santa Rosa, CA", latitude: 38.44, longitude: -122.72, affected_people: null, confidence: null }, user.id);
    assert.equal(incident.status, 201, JSON.stringify(incident.payload));
    assert.equal(incident.payload.incident.affected_people, null);
    assert.equal(incident.payload.incident.confidence, null);
    // The population proxy must never relabel residential exposure as a field report.
    const originalFetch = global.fetch;
    try {
      global.fetch = async () => ({ ok: true, json: async () => ({ estimated_population: 1234, data_year: 2026, data_source: "Explicit population response double" }) });
      const population = await invoke(require("../src/controllers/mlController").populationEstimate,
        { incident_id: incident.payload.incident.id, save_to_incident: true }, user.id);
      assert.equal(population.status, 200, JSON.stringify(population.payload));
      const estimated = (await client.query("SELECT affected_people,exposed_population,population_estimate FROM incidents WHERE id=$1", [incident.payload.incident.id])).rows[0];
      assert.equal(estimated.affected_people, null);
      assert.equal(Number(estimated.exposed_population), 1234);
      assert.equal(estimated.population_estimate.data_source, "Explicit population response double");
    } finally { global.fetch = originalFetch; }
    assert.equal(incident.payload.incident.country, "US");
    assert.equal(incident.payload.incident.exposed_population, null);
    const metadata = await invoke(incidents.updateIncident, { affected_people: 7, verification_status: "verified" }, user.id, { id: incident.payload.incident.id });
    assert.equal(metadata.status, 200, JSON.stringify(metadata.payload));
    assert.equal(Number(metadata.payload.incident.affected_people), 7);
    assert.equal(metadata.payload.incident.affected_people_source, "reported");
    assert.equal(metadata.payload.incident.verification_status, "verified");

    const facility = await importLiveResourcesToRegistry(pool, [{ osm_id: `node/response-integration-${incident.payload.incident.id}`, name: `Integration hospital ${incident.payload.incident.id}`, category: "Supplies", type: "Hospital", latitude: 38.4401, longitude: -122.7201 }], user.id);
    assert.equal(facility.imported.length, 1);
    assert.equal(facility.imported[0].status, "Unverified");
    assert.equal(Number(facility.imported[0].quantity), 0);
    assert.equal(facility.imported[0].availability_verified, false);
    const rejectFacility = await invoke(assignments.createAssignment, { resource_id: facility.imported[0].id, incident_id: incident.payload.incident.id, quantity: 1 }, user.id);
    assert.equal(rejectFacility.status, 409);
    const nearest = await findNearestRegistryResources(pool, { latitude: 38.44, longitude: -122.72, incidentType: "Structural", limit: 25 });
    assert.equal(nearest.some((row) => row.id === facility.imported[0].id), false);

    // Assignment create -> complete (SQLSTATE 42P08 regression + resource release)
    const assigned = await invoke(assignments.createAssignment, { resource_id: created.payload.id, incident_id: incident.payload.incident.id, quantity: 2 }, user.id);
    assert.equal(assigned.status, 201, JSON.stringify(assigned.payload));
    assert.equal(assigned.payload.assigned_by, user.id);
    const report = await buildStructuredInputFromDb(String(incident.payload.incident.id));
    assert.equal(report.damage_summary.population_impact.reported_affected_people, 7);
    assert.equal(report.damage_summary.population_impact.estimated_population_exposed, 1234);
    assert.equal(report.allocation.some((row) => row.assignment_id === assigned.payload.id), true);
    const completed = await invoke(assignments.updateAssignment, { status: "Completed" }, user.id, { id: assigned.payload.id });
    assert.equal(completed.status, 200, JSON.stringify(completed.payload));
    assert.equal(completed.payload.status, "Completed");
    const releasedRes = await client.query("SELECT status FROM resources WHERE id = $1", [created.payload.id]);
    assert.equal(releasedRes.rows[0].status, "Available");
    const reopened = await invoke(assignments.updateAssignment, { status: "Assigned" }, user.id, { id: assigned.payload.id });
    assert.equal(reopened.status, 409);

    console.log("PASS: resource coordinates, incident region and reported population, unverified facility exclusion, scoped report assignments, assignment lifecycle. All test rows rolled back.");
  } finally {
    pool.query = originalQuery;
    if (typeof originalConnect === "function") pool.connect = originalConnect;
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
