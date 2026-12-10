const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const damageUpload = require("../config/damageUpload");
const { damageAnalysis, rescuePlan, route, allocate, populationEstimate } = require("../controllers/mlController");

const router = express.Router();
router.use(authenticateToken);
router.use(authorizeRoles("ADMIN", "ANALYST", "INCIDENT_COMMANDER", "RESPONSE_TEAM"));
router.post(
  "/damage-analysis",
  damageUpload.fields([
    { name: "pre_image", maxCount: 1 },
    { name: "post_image", maxCount: 1 },
  ]),
  damageAnalysis
);
router.post("/rescue-plan", rescuePlan);
router.post("/route", route);
router.post("/allocate", allocate);
router.post("/population-estimate", populationEstimate);
module.exports = router;
