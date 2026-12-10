// Opt-in PostgreSQL integration. Providers/workers are explicit doubles; test rows roll back.
process.env.SKIP_AUTO_WORLDPOP = "1";
process.env.SKIP_AUTO_RESPONSE = "1";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");
const { ensureResponseTables } = require("../src/services/responseStore");
const { nextOperationalCode } = require("../src/services/operationalCodes");
const workflow = require("../src/services/responseWorkflow");
const originalWorker = workflow.startResponseWorker;
const originalTick = workflow.tick;
workflow.startResponseWorker = () => {};
workflow.tick = async () => {};
const controller = require("../src/controllers/responseAssistantController");
workflow.startResponseWorker = originalWorker;
workflow.tick = originalTick;

async function invoke(handler, user, body = {}, params = {}) {
  let status = 200;
  let payload;
  let caught;
  const res = { status(code) { status = code; return this; }, json(data) { payload = data; return this; } };
  await handler({ body, params, user }, res, (error) => { caught = error; });
  return caught ? { status: caught.status || 500, payload: { message: caught.message } } : { status, payload };
}

(async () => {
  await ensureMlTables();
  await ensureResponseTables();
  const client = await pool.connect();
  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  const originalFetch = global.fetch;
  try {
    await client.query("BEGIN");
    pool.query = client.query.bind(client);
    pool.connect = async () => ({ query: (sql, args) => /^(BEGIN|COMMIT|ROLLBACK)$/i.test(String(sql).trim()) ? Promise.resolve({ rows: [], rowCount: 0 }) : client.query(sql, args), release() {} });
    global.fetch = async () => { throw new Error("Unexpected provider request from controller integration test"); };
    const actualUser = (await client.query("SELECT id FROM users WHERE is_active=TRUE LIMIT 1")).rows[0];
    assert.ok(actualUser, "An active test workspace user is required");
    const user = { userId: actualUser.id, role: "ADMIN" };
    const other = { userId: `other-owner-${randomUUID()}`, role: "ADMIN" };
    const incident = (await client.query(`INSERT INTO incidents(incident_code,title,type,severity,location,latitude,longitude,created_by,country)
      VALUES($1,'Response integration','Fire','HIGH','Test point',38.44,-122.72,$2,'US') RETURNING *`, [await nextOperationalCode(client, "incident"), actualUser.id])).rows[0];
    const resource = (await client.query(`INSERT INTO resources(resource_code,name,category,type,location,status,quantity,created_by,latitude,longitude,capabilities,availability_verified,source)
      VALUES($1,'Response integration engine','Vehicles','Fire Engine','Test staging','Available',2,$2,38.441,-122.721,'["fire_response"]',FALSE,'registry') RETURNING *`, [await nextOperationalCode(client, "resource"), actualUser.id])).rows[0];
    const created = await invoke(controller.createSession, user, { incident_id: incident.id, title: "Response isolation test" });
    assert.equal(created.status, 201, JSON.stringify(created.payload));
    const sessionId = created.payload.session.id;
    assert.equal((await invoke(controller.getSession, other, {}, { id: sessionId })).status, 404);
    const input = { message: "Prepare this fire response", country: "US", idempotency_key: "integration-request-one" };
    const sent = await invoke(controller.sendMessage, user, input, { id: sessionId });
    assert.equal(sent.status, 202, JSON.stringify(sent.payload));
    const duplicate = await invoke(controller.sendMessage, user, input, { id: sessionId });
    assert.equal(duplicate.status, 202);
    assert.equal(duplicate.payload.run_id, sent.payload.run_id);
    const different = await invoke(controller.sendMessage, user, { ...input, message: "Different request" }, { id: sessionId });
    assert.equal(different.status, 409);
    const busy = await invoke(controller.sendMessage, user, { ...input, idempotency_key: "integration-request-two" }, { id: sessionId });
    assert.equal(busy.status, 409);
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM response_messages WHERE session_id=$1 AND role='user'", [sessionId])).rows[0].count, 1);
    const runId = sent.payload.run_id;
    assert.equal((await invoke(controller.getRun, other, {}, { id: runId })).status, 404);
    assert.equal((await invoke(controller.cancelRun, other, {}, { id: runId })).status, 404);
    const cancelled = await invoke(controller.cancelRun, user, {}, { id: runId });
    assert.equal(cancelled.payload.run.status, "cancelled");
    assert.equal((await invoke(controller.applyRun, user, {}, { id: runId })).status, 409);

    // Simulate a completed provider workflow using an explicit persisted evidence fixture.
    const plan = { generated_at: new Date().toISOString(), incident, resources: { registry: [resource] },
      routes: [{ resource_id: resource.id, reachable: true, coordinates: [[38.441, -122.721], [38.44, -122.72]], start: [38.441, -122.721] }],
      proposed_allocations: [{ resource_id: resource.id, capability: "fire_response", quantity: 1, unit: "unit" }] };
    await client.query("UPDATE response_runs SET status='completed',plan=$2 WHERE id=$1", [runId, JSON.stringify(plan)]);
    assert.equal((await invoke(controller.applyRun, user, {}, { id: runId })).status, 409, "Registry-reported stock cannot be automatically reserved by the assistant");
    await client.query("UPDATE resources SET availability_verified=TRUE,verified_at=NOW() WHERE id=$1", [resource.id]);
    await client.query("UPDATE resources SET latitude=38.45 WHERE id=$1", [resource.id]);
    assert.equal((await invoke(controller.applyRun, user, {}, { id: runId })).status, 409, "Routes must be recalculated after a resource moves");
    await client.query("UPDATE resources SET latitude=$2 WHERE id=$1", [resource.id, resource.latitude]);
    await client.query("UPDATE incidents SET country='IN' WHERE id=$1", [incident.id]);
    assert.equal((await invoke(controller.applyRun, user, {}, { id: runId })).status, 409, "Changed jurisdiction invalidates the plan");
    await client.query("UPDATE incidents SET country='US',type='Medical' WHERE id=$1", [incident.id]);
    assert.equal((await invoke(controller.applyRun, user, {}, { id: runId })).status, 409, "Changed incident type invalidates the plan");
    await client.query("UPDATE incidents SET type='Fire' WHERE id=$1", [incident.id]);
    const applied = await invoke(controller.applyRun, user, {}, { id: runId });
    assert.equal(applied.status, 200, JSON.stringify(applied.payload));
    assert.equal(applied.payload.assignments.length, 1);
    const again = await invoke(controller.applyRun, user, {}, { id: runId });
    assert.equal(again.status, 200);
    assert.equal(again.payload.already_applied, true);
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM resource_assignments WHERE incident_id=$1", [incident.id])).rows[0].count, 1);
    const staleId = randomUUID();
    await client.query(`INSERT INTO response_runs(id,session_id,owner_id,incident_id,request_key,input,status,plan)
      VALUES($1,$2,$3,$4,$5,'{}','completed',$6)`, [staleId, sessionId, String(actualUser.id), String(incident.id), randomUUID(), JSON.stringify({ ...plan, generated_at: new Date(Date.now() - 31 * 60000).toISOString() })]);
    assert.equal((await invoke(controller.applyRun, user, {}, { id: staleId })).status, 409);
    assert.equal((await invoke(controller.applyRun, other, {}, { id: runId })).status, 404);

    const analyst = { ...user, role: "ANALYST" };
    const analystSession = (await invoke(controller.createSession, analyst, { incident_id: incident.id })).payload.session;
    const deniedPin = await invoke(controller.sendMessage, analyst, { message: "Move incident to this point", country: "US", location: { latitude: 38.45, longitude: -122.73 }, idempotency_key: "analyst-pin-request" }, { id: analystSession.id });
    assert.equal(deniedPin.status, 403);
    const analystInput = await invoke(controller.sendMessage, analyst, { message: "Prepare response", country: "IN", idempotency_key: "analyst-region-request" }, { id: analystSession.id });
    assert.equal(analystInput.status, 202);
    const analystRun = (await client.query("UPDATE response_runs SET status='running',attempts=1 WHERE id=$1 RETURNING *", [analystInput.payload.run_id])).rows[0];
    let providerDoubles = 0;
    global.fetch = async (url) => {
      assert.match(String(url), /\/assistant\/intake$/);
      providerDoubles++;
      return { ok: true, json: async () => ({ type: "fire", title: "Test fire", country: "IN", summary: "Explicit intake double" }) };
    };
    await assert.rejects(() => workflow.prepareResponse(analystRun), (error) => error.status === 403);
    assert.equal((await client.query("SELECT country FROM incidents WHERE id=$1", [incident.id])).rows[0].country, "US");

    const cancelSession = (await invoke(controller.createSession, user, {})).payload.session;
    const cancelInput = await invoke(controller.sendMessage, user, { message: "Cancellation during intake test", country: "US", location: { latitude: 38.46, longitude: -122.74 }, idempotency_key: "cancel-during-intake" }, { id: cancelSession.id });
    const cancelFixture = (await client.query("UPDATE response_runs SET status='running',attempts=1 WHERE id=$1 RETURNING *", [cancelInput.payload.run_id])).rows[0];
    const before = (await client.query("SELECT COUNT(*)::int AS count FROM incidents")).rows[0].count;
    global.fetch = async (url) => {
      assert.match(String(url), /\/assistant\/intake$/);
      providerDoubles++;
      await client.query("UPDATE response_runs SET status='cancelled' WHERE id=$1", [cancelFixture.id]);
      return { ok: true, json: async () => ({ type: "fire", title: "Cancelled test fire", country: "US", summary: "Explicit cancellation double" }) };
    };
    await assert.rejects(() => workflow.prepareResponse(cancelFixture), (error) => error.cancelled === true);
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM incidents")).rows[0].count, before);
    await client.query("UPDATE response_runs SET status='running',attempts=2 WHERE id=$1", [cancelFixture.id]);
    const beforeStaleAttempt = providerDoubles;
    await assert.rejects(() => workflow.prepareResponse(cancelFixture), (error) => error.cancelled === true);
    assert.equal(providerDoubles, beforeStaleAttempt, "A stale worker attempt must stop before issuing a provider request");
    console.log("PASS: assistant ownership, idempotency, cancellation and worker fencing, analyst write restrictions, verified-stock reservations, moved-resource/type/region invalidation, stale-plan rejection and repeated apply. Live provider calls: zero; explicit intake doubles: 2. All test rows rolled back.");
  } finally {
    pool.query = originalQuery;
    pool.connect = originalConnect;
    global.fetch = originalFetch;
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
