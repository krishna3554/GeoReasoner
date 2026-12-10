const { randomUUID } = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const pool = require("../config/database");
const { ensureMlTables } = require("../config/initMlTables");
const { callMlJson } = require("../config/mlClient");
const { ensureResponseTables, recordEvent } = require("./responseStore");
const { findNearestRegistryResources, fetchLiveOsmForTarget } = require("./resourceMatcher");
const { nextOperationalCode } = require("./operationalCodes");
const { validPoint, explicitPoint, withinJurisdictionCoverage, planningArea, requiredCapabilities, defaultRequirements, sanitizeReasoning,
  buildProposals, chooseRouteCandidates, evidenceRecord, reasoningEvidence } = require("./responsePlan");

const runContext = new AsyncLocalStorage();
let timer;
let polling = false;
const workers = new Set();
const cancelled = () => Object.assign(new Error("Response preparation cancelled."), { cancelled: true });
const safeError = error => String(error?.message || "Data provider failed").replace(/(?:sk-[a-zA-Z0-9_-]+)/g, "[redacted]").slice(0, 700);
async function authorizeRun(run, database = pool) {
  const user = (await database.query("SELECT role,is_active FROM users WHERE id::text=$1", [run.owner_id])).rows[0];
  if (!user?.is_active || !["ADMIN", "INCIDENT_COMMANDER", "RESPONSE_TEAM", "ANALYST"].includes(user.role)) {
    throw Object.assign(new Error("Response preparation requires an active authorized workspace account."), { status: 403 });
  }
  if (user.role === "ANALYST") run.input.role = "ANALYST";
}

async function progress(runId, stage, state = "running", detail = null) {
  const step = { stage, status: state, detail, updated_at: new Date().toISOString() };
  // One atomic update preserves results from concurrently completed provider calls.
  const result = await pool.query(`UPDATE response_runs SET stage=$2,steps=(
    SELECT COALESCE(jsonb_agg(item),'[]'::jsonb) FROM jsonb_array_elements(steps) item WHERE item->>'stage'<>$2
    ) || jsonb_build_array($3::jsonb),updated_at=NOW(),lease_until=NOW()+INTERVAL '3 minutes'
    WHERE id=$1 AND status='running' AND attempts=$4 RETURNING id`, [runId, stage, JSON.stringify(step), runContext.getStore()?.attempts]);
  if (!result.rowCount) throw cancelled();
}
async function savePartial(runId, plan) {
  const result = await pool.query("UPDATE response_runs SET plan=$2,updated_at=NOW() WHERE id=$1 AND status='running' AND attempts=$3", [runId, JSON.stringify(plan), runContext.getStore()?.attempts]);
  if (!result.rowCount) throw cancelled();
}
async function toolStep(runId, stage, fn) {
  await progress(runId, stage);
  try {
    const data = await fn();
    const state = data?.status === "unavailable" || data?.status === "error" ? "unavailable" : "completed";
    await progress(runId, stage, state, data?.error || null);
    return { ...data, fetched_at: data?.fetched_at || new Date().toISOString() };
  } catch (error) {
    if (error.cancelled) throw error;
    await progress(runId, stage, "unavailable", safeError(error));
    return { status: "unavailable", error: safeError(error), fetched_at: new Date().toISOString() };
  }
}
async function finish(run, status, plan, content) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const changed = await client.query(`UPDATE response_runs SET status=$2,stage=$2,plan=$3,lease_until=NULL,updated_at=NOW()
      WHERE id=$1 AND status='running' AND attempts=$4 RETURNING id`, [run.id, status, JSON.stringify(plan), run.attempts]);
    if (!changed.rowCount) { await client.query("ROLLBACK"); return; }
    await client.query("INSERT INTO response_messages(id,session_id,role,content,metadata) VALUES($1,$2,'assistant',$3,$4)",
      [randomUUID(), run.session_id, content, JSON.stringify({ run_id: run.id, status })]);
    await client.query("UPDATE response_sessions SET updated_at=NOW() WHERE id=$1", [run.session_id]);
    if (plan.incident?.id && ["completed", "partial"].includes(status)) {
      await recordEvent(plan.incident.id, "response_prepared", `Response plan prepared with ${plan.routes.filter(item => item.reachable).length} road routes and ${plan.resources.registry.length} local registry options.`, "response_workflow", run.owner_id, client);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function attachIncident(run, intake, point, country) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const claim = await client.query("SELECT id FROM response_runs WHERE id=$1 AND status='running' AND attempts=$2 FOR UPDATE", [run.id, run.attempts]);
    if (!claim.rowCount) throw cancelled();
    await authorizeRun(run, client);
    const session = (await client.query("SELECT * FROM response_sessions WHERE id=$1 FOR UPDATE", [run.session_id])).rows[0];
    const incidentId = run.incident_id || session.incident_id;
    let incident;
    if (incidentId) {
      incident = (await client.query("SELECT * FROM incidents WHERE id::text=$1 OR incident_code=$1 LIMIT 1 FOR UPDATE", [String(incidentId)])).rows[0];
      if (!incident) throw new Error("The linked incident no longer exists.");
      // A user-supplied pin may refine the location; estimates never overwrite reported counts.
      const updates = new Set((intake.updates || []).map(item => item.field));
      const changePoint = Boolean(run.input.location) || Boolean(explicitPoint(run.input.message)) || updates.has("location") || !validPoint(incident);
      if (run.input.role === "ANALYST" && (changePoint || updates.size || (country && country !== incident.country))) {
        throw Object.assign(new Error("Analysts can analyze existing incidents but cannot change their location or jurisdiction. Ask incident command to update the incident."), { status: 403 });
      }
      const explicitCount = intake.reported_affected_people != null && /people|persons?|residents?|affected|stranded|evacuees/i.test(run.input.message) &&
        new RegExp(`(?<!\\d)${intake.reported_affected_people}(?!\\d)`).test(run.input.message.replaceAll(",", ""));
      const updateReported = explicitCount && run.input.role !== "ANALYST";
      const newType = updates.has("type") && requiredCapabilities(intake.type).length ? intake.type[0].toUpperCase() + intake.type.slice(1) : incident.type;
      const newSeverity = updates.has("severity") ? (intake.severity === "CRITICAL" ? "HIGH" : intake.severity) : incident.severity;
      const newLocation = changePoint ? point.label || intake.location_query || `${point.latitude}, ${point.longitude}` : incident.location;
      const updated = await client.query(`UPDATE incidents SET
        latitude=CASE WHEN $2 THEN $3 ELSE latitude END, longitude=CASE WHEN $2 THEN $4 ELSE longitude END,
        country=COALESCE($5,country),affected_people=CASE WHEN $6 THEN $7 ELSE affected_people END,
        affected_people_source=CASE WHEN $6 THEN 'reported' ELSE affected_people_source END,
        type=$8,severity=$9,location=$10,
        updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *`,
      [incident.id, changePoint, point.latitude, point.longitude, country, updateReported, intake.reported_affected_people,
        newType,newSeverity,String(newLocation).slice(0,250)]);
      incident = updated.rows[0];
      await recordEvent(incident.id, "report_updated", "Follow-up report added to the incident response evidence.", "user_report", run.owner_id, client);
    } else {
      const type = String(intake.type || "unknown");
      if (!requiredCapabilities(type).length) throw new Error("Please specify the incident type before creating a response plan.");
      const code = await nextOperationalCode(client, "incident");
      const severity = intake.severity === "CRITICAL" ? "HIGH" : ["LOW", "MEDIUM", "HIGH"].includes(intake.severity) ? intake.severity : "MEDIUM";
      incident = (await client.query(`INSERT INTO incidents
        (incident_code,title,type,severity,location,latitude,longitude,description,affected_people,assigned_unit,created_by,country,verification_status,affected_people_source)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'Unassigned',$10,$11,'reported','reported') RETURNING *`,
      [code, intake.title.slice(0, 160), type[0].toUpperCase() + type.slice(1), severity,
        (point.label || intake.location_query || `${point.latitude}, ${point.longitude}`).slice(0, 250),
        point.latitude, point.longitude, run.input.message, intake.reported_affected_people ?? null,
        run.owner_id, country])).rows[0];
      await recordEvent(incident.id, "reported", "Incident reported through the response assistant; field verification pending.", "user_report", run.owner_id, client);
    }
    await client.query("UPDATE response_sessions SET incident_id=$2,title=$3,updated_at=NOW() WHERE id=$1",
      [run.session_id, String(incident.id), `${incident.incident_code} · ${incident.title}`.slice(0, 180)]);
    await client.query("UPDATE response_runs SET incident_id=$2,updated_at=NOW() WHERE id=$1", [run.id, String(incident.id)]);
    await client.query("COMMIT");
    return incident;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function persistArtifacts(run, plan) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const claim = await client.query("SELECT id FROM response_runs WHERE id=$1 AND status='running' AND attempts=$2 FOR UPDATE", [run.id, run.attempts]);
    if (!claim.rowCount) throw cancelled();
    if (plan.population?.estimated_population != null) {
      await client.query(`UPDATE incidents SET exposed_population=$2,population_estimate=$3 WHERE id=$1
        AND latitude=$4 AND longitude=$5 AND country=$6 AND date_trunc('milliseconds',updated_at)=$7::timestamptz`,
      [plan.incident.id, plan.population.estimated_population, JSON.stringify(plan.population), plan.incident.latitude,
        plan.incident.longitude, plan.incident.country, plan.incident.updated_at]);
    }
    for (const [index, route] of plan.routes.entries()) {
      if (!route.reachable || !route.coordinates?.length) continue;
      const first = route.coordinates[0], last = route.coordinates.at(-1);
      const result = await client.query(`INSERT INTO route_plans
        (route_code,name,source,destination,start_lat,start_lon,end_lat,end_lon,distance_km,eta_minutes,
        road_status,certainty,confidence,algorithm,coordinates,geojson,description,incident_id,created_by,response_run_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'astar',$14,$15,$16,$17,$18,$19)
        ON CONFLICT(route_code) DO UPDATE SET coordinates=EXCLUDED.coordinates,geojson=EXCLUDED.geojson,
        distance_km=EXCLUDED.distance_km,eta_minutes=EXCLUDED.eta_minutes,updated_at=CURRENT_TIMESTAMP RETURNING id,route_code`,
      [`RTE-${run.id.replaceAll("-", "").slice(0, 22)}-${index}`, `Response route · ${route.resource_name}`,
        route.resource_name, plan.incident.location, first[0], first[1], last[0], last[1], route.distance_km, route.eta_minutes,
        route.road_status || "Unverified", route.certainty || "unknown", route.confidence || 0, JSON.stringify(route.coordinates),
        JSON.stringify(route.geojson || null), "Automatically computed advisory road path; resource readiness and road access require verification.",
        String(plan.incident.id), run.owner_id, run.id]);
      route.plan_id = result.rows[0].id;
      route.route_code = result.rows[0].route_code;
    }
    if (plan.actions.length) {
      await client.query(`INSERT INTO situation_reports(incident_id,structured_input,situation_summary,recommended_actions,confidence_caveats,created_by,response_run_id)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(response_run_id) WHERE response_run_id IS NOT NULL DO UPDATE
        SET structured_input=EXCLUDED.structured_input,situation_summary=EXCLUDED.situation_summary,
        recommended_actions=EXCLUDED.recommended_actions,confidence_caveats=EXCLUDED.confidence_caveats`,
      [String(plan.incident.id), JSON.stringify({ response_run_id: run.id, evidence: plan.evidence, population: plan.population }), plan.summary,
        JSON.stringify(plan.actions), plan.caveats.join(" "), run.owner_id, run.id]);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function prepareRun(run) {
  await ensureMlTables();
  await authorizeRun(run);
  const session = (await pool.query("SELECT * FROM response_sessions WHERE id=$1", [run.session_id])).rows[0];
  if (!session) throw new Error("Conversation no longer exists.");
  const previous = (await pool.query(`SELECT plan FROM response_runs WHERE session_id=$1 AND id<>$2 AND plan IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
    [session.id, run.id])).rows[0]?.plan;
  const history = (await pool.query("SELECT role,content FROM response_messages WHERE session_id=$1 ORDER BY created_at DESC LIMIT 8", [session.id])).rows.reverse();
  let existing = null;
  if (session.incident_id) existing = (await pool.query("SELECT * FROM incidents WHERE id::text=$1", [session.incident_id])).rows[0];
  if (existing?.is_historical) throw new Error("Historical case: use the source-backed evidence digest, not live dispatch preparation.");
  await progress(run.id, "understanding");
  const intake = await callMlJson("/assistant/intake", { message: run.input.message,
    country: run.input.country || existing?.country || previous?.intake?.country || null,
    context: { incident: existing, previous_intake: previous?.intake, messages: history, location: run.input.location } });
  await progress(run.id, "understanding", "completed");
  const country = run.input.country || existing?.country || intake.country;
  const updates = new Set((intake.updates || []).filter(item => typeof item.source_text === "string" && item.source_text.trim() && run.input.message.toLowerCase().includes(item.source_text.trim().toLowerCase())).map(item => item.field));
  intake.updates = (intake.updates || []).filter(item => updates.has(item.field));
  if (run.input.role === "ANALYST" && existing && (run.input.location || explicitPoint(run.input.message) || updates.size || (country && country !== existing.country))) {
    throw Object.assign(new Error("Analysts cannot change an incident's location or jurisdiction. Ask incident command to update it."), { status: 403 });
  }
  let point = run.input.location || explicitPoint(run.input.message) || (!updates.has("location") && validPoint(existing) ? { latitude: Number(existing.latitude), longitude: Number(existing.longitude) } : null);
  const coverageMismatch = Boolean(point && ["IN", "US"].includes(country) && !withinJurisdictionCoverage(point, country));
  if (coverageMismatch) point = null;
  let candidates = [];
  if (!point && !coverageMismatch && intake.location_query && ["IN", "US"].includes(country)) {
    const result = await toolStep(run.id, "location", () => callMlJson("/geocode", { query: intake.location_query, country }));
    candidates = result.candidates || [];
    // Ambiguous place names need a selected pin, not an arbitrary model coordinate.
    if (candidates.length === 1 && candidates[0].country === country) point = candidates[0];
  }
  if (!point || !["IN", "US"].includes(country) || (!existing && !requiredCapabilities(intake.type).length)) {
    const questions = [];
    if (!point) questions.push(coverageMismatch ? "The coordinates fall outside the selected country's supported coverage. Select the correct country or correct the coordinates." : candidates.length > 1 ? "Several locations match. Select the correct location to continue." : "Provide an exact address or latitude and longitude for this incident.");
    if (!["IN", "US"].includes(country)) questions.push("Select India or the United States for the incident jurisdiction.");
    if (!existing && !requiredCapabilities(intake.type).length) questions.push("Specify whether this is a flood, fire, earthquake, cyclone, structural, infrastructure, shelter, or medical incident.");
    if (candidates.length) questions.push(...candidates.slice(0, 5).map(item => `${item.label}: ${item.latitude}, ${item.longitude}`));
    const plan = { intake, questions, location_candidates: candidates, summary: intake.summary || "More location details are required.",
      evidence: [], caveats: [], routes: [], resources: { registry: [], facilities: [], requirements: [] } };
    await finish(run, "needs_input", plan, questions.join("\n"));
    return;
  }
  await progress(run.id, "location", "completed", run.input.location ? "User-supplied coordinates" : point.source || "Incident coordinates");
  const incident = await attachIncident(run, intake, point, country);
  const area = planningArea(Number(incident.latitude), Number(incident.longitude), run.input.radius_m);
  const plan = { incident, intake, summary: "Gathering incident evidence…", area,
    population: { status: "pending", reported_affected_people: incident.affected_people_source === "reported" ? incident.affected_people : null },
    resources: { registry: [], facilities: [], requirements: defaultRequirements(incident.type), shortfalls: [] },
    routes: [], damage: { analyses: [], features: { type: "FeatureCollection", features: [] } }, context: {},
    actions: [], evidence: [], caveats: [], questions: [], proposed_allocations: [],
    map_url: `/api/response-assistant/runs/${run.id}/map.svg`, generated_at: new Date().toISOString() };
  await savePartial(run.id, plan);
  const evidence = [evidenceRecord("incident", "Reported incident", "user_report", {
    ...incident, latitude: Number(incident.latitude), longitude: Number(incident.longitude), area,
    latest_user_report: run.input.message,
  })];
  const capabilities = requiredCapabilities(incident.type);
  const [population, registryResult, facilities, context, damage] = await Promise.all([
    toolStep(run.id, "population", () => callMlJson("/population-estimate", { geojson: area.geometry })),
    toolStep(run.id, "resources", async () => ({ status: "available", resources: await findNearestRegistryResources(pool, {
      latitude: incident.latitude, longitude: incident.longitude, incidentType: incident.type, limit: 20,
    }) })),
    toolStep(run.id, "facilities", () => fetchLiveOsmForTarget({ latitude: incident.latitude, longitude: incident.longitude, incidentType: incident.type, radiusM: 5000, limit: 12 })),
    toolStep(run.id, "context", () => callMlJson("/context-data", { latitude: Number(incident.latitude), longitude: Number(incident.longitude), country, hazard_type: incident.type.toLowerCase(), occurred_at: intake.reported_at || incident.created_at })),
    toolStep(run.id, "damage", async () => ({ status: "available", analyses: (await pool.query(`SELECT id,analysis_code,summary,geojson,pre_image_url,post_image_url,created_at
      FROM damage_analyses WHERE incident_id=ANY($1::text[]) ORDER BY created_at DESC LIMIT 1`, [[String(incident.id), incident.incident_code]])).rows })),
  ]);
  plan.population = { ...population, status: population.status || "available", reported_affected_people: incident.affected_people_source === "reported" ? incident.affected_people : null,
    area_basis: area.properties.basis, disclaimer: population.disclaimer || "Residential baseline in a planning buffer; actual affected population and damage extent are unverified." };
  plan.resources.registry = (registryResult.resources || []).filter(item => Number(item.distance_km) <= 25 &&
    item.capabilities?.some(capability => capabilities.includes(capability))).slice(0, 10);
  plan.resources.facilities = (facilities.resources || []).map(item => ({ ...item, availability: "unknown", availability_verified: false, available_quantity: null }));
  plan.resources.status = registryResult.status;
  plan.resources.facilities_status = facilities.status || "available";
  plan.context = { alerts: context.alerts || { status: "unavailable", items: [], error: context.error },
    imagery: context.imagery || { status: "unavailable", items: [], error: context.error } };
  plan.damage.analyses = damage.analyses || [];
  plan.damage.features.features = plan.damage.analyses.flatMap(item => item.geojson?.features || []);
  plan.damage.status = damage.status;
  plan.evidence = evidence;
  evidence.push(evidenceRecord("population", "Residential population in planning area", population.data_source || "WorldPop", plan.population, population.status || "available", "https://api.worldpop.org/v3/documentation"));
  evidence.push(evidenceRecord("registry", "Registry resource availability", "operational_registry", plan.resources.registry, registryResult.status));
  evidence.push(evidenceRecord("facilities", "Nearby mapped emergency facilities", "openstreetmap_overpass", plan.resources.facilities, facilities.status || "available", "https://www.openstreetmap.org/copyright"));
  evidence.push(evidenceRecord("alerts", "Jurisdictional alerts", plan.context.alerts.source || country, plan.context.alerts, plan.context.alerts.status));
  evidence.push(evidenceRecord("imagery", "Imagery catalogue results", plan.context.imagery.source || "copernicus_stac", plan.context.imagery, plan.context.imagery.status));
  evidence.push(evidenceRecord("damage", "Incident-linked damage assessments", "damage_analyses", plan.damage, damage.status));
  await savePartial(run.id, plan);

  // Routes may be explored for registry-reported units and nearby facilities, while only
  // availability-verified inventory can become a reservation proposal.
  const routeCandidates = chooseRouteCandidates(plan.resources.registry, plan.resources.requirements, 3);
  if (!routeCandidates.length) routeCandidates.push(...plan.resources.facilities.slice(0, 2).map(item => ({
    ...item, id: `osm:${item.osm_id}`, source: "openstreetmap_overpass", availability_verified: false,
  })));
  const routeResult = await toolStep(run.id, "routes", async () => {
    const routes = await Promise.all(routeCandidates.map(async resource => {
      try {
        const geojson = { ...plan.damage.features, features: plan.damage.features.features.map(feature => ({ ...feature,
          properties: { ...feature.properties, certainty: feature.properties?.field_verified ? feature.properties.certainty : feature.properties?.certainty === "confirmed" ? "likely" : feature.properties?.certainty || "unknown" } })) };
        const result = await callMlJson("/route", { start: [Number(resource.latitude), Number(resource.longitude)],
          end: [Number(incident.latitude), Number(incident.longitude)], algorithm: "astar", damage_geojson: geojson });
        return { ...result, resource_id: resource.id, resource_name: resource.name,
          availability_verified: resource.availability_verified === true, source: resource.source || "registry", fetched_at: new Date().toISOString() };
      } catch (error) { return { resource_id: resource.id, resource_name: resource.name, reachable: false, coordinates: [], error: safeError(error), status: "unavailable" }; }
    }));
    return { status: !routeCandidates.length ? "not_available" : routes.some(item => item.reachable) ? "available" : "unavailable", routes };
  });
  plan.routes = routeResult.routes || [];
  evidence.push(evidenceRecord("routes", "Road-network route calculations", "osmnx", plan.routes, routeResult.status));
  if (!plan.resources.registry.some(item => item.availability_verified)) plan.caveats.push("No verified dispatchable inventory matched this incident within 25 km. Directory and registry-reported routes are exploratory; they do not establish staffing or availability.");
  const protocol = await toolStep(run.id, "protocols", () => callMlJson("/protocol-check", {
    hazard_type: incident.type.toLowerCase(), damage_class: incident.ai_damage_level || "unknown", jurisdiction: country,
    proposed_action: `Assess the reported ${incident.type.toLowerCase()} incident and review the need for ${capabilities.join(", ").replaceAll("_", " ")}. Verify conditions before dispatch.`,
  }));
  plan.protocols = protocol;
  evidence.push(evidenceRecord("protocols", `${country} response guidance review`, country === "IN" ? "NDMA" : "US_public_guidance", protocol, protocol.status || "available"));
  await savePartial(run.id, plan);
  const reason = await toolStep(run.id, "reasoning", () => callMlJson("/assistant/reason", {
    message: run.input.message, context: { incident, country, previous_summary: previous?.summary, planning_area: area.properties }, evidence: { records: reasoningEvidence(evidence) },
  }));
  const reasoning = sanitizeReasoning(reason, evidence, incident.type);
  plan.summary = reason.status === "unavailable" ? `Evidence collected for ${incident.incident_code}. AI reasoning is unavailable; review the collected data and initial capability checklist.` : reasoning.summary;
  plan.actions = reasoning.actions;
  plan.resources.requirements = reasoning.requirements.length ? reasoning.requirements : reasoning.defaults;
  plan.resources.shortfalls = plan.resources.requirements.filter(req => !plan.resources.registry.some(resource => resource.availability_verified === true && resource.capabilities.includes(req.capability)))
    .map(req => ({ capability: req.capability, quantity: null, reason: "No verified matching capacity in the local registry. Required quantity remains unassessed." }));
  plan.proposed_allocations = buildProposals(plan.resources.registry, plan.routes, plan.resources.requirements);
  plan.caveats.push(...reasoning.caveats, "Population is a residential baseline in the displayed planning area, not a casualty count or verified affected headcount.",
    "Road routes and ETAs are estimates; current passability requires field verification. Imagery catalogue matches are not automatically usable damage assessments.");
  plan.questions = reasoning.questions;
  const unavailable = evidence.filter(item => ["unavailable", "error", "partial"].includes(item.status));
  plan.caveats.push(...unavailable.map(item => `${item.label}: ${item.data?.error || "unavailable"}`));
  if (reason.status === "unavailable") plan.caveats.push(`AI reasoning: ${reason.error}`);
  plan.generated_at = new Date().toISOString();
  await persistArtifacts(run, plan);
  await finish(run, unavailable.length || reason.status === "unavailable" ? "partial" : "completed", plan, plan.summary);
}

async function work(run) {
  const heartbeat = setInterval(() => pool.query("UPDATE response_runs SET lease_until=NOW()+INTERVAL '3 minutes' WHERE id=$1 AND status='running' AND attempts=$2", [run.id, run.attempts]).catch(() => {}), 20000);
  heartbeat.unref();
  try { await prepareResponse(run); }
  catch (error) {
    if (!error.cancelled) {
      const message = safeError(error);
      await pool.query("UPDATE response_runs SET error=$2 WHERE id=$1 AND status='running' AND attempts=$3", [run.id, message, run.attempts]);
      await finish(run, "failed", { summary: "Response preparation failed.", questions: [], caveats: [message] }, `Response preparation failed: ${message}`);
    }
  } finally { clearInterval(heartbeat); workers.delete(run.id); }
}
async function prepareResponse(run) { return runContext.run(run, () => prepareRun(run)); }
async function tick() {
  if (polling || workers.size >= 2) return;
  polling = true;
  try {
    await ensureResponseTables();
    await pool.query(`UPDATE response_runs SET status='failed',stage='failed',error='Worker recovery limit reached; send a new message to retry.',updated_at=NOW()
      WHERE status='running' AND lease_until<NOW() AND attempts>=3`);
    while (workers.size < 2) {
      const result = await pool.query(`UPDATE response_runs SET status='running',stage='starting',attempts=attempts+1,
        lease_until=NOW()+INTERVAL '3 minutes',updated_at=NOW() WHERE id=(
        SELECT id FROM response_runs WHERE status='queued' OR (status='running' AND lease_until<NOW() AND attempts<3)
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
      const run = result.rows[0];
      if (!run) break;
      workers.add(run.id);
      work(run).catch(error => console.error("Response worker error:", safeError(error)));
    }
  } catch (error) { console.warn("Response worker unavailable:", safeError(error)); }
  finally { polling = false; }
}
function startResponseWorker() {
  if (timer) return;
  timer = setInterval(tick, 3000); timer.unref();
  tick();
}
async function enqueueForIncident(incidentId, user) {
  if (process.env.SKIP_AUTO_RESPONSE || process.env.SKIP_AUTO_WORLDPOP) return null;
  await ensureResponseTables();
  const owner = String(user?.userId || user?.id || user);
  const sessionId = randomUUID(), runId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`response-owner:${owner}`]);
    const incident = (await client.query("SELECT * FROM incidents WHERE id::text=$1 FOR UPDATE", [String(incidentId)])).rows[0];
    if (!incident || incident.is_historical || ['Resolved', 'Closed'].includes(incident.status)) { await client.query("COMMIT"); return null; }
    const existing = await client.query("SELECT id FROM response_runs WHERE incident_id=$1 AND status IN ('queued','running') LIMIT 1", [String(incidentId)]);
    if (existing.rows.length) { await client.query("COMMIT"); return existing.rows[0].id; }
    const recent = (await client.query("SELECT COUNT(*)::int AS count FROM response_runs WHERE owner_id=$1 AND created_at>NOW()-INTERVAL '1 hour'", [owner])).rows[0];
    if (recent.count >= Number(process.env.RESPONSE_RUNS_PER_HOUR || 12)) throw new Error("Hourly response preparation limit reached.");
    const message = `Prepare a response plan for ${incident.type}: ${incident.title}. ${incident.description || ""} Location: ${incident.location}.`;
    await client.query("INSERT INTO response_sessions(id,owner_id,incident_id,title) VALUES($1,$2,$3,$4)", [sessionId, owner, String(incident.id), `${incident.incident_code} · ${incident.title}`]);
    await client.query("INSERT INTO response_messages(id,session_id,role,content) VALUES($1,$2,'user',$3)", [randomUUID(), sessionId, message]);
    await client.query("INSERT INTO response_runs(id,session_id,owner_id,incident_id,request_key,input) VALUES($1,$2,$3,$4,$5,$6)",
      [runId, sessionId, owner, String(incident.id), randomUUID(), JSON.stringify({ message, country: incident.country,
        location: validPoint(incident) ? { latitude: Number(incident.latitude), longitude: Number(incident.longitude) } : null, radius_m: 500, role: user?.role || "RESPONSE_TEAM" })]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  startResponseWorker(); tick();
  return runId;
}
module.exports = { startResponseWorker, enqueueForIncident, prepareResponse, progress, tick };
