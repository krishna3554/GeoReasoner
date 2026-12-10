// Prove a completely empty schema starts without seeding users or modifying public data.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const pool = require("../src/config/database");

(async () => {
  const client = await pool.connect();
  const originalQuery = pool.query, originalConnect = pool.connect;
  try {
    await client.query("BEGIN");
    const schema = `georeasoner_test_${randomUUID().replaceAll("-", "")}`;
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    pool.query = client.query.bind(client);
    pool.connect = async () => ({ query: (sql, args) => /^(BEGIN|COMMIT|ROLLBACK)$/i.test(String(sql).trim()) ? Promise.resolve({ rows: [], rowCount: 0 }) : client.query(sql, args), release() {} });
    const { ensureMlTables } = require("../src/config/initMlTables");
    const { ensureResponseTables } = require("../src/services/responseStore");
    await ensureMlTables();
    await ensureResponseTables();
    await ensureMlTables();
    const core = ["users", "incidents", "resources", "resource_assignments", "incident_insights"];
    for (const table of core) {
      const result = await client.query(`SELECT COUNT(*)::int AS count FROM ${table}`);
      assert.equal(result.rows[0].count, 0, `${table} must not contain seeded operational data`);
    }
    const tables = (await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema=$1", [schema])).rows.map((row) => row.table_name);
    for (const expected of ["damage_analyses", "route_plans", "allocation_runs", "situation_reports", "protocol_checks", "response_sessions", "response_runs", "response_messages", "incident_events", "schema_migrations"]) assert.equal(tables.includes(expected), true, `${expected} was not initialized`);
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM schema_migrations")).rows[0].count >= 1, true);
    console.log("PASS: empty-schema core, ML and assistant initialization is repeatable and creates no users or operational records. Isolated test schema rolled back.");
  } finally {
    pool.query = originalQuery; pool.connect = originalConnect;
    await client.query("ROLLBACK"); client.release(); await pool.end();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
