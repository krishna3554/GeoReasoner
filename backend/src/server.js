const express = require("express");
const path = require("path");
const pool = require("./config/database");
const authRoutes = require("./routes/authRoutes");
const authenticateToken = require("./middleware/authMiddleware");
const cors = require("cors");
const userRoutes = require("./routes/userRoutes");
const incidentRoutes = require("./routes/incidentRoutes");
const resourceRoutes = require("./routes/resourceRoutes");
const resourceAssignmentRoutes = require("./routes/resourceAssignmentRoutes");
const damageAnalysisRoutes = require("./routes/damageAnalysisRoutes");
const routeRoutes = require("./routes/routeRoutes");
const situationReportRoutes = require("./routes/situationReportRoutes");
const protocolRoutes = require("./routes/protocolRoutes");
const mlRoutes = require("./routes/mlRoutes");
const { ensureMlTables } = require("./config/initMlTables");
const responseAssistantRoutes = require("./routes/responseAssistantRoutes");
const { startResponseWorker } = require("./services/responseWorkflow");


const app = express();
const PORT = process.env.PORT || 5000;

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});
app.use(express.json({ limit: "10mb" }));
app.use(
  cors({
    origin: (process.env.CORS_ORIGINS || "http://localhost:5173").split(","),
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(
  "/uploads",
  authenticateToken,
  express.static(path.join(__dirname, "../uploads"))
);

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/incidents", incidentRoutes);
app.use("/api/resources", resourceRoutes);
app.use(
  "/api/resource-assignments",
  resourceAssignmentRoutes
);
app.use("/api/damage-analysis", damageAnalysisRoutes);
app.use("/api/routes", routeRoutes);
app.use("/api/situation-report", situationReportRoutes);
app.use("/api/protocols", protocolRoutes);
app.use("/api/ml", mlRoutes);
app.use("/api/response-assistant", responseAssistantRoutes);

ensureMlTables().catch((err) => {
  console.warn("Deferred ML table initialization:", err.message);
});
startResponseWorker();


app.get("/", (req, res) => {
  res.json({
    message: "GeoReasoner backend is running",
  });
});

app.get("/api/health/db", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");

    res.json({
      status: "ok",
      database: "connected",
      time: result.rows[0].now,
    });
  } catch (error) {
    console.error("Database connection error:", error);

    res.status(500).json({
      status: "error",
      database: "disconnected",
    });
  }
});

app.listen(PORT, () => {
  console.log(`GeoReasoner backend running on http://localhost:${PORT}`);
});

app.get("/api/auth/me", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, email, role, is_active
       FROM users
       WHERE id = $1`,
      [req.user.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    res.json({
      user: result.rows[0],
    });
  } catch (error) {
    console.error("Auth user lookup error:", error);

    res.status(500).json({
      message: "Internal server error",
    });
  }
});

app.use("/api", (req, res) => res.status(404).json({ message: "API endpoint not found" }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({ message: error.status && error.status < 500 ? error.message : "Server could not complete the request" });
});
