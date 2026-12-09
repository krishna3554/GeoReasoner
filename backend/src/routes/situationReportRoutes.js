const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const {
  listSituationReports,
  generateSituationReport,
  getLatestSituationReport,
} = require("../controllers/situationReportController");

const router = express.Router();

router.get("/", authenticateToken, listSituationReports);
router.get("/latest", authenticateToken, getLatestSituationReport);

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "ANALYST", "RESPONSE_TEAM"),
  generateSituationReport
);

module.exports = router;
