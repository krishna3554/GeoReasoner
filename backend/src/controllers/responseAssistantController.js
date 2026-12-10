const { randomUUID } = require("node:crypto");
const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { ML_SERVICE_URL } = require("../config/mlClient");
const { ensureResponseTables, recordEvent, getOwnedSession } = require("../services/responseStore");
const { startResponseWorker, tick } = require("../services/responseWorkflow");
const { validateMessage, sameRequest, httpError } = require("../services/responsePlan");
const { renderResponseMap } = require("../services/responseMap");
const { isAssignableResource, inferCapabilities } = require("../services/resourceCapabilities");
const userId = req => String(req.user.userId || req.user.id);
const wrap = handler => async (req, res, next) => { try { await ensureMlTables(); await ensureResponseTables(); await handler(req, res); } catch (error) { next(error); } };

async function ownedRun(req, client = pool, lock = false) {
  const result = await client.query(`SELECT * FROM response_runs WHERE id=$1 AND owner_id=$2 ${lock ? "FOR UPDATE" : ""}`, [req.params.id, userId(req)]);
  if (!result.rows[0]) throw httpError(404, "Response run not found.");
  return result.rows[0];
}
const listSessions = wrap(async (req, res) => {
  const result = await pool.query("SELECT * FROM response_sessions WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 50", [userId(req)]);
  res.json({ sessions: result.rows });
});
const createSession = wrap(async (req, res) => {
  let incidentId = null;
  if (req.body.incident_id) {
    const incident = (await pool.query("SELECT id, is_historical FROM incidents WHERE id::text=$1 OR incident_code=$1 LIMIT 1", [String(req.body.incident_id)])).rows[0];
    if (!incident) throw httpError(404, "Incident not found.");
    if (incident.is_historical) throw httpError(409, "Use historical reports for archived incidents; live response preparation is disabled.");
    incidentId = String(incident.id);
  }
  const title = typeof req.body.title === "string" ? req.body.title.trim().slice(0, 180) : "New incident response";
  const result = await pool.query("INSERT INTO response_sessions(id,owner_id,incident_id,title) VALUES($1,$2,$3,$4) RETURNING *", [randomUUID(), userId(req), incidentId, title || "New incident response"]);
  res.status(201).json({ session: result.rows[0] });
});
const getSession = wrap(async (req, res) => {
  const session = await getOwnedSession(req.params.id, userId(req));
  if (!session) throw httpError(404, "Conversation not found.");
  const [messages, runs] = await Promise.all([
    pool.query("SELECT * FROM response_messages WHERE session_id=$1 ORDER BY created_at LIMIT 250", [session.id]),
    pool.query("SELECT * FROM response_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 20", [session.id]),
  ]);
  res.json({ session, messages: messages.rows, runs: runs.rows, latest_plan: runs.rows.find(run => run.plan)?.plan || null });
});
const sendMessage = wrap(async (req, res) => {
  const input = validateMessage(req.body);
  const client = await pool.connect();
  let run;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`response-owner:${userId(req)}`]);
    const session = await getOwnedSession(req.params.id, userId(req), client, true);
    if (!session) throw httpError(404, "Conversation not found.");
    const duplicate = (await client.query("SELECT * FROM response_runs WHERE session_id=$1 AND request_key=$2", [session.id, input.idempotency_key])).rows[0];
    if (duplicate) {
      if (!sameRequest(duplicate.input, input)) throw httpError(409, "This request key was already used for a different message.");
      run = duplicate;
    } else {
      if (req.user.role === "ANALYST" && !session.incident_id) throw httpError(403, "Analysts can prepare response plans for an existing incident. Select an incident first.");
      if (req.user.role === "ANALYST" && input.location) throw httpError(403, "Analysts cannot change incident coordinates.");
      const active = await client.query("SELECT id FROM response_runs WHERE session_id=$1 AND status IN ('queued','running') LIMIT 1", [session.id]);
      if (active.rows.length) throw httpError(409, "This conversation already has a response in progress. Wait or cancel it first.");
      const recent = await client.query("SELECT COUNT(*)::int AS count FROM response_runs WHERE owner_id=$1 AND created_at>NOW()-INTERVAL '1 hour'", [userId(req)]);
      if (recent.rows[0].count >= Number(process.env.RESPONSE_RUNS_PER_HOUR || 12)) throw httpError(429, "Hourly response preparation limit reached. Try again later.");
      run = (await client.query(`INSERT INTO response_runs(id,session_id,owner_id,incident_id,request_key,input) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
        [randomUUID(), session.id, userId(req), session.incident_id, input.idempotency_key, JSON.stringify({ ...input, role: req.user.role })])).rows[0];
      await client.query("INSERT INTO response_messages(id,session_id,role,content) VALUES($1,$2,'user',$3)", [randomUUID(), session.id, input.message]);
      await client.query("UPDATE response_sessions SET updated_at=NOW() WHERE id=$1", [session.id]);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  startResponseWorker(); tick();
  res.status(202).json({ run_id: run.id, session_id: run.session_id });
});
const getRun = wrap(async (req, res) => res.json({ run: await ownedRun(req) }));
const cancelRun = wrap(async (req, res) => {
  await ownedRun(req);
  const result = await pool.query(`UPDATE response_runs SET status='cancelled',stage='cancelled',lease_until=NULL,updated_at=NOW()
    WHERE id=$1 AND status IN ('queued','running') RETURNING *`, [req.params.id]);
  res.json({ run: result.rows[0] || await ownedRun(req) });
});
const runEvents = wrap(async (req, res) => {
  await ownedRun(req);
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  let closed = false;
  let sending = false;
  const send = async () => {
    if (closed || sending) return;
    sending = true;
    try {
      const run = await ownedRun(req);
      res.write(`event: progress\ndata: ${JSON.stringify({ run })}\n\n`);
      if (!["queued", "running"].includes(run.status)) { clearInterval(interval); res.end(); closed = true; }
    } catch { clearInterval(interval); res.end(); closed = true; }
    finally { sending = false; }
  };
  const interval = setInterval(send, 2000);
  res.on("close", () => { closed = true; clearInterval(interval); });
  await send();
});
const mapImage = wrap(async (req, res) => {
  const run = await ownedRun(req);
  if (!run.plan?.incident) throw httpError(409, "The incident location must be resolved before exporting a map.");
  res.set({ "Content-Type": "image/svg+xml; charset=utf-8", "Content-Disposition": `attachment; filename="georeasoner-${run.id}.svg"`,
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
  res.send(renderResponseMap(run.plan));
});
const incidentEvents = wrap(async (req, res) => {
  const incident = (await pool.query("SELECT id FROM incidents WHERE id::text=$1 OR incident_code=$1 LIMIT 1", [req.params.incidentId])).rows[0];
  if (!incident) throw httpError(404, "Incident not found.");
  const result = await pool.query(`SELECT e.*,u.name AS actor_name FROM incident_events e LEFT JOIN users u ON u.id::text=e.actor_id
    WHERE e.incident_id=$1 ORDER BY e.created_at DESC LIMIT 100`, [String(incident.id)]);
  res.json({ events: result.rows });
});
const applyRun = wrap(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const run = await ownedRun(req, client, true);
    if (run.applied_at) { await client.query("COMMIT"); res.json({ run, assignments: run.plan?.applied_assignments || [], already_applied: true }); return; }
    if (!["completed", "partial"].includes(run.status)) throw httpError(409, "A completed response plan is required before applying allocations.");
    const generatedAt = new Date(run.plan?.generated_at).getTime();
    if (!Number.isFinite(generatedAt) || generatedAt > Date.now() + 60000 || Date.now() - generatedAt > 30 * 60000) throw httpError(409, "This response plan is older than 30 minutes or has no valid timestamp. Refresh it before reserving resources.");
    const proposals = run.plan?.proposed_allocations || [];
    if (!proposals.length) throw httpError(409, "There are no verified, reachable resource proposals to apply.");
    const incident = (await client.query("SELECT * FROM incidents WHERE id::text=$1 FOR NO KEY UPDATE", [run.incident_id])).rows[0];
    if (!incident || incident.is_historical || ["Closed", "Resolved"].includes(incident.status)) throw httpError(409, "This incident is historical, closed or no longer exists.");
    if (Number(incident.latitude) !== Number(run.plan.incident.latitude) || Number(incident.longitude) !== Number(run.plan.incident.longitude)) throw httpError(409, "The incident location changed. Refresh the response plan first.");
    if (incident.type !== run.plan.incident.type || incident.country !== run.plan.incident.country) throw httpError(409, "The incident type or jurisdiction changed. Refresh the response plan first.");
    if (run.plan.incident.updated_at && new Date(incident.updated_at).getTime() !== new Date(run.plan.incident.updated_at).getTime()) throw httpError(409, "The incident was updated after this response plan. Refresh it before reserving resources.");
    const assignments = [];
    // Stable lock order prevents competing plans from deadlocking across shared resources.
    for (const proposal of [...proposals].sort((a, b) => String(a.resource_id).localeCompare(String(b.resource_id)))) {
      const resource = (await client.query("SELECT * FROM resources WHERE id=$1 FOR UPDATE", [proposal.resource_id])).rows[0];
      const route = run.plan.routes.find(item => String(item.resource_id) === String(proposal.resource_id) && item.reachable);
      if (!resource || !resource.availability_verified || !isAssignableResource(resource) || !inferCapabilities(resource).includes(proposal.capability) || !route?.coordinates?.length) throw httpError(409, "Resource capability, availability, or route changed. Refresh the plan.");
      const planned = run.plan.resources?.registry?.find(item => String(item.id) === String(resource.id));
      if (!planned || Number(resource.latitude) !== Number(planned.latitude) || Number(resource.longitude) !== Number(planned.longitude)) throw httpError(409, "A resource moved since route calculation. Refresh the plan.");
      const assigned = (await client.query("SELECT COALESCE(SUM(quantity),0) AS quantity FROM resource_assignments WHERE resource_id=$1 AND status IN ('Assigned','Dispatched')", [resource.id])).rows[0];
      if (Number(resource.quantity) - Number(assigned.quantity) < proposal.quantity) throw httpError(409, `${resource.name} no longer has sufficient stock. Refresh the plan.`);
      const assignment = (await client.query(`INSERT INTO resource_assignments(resource_id,incident_id,quantity,status,assigned_by,certainty,confidence)
        VALUES($1,$2,$3,'Assigned',$4,'unknown',0) RETURNING *`, [resource.id, incident.id, proposal.quantity, userId(req)])).rows[0];
      assignments.push(assignment);
      await client.query("UPDATE resources SET status='Deployed',updated_at=CURRENT_TIMESTAMP WHERE id=$1", [resource.id]);
      await recordEvent(incident.id, "resource_reserved", `${resource.name}: ${proposal.quantity} ${proposal.unit} reserved after response-plan review.`, "response_plan_review", userId(req), client);
    }
    run.plan.applied_assignments = assignments;
    const updated = (await client.query("UPDATE response_runs SET applied_at=NOW(),plan=$2,updated_at=NOW() WHERE id=$1 RETURNING *", [run.id, JSON.stringify(run.plan)])).rows[0];
    await client.query("COMMIT");
    res.json({ run: updated, assignments });
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
});
// Health never claims a provider is online before that provider is queried.
async function health(req, res) {
  const [db, ml] = await Promise.allSettled([
    pool.query("SELECT 1"), fetch(`${ML_SERVICE_URL}/health`, { signal: AbortSignal.timeout(4000) }).then(response => { if (!response.ok) throw new Error("Unavailable"); return response.json(); }),
  ]);
  const dependencies = { database: { status: db.status === "fulfilled" ? "available" : "unavailable" },
    ml: { status: ml.status === "fulfilled" ? "available" : "unavailable" }, providers: { status: "on_demand" } };
  res.json({ status: db.status === "fulfilled" && ml.status === "fulfilled" ? "available" : "degraded", dependencies, checked_at: new Date().toISOString() });
}
module.exports = { listSessions, createSession, getSession, sendMessage, getRun, cancelRun, runEvents, mapImage, incidentEvents, applyRun, health };
