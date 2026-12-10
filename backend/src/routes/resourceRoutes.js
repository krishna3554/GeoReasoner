const express = require("express");
const router = express.Router();

const {
  getResources,
  getResourceById,
  createResource,
  updateResource,
  deleteResource,
  getNearestResources,
  fetchLiveOsmResources,
  importOsmResources,
} = require("../controllers/resourceController");

const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");

// View resources
router.get("/", authenticateToken, getResources);

// Match nearest registry (and optionally live OSM) resources to an incident type & coordinate
router.post(
  "/nearest",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM", "ANALYST", "VIEWER"),
  getNearestResources
);

// Fetch live emergency facilities around an incident/point from OpenStreetMap Overpass
router.post(
  "/live-osm",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM", "ANALYST"),
  fetchLiveOsmResources
);

// Import live OSM emergency facilities into the PostgreSQL resource registry
router.post(
  "/import-osm",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"),
  importOsmResources
);

// View single resource
router.get("/:id", authenticateToken, getResourceById);

// Create resource
router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"),
  createResource
);

// Update resource
router.patch(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"),
  updateResource
);

// Delete resource
router.delete(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER"),
  deleteResource
);

module.exports = router;