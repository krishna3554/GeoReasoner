const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");

function parseJson(val) {
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}

function formatCheckRow(row) {
  return {
    id: row.check_code,
    dbId: row.id,
    hazard_type: row.hazard_type,
    jurisdiction: row.jurisdiction,
    damage_class: row.damage_class,
    proposed_action: row.proposed_action,
    retrieved_protocols: parseJson(row.retrieved_protocols) || [],
    compliance: {
      status: row.compliance_status,
      notes: row.compliance_notes,
    },
    created_at: row.created_at,
  };
}

const getProtocolChecks = async (req, res) => {
  try {
    await ensureMlTables();
    const result = await pool.query(
      `SELECT * FROM protocol_checks ORDER BY created_at DESC LIMIT 50`
    );
    res.json({ checks: result.rows.map(formatCheckRow) });
  } catch (error) {
    console.error("Get protocol checks error:", error);
    res.status(500).json({ message: "Failed to fetch protocol checks" });
  }
};

const checkProtocol = async (req, res) => {
  try {
    await ensureMlTables();
    const {
      hazard_type = "flood",
      damage_class = "major-damage",
      proposed_action,
      top_k = 4, jurisdiction,
    } = req.body || {};

    if (!proposed_action || !String(proposed_action).trim()) {
      return res.status(400).json({ message: "proposed_action is required" });
    }

    const region = String(jurisdiction || "").trim().toUpperCase().replace(/^INDIA$/, "IN");
    if (!["IN", "US"].includes(region)) return res.status(400).json({ message: "jurisdiction IN or US is required" });
    const mlResult = await callMlJson("/protocol-check", {
      hazard_type: String(hazard_type).trim(),
      damage_class: String(damage_class).trim(),
      proposed_action: String(proposed_action).trim(),
      top_k: Number(top_k) || 4, jurisdiction: region,
    });

    const codeRes = await pool.query(`
      SELECT COALESCE(
        MAX(CAST(SUBSTRING(check_code FROM 5) AS INTEGER)),
        0
      ) + 1 AS next_number
      FROM protocol_checks
      WHERE check_code ~ '^PRO-[0-9]+$'
    `);
    const checkCode = `PRO-${String(codeRes.rows[0].next_number).padStart(3, "0")}`;

    const insertResult = await pool.query(
      `
      INSERT INTO protocol_checks (
        check_code,
        hazard_type,
        damage_class,
        proposed_action,
        retrieved_protocols,
        compliance_status,
        compliance_notes,
        created_by, jurisdiction
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
      `,
      [
        checkCode,
        String(hazard_type).trim(),
        String(damage_class).trim(),
        String(proposed_action).trim(),
        JSON.stringify(mlResult.retrieved_protocols || []),
        mlResult.compliance?.status || "insufficient_protocol_match",
        mlResult.compliance?.notes || "",
        req.user?.userId ? String(req.user.userId) : null, region,
      ]
    );

    const formatted = formatCheckRow(insertResult.rows[0]);
    res.status(201).json({
      check: formatted,
      ...mlResult,
    });
  } catch (error) {
    console.error("Protocol check error:", error);
    res.status(error.status || 500).json({
      message: error.message || "Failed to check protocol compliance",
      detail: error.detail,
    });
  }
};

module.exports = {
  getProtocolChecks,
  checkProtocol,
};
