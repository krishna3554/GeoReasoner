const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { nextOperationalCode } = require("../services/operationalCodes");
const { findNearestRegistryResources } = require("../services/resourceMatcher");

async function recordIncidentEvent(id, type, message, userId) {
  try { await require("../services/responseStore").recordEvent(id, type, message, "registry", userId); }
  catch (error) { console.warn("Incident timeline event unavailable:", error.message); }
}
function enqueueIncidentEnrichment(id, user) {
  if (process.env.SKIP_AUTO_WORLDPOP || process.env.SKIP_AUTO_RESPONSE) return;
  Promise.resolve().then(() => require("../services/responseWorkflow").enqueueForIncident(id, user))
    .catch((error) => console.warn("Incident enrichment queue unavailable:", error.message));
}

const getIncidents = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(`
      SELECT
        id,
        incident_code,
        title,
        type,
        severity,
        status,
        location,
        latitude,
        longitude,
        description,
        confidence,
        affected_people,
        country, verification_status, exposed_population, population_estimate, affected_people_source,
        source_id, occurred_at, is_historical, source_reports, report_facts, location_basis,
        assigned_unit,
        image_url,
        ai_damage_level,
        ai_recommendation,
        created_by,
        created_at,
        updated_at
      FROM incidents
      ORDER BY created_at DESC
    `);

    res.json({
      incidents: result.rows,
    });
  } catch (error) {
    console.error("Get incidents error:", error);

    res.status(500).json({
      message: "Failed to fetch incidents",
    });
  }
};

const getIncidentById = async (req, res) => {
  try {
    await ensureMlTables();
    const { id } = req.params;

    const incidentResult = await pool.query(
      `
      SELECT
        id,
        incident_code,
        title,
        type,
        severity,
        status,
        location,
        latitude,
        longitude,
        description,
        confidence,
        affected_people,
        country, verification_status, exposed_population, population_estimate, affected_people_source,
        source_id, occurred_at, is_historical, source_reports, report_facts, location_basis,
        assigned_unit,
        image_url,
        ai_damage_level,
        ai_recommendation,
        created_by,
        created_at,
        updated_at
      FROM incidents
      WHERE id = $1
      `,
      [id]
    );

    if (incidentResult.rows.length === 0) {
      return res.status(404).json({
        message: "Incident not found",
      });
    }

    const insightsResult = await pool.query(
      `
      SELECT id, insight, created_at
      FROM incident_insights
      WHERE incident_id = $1
      ORDER BY created_at ASC
      `,
      [id]
    );

    res.json({
      incident: incidentResult.rows[0],
      insights: insightsResult.rows,
      documented_deployments: (await pool.query("SELECT * FROM documented_deployments WHERE incident_id=$1 ORDER BY deployed_on, source_id", [id])).rows,
    });
  } catch (error) {
    console.error("Get incident error:", error);

    res.status(500).json({
      message: "Failed to fetch incident",
    });
  }
};

const createIncident = async (req, res) => {
  try {
    await ensureMlTables();
    const {
      title,
      type,
      severity,
      location,
      latitude,
      longitude,
      description,
      confidence,
      affected_people,
      assigned_unit,
      image_url,
      ai_damage_level,
      ai_recommendation,
      insights = [], country = null,
    } = req.body;

    for (const [key, limit] of [["latitude", 90], ["longitude", 180]]) {
      const value = req.body[key];
      if (value != null && value !== "" && (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > limit)) return res.status(400).json({ message: `Invalid ${key}` });
    }
    const allowedTypes = [
      "Flood",
      "Fire",
      "Cyclone",
      "Earthquake",
      "Structural",
      "Infrastructure",
      "Shelter",
      "Medical",
    ];

    const allowedSeverities = [
    "HIGH",
    "MEDIUM",
    "LOW",
    ];

    if (!title?.trim() || !type || !location?.trim()) {
    return res.status(400).json({
        message: "Title, type and location are required",
    });
    }

    if (!allowedTypes.includes(type)) {
    return res.status(400).json({
        message: "Invalid incident type",
    });
    }

    if (severity && !allowedSeverities.includes(severity)) {
    return res.status(400).json({
        message: "Invalid severity",
    });
    }

    if (
    confidence !== undefined &&
    confidence !== null &&
    (Number(confidence) < 0 || Number(confidence) > 100)
    ) {
    return res.status(400).json({
        message: "Confidence must be between 0 and 100",
    });
    }

    if (
    affected_people !== undefined &&
    (Number.isNaN(Number(affected_people)) ||
        Number(affected_people) < 0)
    ) {
    return res.status(400).json({
        message: "Affected people cannot be negative",
    });
    }

    const normalizedCountry = country ? String(country).trim().toUpperCase() : null;
    if (normalizedCountry && !["IN", "US"].includes(normalizedCountry)) {
      return res.status(400).json({ message: "country must be IN or US" });
    }
    const incidentCode = await nextOperationalCode(pool, "incident");
    const finalAffectedPeople = affected_people === "" ? null : affected_people ?? null;

    const result = await pool.query(
      `
      INSERT INTO incidents (
        incident_code,
        title,
        type,
        severity,
        location,
        latitude,
        longitude,
        description,
        confidence,
        affected_people,
        country, verification_status, exposed_population, population_estimate,
        assigned_unit,
        image_url,
        ai_damage_level,
        ai_recommendation,
        created_by
      )
      VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19
      )
      RETURNING *
      `,
      [
        incidentCode,
        title,
        type,
        severity || "LOW",
        location,
        latitude ?? null,
        longitude ?? null,
        description || null,
        confidence ?? null,
        finalAffectedPeople,
        normalizedCountry, "reported", null, null,
        assigned_unit || "Unassigned",
        image_url || null,
        ai_damage_level || null,
        ai_recommendation || null,
        req.user.userId,
      ]
    );

    const incident = result.rows[0];

    for (const insight of (Array.isArray(insights) ? insights : [])) {
      if (insight?.trim()) {
        await pool.query(
          `
          INSERT INTO incident_insights (incident_id, insight)
          VALUES ($1, $2)
          `,
          [incident.id, insight.trim()]
        );
      }
    }

    let nearestResources = [];
    if (incident.latitude != null && incident.longitude != null) {
      nearestResources = await findNearestRegistryResources(pool, {
        latitude: incident.latitude,
        longitude: incident.longitude,
        incidentType: incident.type,
        limit: 3,
      }).catch(() => []);
    }

    await recordIncidentEvent(incident.id, "reported", `Incident reported: ${incident.title}`, req.user?.userId);
    res.status(201).json({
      message: "Incident created successfully",
      incident,
      nearest_resources: nearestResources,
    });
    enqueueIncidentEnrichment(incident.id, req.user);

  } catch (error) {
    console.error("Create incident error:", error);

    res.status(500).json({
      message: "Failed to create incident",
    });
  }
};

const updateIncident = async (req, res) => {
  try {
    const { id } = req.params;

    const {
      title,
      type,
      severity,
      status,
      location,
      latitude,
      longitude,
      description,
      confidence,
      affected_people,
      assigned_unit,
      image_url,
      ai_damage_level,
      ai_recommendation, country, verification_status,
    } = req.body;

    await ensureMlTables();
    if (country != null && !["IN", "US"].includes(String(country).toUpperCase())) return res.status(400).json({ message: "country must be IN or US" });
    if (status && !['Resolved', 'Closed'].includes(status)) {
      const existing = (await pool.query('SELECT is_historical FROM incidents WHERE id=$1', [id])).rows[0];
      if (existing?.is_historical) return res.status(409).json({ message: 'Archived source-backed incidents cannot be reopened as live emergencies. Create a new incident for a new event.' });
    }
    if (verification_status != null && !["reported", "verified", "dismissed"].includes(verification_status)) return res.status(400).json({ message: "Invalid verification status" });
    for (const [key, limit] of [["latitude", 90], ["longitude", 180]]) {
      const value = req.body[key];
      if (value != null && value !== "" && (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > limit)) return res.status(400).json({ message: `Invalid ${key}` });
    }
    if (affected_people != null && (!Number.isInteger(Number(affected_people)) || Number(affected_people) < 0)) return res.status(400).json({ message: "Affected people must be a non-negative integer" });
    const result = await pool.query(
      `
      UPDATE incidents
      SET
        title = COALESCE($1, title),
        type = COALESCE($2, type),
        severity = COALESCE($3, severity),
        status = COALESCE($4, status),
        location = COALESCE($5, location),
        latitude = COALESCE($6, latitude),
        longitude = COALESCE($7, longitude),
        description = COALESCE($8, description),
        confidence = COALESCE($9, confidence),
        affected_people = COALESCE($10, affected_people),
        affected_people_source = CASE WHEN $10::integer IS NOT NULL THEN 'reported' ELSE affected_people_source END,
        assigned_unit = COALESCE($11, assigned_unit),
        image_url = COALESCE($12, image_url),
        ai_damage_level = COALESCE($13, ai_damage_level),
        ai_recommendation = COALESCE($14, ai_recommendation),
        country = COALESCE($16, country),
        verification_status = COALESCE($17, verification_status),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $15
      RETURNING *
      `,
      [
        title,
        type,
        severity,
        status,
        location,
        latitude,
        longitude,
        description,
        confidence,
        affected_people,
        assigned_unit,
        image_url,
        ai_damage_level,
        ai_recommendation,
        id, country ? String(country).toUpperCase() : null, verification_status,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Incident not found",
      });
    }

    await recordIncidentEvent(result.rows[0].id, "updated", `Incident updated${status ? `: ${status}` : ""}`, req.user?.userId);
    res.json({
      message: "Incident updated successfully",
      incident: result.rows[0],
    });
    enqueueIncidentEnrichment(result.rows[0].id, req.user);
  } catch (error) {
    console.error("Update incident error:", error);

    res.status(500).json({
      message: "Failed to update incident",
    });
  }
};

const deleteIncident = async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      "DELETE FROM incidents WHERE id = $1 RETURNING id",
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Incident not found",
      });
    }

    res.json({
      message: "Incident deleted successfully",
    });
  } catch (error) {
    console.error("Delete incident error:", error);

    res.status(500).json({
      message: "Failed to delete incident",
    });
  }
};

module.exports = {
  getIncidents,
  getIncidentById,
  createIncident,
  updateIncident,
  deleteIncident,
};
