const escapeXml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]);
const validCoordinate = point => Array.isArray(point) && point.length >= 2 && point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
function rings(geometry) {
  if (geometry?.type === "Polygon") return geometry.coordinates || [];
  if (geometry?.type === "MultiPolygon") return (geometry.coordinates || []).flat();
  return [];
}
function renderResponseMap(plan) {
  const incident = plan.incident || {};
  if (incident.latitude == null || incident.longitude == null) throw new Error("A resolved incident location is required to export a map.");
  const areas = [plan.area, ...(plan.damage?.features?.features || [])].filter(Boolean);
  const routes = (plan.routes || []).filter(route => route.reachable && route.coordinates?.length > 1);
  const features = [...(plan.resources?.registry || []), ...(plan.resources?.facilities || [])].slice(0, 30);
  const points = [[Number(incident.longitude), Number(incident.latitude)],
    ...areas.flatMap(feature => rings(feature.geometry).flat()),
    ...routes.flatMap(route => route.coordinates.slice(0, 10000).map(([lat, lon]) => [lon, lat])),
    ...features.filter(item => item.latitude != null && item.longitude != null).map(item => [Number(item.longitude), Number(item.latitude)])].filter(validCoordinate);
  const lat = Number(incident.latitude);
  const scaleX = Math.max(0.01, Math.cos(lat * Math.PI / 180));
  const projected = points.map(([x, y]) => [x * scaleX, -y]);
  const minX = Math.min(...projected.map(p => p[0])), maxX = Math.max(...projected.map(p => p[0]));
  const minY = Math.min(...projected.map(p => p[1])), maxY = Math.max(...projected.map(p => p[1]));
  const spanX = Math.max(maxX - minX, 0.004), spanY = Math.max(maxY - minY, 0.004);
  const scale = Math.min(1040 / spanX, 520 / spanY) * 0.88;
  const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
  const xy = ([x, y]) => [600 + (x * scaleX - centerX) * scale, 385 + (-y - centerY) * scale];
  const path = coordinates => coordinates.filter(validCoordinate).map((point, index) => `${index ? "L" : "M"}${xy(point).map(n => n.toFixed(2)).join(",")}`).join(" ");
  const grid = Array.from({ length: 9 }, (_, index) => `<path d="M${100 + index * 125},110V665 M60,${140 + index * 60}H1140" stroke="#ded8cc" stroke-width="1"/>`).join("");
  const areaSvg = areas.map((feature, index) => `<path d="${rings(feature.geometry).map(ring => path(ring) + " Z").join(" ")}" fill="${index ? "#D9541F" : "#C99A2E"}" fill-opacity="${index ? ".27" : ".13"}" stroke="${index ? "#D9541F" : "#A47D23"}" stroke-dasharray="${index ? "" : "7 5"}" fill-rule="evenodd"/>`).join("");
  const routesSvg = routes.map(route => `<path d="${path(route.coordinates.map(([y, x]) => [x, y]))}" fill="none" stroke="#1E5C45" stroke-width="4" stroke-linejoin="round"/>`).join("");
  const resourcesSvg = features.filter(item => item.latitude != null && item.longitude != null).map(item => {
    const [x, y] = xy([Number(item.longitude), Number(item.latitude)]);
    const facility = item.source === "openstreetmap_overpass" || item.osm_id;
    return `<circle cx="${x}" cy="${y}" r="6" fill="${facility ? "#64748B" : "#1E5C45"}"/><text x="${x + 9}" y="${y - 7}" font-size="12">${escapeXml(item.name?.slice(0, 45))}</text>`;
  }).join("");
  const [ix, iy] = xy([Number(incident.longitude), Number(incident.latitude)]);
  const scaleMeters = Math.min(1000, Math.max(100, Math.round(spanX * 111320 / 5 / 100) * 100));
  const scalePixels = scaleMeters / 111320 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800" role="img" aria-label="Incident response geographic map">
  <rect width="1200" height="800" fill="#F6F3ED"/><g font-family="sans-serif" fill="#1B1A18">
  <text x="42" y="43" font-size="25" font-weight="700">GeoReasoner · ${escapeXml(incident.incident_code || "Response plan")}</text>
  <text x="42" y="74" font-size="17">${escapeXml((incident.title || "Incident response map").slice(0, 95))}</text>
  <rect x="40" y="100" width="1120" height="570" rx="10" fill="#FCFBF8" stroke="#DAD4C8"/>
  <defs><clipPath id="mapClip"><rect x="42" y="102" width="1116" height="566" rx="8"/></clipPath></defs>
  <g clip-path="url(#mapClip)">${grid}${areaSvg}${routesSvg}${resourcesSvg}
  <circle cx="${ix}" cy="${iy}" r="10" fill="#D9541F" stroke="white" stroke-width="3"/>
  <text x="${ix + 14}" y="${iy + 20}" font-size="13" font-weight="700">Reported incident</text></g>
  <path d="M1100,165V125L1093,140M1100,125L1107,140" fill="none" stroke="#1B1A18" stroke-width="2"/><text x="1095" y="117" font-size="13">N</text>
  <path d="M75,630H${75 + scalePixels}" stroke="#1B1A18" stroke-width="3"/><text x="75" y="652" font-size="12">${scaleMeters} m · approximate scale</text>
  <text x="42" y="704" font-size="13">Orange: incident / assessed features · Green: registry units / road routes · Grey: facilities with unknown availability</text>
  <text x="42" y="729" font-size="13">${escapeXml(plan.area?.properties?.label || "Planning area; affected extent unverified")}</text>
  <text x="42" y="752" font-size="12">Road geometry: OpenStreetMap contributors (ODbL). Geographic schematic; imagery and live traffic are not included.</text>
  <text x="42" y="777" font-size="12">Generated ${escapeXml(plan.generated_at)} · Coordinates WGS84 · Route access and population exposure require verification.</text>
  </g></svg>`;
}
module.exports = { renderResponseMap, escapeXml };
