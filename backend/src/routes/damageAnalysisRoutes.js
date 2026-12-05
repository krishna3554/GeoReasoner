const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const damageUpload = require("../config/damageUpload");
const {
  getDamageAnalyses,
  getDamageAnalysisById,
  analyzeDamage,
  getRescuePlan,
} = require("../controllers/damageAnalysisController");

const router = express.Router();

router.get("/", authenticateToken, getDamageAnalyses);
router.get("/:id", authenticateToken, getDamageAnalysisById);

router.post(
  "/",
  authenticateToken,
  authorizeRoles("ADMIN", "ANALYST", "INCIDENT_COMMANDER", "RESPONSE_TEAM"),
  damageUpload.fields([
    { name: "pre_image", maxCount: 1 },
    { name: "post_image", maxCount: 1 },
  ]),
  analyzeDamage
);

router.post(
  "/rescue-plan",
  authenticateToken,
  authorizeRoles("ADMIN", "ANALYST", "INCIDENT_COMMANDER", "RESPONSE_TEAM"),
  getRescuePlan
);

module.exports = router;
