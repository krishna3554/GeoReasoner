// Real, cited historical cases. Never seed inventory or call a dispatch API.
// Preview: npm run incidents:import-us -- --email you@example.com
// Import:  npm run incidents:import-us -- --email you@example.com --apply
process.env.SKIP_AUTO_RESPONSE = '1';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const cases = require('../data/us-historical-incidents.json');
const pool = require('../src/config/database');
const { ensureMlTables } = require('../src/config/initMlTables');
const { nextOperationalCode } = require('../src/services/operationalCodes');
const { analyzeDamage } = require('../src/controllers/damageAnalysisController');
const { generateSituationReport } = require('../src/controllers/situationReportController');
const { buildStructuredInputFromDb } = require('../src/controllers/situationReportController');
const { buildHistoricalReport } = require('../src/services/historicalReport');

function responseCapture() {
  return { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
}
async function importIncident(item, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [item.source_id]);
    let incident = (await client.query('SELECT * FROM incidents WHERE source_id=$1', [item.source_id])).rows[0];
    if (!incident) {
      incident = (await client.query(`INSERT INTO incidents
        (incident_code,title,type,severity,status,location,description,country,verification_status,
         affected_people,affected_people_source,created_by,source_id,occurred_at,is_historical,source_reports,report_facts,location_basis)
        VALUES($1,$2,$3,'HIGH','Resolved',$4,$5,'US','official_source',NULL,'unknown',$6,$7,$8,TRUE,$9,$10,$11) RETURNING *`,
      [await nextOperationalCode(client, 'incident'), item.title, item.type, item.location, item.description,
        userId, item.source_id, item.occurred_at, JSON.stringify(item.source_reports), JSON.stringify(item.report_facts),
        `Satellite sample center, recovered from original xBD geographic/pixel controls for ${item.imagery.tile}; not an incident perimeter or ignition point.`])).rows[0];
      await client.query(`INSERT INTO incident_events(incident_id,event_type,message,source,actor_id)
        VALUES($1,'official_report_imported',$2,$3,$4)`, [String(incident.id),
        `Historical case imported with ${item.source_reports.length} official source report(s). Event date ${item.occurred_at.slice(0, 10)}; no live dispatch.`, item.source_reports[0].url, userId]);
    }
    const deploymentSource = item.source_reports[item.source_reports.length - 1];
    for (const d of item.deployments) {
      await client.query(`INSERT INTO documented_deployments
        (source_id,incident_id,organization,resource_name,quantity,unit,personnel,deployed_on,location,mission,source_url,source_title)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(source_id) DO NOTHING`,
      [d.source_id, incident.id, d.organization, d.resource_name, d.quantity, d.unit, d.personnel,
        d.deployed_on, d.location, d.mission, deploymentSource.url, deploymentSource.title]);
    }
    await client.query('COMMIT');
    return incident;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--apply')) {
    console.log(JSON.stringify({ mode: 'preview', incidents: cases.map(c => ({ title: c.title, event: c.occurred_at, sources: c.source_reports.map(s => s.url), documented_deployments: c.deployments.length })), note: 'Use --email EXISTING_ADMIN_EMAIL --apply. Real ML service must be running; no mock responses or inventory are created.' }, null, 2));
    return;
  }
  const email = args[args.indexOf('--email') + 1];
  if (!args.includes('--email') || !email) throw new Error('--email of an existing active admin is required');
  await ensureMlTables();
  const user = (await pool.query("SELECT id,role FROM users WHERE lower(email)=lower($1) AND is_active=TRUE AND role='ADMIN'", [email])).rows[0];
  if (!user) throw new Error('An existing active admin account is required; no user will be created.');
  const lock = await pool.connect();
  await lock.query('SELECT pg_advisory_lock(734189204)');
  const uploadDir = path.resolve(__dirname, '../uploads/damage-analysis');
  await fs.mkdir(uploadDir, { recursive: true });
  try {
    for (const item of cases) {
      const labels = {};
      for (const date of ['pre', 'post']) {
        const filename = `${item.imagery.tile}_${date}_disaster.json`;
        const url = `${item.imagery.metadata_base}${filename}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`Original xBD metadata unavailable (${response.status}): ${url}`);
        const buffer = Buffer.from(await response.arrayBuffer());
        const data = JSON.parse(buffer.toString());
        if (data.metadata?.img_name !== filename.replace('.json', '.png')) throw new Error('Original image/metadata names do not match');
        const counts = {};
        for (const feature of data.features?.xy || []) {
          const subtype = feature.properties?.subtype || 'unclassified';
          counts[subtype] = (counts[subtype] || 0) + 1;
        }
        labels[date] = { buffer, url, sha256: createHash('sha256').update(buffer).digest('hex'), metadata: data.metadata, counts };
      }
      const incident = await importIncident(item, user.id);
      let analysis = (await pool.query('SELECT * FROM damage_analyses WHERE incident_id=$1 ORDER BY created_at DESC LIMIT 1', [String(incident.id)])).rows[0];
      if (!analysis) {
        console.log(`Running real model: ${item.imagery.tile}`);
        const files = {}, imageEvidence = [];
        for (const date of ['pre', 'post']) {
          const filename = `${item.imagery.tile}_${date}_disaster.png`;
          const buffer = await fs.readFile(path.resolve(__dirname, '../../ml-service/sample_data', filename));
          const destination = path.join(uploadDir, `${randomUUID()}-${filename}`);
          await fs.copyFile(path.resolve(__dirname, '../../ml-service/sample_data', filename), destination);
          files[`${date}_image`] = [{ path: destination, originalname: filename, mimetype: 'image/png' }];
          const metadataPath = `${destination}.json`;
          await fs.writeFile(metadataPath, labels[date].buffer);
          files[`${date}_metadata`] = [{ path: metadataPath, originalname: filename.replace('.png', '.json'), size: labels[date].buffer.length }];
          imageEvidence.push({ image: filename, sha256: createHash('sha256').update(buffer).digest('hex'), metadata_url: labels[date].url, metadata_sha256: labels[date].sha256, capture_date: labels[date].metadata.capture_date, license: 'CC BY-NC-SA 4.0', dataset: 'xBD / xView2' });
        }
        const response = responseCapture();
        await analyzeDamage({ files, body: { incident_id: incident.id, title: `${item.title} · satellite sample`, location: item.location, hazard_type: item.imagery.hazard_type }, user: { userId: user.id, role: user.role } }, response);
        if (response.code !== 201) throw new Error(response.body?.message || 'Real damage analysis failed');
        analysis = (await pool.query(`UPDATE damage_analyses SET summary=summary || $2::jsonb WHERE id=$1 RETURNING *`,
          [response.body.analysis.dbId, JSON.stringify({ historical_case: true, source_id: item.source_id, imagery_evidence: imageEvidence, historical_caveat: 'Analysis run now on historical imagery. OSM footprints and WorldPop baselines are not verified historical ground truth.' })])).rows[0];
        await pool.query(`INSERT INTO incident_events(incident_id,event_type,message,source,actor_id) VALUES($1,'satellite_analysis_completed',$2,'local_damage_model',$3)`,
          [String(incident.id), `Real checkpoint inference saved as ${analysis.analysis_code}; original xBD metadata used for georeferencing.`, user.id]);
      }
      const reference = {
        dataset: 'xBD / xView2', source_url: labels.post.url,
        counts_by_damage_class: labels.post.counts,
        total_labeled_buildings: Object.values(labels.post.counts).reduce((a, b) => a + b, 0),
        note: 'Original human benchmark labels, not model predictions. Current OSM buildings or grid cells differ from these original polygons; these totals are not a matched-building accuracy evaluation.',
      };
      analysis = (await pool.query('UPDATE damage_analyses SET summary=summary || $2::jsonb WHERE id=$1 RETURNING *',
        [analysis.id, JSON.stringify({ reference_annotations: reference })])).rows[0];
      const bounds = analysis.bbox;
      if ([bounds?.min_lat, bounds?.min_lon, bounds?.max_lat, bounds?.max_lon].every(Number.isFinite)) {
        await pool.query('UPDATE incidents SET latitude=$2,longitude=$3,image_url=$4 WHERE id=$1',
          [incident.id, (bounds.min_lat + bounds.max_lat) / 2, (bounds.min_lon + bounds.max_lon) / 2, analysis.post_image_url]);
      } else throw new Error(`No validated map footprint for ${item.imagery.tile}`);
      let report = (await pool.query("SELECT id FROM situation_reports WHERE structured_input->'official_records'->>'source_id'=$1 ORDER BY id DESC LIMIT 1", [item.source_id])).rows[0];
      if (!report) {
        const response = responseCapture();
        await generateSituationReport({ body: { incident_id: incident.id }, user: { userId: user.id } }, response);
        if (response.code !== 200) throw new Error(response.body?.message || 'Report generation failed');
        report = response.body;
      } else {
        // Refresh the imported digest in place; reruns retain its identity and add no duplicates.
        const payload = await buildStructuredInputFromDb(incident.id);
        const digest = buildHistoricalReport(payload);
        await pool.query('UPDATE situation_reports SET structured_input=$2,situation_summary=$3,recommended_actions=$4,confidence_caveats=$5 WHERE id=$1',
          [report.id, JSON.stringify(payload), digest.situation_summary, JSON.stringify(digest.recommended_actions), digest.confidence_caveats]);
      }
      console.log(JSON.stringify({ incident: incident.incident_code, title: item.title, analysis: analysis.analysis_code, report_id: report.id, documented_deployments: item.deployments.length, historical: true }));
    }
  } finally { await lock.query('SELECT pg_advisory_unlock(734189204)'); lock.release(); }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
module.exports = { importIncident };
