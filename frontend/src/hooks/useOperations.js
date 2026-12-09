import { useCallback, useEffect, useState } from "react";
import { getIncidents } from "../api/incidents";
import { getResources } from "../api/resources";
import { getRoutes } from "../api/routes";
import { getDamageAnalyses } from "../api/damageAnalysis";

export default function useOperations() {
  const [data, setData] = useState({ incidents: [], resources: [], routes: [], analyses: [] });
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState([]);
  const [updated, setUpdated] = useState(null);
  const refresh = useCallback(async () => {
    setLoading(true);
    const keys = ["incidents", "resources", "routes", "analyses"];
    const results = await Promise.allSettled([getIncidents(), getResources(), getRoutes(), getDamageAnalyses()]);
    const next = {}, failures = [];
    results.forEach((result, index) => {
      const key = keys[index];
      if (result.status === "fulfilled") {
        const value = result.value;
        next[key] = Array.isArray(value) ? value : value[key] || [];
      } else { next[key] = []; failures.push(`${key}: ${result.reason.message}`); }
    });
    setData(next); setErrors(failures); setUpdated(new Date()); setLoading(false);
  }, []);
  useEffect(() => { let active = true; queueMicrotask(() => { if (active) refresh(); }); return () => { active = false; }; }, [refresh]);
  return { ...data, loading, errors, updated, refresh };
}
