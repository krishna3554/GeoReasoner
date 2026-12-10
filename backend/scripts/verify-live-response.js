// Opt-in live provider/model verification. Database fixtures remain in one rolled-back transaction.
// Run only with LIVE_RESPONSE_CHECK=1 and an authenticated local ML service configured.
if (process.env.LIVE_RESPONSE_CHECK !== "1") {
  console.error("This check calls live providers and the configured model. Set LIVE_RESPONSE_CHECK=1 to opt in.");
  process.exit(1);
}
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");
const { nextOperationalCode } = require("../src/services/operationalCodes");
const { prepareResponse } = require("../src/services/responseWorkflow");

(async () => {
  await ensureMlTables();
  const client = await pool.connect();
  const originalQuery = pool.query, originalConnect = pool.connect;
  try {
    await client.query("BEGIN");
    let queue = Promise.resolve();
    const serialQuery = (sql, args) => { const value = queue.then(() => client.query(sql, args)); queue = value.catch(() => {}); return value; };
    pool.query = serialQuery;
    pool.connect = async () => ({ query: (sql, args) => /^(BEGIN|COMMIT|ROLLBACK)$/i.test(String(sql).trim()) ? Promise.resolve({ rows: [], rowCount: 0 }) : serialQuery(sql, args), release() {} });
    const user = (await pool.query("SELECT id FROM users WHERE is_active=TRUE ORDER BY created_at LIMIT 1")).rows[0];
    assert.ok(user, "An active local workspace user is required");
    const regions = process.env.LIVE_RESPONSE_COUNTRY === "IN" ? ["IN"] : process.env.LIVE_RESPONSE_COUNTRY === "US" ? ["US"] : ["US", "IN"];
    for (const country of regions) {
      const [latitude, longitude, type, location] = country === "US" ? [38.4404, -122.7141, "Fire", "Santa Rosa, California"] : [18.5204, 73.8567, "Flood", "Pune, Maharashtra"];
      const incident = (await pool.query(`INSERT INTO incidents(incident_code,title,type,severity,location,latitude,longitude,created_by,country,affected_people_source)
        VALUES($1,'Synthetic integration verification',$2,'MEDIUM',$3,$4,$5,$6,$7,'reported') RETURNING *`,
      [await nextOperationalCode(pool, "incident"), type, location, latitude, longitude, user.id, country])).rows[0];
      const sessionId = randomUUID(), runId = randomUUID();
      await pool.query("INSERT INTO response_sessions(id,owner_id,incident_id,title) VALUES($1,$2,$3,'Synthetic live verification')", [sessionId, String(user.id), String(incident.id)]);
      const message = `Synthetic integration verification only: prepare a ${type.toLowerCase()} response assessment for the linked test incident at ${location}. This is not a real emergency report.`;
      await pool.query("INSERT INTO response_messages(id,session_id,role,content) VALUES($1,$2,'user',$3)", [randomUUID(), sessionId, message]);
      const run = (await pool.query(`INSERT INTO response_runs(id,session_id,owner_id,incident_id,request_key,input,status,attempts)
        VALUES($1,$2,$3,$4,$5,$6,'running',1) RETURNING *`, [runId, sessionId, String(user.id), String(incident.id), randomUUID(),
        JSON.stringify({ message, country, location: { latitude, longitude }, radius_m: 500, role: "ADMIN" })])).rows[0];
      const started = Date.now();
      console.log(`Live ${country} workflow started; all database records will roll back.`);
      await prepareResponse(run);
      const saved = (await pool.query("SELECT * FROM response_runs WHERE id=$1", [runId])).rows[0];
      assert.ok(["completed", "partial"].includes(saved.status), saved.error || saved.status);
      assert.ok(saved.plan.actions.length, "Live reasoning must produce grounded action cards");
      assert.equal(saved.plan.incident.id, incident.id);
      assert.ok(saved.plan.evidence.length >= 8);
      const ids = new Set(saved.plan.evidence.map(item => item.id));
      assert.ok(saved.plan.actions.every(item => item.evidence_ids.length && item.evidence_ids.every(id => ids.has(id))));
      assert.equal((await pool.query("SELECT affected_people FROM incidents WHERE id=$1", [incident.id])).rows[0].affected_people, null);
      console.log(JSON.stringify({ country, status: saved.status, population: saved.plan.population.status,
        alerts: saved.plan.context.alerts.status, imagery: saved.plan.context.imagery.status,
        routes: saved.plan.routes.filter(item => item.reachable).length, actions: saved.plan.actions.length,
        seconds: Math.round((Date.now() - started) / 1000) }));
    }
    console.log("PASS: live response orchestration; all synthetic operational data rolled back.");
  } finally {
    pool.query = originalQuery; pool.connect = originalConnect;
    await client.query("ROLLBACK"); client.release(); await pool.end();
  }
})().catch(error => { console.error(String(error.message).replace(/sk-[\w-]+/g, "[redacted]")); process.exitCode = 1; });
