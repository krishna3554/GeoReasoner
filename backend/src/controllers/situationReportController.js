const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");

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

  const damageQuery = incidentFilter
    ? await pool.query(
        `SELECT * FROM damage_analyses WHERE incident_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [incidentFilter]
      )
    : await pool.query(`SELECT * FROM damage_analyses ORDER BY created_at DESC LIMIT 1`);

  let damageRow = damageQuery.rows[0] || null;


  let damageSummary = {
    features_assessed: 0,
    by_class: { "no-damage": 0, "minor-damage": 0, "major-damage": 0, destroyed: 0 },
    certainty_breakdown: { confirmed: 0, likely: 0, unknown: 0 },
  };
  const rescuePlans = [];

  if (damageRow) {
    const summary = parseJsonField(damageRow.summary) || {};
    const rescuePlan = parseJsonField(damageRow.rescue_plan);
    damageSummary = {
      features_assessed: Number(damageRow.buildings_count || summary.total_features || 0),
      geometry_source: summary.geometry_source || "unknown",
      image_pair_prediction: summary.image_pair_prediction || null,
      assessment_warning: summary.warning || null,
      assessment_created_at: damageRow.created_at,
      by_class: summary.counts_by_damage_class || damageSummary.by_class,
      certainty_breakdown: summary.counts_by_certainty || damageSummary.certainty_breakdown,
    };
    if (rescuePlan) {
      rescuePlans.push({
        site: damageRow.location || incidentFilter || "Primary AOI",
        plan: `${(rescuePlan.recommended_units || []).join(" + ")}, ${rescuePlan.priority} priority (${rescuePlan.certainty || "unknown"} certainty)`,
      });
    }
  }

  const routesQuery = incidentFilter
    ? await pool.query(
        `SELECT * FROM route_plans WHERE incident_id = $1 ORDER BY created_at DESC LIMIT 10`,
        [incidentFilter]
      )
    : await pool.query(`SELECT * FROM route_plans ORDER BY created_at DESC LIMIT 10`);

  const routeRows = routesQuery.rows;

  const routeStatus = routeRows.map((r) => ({
    route_id: r.route_code,
    from: r.source,
    to: r.destination,
    status: r.road_status === "Blocked" ? "blocked" : r.road_status === "Partial Blockage" ? "restricted" : r.road_status === "Clear" ? "passable" : "unknown",
    distance_km: r.distance_km !== null ? Number(r.distance_km) : null,
    certainty: r.certainty || "unknown",
    reason: r.road_status !== "Clear" ? `${r.road_status}, ${r.certainty || "unknown"}` : undefined,
  }));

  const allocQuery = await pool.query(
    `SELECT * FROM allocation_runs WHERE applied = TRUE ORDER BY created_at DESC LIMIT 1`
  );
  const allocation = [];
  if (allocQuery.rows[0]) {
    const items = parseJsonField(allocQuery.rows[0].assignments) || [];
    for (const item of items) {
      if (incidentFilter && String(item.incident_id) !== incidentFilter && !String(item.incident_title || "").includes(incidentFilter)) {
        continue;
      }
      allocation.push({
        unit: item.unit_name || String(item.unit_id),
        assigned_to: item.incident_title || String(item.incident_id),
        eta_min: item.eta_minutes,
        certainty: item.certainty || "unknown",
      });
    }
  }

  if (rescuePlans.length === 0 && incidentFilter) {
    const incQuery = await pool.query(
      `SELECT incident_code, title, location, ai_damage_level, ai_recommendation, confidence FROM incidents WHERE id::text = $1 OR incident_code = $1 LIMIT 1`,
      [incidentFilter]
    );
    if (incQuery.rows[0]?.ai_recommendation) {
      rescuePlans.push({
        site: incQuery.rows[0].location || incQuery.rows[0].title,
        plan: incQuery.rows[0].ai_recommendation,
      });
    }
  }

  return {
    incident_id: incidentId || "OPERATIONAL-OVERVIEW",
    damage_summary: damageSummary,
    route_status: routeStatus,
    allocation,
    rescue_plans: rescuePlans,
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
      rescue_plans,
    } = req.body || {};

    let payload;
    const hasExplicitBody =
      damage_summary !== undefined ||
      route_status !== undefined ||
      allocation !== undefined ||
      rescue_plans !== undefined;

    if (hasExplicitBody) {
      payload = {
        incident_id: String(incident_id),
        damage_summary: damage_summary || {},
        route_status: Array.isArray(route_status) ? route_status : [],
        allocation: Array.isArray(allocation) ? allocation : [],
        rescue_plans: Array.isArray(rescue_plans) ? rescue_plans : [],
      };
    } else {
      payload = await buildStructuredInputFromDb(incident_id);
    }

    const report = await callMlJson("/situation-report", payload);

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
};
