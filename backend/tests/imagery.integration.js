// Transaction regression: explicit ML response double, no provider calls or retained records.
process.env.SKIP_AUTO_RESPONSE = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");
const { analyzeDamage } = require("../src/controllers/damageAnalysisController");
const { nextOperationalCode } = require("../src/services/operationalCodes");

(async () => {
  await ensureMlTables();
  const client = await pool.connect();
  const original = { query: pool.query, connect: pool.connect, fetch: global.fetch };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "georeasoner-imagery-test-"));
  try {
    await client.query("BEGIN");
    pool.query = client.query.bind(client);
    let failIncidentUpdate = false;
    pool.connect = async () => ({ release() {}, async query(sql, values) {
      if (sql === "BEGIN") return client.query("SAVEPOINT assessment_write");
      if (sql === "COMMIT") return client.query("RELEASE SAVEPOINT assessment_write");
      if (sql === "ROLLBACK") return client.query("ROLLBACK TO SAVEPOINT assessment_write");
      if (failIncidentUpdate && /UPDATE incidents/.test(sql)) throw new Error("Explicit incident-update failure for rollback verification");
      return client.query(sql, values);
    } });
    const user = (await client.query("SELECT id FROM users WHERE is_active = TRUE LIMIT 1")).rows[0];
    assert.ok(user, "An active workspace user is required");
    const incident = (await client.query("INSERT INTO incidents(incident_code,title,type,severity,location,created_by) VALUES($1,'Image transaction regression','Flood','LOW','Test only',$2) RETURNING id", [await nextOperationalCode(client, "incident"), user.id])).rows[0];
    global.fetch = async () => ({ ok: true, json: async () => ({
      features: [], confidence: 0.3, certainty: "unknown",
      summary: { geometry_source: "image_pair", bounds: {}, dominant_damage_class: "minor-damage", total_features: 0 },
    }) });
    async function run(fail) {
      failIncidentUpdate = fail;
      const files = {};
      for (const date of ["pre", "post"]) {
        const filename = `midwest-flooding_00000000_${date}_disaster.png`;
        const target = path.join(directory, `${date}.png`);
        await fs.copyFile(path.join(__dirname, "../../ml-service/sample_data", filename), target);
        files[`${date}_image`] = [{ path: target, originalname: filename, mimetype: "image/png" }];
      }
      let status = 200, body;
      await analyzeDamage({ files, body: { title: "Image transaction regression", incident_id: incident.id }, user: { userId: user.id } },
        { status(code) { status = code; return this; }, json(value) { body = value; return this; } });
      return { status, body };
    }
    const before = Number((await client.query("SELECT COUNT(*) FROM damage_analyses")).rows[0].count);
    assert.equal((await run(true)).status, 500);
    assert.equal(Number((await client.query("SELECT COUNT(*) FROM damage_analyses")).rows[0].count), before);
    assert.equal((await client.query("SELECT ai_damage_level FROM incidents WHERE id=$1", [incident.id])).rows[0].ai_damage_level, null);
    const saved = await run(false);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(saved.body.analysis.affected, null);
    assert.equal((await client.query("SELECT ai_damage_level FROM incidents WHERE id=$1", [incident.id])).rows[0].ai_damage_level, "minor-damage");
    console.log("PASS: assessment and incident update commit together; an incident-update failure rolls back assessment creation. All test rows rolled back.");
  } finally {
    pool.query = original.query; pool.connect = original.connect; global.fetch = original.fetch;
    await client.query("ROLLBACK"); client.release(); await pool.end();
    await fs.rm(directory, { recursive: true, force: true });
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
