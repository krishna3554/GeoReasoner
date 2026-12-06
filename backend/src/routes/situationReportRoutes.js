const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const {
  generateSituationReport,
  getLatestSituationReport,
} = require("../controllers/situationReportController");

const router = express.Router();

router.get("/latest", authenticateToken, getLatestSituationReport);

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "ANALYST", "RESPONSE_TEAM"),
  generateSituationReport
);

module.exports = router;
