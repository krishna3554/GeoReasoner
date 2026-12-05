const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const {
  getRoutes,
  planRoute,
  deleteRoute,
} = require("../controllers/routeController");

const router = express.Router();

router.get("/", authenticateToken, getRoutes);

router.post(
  "/plan",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM"),
  planRoute
);

router.delete(
  "/:id",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER"),
  deleteRoute
);

module.exports = router;
