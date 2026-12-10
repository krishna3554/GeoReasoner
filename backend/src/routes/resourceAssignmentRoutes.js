const express = require("express");

const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");

const {
  getAssignments,
  getResourceAssignments,
  createAssignment,
  updateAssignment,
  autoAllocate,
  getAllocationRuns,
} = require("../controllers/resourceAssignmentController");

const router = express.Router();

// Documentary records have no effect on inventory or dispatchable assignments.
router.get("/documented-deployments", authenticateToken, async (req, res) => {
  try {
    await require("../config/initMlTables").ensureMlTables();
    const result = await require("../config/database").query(`
      SELECT d.*, i.incident_code, i.title AS incident_title
      FROM documented_deployments d JOIN incidents i ON i.id=d.incident_id
      ORDER BY d.deployed_on DESC, d.source_id LIMIT 100`);
    res.json({ deployments: result.rows });
  } catch { res.status(500).json({ message: "Failed to load documented deployments" }); }
});

// Get all assignments
router.get(
  "/",
  authenticateToken,
  getAssignments
);

// Get optimal allocation history
router.get(
  "/allocations",
  authenticateToken,
  getAllocationRuns
);

// Optimal allocation via FastAPI /allocate (SciPy Hungarian / OR-Tools VRP)
router.post(
  "/auto-allocate",
  authenticateToken,
  authorizeRoles(
    "ADMIN",
    "INCIDENT_COMMANDER",
    "RESPONSE_TEAM"
  ),
  autoAllocate
);

// Get assignments for a specific resource
router.get(
  "/resource/:resourceId",
  authenticateToken,
  getResourceAssignments
);

// Assign resource to incident
router.post(
  "/",
  authenticateToken,
  authorizeRoles(
    "ADMIN",
    "INCIDENT_COMMANDER",
    "RESPONSE_TEAM"
  ),
  createAssignment
);

// Update assignment status
router.patch(
  "/:id",
  authenticateToken,
  authorizeRoles(
    "ADMIN",
    "INCIDENT_COMMANDER",
    "RESPONSE_TEAM"
  ),
  updateAssignment
);

module.exports = router;
