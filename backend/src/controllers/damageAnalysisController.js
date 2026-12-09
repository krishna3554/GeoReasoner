const fs = require("fs");
const path = require("path");
const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson, callMlMultipart } = require("../config/mlClient");

function buildInsightsFromSummary(summary, rescuePlan) {
  const counts = summary?.counts_by_damage_class || {};
  const insights = [];

  if (summary?.geometry_source === "osm_building") {
    insights.push(`${summary.total_features} OSM building footprints analyzed within AOI`);
  } else {
    insights.push(
      `${summary?.total_features || 0} grid cells (${summary?.grid_cell_size_m || 50}m) analyzed via sparse-footprint fallback`
    );
  }

  if (counts["destroyed"] > 0) {
    insights.push(`${counts["destroyed"]} destroyed structures/cells detected`);
  }
  if (counts["major-damage"] > 0) {
    insights.push(`${counts["major-damage"]} major-damage structures/cells detected`);
  }
  if (counts["minor-damage"] > 0) {
    insights.push(`${counts["minor-damage"]} minor-damage structures/cells detected`);
  }
  if (rescuePlan?.recommended_units?.length) {
    insights.push(`Recommended units: ${rescuePlan.recommended_units.join(", ")}`);
  }

  return insights;
}

function mapDamageClassToSeverity(damageClass) {
  switch (damageClass) {
    case "destroyed":
      return "SEVERE";
    case "major-damage":
      return "HIGH";
    case "minor-damage":
      return "MEDIUM";
    default:
      return "LOW";
  }
}

function mapDamageClassToStatus(damageClass) {
  switch (damageClass) {
    case "destroyed":
      return "Requires Action";
    case "major-damage":
      return "Under Assessment";
    case "minor-damage":
      return "Monitoring";
    default:
      return "Monitoring";
  }
}

function formatAnalysisRow(row) {
  const summary = typeof row.summary === "string" ? JSON.parse(row.summary) : row.summary;
  const geojson = typeof row.geojson === "string" ? JSON.parse(row.geojson) : row.geojson;
  const rescuePlan =
    typeof row.rescue_plan === "string" ? JSON.parse(row.rescue_plan) : row.rescue_plan;
  const bbox = typeof row.bbox === "string" ? JSON.parse(row.bbox) : row.bbox;

  const confFloat = Number(row.confidence || 0);
  const confPct = Math.round(confFloat <= 1 ? confFloat * 100 : confFloat);

  return {
    id: row.analysis_code,
    dbId: row.id,
    title: row.title,
    location: row.location,
    hazard_type: row.hazard_type,
    type:
      row.hazard_type === "flood"
        ? "Flood Damage"
        : row.hazard_type === "fire"
        ? "Fire Damage"
        : row.hazard_type === "structural"
        ? "Structural Damage"
        : "Facility Damage",
    dominant_damage_class: row.dominant_damage_class,
    severity: mapDamageClassToSeverity(row.dominant_damage_class),
    structural:
      row.dominant_damage_class === "destroyed"
        ? "Critical"
        : row.dominant_damage_class === "major-damage"
        ? "High"
        : row.dominant_damage_class === "minor-damage"
        ? "Moderate"
        : "Low",
    status: mapDamageClassToStatus(row.dominant_damage_class),
    confidence: confPct,
    confidence_score: confFloat,
    certainty: row.certainty,
    buildings: Number(row.buildings_count || summary?.total_features || 0),
    affected: summary?.affected_people_source === "reported" && row.affected_people !== null ? Number(row.affected_people) : null,
    image: row.post_image_url || row.pre_image_url || null,
    pre_image_url: row.pre_image_url,
    post_image_url: row.post_image_url,
    bbox,
    geojson,
    summary,
    rescue_plan: rescuePlan,
    description:
      rescuePlan?.summary ||
      `Bi-temporal ResNet-18 analysis completed (${row.dominant_damage_class}, ${row.certainty} certainty).`,
    insights: buildInsightsFromSummary(summary, rescuePlan),
    recommendation:
      rescuePlan?.actions?.join(" ") ||
      "Verify damaged zones and dispatch appropriate response teams.",
    incident_id: row.incident_id,
    created_at: row.created_at,
  };
}

const getDamageAnalyses = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `SELECT * FROM damage_analyses ORDER BY created_at DESC`
    );

    const analyses = result.rows.map(formatAnalysisRow);
    res.json({
      analyses,
      latest_geojson: analyses[0]?.geojson || null,
    });
  } catch (error) {
    console.error("Get damage analyses error:", error);
    res.status(500).json({ message: "Failed to fetch damage analyses" });
  }
};

const getDamageAnalysisById = async (req, res) => {
  try {
    await ensureMlTables();
    const { id } = req.params;
    const isNumeric = /^\d+$/.test(id);
    const result = await pool.query(
      isNumeric
        ? `SELECT * FROM damage_analyses WHERE id = $1`
        : `SELECT * FROM damage_analyses WHERE analysis_code = $1`,
      [isNumeric ? Number(id) : id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Damage analysis not found" });
    }

    res.json({ analysis: formatAnalysisRow(result.rows[0]) });
  } catch (error) {
    console.error("Get damage analysis error:", error);
    res.status(500).json({ message: "Failed to fetch damage analysis" });
  }
};

const cleanupUploadedFiles = (files = []) => {
  for (const f of files) {
    if (f?.path) fs.unlink(f.path, () => {});
  }
};

const analyzeDamage = async (req, res) => {
  const preFile = req.files?.pre_image?.[0];
  const postFile = req.files?.post_image?.[0];
  try {
    await ensureMlTables();

    if (!preFile || !postFile) {
      cleanupUploadedFiles([preFile, postFile]);
      return res.status(400).json({
        message: "Both pre_image and post_image files are required",
      });
    }

    const {
      title = "AOI Bi-Temporal Damage Assessment",
      location = "Uploaded image area",
      hazard_type = "unknown",
      bbox,
      min_lat,
      min_lon,
      max_lat,
      max_lon,
      affected_people = null,
      incident_id = null,
      padding_px = 12,
      cell_size_m = 50,
    } = req.body;

    const formData = new FormData();
    const preBlob = new Blob([fs.readFileSync(preFile.path)], {
      type: preFile.mimetype || "image/png",
    });
    const postBlob = new Blob([fs.readFileSync(postFile.path)], {
      type: postFile.mimetype || "image/png",
    });

    formData.append("pre_image", preBlob, preFile.originalname || "pre.png");
    formData.append("post_image", postBlob, postFile.originalname || "post.png");
    if (bbox) formData.append("bbox", typeof bbox === "string" ? bbox : JSON.stringify(bbox));
    if (min_lat !== undefined) formData.append("min_lat", String(min_lat));
    if (min_lon !== undefined) formData.append("min_lon", String(min_lon));
    if (max_lat !== undefined) formData.append("max_lat", String(max_lat));
    if (max_lon !== undefined) formData.append("max_lon", String(max_lon));
    formData.append("hazard_type", hazard_type);
    formData.append("padding_px", String(padding_px));
    formData.append("cell_size_m", String(cell_size_m));

    const suppliedBounds = [min_lat, min_lon, max_lat, max_lon].filter(v => v !== undefined && v !== null && v !== "");
    if (!bbox && suppliedBounds.length > 0 && suppliedBounds.length !== 4) {
      cleanupUploadedFiles([preFile, postFile]);
      return res.status(400).json({ message: "Provide all four image bounds or leave all four blank for image-only assessment." });
    }
    if (affected_people != null && (!Number.isInteger(Number(affected_people)) || Number(affected_people) < 0)) {
      cleanupUploadedFiles([preFile, postFile]);
      return res.status(400).json({ message: "Reported affected people must be a non-negative integer" });
    }
    const georeferenced = Boolean(bbox) || suppliedBounds.length === 4;
    const mlResult = await callMlMultipart(georeferenced ? "/damage-analysis" : "/classify-pair", formData);

    const codeResult = await pool.query(`
      SELECT COALESCE(
        MAX(CAST(SUBSTRING(analysis_code FROM 5) AS INTEGER)),
        0
      ) + 1 AS next_number
      FROM damage_analyses
      WHERE analysis_code ~ '^DMG-[0-9]+$'
    `);
    const analysisCode = `DMG-${String(codeResult.rows[0].next_number).padStart(3, "0")}`;

    const preImageUrl = `/uploads/damage-analysis/${path.basename(preFile.path)}`;
    const postImageUrl = `/uploads/damage-analysis/${path.basename(postFile.path)}`;

    const boundsObj = mlResult.summary?.bounds || {
      min_lon: Number(min_lon),
      min_lat: Number(min_lat),
      max_lon: Number(max_lon),
      max_lat: Number(max_lat),
    };

    const buildingsCount = Number(mlResult.summary?.total_features || mlResult.features?.length || 0);
    const estimatedAffected = affected_people === null || affected_people === "" ? null : Number(affected_people);

    const geojsonPayload = {
      type: "FeatureCollection",
      features: mlResult.features || [],
    };

    const insertResult = await pool.query(
      `
      INSERT INTO damage_analyses (
        analysis_code,
        title,
        location,
        hazard_type,
        bbox,
        pre_image_url,
        post_image_url,
        geojson,
        summary,
        rescue_plan,
        dominant_damage_class,
        confidence,
        certainty,
        buildings_count,
        affected_people,
        incident_id,
        created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      RETURNING *
      `,
      [
        analysisCode,
        title,
        location,
        hazard_type,
        JSON.stringify(boundsObj),
        preImageUrl,
        postImageUrl,
        JSON.stringify(geojsonPayload),
        JSON.stringify({ ...mlResult.summary, affected_people_source: estimatedAffected === null ? "unknown" : "reported" }),
        JSON.stringify(mlResult.rescue_plan || null),
        mlResult.summary?.dominant_damage_class || "no-damage",
        mlResult.confidence || 0,
        mlResult.certainty || "unknown",
        buildingsCount,
        estimatedAffected,
        incident_id ? String(incident_id) : null,
        req.user?.userId ? String(req.user.userId) : null,
      ]
    );

    if (incident_id) {
      await pool.query(
        `
        UPDATE incidents
        SET ai_damage_level = $1,
            confidence = $2,
            ai_recommendation = COALESCE($3, ai_recommendation),
            updated_at = CURRENT_TIMESTAMP
        WHERE id::text = $4 OR incident_code = $4
        `,
        [
          mlResult.summary?.dominant_damage_class || "unknown",
          Math.round(Number(mlResult.confidence || 0) * 100),
          mlResult.rescue_plan?.summary || null,
          String(incident_id),
        ]
      );
    }

    const formatted = formatAnalysisRow(insertResult.rows[0]);
    res.status(201).json({
      message: "Damage analysis completed",
      analysis: formatted,
      ...mlResult,
    });
  } catch (error) {
    cleanupUploadedFiles([preFile, postFile]);
    console.error("Analyze damage error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to run damage analysis",
    });
  }
};

const getRescuePlan = async (req, res) => {
  try {
    const { damage_class, hazard_type = "unknown", confidence, certainty } = req.body;
    if (!damage_class) {
      return res.status(400).json({ message: "damage_class is required" });
    }

    const plan = await callMlJson("/rescue-plan", {
      damage_class,
      hazard_type,
      confidence,
      certainty,
    });
    res.json(plan);
  } catch (error) {
    console.error("Rescue plan proxy error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to generate rescue plan",
    });
  }
};

module.exports = {
  getDamageAnalyses,
  getDamageAnalysisById,
  analyzeDamage,
  getRescuePlan,
};
