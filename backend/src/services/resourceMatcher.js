const { callMlJson } = require("../config/mlClient");
const { nextOperationalCode } = require("./operationalCodes");
const { inferCapabilities, isResourceCompatible, isAssignableResource, decorateResource } = require("./resourceCapabilities");

const INCIDENT_RESOURCE_AFFINITY = {
  flood: {
    keywords: ["water", "boat", "swift", "rescue", "shelter", "relief", "pump", "medical", "trauma"],
    categories: ["Rescue Teams", "Shelters", "Supplies", "Vehicles"],
  },
  cyclone: {
    keywords: ["shelter", "relief", "rescue", "medical", "chain", "heavy", "boat", "ambulance"],
    categories: ["Shelters", "Rescue Teams", "Supplies", "Vehicles"],
  },
  fire: {
    keywords: ["fire", "tender", "hazmat", "heavy", "ambulance", "trauma", "medical"],
    categories: ["Vehicles", "Rescue Teams", "Supplies"],
  },
  structural: {
    keywords: ["heavy", "usar", "rescue", "trauma", "medical", "crane", "ambulance", "shelter"],
    categories: ["Rescue Teams", "Vehicles", "Supplies", "Shelters"],
  },
  earthquake: {
    keywords: ["heavy", "usar", "rescue", "trauma", "medical", "shelter", "ambulance"],
    categories: ["Rescue Teams", "Shelters", "Vehicles", "Supplies"],
  },
  infrastructure: {
    keywords: ["heavy", "vehicle", "tender", "generator", "engineer", "police", "rescue"],
    categories: ["Vehicles", "Rescue Teams", "Supplies"],
  },
  shelter: {
    keywords: ["shelter", "relief", "kit", "food", "medical", "water", "community"],
    categories: ["Shelters", "Supplies", "Rescue Teams"],
  },
  medical: {
    keywords: ["trauma", "hospital", "medical", "ambulance", "first-aid", "kit", "clinic"],
    categories: ["Supplies", "Vehicles", "Rescue Teams"],
  },
};

function haversineKm(lat1, lon1, lat2, lon2) {
  const r = 6371.0;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function normalizeIncidentKey(incidentType) {
  const raw = String(incidentType || "").toLowerCase();
  for (const key of Object.keys(INCIDENT_RESOURCE_AFFINITY)) {
    if (raw.includes(key)) return key;
  }
  if (raw.includes("collapse")) return "structural";
  if (raw.includes("storm")) return "cyclone";
  return "structural";
}

function scoreResourceForIncident(resource, incidentType) {
  const key = normalizeIncidentKey(incidentType);
  const profile = INCIDENT_RESOURCE_AFFINITY[key];
  const haystack = `${resource.name || ""} ${resource.type || ""} ${resource.description || ""}`.toLowerCase();
  const matchedKeywords = profile.keywords.filter((kw) => haystack.includes(kw));
  const categoryIndex = profile.categories.indexOf(resource.category);
  const categoryPreferred = categoryIndex === 0 || categoryIndex === 1;

  const isTypeMatch = matchedKeywords.length > 0 || categoryPreferred;
  const keywordScore = matchedKeywords.length * 10 + (categoryIndex >= 0 ? 4 - categoryIndex : 0);
  const reason = matchedKeywords.length
    ? `Matched ${incidentType || key}: ${matchedKeywords.slice(0, 3).join(", ")}`
    : categoryPreferred
    ? `Category match (${resource.category}) for ${incidentType || key}`
    : `Nearest located unit (${resource.category})`;

  return { isTypeMatch, keywordScore, reason };
}

async function findNearestRegistryResources(pool, { latitude, longitude, incidentType, limit = 10 }) {
  if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
    return [];
  }
  const lat = Number(latitude);
  const lon = Number(longitude);

  const result = await pool.query(`
    SELECT
      r.*,
      COALESCE(
        SUM(
          CASE WHEN ra.status IN ('Assigned', 'Dispatched') THEN ra.quantity ELSE 0 END
        ),
        0
      ) AS assigned
    FROM resources r
    LEFT JOIN resource_assignments ra ON r.id = ra.resource_id
    WHERE r.latitude IS NOT NULL AND r.longitude IS NOT NULL
    GROUP BY r.id
  `);

  const ranked = result.rows
    .map((r) => {
      const availableQty = Math.max(0, Number(r.quantity || 0) - Number(r.assigned || 0));
      const isSelectable = availableQty > 0 && isAssignableResource(r) && isResourceCompatible(r, { type: incidentType });
      const distanceKm = Number(haversineKm(lat, lon, Number(r.latitude), Number(r.longitude)).toFixed(3));
      const { isTypeMatch, keywordScore, reason } = scoreResourceForIncident(r, incidentType);
      return {
        ...decorateResource(r),
        available_quantity: availableQty,
        is_available: isSelectable,
        distance_km: distanceKm,
        incident_type_match: isTypeMatch,
        match_score: keywordScore,
        match_reason: reason,
        source: "registry",
      };
    })
    .filter((r) => r.is_available)
    .sort((a, b) => {
      if (a.incident_type_match !== b.incident_type_match) {
        return a.incident_type_match ? -1 : 1;
      }
      if (Math.abs(a.distance_km - b.distance_km) > 0.25) {
        return a.distance_km - b.distance_km;
      }
      return b.match_score - a.match_score;
    });

  return ranked.slice(0, Math.max(1, Math.min(25, Number(limit) || 10)));
}

async function importLiveResourcesToRegistry(pool, items, userId) {
  const allowedCategories = new Set(["Rescue Teams", "Vehicles", "Supplies", "Shelters"]);
  const imported = [];
  const skipped = [];

  for (const item of items) {
    const lat = Number(item.latitude);
    const lon = Number(item.longitude);
    if (!item?.name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      continue;
    }

    const existing = await pool.query(
      `SELECT id, resource_code, name FROM resources
       WHERE (source = 'openstreetmap_overpass' AND provider_id = $4) OR (LOWER(name) = LOWER($1) AND ABS(latitude - $2) < 0.0005 AND ABS(longitude - $3) < 0.0005)
       LIMIT 1`,
      [String(item.name).trim(), lat, lon, item.osm_id || null]
    );

    if (existing.rows.length > 0) {
      skipped.push({ ...item, existing_code: existing.rows[0].resource_code });
      continue;
    }

    const resourceCode = await nextOperationalCode(pool, "resource");
    const category = allowedCategories.has(item.category) ? item.category : "Rescue Teams";

    const inserted = await pool.query(
      `
      INSERT INTO resources (
        resource_code, name, category, type, location, status, quantity, description, created_by, latitude, longitude, capabilities, availability_verified, source, provider_id, source_url, fetched_at
      )
      VALUES ($1, $2, $3, $4, $5, 'Unverified', 0, $6, $7, $8, $9, $10, FALSE, 'openstreetmap_overpass', $11, $12, NOW())
      RETURNING *
      `,
      [
        resourceCode,
        String(item.name).trim().slice(0, 120),
        category,
        String(item.type || "Emergency Facility").trim().slice(0, 80),
        String(item.location || `${lat.toFixed(4)}, ${lon.toFixed(4)}`).trim().slice(0, 160),
        `Live OpenStreetMap Overpass facility (${item.osm_id || "OSM"}) · ${item.match_reason || ""}`.trim(),
        userId || null,
        lat,
        lon,
        JSON.stringify(inferCapabilities(item)), item.osm_id || null, item.osm_id ? `https://www.openstreetmap.org/${item.osm_id}` : null,
      ]
    );
    imported.push(decorateResource(inserted.rows[0]));
  }

  return { imported, skipped };
}

async function fetchLiveOsmForTarget({ latitude, longitude, incidentType, radiusM = 5000, limit = 20 }) {
  return callMlJson("/live-resources", {
    latitude: Number(latitude),
    longitude: Number(longitude),
    incident_type: incidentType || "structural",
    radius_m: Number(radiusM) || 5000,
    limit: Number(limit) || 20,
  });
}

module.exports = {
  haversineKm,
  findNearestRegistryResources,
  importLiveResourcesToRegistry,
  fetchLiveOsmForTarget,
};
