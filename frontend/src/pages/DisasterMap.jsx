import { useEffect, useMemo, useState } from "react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  GeoJSON,
} from "react-leaflet";
import L from "leaflet";
import {
  ChevronDown,
  Crosshair,
  Layers,
  Map as MapIcon,
  Navigation,
  Search,
  X,
} from "lucide-react";
import "leaflet/dist/leaflet.css";
import { getDamageAnalyses } from "../api/damageAnalysis";
import { getIncidents } from "../api/incidents";
import { getResources } from "../api/resources";
import { getRoutes, planRoute as planRouteApi } from "../api/routes";
import {
  DAMAGE_CLASS_COLORS,
  getCertaintyMeta,
  getGeoJsonFeatureStyle,
} from "../utils/certainty";

function Glass({ children, className = "" }) {
  return (
    <div
      className={`border border-cyan-400/15 bg-[#071522]/80 backdrop-blur-xl ${className}`}
    >
      {children}
    </div>
  );
}

const KNOWN_COORDS = {
  riverside: [19.078, 72.87],
  kurla: [19.0726, 72.8845],
  eastwood: [19.065, 72.885],
  sion: [19.0434, 72.8634],
  dharavi: [19.043, 72.854],
  "bridge a": [19.09, 72.855],
  northfield: [19.12, 72.89],
  central: [19.075, 72.84],
};

function resolveLatLon(lat, lon, locationText, fallbackIdx = 0) {
  if (lat !== null && lat !== undefined && lon !== null && lon !== undefined) {
    return [Number(lat), Number(lon)];
  }
  const lower = String(locationText || "").toLowerCase();
  for (const [k, coords] of Object.entries(KNOWN_COORDS)) {
    if (lower.includes(k)) return coords;
  }
  const offset = (fallbackIdx % 5) * 0.01;
  return [19.06 + offset, 72.86 + offset];
}

const incidentIcon = new L.DivIcon({
  className: "",
  html: `
    <div style="
      width:40px;height:40px;border-radius:50%;
      background:rgba(239,68,68,.20);border:1px solid #ef4444;
      box-shadow:0 0 25px rgba(239,68,68,.75);
      display:flex;align-items:center;justify-content:center;
      color:#f87171;font-size:20px;
    ">⚠</div>
  `,
  iconSize: [40, 40],
  iconAnchor: [20, 20],
});

const mediumIncidentIcon = new L.DivIcon({
  className: "",
  html: `
    <div style="
      width:36px;height:36px;border-radius:50%;
      background:rgba(245,158,11,.18);border:1px solid #f59e0b;
      box-shadow:0 0 20px rgba(245,158,11,.7);
      display:flex;align-items:center;justify-content:center;
      color:#fbbf24;font-size:18px;
    ">⚠</div>
  `,
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

const rescueIcon = new L.DivIcon({
  className: "",
  html: `
    <div style="
      width:38px;height:38px;border-radius:50%;
      background:rgba(34,211,238,.13);border:1px solid #22d3ee;
      box-shadow:0 0 22px rgba(34,211,238,.75);
      display:flex;align-items:center;justify-content:center;
      font-size:18px;
    ">🚑</div>
  `,
  iconSize: [38, 38],
  iconAnchor: [19, 19],
});

const shelterIcon = new L.DivIcon({
  className: "",
  html: `
    <div style="
      width:36px;height:36px;border-radius:50%;
      background:rgba(16,185,129,.20);border:2px solid #10b981;
      box-shadow:0 0 22px rgba(16,185,129,.75);
      display:flex;align-items:center;justify-content:center;
      color:#34d399;font-size:18px;font-weight:bold;
    ">⌂</div>
  `,
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

export default function DisasterMap() {
  const [mapMode, setMapMode] = useState("street");
  const [layers, setLayers] = useState({
    damage: true,
    incidents: true,
    rescue: true,
    shelters: true,
    routes: true,
  });

  const [search, setSearch] = useState("");
  const [selectedIncident, setSelectedIncident] = useState(null);
  const [showLayers, setShowLayers] = useState(true);

  const [incidents, setIncidents] = useState([]);
  const [rescueUnits, setRescueUnits] = useState([]);
  const [shelters, setShelters] = useState([]);
  const [damageGeoJson, setDamageGeoJson] = useState(null);
  const [damageAnalysisKey, setDamageAnalysisKey] = useState(0);
  const [storedRoutes, setStoredRoutes] = useState([]);
  const [routeInfo, setRouteInfo] = useState(null);
  const [routeIncident, setRouteIncident] = useState(null);
  const [planningRoute, setPlanningRoute] = useState(false);

  useEffect(() => {
    const loadAll = async () => {
      try {
        const [incRes, resData, routeRes, dmgRes] = await Promise.allSettled([
          getIncidents(),
          getResources(),
          getRoutes(),
          getDamageAnalyses(),
        ]);

        if (incRes.status === "fulfilled") {
          const rows = incRes.value.incidents || incRes.value || [];
          const mapped = rows.map((inc, idx) => ({
            id: inc.incident_code || inc.id,
            dbId: inc.id,
            title: inc.title,
            severity: inc.severity || "MEDIUM",
            type: inc.type || "General",
            location: inc.location || "Unknown",
            position: resolveLatLon(inc.latitude, inc.longitude, inc.location, idx),
            confidence: Number(inc.confidence || 0),
            affected: Number(inc.affected_people || 0),
          }));
          setIncidents(mapped);
        }

        if (resData.status === "fulfilled") {
          const list = Array.isArray(resData.value) ? resData.value : [];
          const units = [];
          const shelterList = [];
          list.forEach((r, idx) => {
            const pos = resolveLatLon(r.latitude, r.longitude, r.location, idx + 3);
            if (r.category === "Shelters") {
              shelterList.push({
                id: r.resource_code || r.id,
                name: r.name,
                position: pos,
                capacity: Number(r.quantity || 0),
                occupied: Number(r.assigned || 0),
              });
            } else {
              units.push({
                id: r.resource_code || r.id,
                name: r.name,
                position: pos,
                status: r.status || "Available",
                team: r.type || r.category,
              });
            }
          });
          setRescueUnits(units);
          setShelters(shelterList);
        }

        if (routeRes.status === "fulfilled") {
          const rList = routeRes.value.routes || [];
          setStoredRoutes(rList);
          if (rList.length > 0 && rList[0].coordinates?.length) {
            setRouteInfo({
              coordinates: rList[0].coordinates,
              distance: rList[0].distance_km ?? "--",
              duration: rList[0].eta_minutes ?? "--",
              certainty: rList[0].certainty,
              confidence: rList[0].confidence,
              road_status: rList[0].road_status || rList[0].roadStatus,
            });
          }
        }

        if (dmgRes.status === "fulfilled") {
          const latest = dmgRes.value.latest_geojson || dmgRes.value.analyses?.[0]?.geojson;
          if (latest && latest.type === "FeatureCollection") {
            setDamageGeoJson(latest);
            setDamageAnalysisKey((k) => k + 1);
          }
        }
      } catch (err) {
        console.error("Failed loading map intelligence:", err);
      }
    };

    loadAll();
  }, []);

  const toggleLayer = (name) => {
    setLayers((prev) => ({
      ...prev,
      [name]: !prev[name],
    }));
  };

  const filteredIncidents = useMemo(
    () =>
      incidents.filter(
        (incident) =>
          (incident.title || "").toLowerCase().includes(search.toLowerCase()) ||
          (incident.location || "").toLowerCase().includes(search.toLowerCase())
      ),
    [incidents, search]
  );

  const handlePlanResponseRoute = async () => {
    if (!selectedIncident) return;
    setPlanningRoute(true);
    try {
      const unitOrigin = rescueUnits[0]?.position || [19.055, 72.86];
      const data = await planRouteApi({
        start: unitOrigin,
        end: selectedIncident.position,
        damage_geojson: damageGeoJson || undefined,
        algorithm: "astar",
        persist: false,
      });

      const r = data.route || data;
      if (r.coordinates?.length) {
        setRouteInfo({
          coordinates: r.coordinates,
          distance: r.distance_km ?? "--",
          duration: r.eta_minutes ?? "--",
          certainty: r.certainty,
          confidence: r.confidence,
          road_status: r.road_status,
        });
        setRouteIncident(selectedIncident);
      }
    } catch (error) {
      console.error("Route planning error:", error);
    } finally {
      setPlanningRoute(false);
    }
  };

  const routeCertaintyMeta = routeInfo
    ? getCertaintyMeta(routeInfo.certainty, routeInfo.confidence)
    : null;

  return (
    <div className="legacy-page relative h-screen overflow-hidden bg-[#020b13] text-slate-100">
      {/* HEADER */}
      <div className="absolute left-5 right-5 top-5 z-[1000] flex items-start justify-between">
        <div>
          <div className="mb-2 text-[10px] font-semibold tracking-[0.28em] text-cyan-400">
            GEOREASONER / GEOSPATIAL INTELLIGENCE
          </div>
          <h1 className="text-2xl font-semibold">Disaster Map</h1>
          <p className="mt-1 text-xs text-slate-400">
            Per-building GeoJSON damage footprints, hazard-weighted routes, and emergency assets.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-cyan-400/20 bg-[#071522]/90 px-4 py-2.5 backdrop-blur-xl">
          <div className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_12px_#34d399]" />
          <span className="text-[10px] text-cyan-300">LIVE MAP ONLINE</span>
        </div>
      </div>

      {/* SEARCH */}
      <Glass className="absolute left-5 top-28 z-[1000] w-[350px] rounded-xl p-2">
        <div className="relative">
          <Search
            size={17}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search incidents or locations..."
            className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] pl-10 pr-3 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
          />
        </div>
      </Glass>

      {/* MAP MODE */}
      <Glass className="absolute right-5 top-28 z-[1000] rounded-xl p-1.5">
        <div className="flex items-center gap-1">
          {[
            ["street", "Street"],
            ["satellite", "Satellite"],
            ["hybrid", "Hybrid"],
          ].map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => setMapMode(mode)}
              className={`rounded-lg px-3 py-2 text-[10px] transition ${
                mapMode === mode
                  ? "bg-cyan-400 text-[#021018]"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Glass>

      {/* LAYER PANEL */}
      <Glass className="absolute left-5 top-44 z-[1000] w-[230px] rounded-xl">
        <button
          onClick={() => setShowLayers((prev) => !prev)}
          className="flex w-full items-center justify-between border-b border-cyan-400/10 px-4 py-3"
        >
          <div className="flex items-center gap-2">
            <Layers size={16} className="text-cyan-400" />
            <span className="text-xs font-semibold">Map Layers</span>
          </div>
          <ChevronDown
            size={15}
            className={`text-slate-500 transition ${showLayers ? "rotate-180" : ""}`}
          />
        </button>

        {showLayers && (
          <div className="space-y-1 p-3">
            {[
              ["damage", "Building Damage GeoJSON", "bg-red-500"],
              ["incidents", "Incidents", "bg-red-400"],
              ["rescue", "Rescue Units", "bg-cyan-400"],
              ["shelters", "Emergency Shelters", "bg-emerald-400"],
              ["routes", "Safe Routes", "bg-purple-400"],
            ].map(([key, label, color]) => (
              <button
                key={key}
                onClick={() => toggleLayer(key)}
                className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-left transition hover:bg-white/5"
              >
                <div className="flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
                  <span className="text-xs text-slate-400">{label}</span>
                </div>
                <div
                  className={`flex h-4 w-4 items-center justify-center rounded border ${
                    layers[key]
                      ? "border-cyan-400 bg-cyan-400"
                      : "border-slate-700"
                  }`}
                >
                  {layers[key] && (
                    <span className="text-[9px] font-bold text-[#021018]">✓</span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </Glass>

      {/* LEGEND */}
      <Glass className="absolute bottom-5 left-5 z-[1000] w-[260px] rounded-xl p-4">
        <div className="mb-3 flex items-center gap-2">
          <MapIcon size={15} className="text-cyan-400" />
          <span className="text-[10px] font-semibold uppercase tracking-wide">
            Damage & Certainty Legend
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-400">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: DAMAGE_CLASS_COLORS.destroyed }} />
            Destroyed
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: DAMAGE_CLASS_COLORS["major-damage"] }} />
            Major Damage
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: DAMAGE_CLASS_COLORS["minor-damage"] }} />
            Minor Damage
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: DAMAGE_CLASS_COLORS["no-damage"] }} />
            No Damage
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-3.5 border border-[#1E5C45] bg-[#1E5C45]/75" />
            Confirmed
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-3.5 border border-dashed border-[#C99A2E] bg-[#C99A2E]/40" />
            Likely (55%)
          </div>
          <div className="col-span-2 flex items-center gap-2">
            <span className="h-2.5 w-3.5 border border-dotted border-[#6F6B63] bg-black/20" />
            Unknown (dotted-hatched)
          </div>
        </div>
      </Glass>

      {/* ROUTE INFO */}
      {routeInfo && layers.routes && (
        <Glass
          className={`absolute bottom-5 left-[285px] z-[1000] w-[270px] rounded-xl p-4 ${
            routeCertaintyMeta ? routeCertaintyMeta.cardClass : ""
          }`}
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Navigation size={16} className="text-purple-400" />
              <span className="text-xs font-semibold">Active Emergency Route</span>
            </div>
            {routeCertaintyMeta && (
              <span className={routeCertaintyMeta.badgeClass}>
                {routeCertaintyMeta.label}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-[9px] uppercase text-slate-600">Distance</div>
              <div className="mt-1 text-sm font-semibold">{routeInfo.distance} km</div>
            </div>
            <div>
              <div className="text-[9px] uppercase text-slate-600">ETA</div>
              <div className="mt-1 text-sm font-semibold text-cyan-400">
                {routeInfo.duration} min
              </div>
            </div>
          </div>

          <div className="mt-3 text-[10px] text-slate-500">
            {routeIncident
              ? `Nearest Unit → ${routeIncident.title}`
              : routeInfo.road_status || "Select an incident to plan a safe route"}
          </div>
        </Glass>
      )}

      {/* SELECTED INCIDENT PANEL */}
      {selectedIncident && (
        <Glass className="absolute right-5 top-44 z-[1100] w-[300px] rounded-xl p-5 shadow-[0_0_40px_#22d3ee10]">
          <div className="mb-4 flex items-start justify-between">
            <div>
              <div className="text-[9px] font-semibold tracking-[0.2em] text-cyan-400">
                INCIDENT DETAILS
              </div>
              <h2 className="mt-1 text-sm font-semibold">{selectedIncident.title}</h2>
            </div>
            <button
              onClick={() => setSelectedIncident(null)}
              className="text-slate-500 hover:text-slate-200"
            >
              <X size={17} />
            </button>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">Severity</span>
              <span className="text-xs font-semibold text-red-400">
                {selectedIncident.severity}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">Type</span>
              <span className="text-xs text-slate-300">{selectedIncident.type}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">Location</span>
              <span className="text-xs text-slate-300">{selectedIncident.location}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">AI Confidence</span>
              <span className="text-xs font-semibold text-cyan-400">
                {selectedIncident.confidence}%
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">People Affected</span>
              <span className="text-xs text-slate-300">
                {selectedIncident.affected.toLocaleString()}
              </span>
            </div>
          </div>

          <button
            onClick={handlePlanResponseRoute}
            disabled={planningRoute}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 py-2.5 text-xs text-cyan-300 transition hover:bg-cyan-400/10 disabled:opacity-50"
          >
            <Navigation size={14} />
            {planningRoute ? "Computing Safe Route..." : "Plan Response Route"}
          </button>
        </Glass>
      )}

      {/* MAP */}
      <MapContainer
        center={[19.076, 72.877]}
        zoom={12}
        zoomControl={false}
        className="h-full w-full"
      >
        {mapMode === "street" && (
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
        )}

        {mapMode === "satellite" && (
          <TileLayer
            attribution="Tiles © Esri"
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
          />
        )}

        {mapMode === "hybrid" && (
          <>
            <TileLayer
              attribution="Tiles © Esri"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            />
            <TileLayer
              attribution="Tiles © Esri"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
            />
          </>
        )}

        {/* PER-BUILDING / PER-CELL DAMAGE GEOJSON */}
        {layers.damage && damageGeoJson && (
          <GeoJSON
            key={`damage-geojson-${damageAnalysisKey}`}
            data={damageGeoJson}
            style={getGeoJsonFeatureStyle}
            onEachFeature={(feature, layer) => {
              const p = feature.properties || {};
              const confPct = Math.round(Number(p.confidence || 0) * 100);
              layer.bindPopup(
                `<div style="font-size:11px">
                  <b>${p.name || p.feature_id || "Building/Cell"}</b><br/>
                  Damage: <b>${p.damage_class}</b><br/>
                  Certainty: <b>${p.certainty}</b> (${confPct}%)<br/>
                  Source: ${p.geometry_source || "geojson"}
                </div>`
              );
            }}
          />
        )}

        {/* INCIDENTS */}
        {layers.incidents &&
          filteredIncidents.map((incident) => (
            <Marker
              key={incident.id}
              position={incident.position}
              icon={incident.severity === "HIGH" ? incidentIcon : mediumIncidentIcon}
              eventHandlers={{
                click: () => setSelectedIncident(incident),
              }}
            >
              <Popup>
                <b>{incident.title}</b>
                <br />
                Severity: {incident.severity}
                <br />
                AI Confidence: {incident.confidence}%
              </Popup>
            </Marker>
          ))}

        {/* RESCUE UNITS */}
        {layers.rescue &&
          rescueUnits.map((unit) => (
            <Marker key={unit.id} position={unit.position} icon={rescueIcon}>
              <Popup>
                <b>{unit.name}</b>
                <br />
                Status: {unit.status}
                <br />
                Team: {unit.team}
              </Popup>
            </Marker>
          ))}

        {/* SHELTERS */}
        {layers.shelters &&
          shelters.map((shelter) => (
            <Marker key={shelter.id} position={shelter.position} icon={shelterIcon}>
              <Popup>
                <b>{shelter.name}</b>
                <br />
                Capacity: {shelter.capacity}
                <br />
                Assigned: {shelter.occupied}
              </Popup>
            </Marker>
          ))}

        {/* STORED ROUTES */}
        {layers.routes &&
          storedRoutes.map((route) => {
            if (!route.coordinates?.length) return null;
            const meta = getCertaintyMeta(route.certainty, route.confidence);
            return (
              <Polyline
                key={route.id}
                positions={route.coordinates}
                pathOptions={{
                  color: "#1E5C45",
                  weight: 5,
                  opacity: meta.lineOpacity,
                  dashArray: meta.dashArray,
                }}
              />
            );
          })}

        {/* ACTIVE PLANNED ROUTE */}
        {layers.routes && routeInfo?.coordinates?.length > 0 && (
          <Polyline
            positions={routeInfo.coordinates}
            pathOptions={{
              color: "#a855f7",
              weight: 6,
              opacity: routeCertaintyMeta?.lineOpacity ?? 0.95,
              dashArray: routeCertaintyMeta?.dashArray,
            }}
          />
        )}
      </MapContainer>

      {/* BOTTOM RIGHT STATUS */}
      <Glass className="absolute bottom-5 right-5 z-[1000] w-[250px] rounded-xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Crosshair size={16} className="text-cyan-400" />
            <span className="text-xs font-semibold">Operational Status</span>
          </div>
          <span className="text-[9px] text-emerald-400">LIVE</span>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-slate-500">Active Incidents</span>
            <span className="text-red-400">{incidents.length}</span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-slate-500">Rescue Units</span>
            <span className="text-cyan-400">{rescueUnits.length}</span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-slate-500">Shelters</span>
            <span className="text-emerald-400">{shelters.length}</span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-slate-500">Damage Footprints</span>
            <span className="text-orange-400">
              {damageGeoJson?.features?.length || 0}
            </span>
          </div>
        </div>
      </Glass>
    </div>
  );
}
