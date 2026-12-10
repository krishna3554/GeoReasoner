const pool = require("../config/database");
let ready;

async function ensureResponseTables() {
  if (!ready) ready = (async () => {
    await require("../config/initMlTables").ensureMlTables();
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}
async function recordEvent(incidentId, eventType, message, source = "registry", userId = null, client = pool) {
  await ensureResponseTables();
  await client.query(`INSERT INTO incident_events(incident_id,event_type,message,source,actor_id) VALUES($1,$2,$3,$4,$5)`,
    [String(incidentId), eventType, message, source, userId == null ? null : String(userId)]);
}
async function getOwnedSession(id, userId, client = pool, lock = false) {
  const result = await client.query(`SELECT * FROM response_sessions WHERE id=$1 AND owner_id=$2 ${lock ? "FOR UPDATE" : ""}`,
    [id, String(userId)]);
  return result.rows[0];
}
module.exports = { ensureResponseTables, recordEvent, getOwnedSession };
