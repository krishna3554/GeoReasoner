const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");

function formatRouteRow(row) {
  const coords = typeof row.coordinates === "string" ? JSON.parse(row.coordinates) : row.coordinates;
  const geojson = typeof row.geojson === "string" ? JSON.parse(row.geojson) : row.geojson;

  return {
    id: row.route_code,
    dbId: row.id,
    name: row.name,
    source: row.source,
    destination: row.destination,
    start: [Number(row.start_lat), Number(row.start_lon)],
    end: [Number(row.end_lat), Number(row.end_lon)],
    distance: row.distance_km !== null ? `${Number(row.distance_km).toFixed(1)} km` : "N/A",
    distance_km: row.distance_km !== null ? Number(row.distance_km) : null,
    eta: row.eta_minutes !== null ? `${row.eta_minutes} min` : "N/A",
    eta_minutes: row.eta_minutes,
    status: row.status,
    priority: row.priority,
    roadStatus: row.road_status,
    road_status: row.road_status,
    certainty: row.certainty,
    confidence: Number(row.confidence || 0),
    algorithm: row.algorithm,
    graph_source: geojson?.properties?.graph_source || null,
    coordinates: coords || [],
    geojson,
    description: row.description,
    recommendation: row.recommendation,
    incident_id: row.incident_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const getRoutes = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(`SELECT * FROM route_plans ORDER BY created_at DESC`);
    res.json({ routes: result.rows.map(formatRouteRow) });
  } catch (error) {
    console.error("Get routes error:", error);
    res.status(500).json({ message: "Failed to fetch routes" });
  }
};

const planRoute = async (req, res) => {
  try {
    await ensureMlTables();

    const {
      id,
      route_code,
      name = "Emergency Response Route",
      source = "Rescue Staging",
      destination = "Incident Site",
      start,
      end,
      bbox,
      damage_geojson,
      algorithm = "astar",
      priority = "High",
      status = "Active",
      description,
      recommendation,
      incident_id = null,
      persist = true,
    } = req.body;

    if (!Array.isArray(start) || start.length !== 2 || !Array.isArray(end) || end.length !== 2) {
      return res.status(400).json({
        message: "start and end coordinates [lat, lon] are required",
      });
    }

    if ([start, end].some(([lat, lon]) => lat === "" || lon === "" || lat == null || lon == null || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon)) || Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180)) {
      return res.status(400).json({ message: "Valid WGS84 endpoint coordinates are required" });
    }
    let effectiveDamageGeojson = damage_geojson || null;
    if (!effectiveDamageGeojson) {
      const latestAnalysis = await pool.query(
        `SELECT geojson FROM damage_analyses WHERE ($1::text IS NULL OR incident_id = $1) ORDER BY created_at DESC LIMIT 1`, [incident_id ? String(incident_id) : null]
      );
      if (latestAnalysis.rows.length > 0) {
        const raw = latestAnalysis.rows[0].geojson;
        effectiveDamageGeojson = typeof raw === "string" ? JSON.parse(raw) : raw;
      }
    }

    const mlRoute = await callMlJson("/route", {
      start: [Number(start[0]), Number(start[1])],
      end: [Number(end[0]), Number(end[1])],
      bbox: bbox || undefined,
      damage_geojson: effectiveDamageGeojson || undefined,
      algorithm,
    });

    if (!persist) {
      return res.json({ route: mlRoute, ...mlRoute });
    }

    const routeDesc =
      description ||
      `${mlRoute.algorithm.toUpperCase()} safe corridor from ${source} to ${destination} (${mlRoute.graph_source}).`;
    const routeRec =
      recommendation ||
      (mlRoute.road_status === "Blocked"
        ? "Primary corridor blocked by confirmed damage. Reassign unit or clear access."
        : mlRoute.penalized_edges_on_route > 0
        ? "Route crosses partially damaged zones; proceed with caution."
        : "No modeled damage intersections on this route. Actual road passability is unverified; confirm with local authorities.");

    const storedGeojson = mlRoute.geojson
      ? {
          ...mlRoute.geojson,
          properties: {
            ...(mlRoute.geojson.properties || {}),
            graph_source: mlRoute.graph_source || mlRoute.geojson.properties?.graph_source || null,
          },
        }
      : null;

    const existingKey = route_code || id;
    if (existingKey) {
      const isNumeric = /^\d+$/.test(String(existingKey));
      const updateResult = await pool.query(
        `
        UPDATE route_plans
        SET
          start_lat = $1,
          start_lon = $2,
          end_lat = $3,
          end_lon = $4,
          distance_km = $5,
          eta_minutes = $6,
          road_status = $7,
          certainty = $8,
          confidence = $9,
          algorithm = $10,
          coordinates = $11,
          geojson = $12,
          recommendation = $13,
          updated_at = CURRENT_TIMESTAMP
        WHERE ${isNumeric ? "id = $14" : "route_code = $14"}
        RETURNING *
        `,
        [
          Number(start[0]),
          Number(start[1]),
          Number(end[0]),
          Number(end[1]),
          mlRoute.distance_km,
          mlRoute.eta_minutes,
          mlRoute.road_status,
          mlRoute.certainty,
          mlRoute.confidence,
          mlRoute.algorithm,
          JSON.stringify(mlRoute.coordinates || []),
          JSON.stringify(storedGeojson),
          routeRec,
          isNumeric ? Number(existingKey) : existingKey,
        ]
      );

      if (updateResult.rows.length > 0) {
        return res.json({
          route: {
            ...formatRouteRow(updateResult.rows[0]),
            blocked_edges_avoided: mlRoute.blocked_edges_avoided,
            penalized_edges_on_route: mlRoute.penalized_edges_on_route,
            reachable: mlRoute.reachable,
            graph_source: mlRoute.graph_source,
          },
        });
      }
    }

    const codeRes = await pool.query(`
      SELECT COALESCE(
        MAX(CAST(SUBSTRING(route_code FROM 5) AS INTEGER)),
        0
      ) + 1 AS next_number
      FROM route_plans
      WHERE route_code ~ '^RTE-[0-9]+$'
    `);
    const nextCode = `RTE-${String(codeRes.rows[0].next_number).padStart(3, "0")}`;

    const insertResult = await pool.query(
      `
      INSERT INTO route_plans (
        route_code,
        name,
        source,
        destination,
        start_lat,
        start_lon,
        end_lat,
        end_lon,
        distance_km,
        eta_minutes,
        status,
        priority,
        road_status,
        certainty,
        confidence,
        algorithm,
        coordinates,
        geojson,
        description,
        recommendation,
        incident_id,
        created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      RETURNING *
      `,
      [
        nextCode,
        name,
        source,
        destination,
        Number(start[0]),
        Number(start[1]),
        Number(end[0]),
        Number(end[1]),
        mlRoute.distance_km,
        mlRoute.eta_minutes,
        mlRoute.road_status === "Blocked" ? "Alternate" : status,
        priority,
        mlRoute.road_status,
        mlRoute.certainty,
        mlRoute.confidence,
        mlRoute.algorithm,
        JSON.stringify(mlRoute.coordinates || []),
        JSON.stringify(storedGeojson),
        routeDesc,
        routeRec,
        incident_id ? String(incident_id) : null,
        req.user?.userId ? String(req.user.userId) : null,
      ]
    );

    res.status(201).json({
      route: {
        ...formatRouteRow(insertResult.rows[0]),
        blocked_edges_avoided: mlRoute.blocked_edges_avoided,
        penalized_edges_on_route: mlRoute.penalized_edges_on_route,
        reachable: mlRoute.reachable,
        graph_source: mlRoute.graph_source,
      },
    });
  } catch (error) {
    console.error("Plan route error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to plan route",
    });
  }
};

const deleteRoute = async (req, res) => {
  try {
    await ensureMlTables();
    const { id } = req.params;
    const isNumeric = /^\d+$/.test(id);
    const result = await pool.query(
      isNumeric
        ? `DELETE FROM route_plans WHERE id = $1 RETURNING id`
        : `DELETE FROM route_plans WHERE route_code = $1 RETURNING id`,
      [isNumeric ? Number(id) : id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Route not found" });
    }
    res.json({ message: "Route deleted" });
  } catch (error) {
    console.error("Delete route error:", error);
    res.status(500).json({ message: "Failed to delete route" });
  }
};

module.exports = {
  getRoutes,
  planRoute,
  deleteRoute,
};
