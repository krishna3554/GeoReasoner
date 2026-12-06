const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const { getProtocolChecks, checkProtocol } = require("../controllers/protocolController");

const router = express.Router();

router.get("/checks", authenticateToken, getProtocolChecks);

router.post(
  "/check",
  authenticateToken,
  authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "ANALYST", "RESPONSE_TEAM"),
  checkProtocol
);

module.exports = router;
