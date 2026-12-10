import { useCallback, useEffect, useRef, useState } from "react";
import { getIncidents } from "../api/incidents";
import { getResources, getAllAssignments } from "../api/resources";
import { getRoutes } from "../api/routes";
import { getDamageAnalyses } from "../api/damageAnalysis";

export default function useOperations() {
  const [data, setData] = useState({
    incidents: [],
    resources: [],
    routes: [],
    analyses: [],
    assignments: [],
  });
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState([]);
  const [updated, setUpdated] = useState(null);
  const [feedStatus, setFeedStatus] = useState({});
  const inFlight = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    const keys = ["incidents", "resources", "routes", "analyses", "assignments"];
    const results = await Promise.allSettled([
      getIncidents(),
      getResources(),
      getRoutes(),
      getDamageAnalyses(),
      getAllAssignments(),
    ]);
    const next = {}, failures = [], statuses = {};
    results.forEach((result, index) => {
      const key = keys[index];
      if (result.status === "fulfilled") {
        const value = result.value;
        next[key] = Array.isArray(value) ? value : value[key] || [];
        statuses[key] = { status: "current", lastSuccess: new Date(), error: null };
      } else { statuses[key] = { status: "stale", error: result.reason.message }; failures.push(`${key}: ${result.reason.message}`); }
    });
    setData((previous) => ({ ...previous, ...next }));
    setFeedStatus((previous) => Object.fromEntries(keys.map((key) => [key, { ...previous[key], ...statuses[key] }])));
    setErrors(failures);
    if (results.some((result) => result.status === "fulfilled")) setUpdated(new Date());
    setLoading(false); inFlight.current = false;
  }, []);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) refresh(); });
    const refreshVisible = () => { if (document.visibilityState === "visible") refresh(); };
    const interval = setInterval(refreshVisible, 30000);
    window.addEventListener("operations:changed", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => { active = false; clearInterval(interval); window.removeEventListener("operations:changed", refreshVisible); document.removeEventListener("visibilitychange", refreshVisible); };
  }, [refresh]);
  return { ...data, loading, errors, updated, feedStatus, refresh };
}
