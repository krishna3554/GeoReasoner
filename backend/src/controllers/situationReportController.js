const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");
const { buildHistoricalReport } = require("../services/historicalReport");

function parseJsonField(val) {
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}

async function buildStructuredInputFromDb(incidentId) {
  const incidentFilter = incidentId && !["ALL", "OPERATIONAL-OVERVIEW"].includes(incidentId) ? String(incidentId) : null;
  const incidents = incidentFilter
    ? (await pool.query("SELECT * FROM incidents WHERE id::text = $1 OR incident_code = $1 LIMIT 1", [incidentFilter])).rows
    : (await pool.query("SELECT * FROM incidents WHERE status NOT IN ('Resolved', 'Closed') ORDER BY created_at DESC")).rows;
  if (incidentFilter && !incidents.length) throw Object.assign(new Error("Incident not found"), { status: 404 });
  const incidentRow = incidentFilter ? incidents[0] : null;
  const incidentKeys = incidents.flatMap((incident) => [String(incident.id), incident.incident_code]);
  const damageRows = (await pool.query(
    `SELECT DISTINCT ON (i.id) da.* FROM damage_analyses da
     JOIN incidents i ON da.incident_id = i.id::text OR da.incident_id = i.incident_code
     WHERE i.id::text = ANY($1::text[]) OR i.incident_code = ANY($1::text[])
     ORDER BY i.id, da.created_at DESC`, [incidentKeys]
  )).rows;
  const damageSummary = {
    features_assessed: 0,
    by_class: { "no-damage": 0, "minor-damage": 0, "major-damage": 0, destroyed: 0 },
    certainty_breakdown: { confirmed: 0, likely: 0, unknown: 0 },
    assessments: [],
  };
  const rescuePlans = [];
  for (const row of damageRows) {
    const summary = parseJsonField(row.summary) || {};
    damageSummary.features_assessed += Number(row.buildings_count || summary.total_features || 0);
    for (const [key, count] of Object.entries(summary.counts_by_damage_class || {})) damageSummary.by_class[key] = (damageSummary.by_class[key] || 0) + Number(count || 0);
    for (const [key, count] of Object.entries(summary.counts_by_certainty || {})) damageSummary.certainty_breakdown[key] = (damageSummary.certainty_breakdown[key] || 0) + Number(count || 0);
    damageSummary.assessments.push({ analysis_id: row.id, incident_id: row.incident_id, geometry_source: summary.geometry_source || "unknown", created_at: row.created_at, warning: summary.warning || null, image_pair_prediction: summary.image_pair_prediction || null,
      dominant_damage_class: row.dominant_damage_class, model_confidence: row.confidence == null ? null : Number(row.confidence),
      features_assessed: Number(row.buildings_count || summary.total_features || 0), counts_by_damage_class: summary.counts_by_damage_class || {},
      imagery_evidence: summary.imagery_evidence || [], historical_caveat: summary.historical_caveat || null,
      reference_annotations: summary.reference_annotations || null });
    const rescuePlan = parseJsonField(row.rescue_plan);
    if (rescuePlan) rescuePlans.push({ site: row.location, plan: `${(rescuePlan.recommended_units || []).join(" + ")}, ${rescuePlan.priority} priority (${rescuePlan.certainty || "unknown"} certainty)` });
  }
  const populationRecords = incidents.map((incident) => {
    const linked = damageRows.find((row) => [String(incident.id), incident.incident_code].includes(String(row.incident_id)));
    const summary = linked ? parseJsonField(linked.summary) || {} : {};
    const estimate = parseJsonField(incident.population_estimate) || summary.population_estimate || null;
    return {
      incident_id: incident.incident_code,
      reported_affected_people: incident.affected_people == null ? null : Number(incident.affected_people),
      affected_people_source: incident.affected_people_source || "legacy_unverified",
      estimated_population_exposed: incident.exposed_population != null ? Number(incident.exposed_population) : estimate?.estimated_population ?? null,
      source: estimate?.data_source || null, data_year: estimate?.data_year || null,
      geometry_kind: estimate?.geometry_kind || null,
      area_km2: estimate?.area_km2 ?? null,
      density_per_km2: estimate?.population_density_per_km2 ?? null,
      note: "Exposure is a modeled residential baseline, not a verified affected-person or casualty count. Legacy count provenance may be unknown.",
    };
  });
  damageSummary.population_records = populationRecords;
  if (incidentRow) damageSummary.population_impact = populationRecords[0];
  else damageSummary.population_note = "Per-incident exposure is not summed because incident areas may overlap.";
  if (incidentRow && damageRows[0]) {
    const summary = parseJsonField(damageRows[0].summary) || {};
    damageSummary.geometry_source = summary.geometry_source || "unknown";
    damageSummary.image_pair_prediction = summary.image_pair_prediction || null;
    damageSummary.assessment_warning = summary.warning || null;
  }

  const routeRows = (await pool.query(
    `SELECT * FROM route_plans WHERE incident_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT 50`, [incidentKeys]
  )).rows;
  const routeStatus = routeRows.map((row) => ({
    route_id: row.route_code, incident_id: row.incident_id, from: row.source, to: row.destination,
    status: row.road_status === "Blocked" ? "blocked" : row.road_status === "Partial Blockage" ? "restricted" : row.road_status === "Clear" ? "passable" : "unknown",
    distance_km: row.distance_km == null ? null : Number(row.distance_km),
    certainty: row.certainty || "unknown", created_at: row.created_at,
    reason: row.road_status !== "Clear" ? `${row.road_status}, ${row.certainty || "unknown"}` : undefined,
  }));
  // Current operational assignments are authoritative; a global latest optimization run is not.
  const assignmentRows = (await pool.query(
    `SELECT ra.*, r.name AS resource_name, i.incident_code, i.title AS incident_title
     FROM resource_assignments ra JOIN resources r ON r.id = ra.resource_id
     JOIN incidents i ON i.id = ra.incident_id
     WHERE i.id::text = ANY($1::text[]) AND ra.status IN ('Assigned','Dispatched')
     ORDER BY ra.assigned_at DESC`, [incidents.map((incident) => String(incident.id))]
  )).rows;
  const allocation = assignmentRows.map((row) => ({ assignment_id: row.id, unit: row.resource_name, assigned_to: row.incident_title, incident_id: row.incident_code, quantity: Number(row.quantity), status: row.status, certainty: row.certainty || "unknown" }));
  if (!rescuePlans.length && incidentRow?.ai_recommendation) rescuePlans.push({ site: incidentRow.location || incidentRow.title, plan: incidentRow.ai_recommendation });
  const documentedDeployments = incidentRow?.is_historical
    ? (await pool.query("SELECT * FROM documented_deployments WHERE incident_id=$1 ORDER BY deployed_on, source_id", [incidentRow.id])).rows : [];
  return {
    incident_id: incidentRow?.incident_code || "OPERATIONAL-OVERVIEW", jurisdiction: incidentRow?.country || null,
    damage_summary: damageSummary, route_status: routeStatus, allocation, rescue_plans: rescuePlans,
    ...(incidentRow?.is_historical ? {
      report_kind: "historical_evidence_digest", generator: "deterministic_source_digest",
      official_records: { title: incidentRow.title, description: incidentRow.description, occurred_at: incidentRow.occurred_at,
        source_id: incidentRow.source_id, source_reports: incidentRow.source_reports, report_facts: incidentRow.report_facts,
        location_basis: incidentRow.location_basis },
      documented_deployments: documentedDeployments,
    } : {}),
  };
}

const generateSituationReport = async (req, res) => {
  try {
    await ensureMlTables();

    const {
      incident_id = "OPERATIONAL-OVERVIEW",
      damage_summary,
      route_status,
      allocation,
      rescue_plans, jurisdiction,
    } = req.body || {};

    let payload;
    const hasExplicitBody =
      damage_summary !== undefined ||
      route_status !== undefined ||
      allocation !== undefined ||
      rescue_plans !== undefined;

    if (hasExplicitBody) {
      payload = {
        incident_id: String(incident_id), jurisdiction: jurisdiction || null,
        damage_summary: damage_summary || {},
        route_status: Array.isArray(route_status) ? route_status : [],
        allocation: Array.isArray(allocation) ? allocation : [],
        rescue_plans: Array.isArray(rescue_plans) ? rescue_plans : [],
      };
    } else {
      payload = await buildStructuredInputFromDb(incident_id);
    }

    const report = payload.report_kind === "historical_evidence_digest"
      ? buildHistoricalReport(payload) : await callMlJson("/situation-report", payload);

    const saved = await pool.query(
      `
      INSERT INTO situation_reports (
        incident_id,
        structured_input,
        situation_summary,
        recommended_actions,
        confidence_caveats,
        created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at
      `,
      [
        payload.incident_id,
        JSON.stringify(payload),
        report.situation_summary,
        JSON.stringify(report.recommended_actions || []),
        report.confidence_caveats,
        req.user?.userId ? String(req.user.userId) : null,
      ]
    );

    res.json({
      ...report,
      ...saved.rows[0],
      incident_id: payload.incident_id,
      structured_input: payload,
    });
  } catch (error) {
    console.error("Situation report error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to generate situation report",
      detail: error.detail,
    });
  }
};

const getLatestSituationReport = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `SELECT * FROM situation_reports ORDER BY created_at DESC LIMIT 1`
    );
    if (result.rows.length === 0) {
      return res.json({ report: null });
    }
    const row = result.rows[0];
    res.json({
      report: {
        id: row.id,
        incident_id: row.incident_id,
        situation_summary: row.situation_summary,
        recommended_actions: parseJsonField(row.recommended_actions) || [],
        confidence_caveats: row.confidence_caveats,
        structured_input: parseJsonField(row.structured_input),
        created_at: row.created_at,
      },
    });
  } catch (error) {
    console.error("Get latest situation report error:", error);
    res.status(500).json({ message: "Failed to fetch situation report" });
  }
};

const listSituationReports = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query("SELECT * FROM situation_reports ORDER BY created_at DESC LIMIT 100");
    res.json({ reports: result.rows });
  } catch (error) { res.status(500).json({ message: "Failed to load report history" }); }
};

module.exports = {
  listSituationReports,
  generateSituationReport,
  getLatestSituationReport,
  buildStructuredInputFromDb,
};
