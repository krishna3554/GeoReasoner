export function coordinates(record) {
  if (!record) return null;
  const values = [record.latitude, record.longitude];
  if (values.some(v => v === null || v === undefined || v === "")) return null;
  const [lat, lon] = values.map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}
