const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");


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
        i.incident_code,
        i.title AS incident_title,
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

    if (Number(quantity) <= 0) {
      return res.status(400).json({
        message: "Assignment quantity must be greater than 0",
      });
    }

    await client.query("BEGIN");

    // Lock resource row to prevent over-allocation
    const resourceResult = await client.query(
      `
      SELECT id, quantity, status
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
      `SELECT id FROM incidents WHERE id = $1`,
      [incident_id]
    );

    if (incidentResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        message: "Incident not found",
      });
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
      `SELECT id, resource_id, status FROM resource_assignments WHERE id = $1 FOR UPDATE`,
      [req.params.id]
    );

    if (existingAssignment.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Assignment not found",
      });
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
          WHERE r.status IN ('Available', 'Active', 'Limited', 'En Route')
          GROUP BY r.id
          ORDER BY r.created_at DESC
        `);

        payloadUnits = resRows.rows
          .map((r, idx) => {
            const available = Math.max(0, Number(r.quantity || 0) - Number(r.allocated || 0));
            if (available <= 0) return null;
            const [lat, lon] = resolveCoords(r.latitude, r.longitude, r.location, idx);
            return {
              id: r.id,
              name: `${r.resource_code} · ${r.name}`,
              latitude: lat,
              longitude: lon,
              capacity: Math.max(1, available),
              status: r.status,
              category: r.category,
            };
          })
          .filter(Boolean);
      }

      let payloadIncidents = bodyIncidents;
      if (!Array.isArray(payloadIncidents) || payloadIncidents.length === 0) {
        const incRows = await pool.query(`
          SELECT * FROM incidents
          WHERE status NOT IN ('Resolved', 'Closed')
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
            severity: inc.severity || "MEDIUM",
            confidence: inc.confidence !== null && inc.confidence !== undefined ? Number(inc.confidence) : 0,
            demand: 1,
          };
        });
      }

      let effectiveDamageGeojson = damage_geojson || null;
      if (!effectiveDamageGeojson) {
        const latestAnalysis = await pool.query(
          `SELECT geojson FROM damage_analyses ORDER BY created_at DESC LIMIT 1`
        );
        if (latestAnalysis.rows.length > 0) {
          const raw = latestAnalysis.rows[0].geojson;
          effectiveDamageGeojson = typeof raw === "string" ? JSON.parse(raw) : raw;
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
          `UPDATE allocation_runs SET applied = TRUE WHERE id = $1 RETURNING *`,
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

    const createdAssignments = [];
    if (apply && Array.isArray(mlResult.assignments) && mlResult.assignments.length > 0) {
      const assignedBy = req.user?.userId || req.user?.id || null;

      for (const item of mlResult.assignments) {
        const resCheck = await client.query(
          `SELECT id, quantity, status FROM resources WHERE id::text = $1 FOR UPDATE`,
          [String(item.unit_id)]
        );
        const incCheck = await client.query(
          `SELECT id FROM incidents WHERE id::text = $1`,
          [String(item.incident_id)]
        );
        if (resCheck.rows.length === 0 || incCheck.rows.length === 0) {
          throw Object.assign(new Error("Resource or incident no longer exists. Recompute allocation."), { status: 409 });
        }
        if (!["Available", "Active", "Limited", "En Route"].includes(resCheck.rows[0].status)) {
          throw Object.assign(new Error("Selected unit is no longer available. Recompute allocation."), { status: 409 });
        }
        const used = await client.query("SELECT COALESCE(SUM(quantity), 0) AS used FROM resource_assignments WHERE resource_id = $1 AND status IN ('Assigned', 'Dispatched')", [resCheck.rows[0].id]);
        const demand = Math.max(1, Number(item.demand || 1));
        if (!Number.isInteger(demand) || demand > Number(resCheck.rows[0].quantity) - Number(used.rows[0].used)) {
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
            resCheck.rows[0].id,
            incCheck.rows[0].id,
            Math.max(1, Number(item.demand || 1)),
            assignedBy,
            item.certainty || "unknown",
            item.confidence || 0,
          ]
        );
        createdAssignments.push(inserted.rows[0]);

        await client.query(
          `UPDATE resources SET status = 'Deployed', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [resCheck.rows[0].id]
        );
      }
    }
    if (apply) await client.query("COMMIT");

    res.json({
      run_id: runResult.rows[0].id,
      applied: Boolean(apply),
      persisted_assignments: createdAssignments,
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
