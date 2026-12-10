const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");
const { inferCapabilities, requiredCapabilitiesForIncident, isResourceCompatible, isAssignableResource } = require("../services/resourceCapabilities");

async function recordAssignmentEvent(assignment, eventType, userId) {
  try { await require("../services/responseStore").recordEvent(assignment.incident_id, eventType, `Resource ${assignment.resource_id}: ${assignment.status} (${assignment.quantity})`, "registry", userId); }
  catch (error) { console.warn("Assignment timeline event unavailable:", error.message); }
}


function confidenceToCertainty(confidence) {
  if (confidence === null || confidence === undefined) return "unknown";
  const num = Number(confidence);
  const norm = num > 1 ? num / 100 : num;
  if (norm >= 0.75) return "confirmed";
  if (norm >= 0.45) return "likely";
  return "unknown";
}

function resolveCoords(lat, lon, locationText) {
  if (lat === null || lat === undefined || lat === "" || lon === null || lon === undefined || lon === "" || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon)) || Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180) {
    const error = new Error(`Missing or invalid coordinates for ${locationText || "record"}. Add verified coordinates before allocating resources.`);
    error.status = 400;
    throw error;
  }
  return [Number(lat), Number(lon)];
}

// Get all assignments
const getAssignments = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(`
      SELECT
        ra.*,
        r.resource_code,
        r.name AS resource_name,
        r.category AS resource_category,
        r.latitude AS resource_latitude,
        r.longitude AS resource_longitude,
        i.incident_code,
        i.title AS incident_title,
        i.location AS incident_location,
        i.latitude AS incident_latitude,
        i.longitude AS incident_longitude,
        i.confidence AS incident_confidence
      FROM resource_assignments ra
      JOIN resources r ON r.id = ra.resource_id
      JOIN incidents i ON i.id = ra.incident_id
      ORDER BY ra.assigned_at DESC
    `);

    const rows = result.rows.map((row) => ({
      ...row,
      certainty: row.certainty || confidenceToCertainty(row.incident_confidence),
    }));
    res.json(rows);
  } catch (error) {
    console.error("Get assignments error:", error);
    res.status(500).json({ message: "Failed to fetch assignments" });
  }
};

// Get assignments for one resource
const getResourceAssignments = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `
      SELECT
        ra.*,
        r.resource_code,
        r.name AS resource_name,
        i.incident_code,
        i.title AS incident_title,
        i.confidence AS incident_confidence
      FROM resource_assignments ra
      JOIN resources r ON r.id = ra.resource_id
      JOIN incidents i ON i.id = ra.incident_id
      WHERE ra.resource_id = $1
      ORDER BY ra.assigned_at DESC
      `,
      [req.params.resourceId]
    );

    const rows = result.rows.map((row) => ({
      ...row,
      certainty: row.certainty || confidenceToCertainty(row.incident_confidence),
    }));
    res.json(rows);
  } catch (error) {
    console.error("Get resource assignments error:", error);
    res.status(500).json({
      message: "Failed to fetch resource assignments",
    });
  }
};

// Create assignment
const createAssignment = async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureMlTables();
    const {
      resource_id,
      incident_id,
      quantity,
    } = req.body;

    if (!resource_id || !incident_id || !quantity) {
      return res.status(400).json({
        message: "Resource, incident and quantity are required",
      });
    }

    if (!Number.isInteger(Number(quantity)) || Number(quantity) <= 0) {
      return res.status(400).json({
        message: "Assignment quantity must be greater than 0",
      });
    }

    await client.query("BEGIN");

    // Lock resource row to prevent over-allocation
    const resourceResult = await client.query(
      `
      SELECT *
      FROM resources
      WHERE id = $1
      FOR UPDATE
      `,
      [resource_id]
    );

    if (resourceResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Resource not found",
      });
    }

    const resource = resourceResult.rows[0];
    if (!isAssignableResource(resource)) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "Resource availability is unverified or unavailable. Verify inventory before assignment." });
    }

    // Calculate currently allocated quantity
    const allocatedResult = await client.query(
      `
      SELECT COALESCE(SUM(quantity), 0) AS allocated
      FROM resource_assignments
      WHERE resource_id = $1
      AND status IN ('Assigned', 'Dispatched')
      `,
      [resource_id]
    );

    const allocated = Number(allocatedResult.rows[0].allocated);
    const requested = Number(quantity);

    if (allocated + requested > Number(resource.quantity)) {
      await client.query("ROLLBACK");

      return res.status(400).json({
        message: `Insufficient available quantity. Available: ${
          Number(resource.quantity) - allocated
        }`,
      });
    }

    // Verify incident exists
    const incidentResult = await client.query(
      `SELECT id, type, is_historical, status FROM incidents WHERE id = $1`,
      [incident_id]
    );

    if (incidentResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        message: "Incident not found",
      });
    }

    if (incidentResult.rows[0].is_historical || ['Resolved', 'Closed'].includes(incidentResult.rows[0].status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "Historical or resolved incidents cannot receive live resource assignments." });
    }
    if (!isResourceCompatible(resource, incidentResult.rows[0])) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "Resource capabilities do not match the incident requirements." });
    }

    // Create assignment
    const assignmentResult = await client.query(
      `
      INSERT INTO resource_assignments (
        resource_id,
        incident_id,
        quantity,
        status,
        assigned_by
      )
      VALUES ($1, $2, $3, 'Assigned', $4)
      RETURNING *
      `,
      [
        resource_id,
        incident_id,
        requested,
        req.user?.userId || req.user?.id || null,
      ]
    );

    // Update resource status
    const newAllocated = allocated + requested;
    let newStatus = resource.status;

    if (newAllocated >= Number(resource.quantity)) {
      newStatus = "Deployed";
    } else if (newAllocated > 0) {
      newStatus = "Deployed";
    }

    await client.query(
      `
      UPDATE resources
      SET status = $1,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $2
      `,
      [newStatus, resource_id]
    );

    await client.query("COMMIT");

    await recordAssignmentEvent(assignmentResult.rows[0], "resource_assigned", req.user?.userId || req.user?.id);
    res.status(201).json(assignmentResult.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Create assignment error:", error);

    res.status(500).json({
      message: "Failed to create resource assignment",
    });
  } finally {
    client.release();
  }
};

// Update assignment status
const updateAssignment = async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureMlTables();
    const { status } = req.body;

    const allowedStatuses = [
      "Assigned",
      "Dispatched",
      "Completed",
      "Cancelled",
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: "Invalid assignment status",
      });
    }

    await client.query("BEGIN");

    const existingAssignment = await client.query(
      `SELECT * FROM resource_assignments WHERE id = $1 FOR UPDATE`,
      [req.params.id]
    );

    if (existingAssignment.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Assignment not found",
      });
    }

    const previous = existingAssignment.rows[0];
    const transitions = { Assigned: ["Assigned", "Dispatched", "Completed", "Cancelled"], Dispatched: ["Dispatched", "Completed", "Cancelled"], Completed: ["Completed"], Cancelled: ["Cancelled"] };
    if (!transitions[previous.status]?.includes(status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "Completed or cancelled assignments cannot be reopened. Create a new assignment after checking capacity." });
    }
    const result = await client.query(
      `
      UPDATE resource_assignments
      SET
        status = $1::varchar,
        completed_at =
          CASE
            WHEN $1::text IN ('Completed', 'Cancelled')
            THEN CURRENT_TIMESTAMP
            ELSE completed_at
          END
      WHERE id = $2
      RETURNING *
      `,
      [status, req.params.id]
    );

    if (status === "Completed" || status === "Cancelled") {
      const resourceId = result.rows[0].resource_id;
      const activeRes = await client.query(
        `
        SELECT COALESCE(SUM(quantity), 0) AS active_qty
        FROM resource_assignments
        WHERE resource_id = $1 AND status IN ('Assigned', 'Dispatched')
        `,
        [resourceId]
      );
      if (Number(activeRes.rows[0]?.active_qty || 0) === 0) {
        await client.query(
          `UPDATE resources SET status = 'Available', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'Deployed'`,
          [resourceId]
        );
      }
    }

    await client.query("COMMIT");

    await recordAssignmentEvent(result.rows[0], "resource_status_changed", req.user?.userId || req.user?.id);
    res.json(result.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Update assignment error:", error);

    res.status(500).json({
      message: "Failed to update assignment",
    });
  } finally {
    client.release();
  }
};

// Optimal resource allocation via FastAPI /allocate (Hungarian or OR-Tools VRP)
const autoAllocate = async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureMlTables();

    const { apply = false, run_id: requestedRunId = null, units: bodyUnits, incidents: bodyIncidents, damage_geojson } =
      req.body || {};

    let mlResult = null;
    if (apply && requestedRunId) {
      const savedRun = await client.query(
        `SELECT * FROM allocation_runs WHERE id = $1 AND applied = FALSE`,
        [Number(requestedRunId)]
      );
      if (savedRun.rows.length > 0) {
        const row = savedRun.rows[0];
        const parseVal = (v) => (typeof v === "string" ? JSON.parse(v) : v);
        mlResult = {
          solver_used: row.solver_used,
          assignments: parseVal(row.assignments) || [],
          unassigned_incidents: parseVal(row.unassigned_incidents) || [],
          total_distance_km: Number(row.total_distance_km || 0),
          certainty: row.certainty || "unknown",
          confidence: Number(row.confidence || 0),
        };
      } else {
        return res.status(409).json({
          message: "Reviewed allocation proposal was already applied or no longer exists. Recompute preview first.",
        });
      }
    }

    if (!mlResult) {
      let payloadUnits = bodyUnits;
      if (!Array.isArray(payloadUnits) || payloadUnits.length === 0) {
        const resRows = await pool.query(`
          SELECT
            r.*,
            COALESCE(
              SUM(
                CASE WHEN ra.status IN ('Assigned', 'Dispatched') THEN ra.quantity ELSE 0 END
              ),
              0
            ) AS allocated
          FROM resources r
          LEFT JOIN resource_assignments ra ON r.id = ra.resource_id
          WHERE r.status IN ('Available', 'Active', 'Limited', 'En Route', 'Deployed')
          GROUP BY r.id
          ORDER BY r.created_at DESC
        `);

        payloadUnits = resRows.rows
          .map((r, idx) => {
            const available = Math.max(0, Number(r.quantity || 0) - Number(r.allocated || 0));
            if (available <= 0 || !isAssignableResource(r)) return null;
            const [lat, lon] = resolveCoords(r.latitude, r.longitude, r.location, idx);
            return {
              id: r.id,
              name: `${r.resource_code} · ${r.name}`,
              latitude: lat,
              longitude: lon,
              capacity: Math.max(1, available),
              status: r.status,
              category: r.category, capabilities: inferCapabilities(r), source: r.source, availability_verified: r.availability_verified,
            };
          })
          .filter(Boolean);
      }

      let payloadIncidents = bodyIncidents;
      if (!Array.isArray(payloadIncidents) || payloadIncidents.length === 0) {
        const incRows = await pool.query(`
          SELECT * FROM incidents
          WHERE status NOT IN ('Resolved', 'Closed') AND is_historical=FALSE
          ORDER BY created_at DESC
        `);

        payloadIncidents = incRows.rows.map((inc, idx) => {
          const [lat, lon] = resolveCoords(inc.latitude, inc.longitude, inc.location, idx + 10);
          const damageLevel = String(inc.ai_damage_level || "").toLowerCase();
          const damageClass = ["no-damage", "minor-damage", "major-damage", "destroyed"].includes(
            damageLevel
          )
            ? damageLevel
            : undefined;
          return {
            id: inc.id,
            title: `${inc.incident_code} · ${inc.title}`,
            latitude: lat,
            longitude: lon,
            damage_class: damageClass,
            type: inc.type, country: inc.country, required_capabilities: requiredCapabilitiesForIncident(inc),
            severity: inc.severity || "MEDIUM",
            confidence: inc.confidence !== null && inc.confidence !== undefined ? Number(inc.confidence) : 0,
            demand: 1,
          };
        });
      }

      let effectiveDamageGeojson = damage_geojson || null;
      if (!effectiveDamageGeojson) {
        const latestAnalysis = await pool.query(
          `SELECT DISTINCT ON (i.id) da.geojson FROM damage_analyses da
           JOIN incidents i ON da.incident_id = i.id::text OR da.incident_id = i.incident_code
           WHERE i.id::text = ANY($1::text[]) OR i.incident_code = ANY($1::text[])
           ORDER BY i.id, da.created_at DESC`,
          [payloadIncidents.map((incident) => String(incident.id))]
        );
        if (latestAnalysis.rows.length > 0) {
          effectiveDamageGeojson = { type: "FeatureCollection", features: latestAnalysis.rows.flatMap((row) => {
            const raw = typeof row.geojson === "string" ? JSON.parse(row.geojson) : row.geojson;
            return raw?.features || [];
          }) };
        }
      }

      mlResult = await callMlJson("/allocate", {
        units: payloadUnits,
        incidents: payloadIncidents,
        damage_geojson: effectiveDamageGeojson || undefined,
      });
    }

    if (apply) await client.query("BEGIN");
    const runResult = apply && requestedRunId
      ? await client.query(
          `UPDATE allocation_runs SET applied = TRUE WHERE id = $1 AND applied = FALSE RETURNING *`,
          [Number(requestedRunId)]
        )
      : await client.query(
          `
          INSERT INTO allocation_runs (
            solver_used,
            assignments,
            unassigned_incidents,
            total_distance_km,
            certainty,
            confidence,
            applied,
            created_by
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING *
          `,
          [
            mlResult.solver_used,
            JSON.stringify(mlResult.assignments || []),
            JSON.stringify(mlResult.unassigned_incidents || []),
            mlResult.total_distance_km || 0,
            mlResult.certainty || "unknown",
            mlResult.confidence || 0,
            Boolean(apply),
            req.user?.userId ? String(req.user.userId) : null,
          ]
        );

    if (apply && requestedRunId && runResult.rows.length === 0) throw Object.assign(new Error("Allocation was already applied. Recompute preview first."), { status: 409 });
    const createdAssignments = [];
    const createdRoutes = [];
    if (apply && Array.isArray(mlResult.assignments) && mlResult.assignments.length > 0) {
      const assignedBy = req.user?.userId || req.user?.id || null;

      for (const item of [...mlResult.assignments].sort((a, b) => String(a.unit_id).localeCompare(String(b.unit_id)))) {
        const resCheck = await client.query(
          `SELECT * FROM resources WHERE id::text = $1 FOR UPDATE`,
          [String(item.unit_id)]
        );
        const incCheck = await client.query(
          `SELECT id, title, type, country, location, latitude, longitude, status, is_historical FROM incidents WHERE id::text = $1`,
          [String(item.incident_id)]
        );
        if (resCheck.rows.length === 0 || incCheck.rows.length === 0) {
          throw Object.assign(new Error("Resource or incident no longer exists. Recompute allocation."), { status: 409 });
        }
        const unitRow = resCheck.rows[0];
        const incRow = incCheck.rows[0];
        if (incRow.is_historical || ['Resolved', 'Closed'].includes(incRow.status)) {
          throw Object.assign(new Error("Historical or resolved incidents cannot receive live allocations."), { status: 409 });
        }
        if (!isAssignableResource(unitRow)) {
          throw Object.assign(new Error("Selected unit is no longer available. Recompute allocation."), { status: 409 });
        }
        if (!isResourceCompatible(unitRow, incRow)) throw Object.assign(new Error("Selected resource capabilities no longer match this incident. Recompute allocation."), { status: 409 });
        const used = await client.query("SELECT COALESCE(SUM(quantity), 0) AS used FROM resource_assignments WHERE resource_id = $1 AND status IN ('Assigned', 'Dispatched')", [unitRow.id]);
        const demand = Math.max(1, Number(item.demand || 1));
        if (!Number.isInteger(demand) || demand > Number(unitRow.quantity) - Number(used.rows[0].used)) {
          throw Object.assign(new Error("Insufficient remaining resource capacity. Recompute allocation."), { status: 409 });
        }

        const inserted = await client.query(
          `
          INSERT INTO resource_assignments (
            resource_id,
            incident_id,
            quantity,
            status,
            assigned_by,
            certainty,
            confidence
          )
          VALUES ($1, $2, $3, 'Assigned', $4, $5, $6)
          RETURNING *
          `,
          [
            unitRow.id,
            incRow.id,
            Math.max(1, Number(item.demand || 1)),
            assignedBy,
            item.certainty || "unknown",
            item.confidence || 0,
          ]
        );
        createdAssignments.push(inserted.rows[0]);

        await client.query(
          `UPDATE resources SET status = 'Deployed', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [unitRow.id]
        );

        const coords = Array.isArray(item.route_coordinates) ? item.route_coordinates : [];
        if (
          coords.length > 1 &&
          Number.isFinite(Number(unitRow.latitude)) &&
          Number.isFinite(Number(unitRow.longitude)) &&
          Number.isFinite(Number(incRow.latitude)) &&
          Number.isFinite(Number(incRow.longitude))
        ) {
          const dispatchName = `Dispatch: ${item.unit_name || unitRow.name} → ${item.incident_title || incRow.title}`;
          const existingRoute = await client.query(
            `SELECT id FROM route_plans WHERE name = $1 AND incident_id = $2 LIMIT 1`,
            [dispatchName, String(incRow.id)]
          );
          if (existingRoute.rows.length === 0) {
            const routeCodeRes = await client.query(`
              SELECT COALESCE(MAX(CAST(SUBSTRING(route_code FROM 5) AS INTEGER)), 0) + 1 AS next_number
              FROM route_plans WHERE route_code ~ '^RTE-[0-9]+$'
            `);
            const routeCode = `RTE-${String(routeCodeRes.rows[0].next_number).padStart(3, "0")}`;
            const routeInsert = await client.query(
              `
              INSERT INTO route_plans (
                route_code, name, source, destination,
                start_lat, start_lon, end_lat, end_lon,
                distance_km, eta_minutes, status, priority, road_status,
                certainty, confidence, algorithm, coordinates,
                description, recommendation, incident_id, created_by
              )
              VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Active','High',$11,$12,$13,'astar',$14,$15,$16,$17,$18)
              RETURNING *
              `,
              [
                routeCode,
                dispatchName,
                unitRow.location || item.unit_name || unitRow.name,
                incRow.location || item.incident_title || incRow.title,
                Number(unitRow.latitude),
                Number(unitRow.longitude),
                Number(incRow.latitude),
                Number(incRow.longitude),
                item.route_distance_km || 0,
                item.eta_minutes || 1,
                item.road_status || "Clear",
                item.certainty || "unknown",
                item.confidence || 0,
                JSON.stringify(coords),
                `Auto-allocated via ${item.solver || mlResult.solver_used || "optimizer"}.`,
                `Dispatch corridor mapped by automated allocation (${item.route_distance_km || 0} km, ETA ${item.eta_minutes || 1} min).`,
                String(incRow.id),
                assignedBy ? String(assignedBy) : null,
              ]
            );
            createdRoutes.push(routeInsert.rows[0]);
          }
        }
      }
    }
    if (apply) await client.query("COMMIT");
    for (const assignment of createdAssignments) await recordAssignmentEvent(assignment, "resource_assigned", req.user?.userId || req.user?.id);

    res.json({
      run_id: runResult.rows[0].id,
      applied: Boolean(apply),
      persisted_assignments: createdAssignments,
      persisted_routes: createdRoutes,
      ...mlResult,
    });
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback errors when no transaction is open
    }
    console.error("Auto-allocate error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to compute resource allocation",
    });
  } finally {
    client.release();
  }
};

const getAllocationRuns = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `SELECT * FROM allocation_runs ORDER BY created_at DESC LIMIT 20`
    );
    res.json({ runs: result.rows });
  } catch (error) {
    console.error("Get allocation runs error:", error);
    res.status(500).json({ message: "Failed to fetch allocation runs" });
  }
};

module.exports = {
  getAssignments,
  getResourceAssignments,
  createAssignment,
  updateAssignment,
  autoAllocate,
  getAllocationRuns,
};
