const fs = require("fs");
const pool = require("../config/database");
const { callMl, callMlMultipart } = require("../services/mlService");

const proxy = (path) => async (req, res) => {
  try {
    const result = await callMl(path, req.body);
    res.json(result);
  } catch (error) {
    console.error(`ML proxy ${path} error:`, error.message);
    res.status(error.status || 502).json({ message: error.message, detail: error.detail, certainty: "unknown" });
  }
};

const damageAnalysis = async (req, res) => {
  const preFile = req.files?.pre_image?.[0];
  const postFile = req.files?.post_image?.[0];
  const cleanup = () => {
    [preFile?.path, postFile?.path].forEach((p) => {
      if (p) fs.unlink(p, () => {});
    });
  };
  try {
    if (!preFile || !postFile) {
      cleanup();
      return res.status(400).json({ message: "Both pre_image and post_image files are required" });
    }
    const formData = new FormData();
    formData.append("pre_image", new Blob([fs.readFileSync(preFile.path)], { type: preFile.mimetype || "image/png" }), preFile.originalname || "pre.png");
    formData.append("post_image", new Blob([fs.readFileSync(postFile.path)], { type: postFile.mimetype || "image/png" }), postFile.originalname || "post.png");
    for (const key of ["hazard_type", "bbox", "min_lat", "min_lon", "max_lat", "max_lon", "padding_px", "cell_size_m"]) {
      if (req.body?.[key] !== undefined && req.body[key] !== "") {
        formData.append(key, typeof req.body[key] === "string" ? req.body[key] : JSON.stringify(req.body[key]));
      }
    }
    const result = await callMlMultipart("/damage-analysis", formData);
    res.json(result);
  } catch (error) {
    console.error("ML proxy /damage-analysis error:", error.message);
    res.status(error.status || 502).json({ message: error.message, detail: error.detail, certainty: "unknown" });
  } finally {
    cleanup();
  }
};

const populationEstimate = async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    if (
      body.incident_id &&
      body.latitude == null &&
      body.longitude == null &&
      !body.bbox &&
      !body.geojson
    ) {
      const incRes = await pool.query(
        `SELECT id, latitude, longitude FROM incidents WHERE id::text = $1 OR incident_code = $1 LIMIT 1`,
        [String(body.incident_id)]
      );
      if (incRes.rows.length === 0) {
        return res.status(404).json({ message: "Incident not found" });
      }
      const inc = incRes.rows[0];
      if (inc.latitude == null || inc.longitude == null) {
        return res.status(400).json({ message: "Selected incident has no coordinates for population estimation." });
      }
      body.latitude = Number(inc.latitude);
      body.longitude = Number(inc.longitude);
    }

    const result = await callMl("/population-estimate", {
      geojson: body.geojson,
      bbox: body.bbox,
      latitude: body.latitude,
      longitude: body.longitude,
      radius_m: body.radius_m || 500,
      year: body.year || new Date().getUTCFullYear(),
    });

    if (body.save_to_incident && body.incident_id && result?.estimated_population != null) {
      await pool.query(
        `UPDATE incidents SET exposed_population = $1,population_estimate=$3 WHERE id::text = $2 OR incident_code = $2`,
        [Math.round(Number(result.estimated_population)), String(body.incident_id), JSON.stringify(result)]
      );
    }

    res.json(result);
  } catch (error) {
    console.error("ML proxy /population-estimate error:", error.message);
    res.status(error.status || 502).json({
      message: error.message || "Population estimation failed",
      detail: error.detail,
    });
  }
};

module.exports = {
  damageAnalysis,
  rescuePlan: proxy("/rescue-plan"),
  route: proxy("/route"),
  allocate: proxy("/allocate"),
  populationEstimate,
};
