const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { nextOperationalCode } = require("../services/operationalCodes");
const { normalizeCapabilities, inferCapabilities, decorateResource } = require("../services/resourceCapabilities");
const {
  findNearestRegistryResources,
  importLiveResourcesToRegistry,
  fetchLiveOsmForTarget,
} = require("../services/resourceMatcher");

// GET all resources
const getResources = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(`
      SELECT
        r.*,
        COALESCE(
          SUM(
            CASE
              WHEN ra.status IN ('Assigned', 'Dispatched')
              THEN ra.quantity
              ELSE 0
            END
          ),
          0
        ) AS assigned
      FROM resources r
      LEFT JOIN resource_assignments ra
        ON r.id = ra.resource_id
      GROUP BY r.id
      ORDER BY r.created_at DESC
    `);

    const rows = result.rows.map(decorateResource);
    res.json(req.query?.kind === "facilities" ? rows.filter((row) => row.source === "openstreetmap_overpass") : req.query?.kind === "inventory" ? rows.filter((row) => row.source !== "openstreetmap_overpass" || row.availability_verified) : rows);
  } catch (error) {
    console.error("Get resources error:", error);
    res.status(500).json({
      message: "Failed to fetch resources",
    });
  }
};

// GET resource by ID
const getResourceById = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `SELECT * FROM resources WHERE id = $1`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Resource not found" });
    }

    res.json(decorateResource(result.rows[0]));
  } catch (error) {
    console.error("Get resource error:", error);
    res.status(500).json({ message: "Failed to fetch resource" });
  }
};

// CREATE resource
const createResource = async (req, res) => {
  try {
    await ensureMlTables();
    const {
      name,
      category,
      type,
      location,
      status = "Available",
      quantity,
      description, latitude, longitude, capabilities, availability_verified = false, inventory_unit = "unit",
    } = req.body;
    for (const [key, limit] of [["latitude", 90], ["longitude", 180]]) {
      const value = req.body[key];
      if (value != null && value !== "" && (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > limit)) return res.status(400).json({ message: `Invalid ${key}` });
    }

    if (!name || !category || !type || !location || quantity === undefined) {
      return res.status(400).json({
        message: "Name, category, type, location and quantity are required",
      });
    }

    const allowedCategories = [
      "Rescue Teams",
      "Vehicles",
      "Supplies",
      "Shelters",
    ];

    const allowedStatuses = [
      "Available",
      "Deployed",
      "En Route",
      "Limited",
      "Active", "Unverified", "Unavailable",
    ];

    if (!allowedCategories.includes(category)) {
      return res.status(400).json({ message: "Invalid resource category" });
    }

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid resource status" });
    }

    if (!Number.isInteger(Number(quantity)) || Number(quantity) < 0) {
      return res.status(400).json({
        message: "Quantity must be a non-negative integer",
      });
    }

    if (typeof availability_verified !== "boolean") return res.status(400).json({ message: "availability_verified must be boolean" });
    const resolvedCapabilities = capabilities === undefined ? inferCapabilities({ name, category, type }) : normalizeCapabilities(capabilities);
    const resourceCode = await nextOperationalCode(pool, "resource");

    const result = await pool.query(
      `
      INSERT INTO resources (
        resource_code,
        name,
        category,
        type,
        location,
        status,
        quantity,
        description,
        created_by, latitude, longitude, capabilities, availability_verified, verified_at, inventory_unit, source
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,CASE WHEN $13 THEN NOW() ELSE NULL END,$14,'registry')
      RETURNING *
      `,
      [
        resourceCode,
        name.trim(),
        category,
        type.trim(),
        location.trim(),
        status,
        Number(quantity),
        description || null,
        req.user.userId || req.user.id,
        latitude === "" || latitude == null ? null : Number(latitude),
        longitude === "" || longitude == null ? null : Number(longitude),
        JSON.stringify(resolvedCapabilities), availability_verified, String(inventory_unit).trim().slice(0, 40) || "unit",
      ]
    );

    res.status(201).json(decorateResource(result.rows[0]));
  } catch (error) {
    console.error("Create resource error:", error);
    res.status(error.status || 500).json({ message: error.status ? error.message : "Failed to create resource" });
  }
};

// UPDATE resource
const updateResource = async (req, res) => {
  try {
    await ensureMlTables();
    const {
      name,
      category,
      type,
      location,
      status,
      quantity,
      description, latitude, longitude, capabilities, availability_verified, inventory_unit,
    } = req.body;
    for (const [key, limit] of [["latitude", 90], ["longitude", 180]]) {
      const value = req.body[key];
      if (value != null && value !== "" && (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > limit)) return res.status(400).json({ message: `Invalid ${key}` });
    }

    if (quantity !== undefined && (!Number.isInteger(Number(quantity)) || Number(quantity) < 0)) return res.status(400).json({ message: "Quantity must be a non-negative integer" });
    if (availability_verified !== undefined && typeof availability_verified !== "boolean") return res.status(400).json({ message: "availability_verified must be boolean" });
    if (status !== undefined && !["Available", "Deployed", "En Route", "Limited", "Active", "Unverified", "Unavailable"].includes(status)) return res.status(400).json({ message: "Invalid resource status" });
    let resolvedCapabilities = capabilities === undefined ? null : JSON.stringify(normalizeCapabilities(capabilities));
    if (availability_verified === true && capabilities === undefined) {
      const existing = (await pool.query("SELECT name,category,type,capabilities FROM resources WHERE id=$1", [req.params.id])).rows[0];
      if (!existing) return res.status(404).json({ message: "Resource not found" });
      resolvedCapabilities = JSON.stringify(inferCapabilities({ ...existing, name: name ?? existing.name, category: category ?? existing.category, type: type ?? existing.type }));
    }
    const result = await pool.query(
      `
      UPDATE resources
      SET
        name = COALESCE($1, name),
        category = COALESCE($2, category),
        type = COALESCE($3, type),
        location = COALESCE($4, location),
        status = COALESCE($5, status),
        quantity = COALESCE($6, quantity),
        description = COALESCE($7, description),
        latitude = COALESCE($9, latitude),
        longitude = COALESCE($10, longitude),
        capabilities = COALESCE($11::jsonb, capabilities),
        availability_verified = COALESCE($12::boolean, availability_verified),
        verified_at = CASE WHEN $12::boolean = TRUE THEN NOW() WHEN $12::boolean = FALSE THEN NULL ELSE verified_at END,
        inventory_unit = COALESCE($13, inventory_unit),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $8
      RETURNING *
      `,
      [
        name,
        category,
        type,
        location,
        status,
        quantity !== undefined ? Number(quantity) : null,
        description,
        req.params.id,
        latitude === "" || latitude == null ? null : Number(latitude),
        longitude === "" || longitude == null ? null : Number(longitude),
        resolvedCapabilities, availability_verified ?? null, inventory_unit ? String(inventory_unit).trim().slice(0, 40) : null,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Resource not found" });
    }

    res.json(decorateResource(result.rows[0]));
  } catch (error) {
    console.error("Update resource error:", error);
    res.status(error.status || 500).json({ message: error.status ? error.message : "Failed to update resource" });
  }
};

// DELETE resource
const deleteResource = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `DELETE FROM resources WHERE id = $1 RETURNING id`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Resource not found" });
    }

    res.json({ message: "Resource deleted successfully" });
  } catch (error) {
    console.error("Delete resource error:", error);
    res.status(500).json({ message: "Failed to delete resource" });
  }
};

async function resolveTargetPoint(body = {}) {
  const { incident_id, latitude, longitude, incident_type } = body;
  if (incident_id) {
    const incRes = await pool.query(
      `SELECT id, incident_code, title, type, severity, location, latitude, longitude
       FROM incidents WHERE id = $1`,
      [incident_id]
    );
    if (incRes.rows.length === 0) {
      const err = new Error("Incident not found");
      err.status = 404;
      throw err;
    }
    const inc = incRes.rows[0];
    if (inc.latitude == null || inc.longitude == null) {
      const err = new Error("Selected incident has no coordinates. Add latitude and longitude first.");
      err.status = 400;
      throw err;
    }
    return {
      incident: inc,
      latitude: Number(inc.latitude),
      longitude: Number(inc.longitude),
      incidentType: incident_type || inc.type,
    };
  }
  if (
    latitude == null ||
    longitude == null ||
    latitude === "" ||
    longitude === "" ||
    !Number.isFinite(Number(latitude)) ||
    !Number.isFinite(Number(longitude)) ||
    Math.abs(Number(latitude)) > 90 ||
    Math.abs(Number(longitude)) > 180
  ) {
    const err = new Error("Valid incident_id or latitude/longitude coordinates are required");
    err.status = 400;
    throw err;
  }
  return {
    incident: null,
    latitude: Number(latitude),
    longitude: Number(longitude),
    incidentType: incident_type || "Structural",
  };
}

const getNearestResources = async (req, res) => {
  try {
    await ensureMlTables();
    const target = await resolveTargetPoint(req.body);
    const { include_live = false, radius_m = 5000, limit = 10 } = req.body || {};

    const registryMatches = await findNearestRegistryResources(pool, {
      latitude: target.latitude,
      longitude: target.longitude,
      incidentType: target.incidentType,
      limit,
    });

    let liveOsm = null;
    let liveError = null;
    if (include_live) {
      try {
        liveOsm = await fetchLiveOsmForTarget({
          latitude: target.latitude,
          longitude: target.longitude,
          incidentType: target.incidentType,
          radiusM: radius_m,
          limit,
        });
      } catch (err) {
        liveError = err.message || "Live OpenStreetMap Overpass query unavailable";
      }
    }

    const discoveredFacilities = (liveOsm?.resources || []).map((facility) => ({ ...facility, status: "Unverified", availability_verified: false, is_assignable: false, availability_basis: "unverified_facility", quantity: null }));
    res.json({
      target,
      registry_matches: registryMatches,
      live_osm_matches: discoveredFacilities,
      live_osm_meta: liveOsm
        ? {
            source: liveOsm.source,
            overpass_endpoint: liveOsm.overpass_endpoint,
            total_found: liveOsm.total_found,
            radius_m: liveOsm.radius_m,
          }
        : null,
      live_error: liveError,
      nearest_match: registryMatches[0] || null,
      nearest_facility: discoveredFacilities[0] || null,
    });
  } catch (error) {
    console.error("Nearest resource lookup error:", error);
    res.status(error.status || 500).json({ message: error.message || "Failed to match nearest resources" });
  }
};

const fetchLiveOsmResources = async (req, res) => {
  try {
    await ensureMlTables();
    const target = await resolveTargetPoint(req.body);
    const { radius_m = 5000, limit = 20 } = req.body || {};

    const liveData = await fetchLiveOsmForTarget({
      latitude: target.latitude,
      longitude: target.longitude,
      incidentType: target.incidentType,
      radiusM: radius_m,
      limit,
    });

    res.json({
      target,
      ...liveData,
      resources: (liveData.resources || []).map((facility) => ({ ...facility, status: "Unverified", availability_verified: false, is_assignable: false, availability_basis: "unverified_facility", quantity: null })),
    });
  } catch (error) {
    console.error("Live OSM resources error:", error);
    res.status(error.status || 502).json({
      message: error.message || "Failed to fetch live resources from OpenStreetMap",
    });
  }
};

const importOsmResources = async (req, res) => {
  try {
    await ensureMlTables();
    const { resources: items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "Select at least one live OSM resource to import" });
    }
    const { imported, skipped } = await importLiveResourcesToRegistry(
      pool,
      items,
      req.user?.userId || req.user?.id
    );
    res.status(201).json({
      message: `Imported ${imported.length} live resource(s)${skipped.length ? `, skipped ${skipped.length} duplicate(s)` : ""}`,
      imported,
      skipped,
    });
  } catch (error) {
    console.error("Import OSM resources error:", error);
    res.status(500).json({ message: "Failed to import live resources" });
  }
};

module.exports = {
  getResources,
  getResourceById,
  createResource,
  updateResource,
  deleteResource,
  getNearestResources,
  fetchLiveOsmResources,
  importOsmResources,
};
