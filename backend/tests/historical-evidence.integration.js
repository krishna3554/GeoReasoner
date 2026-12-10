// Isolated schema; official curated cases, no network calls or retained test data.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const pool = require('../src/config/database');
const cases = require('../data/us-historical-incidents.json');

(async () => {
  const client = await pool.connect();
  const original = { query: pool.query, connect: pool.connect, fetch: global.fetch };
  try {
    await client.query('BEGIN');
    const schema = `historical_test_${randomUUID().replaceAll('-', '')}`;
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    pool.query = client.query.bind(client);
    pool.connect = async () => ({ release() {}, query(sql, args) {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql)) return Promise.resolve({ rows: [] });
      return client.query(sql, args);
    } });
    global.fetch = async () => { throw new Error('Historical reports must not require an external model or invent provider output'); };
    await require('../src/config/initMlTables').ensureMlTables();
    const user = (await client.query("INSERT INTO users(name,email,password_hash,role) VALUES('Isolated importer','historical-test@example.test','not-a-login','ADMIN') RETURNING id")).rows[0];
    const { importIncident } = require('../scripts/import-us-incidents');
    const { buildStructuredInputFromDb, generateSituationReport } = require('../src/controllers/situationReportController');
    const { getIncidentById, updateIncident } = require('../src/controllers/incidentController');
    const { createAssignment } = require('../src/controllers/resourceAssignmentController');
    const capture = () => ({ code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
    for (const item of cases) {
      const first = await importIncident(item, user.id);
      const second = await importIncident(item, user.id);
      assert.equal(first.id, second.id, 'Reruns must not duplicate incidents');
      assert.equal(first.status, 'Resolved'); assert.equal(first.affected_people, null);
      const input = await buildStructuredInputFromDb(first.id);
      assert.equal(input.report_kind, 'historical_evidence_digest');
      assert.equal(input.documented_deployments.length, item.deployments.length);
      const report = capture();
      await generateSituationReport({ body: { incident_id: first.id }, user: { userId: user.id } }, report);
      assert.equal(report.code, 200);
      assert.match(report.body.situation_summary, /HISTORICAL CASE REVIEW/);
      assert.match(report.body.confidence_caveats, /without an LLM/);
      assert.equal(report.body.structured_input.official_records.source_id, item.source_id);
      const detail = capture();
      await getIncidentById({ params: { id: first.id } }, detail);
      assert.equal(detail.body.incident.source_reports.length, item.source_reports.length);
      assert.equal(detail.body.documented_deployments.length, item.deployments.length);
      const reopened = capture();
      await updateIncident({ params: { id: first.id }, body: { status: 'Active' }, user: { userId: user.id } }, reopened);
      assert.equal(reopened.code, 409, 'Historical cases cannot become live emergencies');
    }
    assert.equal(Number((await client.query('SELECT count(*) FROM incidents')).rows[0].count), 3);
    assert.equal(Number((await client.query('SELECT count(*) FROM documented_deployments')).rows[0].count), 5);
    assert.equal(Number((await client.query('SELECT count(*) FROM incident_events')).rows[0].count), 3);
    assert.equal(Number((await client.query('SELECT count(*) FROM resources')).rows[0].count), 0, 'Documentary deployments never create current inventory');
    const incident = (await client.query("SELECT id FROM incidents WHERE type='Flood'")).rows[0];
    const resource = (await client.query("INSERT INTO resources(resource_code,name,category,type,location,quantity,capabilities,availability_verified) VALUES('TEST-ONLY','Test only','Rescue Teams','Water rescue','Test only',1,'[\"water_rescue\"]',TRUE) RETURNING id")).rows[0];
    const assigned = capture();
    await createAssignment({ body: { incident_id: incident.id, resource_id: resource.id, quantity: 1 }, user: { userId: user.id } }, assigned);
    assert.equal(assigned.code, 409);
    assert.equal(Number((await client.query('SELECT count(*) FROM resource_assignments')).rows[0].count), 0);
    console.log('PASS: three official cases import idempotently; five documentary deployments create no stock; reports need no provider; historical cases cannot be reopened or receive live assignments. Test schema rolled back.');
  } finally {
    pool.query = original.query; pool.connect = original.connect; global.fetch = original.fetch;
    await client.query('ROLLBACK'); client.release(); await pool.end();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
