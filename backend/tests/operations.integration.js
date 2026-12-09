// Opt-in integration test against configured PostgreSQL. Test rows are rolled back.
const assert = require("node:assert/strict");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");
const resources = require("../src/controllers/resourceController");
const incidents = require("../src/controllers/incidentController");
const assignments = require("../src/controllers/resourceAssignmentController");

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
  try {
    await client.query("BEGIN");
    const originalConnect = pool.connect;
    pool.query = client.query.bind(client);
    pool.connect = async () => ({ query: client.query.bind(client), release: () => {} });
    const user = (await client.query("SELECT id FROM users WHERE is_active = true LIMIT 1")).rows[0];
    assert.ok(user, "An active test workspace user is required");
    const created = await invoke(resources.createResource, { name: "Integration test — rolled back", category: "Rescue Teams", type: "Team", location: "Santa Rosa, CA", quantity: 2, latitude: 38.44, longitude: -122.72 }, user.id);
    assert.equal(created.status, 201, JSON.stringify(created.payload));
    assert.equal(Number(created.payload.latitude), 38.44);
    const updated = await invoke(resources.updateResource, { longitude: -122.73 }, user.id, { id: created.payload.id });
    assert.equal(updated.status, 200);
    assert.equal(Number(updated.payload.longitude), -122.73);
    const bad = await invoke(resources.createResource, { latitude: 999 }, user.id);
    assert.equal(bad.status, 400);
    const incident = await invoke(incidents.createIncident, { title: "Integration test — rolled back", type: "Structural", severity: "LOW", location: "Santa Rosa, CA", latitude: 38.44, longitude: -122.72, affected_people: null, confidence: null }, user.id);
    assert.equal(incident.status, 201, JSON.stringify(incident.payload));
    assert.equal(incident.payload.incident.affected_people, null);
    assert.equal(incident.payload.incident.confidence, null);

    // Assignment create -> complete (SQLSTATE 42P08 regression + resource release)
    const assigned = await invoke(assignments.createAssignment, { resource_id: created.payload.id, incident_id: incident.payload.incident.id, quantity: 2 }, user.id);
    assert.equal(assigned.status, 201, JSON.stringify(assigned.payload));
    assert.equal(assigned.payload.assigned_by, user.id);
    const completed = await invoke(assignments.updateAssignment, { status: "Completed" }, user.id, { id: assigned.payload.id });
    assert.equal(completed.status, 200, JSON.stringify(completed.payload));
    assert.equal(completed.payload.status, "Completed");
    const releasedRes = await client.query("SELECT status FROM resources WHERE id = $1", [created.payload.id]);
    assert.equal(releasedRes.rows[0].status, "Available");

    console.log("PASS: resource coordinate create/update, invalid coordinates, manual incident, assignment complete & release. All test rows rolled back.");
  } finally {
    pool.query = originalQuery;
    if (typeof originalConnect === "function") pool.connect = originalConnect;
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
