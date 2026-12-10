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
  } else if (summary?.geometry_source === "grid_fallback") {
    insights.push(
      `${summary?.total_features || 0} grid cells (${summary?.grid_cell_size_m || 50}m) analyzed via sparse-footprint fallback`
    );
  } else if (summary?.geometry_source === "image_pair") {
    insights.push("Whole-image model classification; building locations and counts were not assessed.");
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
    affected:
      summary?.affected_people_source === "reported" &&
      row.affected_people !== null
        ? Number(row.affected_people)
        : null,
    affected_source: summary?.affected_people_source || "unknown",
    population_estimate: summary?.population_estimate || null,
    exposed_population: summary?.population_estimate?.estimated_population ?? null,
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
  const generatedFiles = [];
  let client = null;
  let committed = false;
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
    for (const key of ["pre_metadata", "post_metadata"]) {
      const metadata = req.files?.[key]?.[0];
      if (metadata) {
        if (metadata.size > 2 * 1024 * 1024) throw Object.assign(new Error("xBD metadata must be at most 2 MB per file"), { status: 400 });
        formData.append(key, new Blob([fs.readFileSync(metadata.path)], { type: "application/json" }), metadata.originalname);
      }
    }
    if (bbox) formData.append("bbox", typeof bbox === "string" ? bbox : JSON.stringify(bbox));
    for (const [key, value] of Object.entries({ min_lat, min_lon, max_lat, max_lon })) {
      if (value !== undefined && value !== null && value !== "") formData.append(key, String(value));
    }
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
    const { pre_preview_png, post_preview_png, ...mlResult } = await callMlMultipart("/assess-pair", formData);

    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(734189202)");
    const codeResult = await client.query(`
      SELECT COALESCE(
        MAX(CAST(SUBSTRING(analysis_code FROM 5) AS INTEGER)),
        0
      ) + 1 AS next_number
      FROM damage_analyses
      WHERE analysis_code ~ '^DMG-[0-9]+$'
    `);
    const analysisCode = `DMG-${String(codeResult.rows[0].next_number).padStart(3, "0")}`;

    const previewUrl = (file, encoded) => {
      if (!encoded) return `/uploads/damage-analysis/${path.basename(file.path)}`;
      const previewPath = `${file.path}-preview.png`;
      fs.writeFileSync(previewPath, Buffer.from(encoded, "base64"));
      generatedFiles.push({ path: previewPath });
      return `/uploads/damage-analysis/${path.basename(previewPath)}`;
    };
    const preImageUrl = previewUrl(preFile, pre_preview_png);
    const postImageUrl = previewUrl(postFile, post_preview_png);

    const boundsObj = mlResult.summary?.bounds || {
      min_lon: Number(min_lon),
      min_lat: Number(min_lat),
      max_lon: Number(max_lon),
      max_lat: Number(max_lat),
    };

    const buildingsCount = Number(mlResult.summary?.total_features || mlResult.features?.length || 0);
    const manualAffected = affected_people === null || affected_people === "" ? null : Number(affected_people);
    const worldpopEst = mlResult.summary?.population_estimate?.estimated_population;
    const estimatedAffected = manualAffected;
    const affectedSource = manualAffected !== null ? "reported" : "unknown";

    const geojsonPayload = {
      type: "FeatureCollection",
      features: mlResult.features || [],
    };

    const insertResult = await client.query(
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
        JSON.stringify({ ...mlResult.summary, affected_people_source: affectedSource }),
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
      await client.query(
        `
        UPDATE incidents
        SET ai_damage_level = $1,
            confidence = $2,
            ai_recommendation = COALESCE($3, ai_recommendation),
            affected_people = CASE WHEN $5::integer IS NOT NULL THEN $5 ELSE affected_people END,
            affected_people_source = CASE WHEN $5::integer IS NOT NULL THEN 'reported' ELSE affected_people_source END,
            exposed_population = COALESCE($6::numeric, exposed_population),
            population_estimate = COALESCE($7::jsonb, population_estimate),
            updated_at = CURRENT_TIMESTAMP
        WHERE id::text = $4 OR incident_code = $4
        `,
        [
          mlResult.summary?.dominant_damage_class || "unknown",
          Math.round(Number(mlResult.confidence || 0) * 100),
          mlResult.rescue_plan?.summary || null,
          String(incident_id),
          estimatedAffected, worldpopEst ?? null, mlResult.summary?.population_estimate ? JSON.stringify(mlResult.summary.population_estimate) : null,
        ]
      );
    }

    await client.query("COMMIT");
    committed = true;
    const formatted = formatAnalysisRow(insertResult.rows[0]);
    res.status(201).json({
      message: "Damage analysis completed",
      analysis: formatted,
      ...mlResult,
    });
    if (incident_id && !process.env.SKIP_AUTO_RESPONSE && !process.env.SKIP_AUTO_WORLDPOP) {
      pool.query("SELECT id FROM incidents WHERE id::text=$1 OR incident_code=$1 LIMIT 1", [String(incident_id)])
        .then(result => result.rows[0] && require("../services/responseWorkflow").enqueueForIncident(result.rows[0].id, req.user))
        .catch(error => console.warn("Response refresh after damage assessment deferred:", error.message));
    }
  } catch (error) {
    if (client && !committed) await client.query("ROLLBACK").catch(() => {});
    if (!committed) cleanupUploadedFiles([preFile, postFile, ...generatedFiles]);
    console.error("Analyze damage error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to run damage analysis",
    });
  } finally {
    cleanupUploadedFiles([req.files?.pre_metadata?.[0], req.files?.post_metadata?.[0]]);
    if (client) client.release();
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

const estimateAnalysisPopulation = async (req, res) => {
  try {
    await ensureMlTables();
    const { id } = req.params;
    const found = await pool.query(
      `SELECT * FROM damage_analyses WHERE id::text = $1 OR analysis_code = $1 LIMIT 1`,
      [String(id)]
    );
    if (found.rows.length === 0) {
      return res.status(404).json({ message: "Damage analysis not found" });
    }
    const row = found.rows[0];
    const bbox = typeof row.bbox === "string" ? JSON.parse(row.bbox) : row.bbox;
    const summary = typeof row.summary === "string" ? JSON.parse(row.summary) : row.summary || {};

    let popPayload = null;
    if (
      bbox &&
      bbox.min_lon != null &&
      bbox.min_lat != null &&
      bbox.max_lon != null &&
      bbox.max_lat != null &&
      Number(bbox.min_lon) < Number(bbox.max_lon) &&
      Number(bbox.min_lat) < Number(bbox.max_lat)
    ) {
      popPayload = { bbox, year: 2026 };
    } else if (row.incident_id) {
      const incRes = await pool.query(
        `SELECT latitude, longitude FROM incidents WHERE id::text = $1 OR incident_code = $1 LIMIT 1`,
        [String(row.incident_id)]
      );
      if (incRes.rows[0]?.latitude != null && incRes.rows[0]?.longitude != null) {
        popPayload = {
          latitude: Number(incRes.rows[0].latitude),
          longitude: Number(incRes.rows[0].longitude),
          radius_m: 500,
          year: 2026,
        };
      }
    }

    if (!popPayload) {
      return res.status(400).json({
        message: "This analysis has no AOI bounding box or linked incident coordinates to query WorldPop.",
      });
    }

    const popEst = await callMlJson("/population-estimate", popPayload);
    if (popEst.estimated_population == null || !Number.isFinite(Number(popEst.estimated_population)) || Number(popEst.estimated_population) < 0) throw Object.assign(new Error("Population provider returned no valid estimate"), { status: 502 });
    const estCount = Math.round(Number(popEst.estimated_population));
    const nextSummary = {
      ...summary,
      population_estimate: popEst,
      affected_people_source: summary.affected_people_source === "reported" ? "reported" : "unknown",
    };

    const updated = await pool.query(
      `UPDATE damage_analyses SET summary = $1 WHERE id = $2 RETURNING *`,
      [JSON.stringify(nextSummary), row.id]
    );

    if (row.incident_id) {
      await pool.query(
        `UPDATE incidents SET exposed_population = $1, population_estimate = $3::jsonb, updated_at = CURRENT_TIMESTAMP
         WHERE id::text = $2 OR incident_code = $2`,
        [estCount, String(row.incident_id), JSON.stringify(popEst)]
      );
    }

    res.json({
      analysis: formatAnalysisRow(updated.rows[0]),
      population_estimate: popEst,
    });
  } catch (error) {
    console.error("Estimate analysis population error:", error);
    res.status(error.status || 502).json({
      message: error.message || "Failed to estimate population for damage analysis",
    });
  }
};

module.exports = {
  getDamageAnalyses,
  getDamageAnalysisById,
  analyzeDamage,
  getRescuePlan,
  estimateAnalysisPopulation,
};
