const express = require("express");
const { rateLimit } = require("express-rate-limit");
const authenticateToken = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/roleMiddleware");
const controller = require("../controllers/responseAssistantController");
const router = express.Router();
router.use(authenticateToken);
const writers = authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM", "ANALYST");
const dispatchers = authorizeRoles("ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM");
const limiter = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
  keyGenerator: req => String(req.user.userId || req.user.id), message: { message: "Too many assistant requests. Please wait a minute." } });
router.param("id", (req, res, next, value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ? next() : res.status(400).json({ message: "Invalid conversation or run identifier." }));
router.get("/health", controller.health);
router.get("/sessions", controller.listSessions);
router.post("/sessions", writers, limiter, controller.createSession);
router.get("/sessions/:id", controller.getSession);
router.post("/sessions/:id/messages", writers, limiter, controller.sendMessage);
router.get("/runs/:id", controller.getRun);
router.get("/runs/:id/events", controller.runEvents);
router.post("/runs/:id/cancel", writers, controller.cancelRun);
router.post("/runs/:id/apply", dispatchers, limiter, controller.applyRun);
router.get("/runs/:id/map.svg", controller.mapImage);
router.get("/incidents/:incidentId/events", controller.incidentEvents);
module.exports = router;
