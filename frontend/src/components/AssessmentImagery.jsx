import { useEffect, useState } from "react";
import { ImageOverlay, useMap } from "react-leaflet";
import { authFetch, getAuthHeaders } from "../api/session";

function imageBounds(analysis) {
  const b = analysis?.bbox;
  if (!b || ![b.min_lat, b.min_lon, b.max_lat, b.max_lon].every(v => typeof v === "number" && Number.isFinite(v))) return null;
  return b.min_lat < b.max_lat && b.min_lon < b.max_lon ? [[b.min_lat, b.min_lon], [b.max_lat, b.max_lon]] : null;
}

export default function AssessmentImagery({ analysis, date, opacity, onStatus }) {
  const source = analysis?.[date === "pre" ? "pre_image_url" : "post_image_url"];
  const bounds = imageBounds(analysis);
  const map = useMap();
  const [loaded, setLoaded] = useState(null);
  const south = bounds?.[0][0], west = bounds?.[0][1], north = bounds?.[1][0], east = bounds?.[1][1];
  useEffect(() => {
    if (!source || south == null) return;
    const controller = new AbortController();
    let objectUrl;
    const base = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/api\/?$/, "");
    const url = `${base}${source.replace(/^http:\/\/localhost:5000/, "")}`;
    onStatus("Loading assessment imagery…");
    authFetch(url, { headers: getAuthHeaders(false), expectJson: false, signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Assessment imagery unavailable"); return response.blob(); })
      .then(blob => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ source, url: objectUrl });
        map.fitBounds([[south, west], [north, east]], { padding: [24, 24], maxZoom: 18 });
        onStatus("Uploaded assessment imagery · acquisition date may differ from the basemap");
      }).catch(error => { if (!controller.signal.aborted) onStatus(error.message); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [source, south, west, north, east, map, onStatus]);
  return bounds && loaded?.source === source ? <ImageOverlay url={loaded.url} bounds={bounds} opacity={opacity} /> : null;
}
