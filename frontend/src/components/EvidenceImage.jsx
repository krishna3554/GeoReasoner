import { useEffect, useState } from "react";
import { authFetch, getAuthHeaders } from "../api/session";

// Fetch private uploads with the bearer header; never place credentials in image URLs.
export default function EvidenceImage({ src, alt, ...props }) {
  const apiBase = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/api\/?$/, "");
  const uploadPath = typeof src === "string" ? src.replace(/^http:\/\/localhost:5000/, "").replace(apiBase && /^https?:/.test(apiBase) ? apiBase : /^$/, "") : "";
  const privateUpload = /^\/uploads\//.test(uploadPath);
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!privateUpload) return;
    const controller = new AbortController();
    let objectUrl;
    authFetch(`${apiBase}${uploadPath}`, { headers: getAuthHeaders(false), expectJson: false, signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Evidence image unavailable"); return response.blob(); })
      .then(blob => { if (controller.signal.aborted) return; objectUrl = URL.createObjectURL(blob); setLoaded({ source: src, url: objectUrl }); })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ source: src, url: null }); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [src, privateUpload, apiBase, uploadPath]);
  if (privateUpload && (!loaded || loaded.source !== src)) return <span className="assistant-caption" role="status">Loading evidence image…</span>;
  if (privateUpload && !loaded.url) return <span className="assistant-caption">Evidence image unavailable</span>;
  return <img {...props} src={privateUpload ? loaded.url : src} alt={alt} />;
}
