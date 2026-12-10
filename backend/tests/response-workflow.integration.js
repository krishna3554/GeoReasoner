// Full workflow against PostgreSQL, with explicit provider doubles and rollback-only records.
process.env.SKIP_AUTO_WORLDPOP = "1";
process.env.SKIP_AUTO_RESPONSE = "1";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");
const { ensureResponseTables } = require("../src/services/responseStore");
const { nextOperationalCode } = require("../src/services/operationalCodes");
const mlClient = require("../src/config/mlClient");
const matcher = require("../src/services/resourceMatcher");
const { renderResponseMap } = require("../src/services/responseMap");

(async () => {
  await ensureMlTables();
  await ensureResponseTables();
  const client = await pool.connect();
  const originalQuery = pool.query, originalConnect = pool.connect;
  const originalMl = mlClient.callMlJson, originalNearest = matcher.findNearestRegistryResources, originalFacilities = matcher.fetchLiveOsmForTarget;
  const originalFetch = global.fetch;
  let unavailable = false;
  let intakeCorrection = null;
  let populationTotal = null;
  let concurrentIncidentUpdate = null;
  const calls = [];
  const fleets = {};
  const countryForPoint = (point) => Number(point.latitude) > 30 ? "US" : "IN";
  try {
    await client.query("BEGIN");
    let queuedQuery = Promise.resolve();
    const serialQuery = (sql, args) => {
      const result = queuedQuery.then(() => client.query(sql, args));
      queuedQuery = result.catch(() => {});
      return result;
    };
    pool.query = serialQuery;
    pool.connect = async () => ({ query: (sql, args) => /^(BEGIN|COMMIT|ROLLBACK)$/i.test(String(sql).trim()) ? Promise.resolve({ rows: [], rowCount: 0 }) : serialQuery(sql, args), release() {} });
    global.fetch = async () => { throw new Error("Unexpected live provider request in workflow integration test"); };
    mlClient.callMlJson = async (endpoint, body) => {
      calls.push({ endpoint, body });
      // Let independently issued tools overlap before persisting their progress.
      await new Promise((resolve) => setTimeout(resolve, endpoint.length % 4));
      if (endpoint === "/assistant/intake") return intakeCorrection || { title: "Explicit incident intake", type: body.country === "US" ? "fire" : "flood", country: body.country, severity: "HIGH", summary: "Test intake", reported_at: "2026-12-10T00:00:00Z" };
      if (endpoint === "/geocode") return { status: "available", candidates: [{
        latitude: 18.531, longitude: 73.848, country: body.country,
        label: "Shivajinagar Fire Station, Pune, India", source: "explicit_geocoder_double",
      }] };
      if (unavailable && ["/population-estimate", "/route", "/assistant/reason"].includes(endpoint)) throw new Error(`Explicit ${endpoint} outage double`);
      if (endpoint === "/population-estimate") {
        const ring = body.geojson.coordinates[0];
        const region = ring[0][1] > 30 ? "US" : "IN";
        return { status: "available", estimated_population: populationTotal ?? (region === "US" ? 1000 : 2000), data_source: "Explicit WorldPop response double", data_year: 2026, geometry_kind: "custom_geojson", area_km2: 0.78 };
      }
      if (endpoint === "/context-data") return {
        alerts: { status: unavailable ? "unavailable" : "available", source: body.country === "US" ? "NWS double" : "IMD double", items: [], error: unavailable ? "Explicit alerts outage double" : undefined },
        imagery: { status: unavailable ? "unavailable" : "available", source: "STAC double", items: [], error: unavailable ? "Explicit imagery outage double" : undefined },
      };
      if (endpoint === "/route") return { reachable: true, distance_km: 1.2, eta_minutes: 4, road_status: "Unverified", graph_source: "osmnx", certainty: "unknown", confidence: 0, coordinates: [body.start, body.end] };
      if (endpoint === "/protocol-check") return { retrieved_protocols: [{ source: `https://example.test/${body.jurisdiction}/guidance`, page: 1, excerpt: "Explicit protocol evidence double", relevance_score: 1 }], compliance: { status: "consistent", notes: "Explicit compliance double" } };
      if (endpoint === "/assistant/reason") {
        if (concurrentIncidentUpdate) await concurrentIncidentUpdate();
        return { summary: `${body.context.country} response from explicit evidence doubles`, recommended_actions: [{ priority: 1, action: "Verify the reported incident", rationale: "Field confirmation is required", evidence_ids: ["incident", "population"] }], resource_requirements: [{ capability: body.context.incident.type === "Fire" ? "fire_response" : "water_rescue", quantity: 999, unit: "units", basis: "Explicit reasoning double", evidence_ids: ["incident", "registry"] }], caveats: ["Test providers only"], questions: [] };
      }
      throw new Error(`Unexpected doubled endpoint: ${endpoint}`);
    };
    matcher.findNearestRegistryResources = async (_pool, point) => fleets[countryForPoint(point)];
    matcher.fetchLiveOsmForTarget = async (point) => {
      if (unavailable) throw new Error("Explicit OSM facility outage double");
      return { source: "openstreetmap_overpass", resources: [{ osm_id: `node/${countryForPoint(point)}`, name: "Explicit facility double", latitude: Number(point.latitude) + 0.002, longitude: Number(point.longitude) + 0.002, source: "openstreetmap_overpass" }] };
    };
    // Capture the tool doubles before importing the real orchestrator.
    delete require.cache[require.resolve("../src/services/responseWorkflow")];
    const { prepareResponse } = require("../src/services/responseWorkflow");
    const user = (await client.query("SELECT id FROM users WHERE is_active=TRUE LIMIT 1")).rows[0];
    assert.ok(user, "An active test workspace user is required");
    const incidents = {};
    const analyses = {};
    const baselineRuns = {};
    for (const [country, latitude, longitude, type, affected, capability] of [["US", 38.44, -122.72, "Fire", 7, "fire_response"], ["IN", 18.52, 73.85, "Flood", 3, "water_rescue"]]) {
      const incident = (await client.query(`INSERT INTO incidents(incident_code,title,type,severity,location,latitude,longitude,affected_people,affected_people_source,created_by,country)
        VALUES($1,$2,$3,'HIGH','Explicit workflow test',$4,$5,$6,'reported',$7,$8) RETURNING *`, [await nextOperationalCode(client, "incident"), `${country} workflow test`, type, latitude, longitude, affected, user.id, country])).rows[0];
      incidents[country] = incident;
      fleets[country] = [];
      for (let index = 0; index < 5; index++) {
        const resource = (await client.query(`INSERT INTO resources(resource_code,name,category,type,location,status,quantity,created_by,latitude,longitude,capabilities,availability_verified,source)
          VALUES($1,$2,'Vehicles',$3,'Explicit staging','Available',2,$4,$5,$6,$7,TRUE,'registry') RETURNING *`, [await nextOperationalCode(client, "resource"), `${country} workflow unit ${index}`, capability, user.id, latitude + 0.001 + index * 0.0001, longitude + 0.001, JSON.stringify([capability])])).rows[0];
        fleets[country].push({ ...resource, available_quantity: 2, distance_km: 0.2 + index * 0.01, availability_basis: "verified_inventory" });
      }
      const geometry = { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[[longitude, latitude], [longitude + 0.0001, latitude], [longitude + 0.0001, latitude + 0.0001], [longitude, latitude]]] }, properties: { damage_class: "major-damage", certainty: "confirmed", field_verified: false } }] };
      analyses[country] = (await client.query(`INSERT INTO damage_analyses(analysis_code,title,location,hazard_type,bbox,geojson,summary,dominant_damage_class,confidence,certainty,buildings_count,incident_id)
        VALUES($1,'Explicit damage fixture','Explicit AOI',$2,'{}',$3,$4,'major-damage',0.8,'likely',1,$5) RETURNING *`, [`DMG-WF-${randomUUID().slice(0, 12)}`, type.toLowerCase(), JSON.stringify(geometry), JSON.stringify({ counts_by_damage_class: { "major-damage": 1 }, geometry_source: "osm_building" }), country === "US" ? incident.incident_code : String(incident.id)])).rows[0];
    }
    // A newer analysis for the other incident must never replace incident-linked evidence.
    async function createRun(incident, options = {}) {
      const sessionId = options.sessionId || randomUUID();
      const message = options.message || `Prepare ${incident.type} response`;
      if (!options.sessionId) await client.query("INSERT INTO response_sessions(id,owner_id,incident_id,title) VALUES($1,$2,$3,$4)", [sessionId, String(user.id), String(incident.id), "Explicit workflow test"]);
      await client.query("INSERT INTO response_messages(id,session_id,role,content) VALUES($1,$2,'user',$3)", [randomUUID(), sessionId, message]);
      return (await client.query(`INSERT INTO response_runs(id,session_id,owner_id,incident_id,request_key,input,status,attempts)
        VALUES($1,$2,$3,$4,$5,$6,'running',1) RETURNING *`, [randomUUID(), sessionId, String(user.id), String(incident.id), randomUUID(), JSON.stringify({ message, country: incident.country, role: "ADMIN", radius_m: 500 })])).rows[0];
    }
    for (const country of ["US", "IN"]) {
      const run = await createRun(incidents[country]);
      const beforeRoutes = calls.filter((call) => call.endpoint === "/route").length;
      await prepareResponse(run);
      const saved = (await client.query("SELECT * FROM response_runs WHERE id=$1", [run.id])).rows[0];
      baselineRuns[country] = saved;
      assert.equal(saved.status, "completed", JSON.stringify(saved.plan?.caveats));
      assert.equal(saved.plan.incident.country, country);
      assert.equal(saved.plan.damage.analyses.length, 1);
      assert.equal(saved.plan.damage.analyses[0].id, analyses[country].id);
      assert.equal(saved.plan.population.reported_affected_people, incidents[country].affected_people);
      assert.equal(saved.plan.population.estimated_population, country === "US" ? 1000 : 2000);
      const current = (await client.query("SELECT affected_people,affected_people_source,exposed_population FROM incidents WHERE id=$1", [incidents[country].id])).rows[0];
      assert.equal(current.affected_people, incidents[country].affected_people);
      assert.equal(current.affected_people_source, "reported");
      assert.equal(Number(current.exposed_population), country === "US" ? 1000 : 2000);
      const stages = saved.steps.map((step) => step.stage);
      for (const expected of ["understanding", "location", "population", "resources", "facilities", "context", "damage", "routes", "protocols", "reasoning"]) assert.equal(stages.includes(expected), true, `${country} lost concurrent step ${expected}`);
      assert.equal(new Set(stages).size, stages.length);
      assert.equal(calls.filter((call) => call.endpoint === "/route").length - beforeRoutes, 3);
      assert.equal(saved.plan.routes.length, 3);
      assert.equal(saved.plan.proposed_allocations.length, 1);
      assert.equal(saved.plan.resources.requirements[0].quantity, null);
      assert.equal(saved.plan.resources.facilities[0].availability_verified, false);
      const protocol = calls.filter((call) => call.endpoint === "/protocol-check").at(-1);
      assert.equal(protocol.body.jurisdiction, country);
      const routed = calls.filter((call) => call.endpoint === "/route").at(-1);
      assert.equal(routed.body.damage_geojson.features[0].properties.certainty, "likely");
      const svg = renderResponseMap(saved.plan);
      assert.match(svg, /stroke="#1E5C45"/);
      assert.equal(svg.includes(incidents[country].incident_code), true);
      assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM response_messages WHERE session_id=$1 AND role='assistant'", [run.session_id])).rows[0].count, 1);
    }

    // A named-location correction must geocode and update the linked incident rather
    // than reuse the previous coordinates or create a second incident.
    const correctionMessage = "Correction: this is a fire at Shivajinagar Fire Station, Pune. Severity is LOW; 27 people affected.";
    intakeCorrection = {
      title: "Corrected fire report", type: "fire", severity: "LOW", country: "IN",
      location_query: "Shivajinagar Fire Station, Pune", reported_affected_people: 27,
      summary: "Explicit correction from the latest user report",
      updates: [
        { field: "location", source_text: "at Shivajinagar Fire Station, Pune" },
        { field: "type", source_text: "this is a fire" },
        { field: "severity", source_text: "Severity is LOW" },
        { field: "reported_affected_people", source_text: "27 people affected" },
      ],
    };
    populationTotal = 3300;
    const beforeCorrection = calls.length;
    const correctedRun = await createRun(incidents.IN, { sessionId: baselineRuns.IN.session_id, message: correctionMessage });
    await prepareResponse(correctedRun);
    const corrected = (await client.query("SELECT * FROM response_runs WHERE id=$1", [correctedRun.id])).rows[0];
    const correctedIncident = (await client.query("SELECT * FROM incidents WHERE id=$1", [incidents.IN.id])).rows[0];
    assert.equal(corrected.status, "completed", JSON.stringify(corrected.plan?.caveats));
    assert.equal(corrected.incident_id, String(incidents.IN.id));
    assert.equal(correctedIncident.type, "Fire");
    assert.equal(correctedIncident.severity, "LOW");
    assert.equal(correctedIncident.location, "Shivajinagar Fire Station, Pune, India");
    assert.equal(Number(correctedIncident.latitude), 18.531);
    assert.equal(Number(correctedIncident.longitude), 73.848);
    assert.equal(correctedIncident.affected_people, 27);
    assert.equal(correctedIncident.affected_people_source, "reported");
    assert.equal(Number(correctedIncident.exposed_population), 3300, "The current incident receives the newly scoped population estimate");
    assert.equal(corrected.plan.population.reported_affected_people, 27);
    assert.equal(corrected.plan.population.estimated_population, 3300);
    const correctionCalls = calls.slice(beforeCorrection);
    const geocoded = correctionCalls.find(call => call.endpoint === "/geocode");
    assert.equal(geocoded.body.query, "Shivajinagar Fire Station, Pune");
    assert.equal(geocoded.body.country, "IN");
    assert.ok(correctionCalls.filter(call => call.endpoint === "/route").every(call =>
      call.body.end[0] === 18.531 && call.body.end[1] === 73.848));
    const correctionContext = correctionCalls.find(call => call.endpoint === "/assistant/intake").body.context;
    assert.equal(correctionContext.incident.type, "Flood");
    assert.equal(correctionContext.previous_intake.type, "flood");
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM response_messages WHERE session_id=$1 AND role='assistant'", [correctedRun.session_id])).rows[0].count, 2);

    // Model latency allows another response session to move the shared incident.
    // An older-area result remains a historical plan and cannot replace its current
    // population estimate after that change.
    intakeCorrection = null;
    populationTotal = 4400;
    concurrentIncidentUpdate = () => client.query(`UPDATE incidents SET latitude=18.55,
      exposed_population=9900,updated_at=clock_timestamp()+INTERVAL '1 second' WHERE id=$1`, [incidents.IN.id]);
    const supersededRun = await createRun(correctedIncident);
    await prepareResponse(supersededRun);
    concurrentIncidentUpdate = null;
    populationTotal = null;
    const superseded = (await client.query("SELECT * FROM response_runs WHERE id=$1", [supersededRun.id])).rows[0];
    const latestIncident = (await client.query("SELECT latitude,exposed_population FROM incidents WHERE id=$1", [incidents.IN.id])).rows[0];
    assert.equal(superseded.plan.population.estimated_population, 4400);
    assert.equal(Number(superseded.plan.incident.latitude), 18.531);
    assert.equal(Number(latestIncident.latitude), 18.55);
    assert.equal(Number(latestIncident.exposed_population), 9900, "Stale cross-session estimates must not overwrite current population");

    unavailable = true;
    const partial = await createRun(incidents.US);
    await prepareResponse(partial);
    const failedProviders = (await client.query("SELECT * FROM response_runs WHERE id=$1", [partial.id])).rows[0];
    assert.equal(failedProviders.status, "partial");
    assert.equal(failedProviders.plan.population.status, "unavailable");
    assert.equal(failedProviders.plan.population.estimated_population, undefined);
    assert.equal(failedProviders.plan.population.reported_affected_people, 7);
    assert.deepEqual(failedProviders.plan.proposed_allocations, []);
    assert.equal(failedProviders.plan.caveats.some((caveat) => caveat.includes("AI reasoning")), true);
    assert.equal((await client.query("SELECT affected_people FROM incidents WHERE id=$1", [incidents.US.id])).rows[0].affected_people, 7);
    console.log("PASS: complete IN/US workflows, scoped damage, parallel progress persistence, population/report separation, named-location/type/severity/count follow-ups, stale cross-session estimate fencing, bounded actual-route geometry, structured reasoning and maps, provider-outage partial results. Live provider calls: zero. All test rows rolled back.");
  } finally {
    pool.query = originalQuery; pool.connect = originalConnect;
    mlClient.callMlJson = originalMl; matcher.findNearestRegistryResources = originalNearest; matcher.fetchLiveOsmForTarget = originalFacilities;
    global.fetch = originalFetch;
    await client.query("ROLLBACK"); client.release(); await pool.end();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
