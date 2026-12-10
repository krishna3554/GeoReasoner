import EvidenceImage from "../components/EvidenceImage";
import { useEffect, useMemo, useState } from "react";
import {
  BrainCircuit,
  Building2,
  Camera,
  ChevronDown,
  FileWarning,
  MapPin,
  Plus,
  Search,
  ShieldAlert,
  TrendingUp,
  Upload,
  X,
  Users,
} from "lucide-react";
import { getDamageAnalyses, runDamageAnalysis, estimateAnalysisPopulation } from "../api/damageAnalysis";
import { getIncidents, estimatePopulation } from "../api/incidents";
import { getModelConfidenceMeta } from "../utils/certainty";
import useEscapeKey from "../hooks/useEscapeKey";
import Glass from "../components/SurfaceCard";

const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/api\/?$/, "");

const AOI_PRESETS = [{ label: "Enter image metadata bounds (WGS84)", location: "", min_lat: "", min_lon: "", max_lat: "", max_lon: "" }];

const severityStyles = {
  SEVERE: "border-red-400/20 bg-red-500/10 text-red-400",
  HIGH: "border-orange-400/20 bg-orange-500/10 text-orange-400",
  MEDIUM: "border-yellow-400/20 bg-yellow-500/10 text-yellow-400",
  LOW: "border-cyan-400/20 bg-cyan-400/10 text-cyan-400",
};

const statusStyles = {
  "Requires Action": "text-red-400",
  "Under Assessment": "text-amber-400",
  Restricted: "text-orange-400",
  Monitoring: "text-cyan-400",
};



function resolveImageUrl(url) {
  if (!url) return null;
  if (url.startsWith("http") || url.startsWith("data:") || url.startsWith("/images/")) {
    return url;
  }
  return `${API_ORIGIN}${url}`;
}

export default function DamageAnalysis() {
  const [incidentOptions, setIncidentOptions] = useState([]);
  const [incidentId, setIncidentId] = useState("");
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => { getIncidents().then(data => setIncidentOptions(data.incidents || [])).catch(e => setError(e.message)); }, []);

  const [selectedDamage, setSelectedDamage] = useState(null);

  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("ALL");
  const [type, setType] = useState("ALL");

  const [showAnalyzeModal, setShowAnalyzeModal] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState("");
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState(AOI_PRESETS[0].location);
  const [hazardType, setHazardType] = useState("flood");
  const [minLat, setMinLat] = useState(AOI_PRESETS[0].min_lat);
  const [minLon, setMinLon] = useState(AOI_PRESETS[0].min_lon);
  const [maxLat, setMaxLat] = useState(AOI_PRESETS[0].max_lat);
  const [maxLon, setMaxLon] = useState(AOI_PRESETS[0].max_lon);
  const [preFile, setPreFile] = useState(null);
  const [postFile, setPostFile] = useState(null);
  const [preMetadata, setPreMetadata] = useState(null);
  const [postMetadata, setPostMetadata] = useState(null);
  const [affectedInput, setAffectedInput] = useState("");
  const [popBusy, setPopBusy] = useState(false);
  const [popPreview, setPopPreview] = useState(null);

  useEscapeKey(Boolean(selectedDamage), () => setSelectedDamage(null));
  useEscapeKey(showAnalyzeModal, () => setShowAnalyzeModal(false));

  const handleEstimateModalPopulation = async () => {
    const hasBounds = minLat !== "" && minLon !== "" && maxLat !== "" && maxLon !== "";
    if (!hasBounds && !incidentId) {
      setAnalyzeError("Enter AOI bounding box or select a located incident first.");
      return;
    }
    setPopBusy(true);
    setAnalyzeError("");
    try {
      const est = await estimatePopulation(
        hasBounds
          ? { bbox: [Number(minLon), Number(minLat), Number(maxLon), Number(maxLat)] }
          : { incident_id: incidentId, radius_m: 500 }
      );
      setPopPreview(est);
    } catch (err) {
      setAnalyzeError(err.message || "WorldPop estimation failed");
    } finally {
      setPopBusy(false);
    }
  };

  const handleEstimateExistingPopulation = async (analysisObj) => {
    if (!analysisObj?.dbId) return;
    setPopBusy(true);
    setError("");
    try {
      const res = await estimateAnalysisPopulation(analysisObj.dbId);
      if (res.analysis) {
        setRecords((prev) => prev.map((r) => (r.dbId === res.analysis.dbId ? res.analysis : r)));
        setSelectedDamage(res.analysis);
      }
    } catch (err) {
      setError(err.message || "Failed to estimate population for analysis");
    } finally {
      setPopBusy(false);
    }
  };

  const loadAnalyses = async () => {
    try {
      setLoading(true);
      setError("");
      const data = await getDamageAnalyses();
      setRecords(data.analyses || []);
    } catch (err) {
      console.error("Failed to fetch damage analyses:", err);
      setError(err.message || "Failed to load damage analyses");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const data = await getDamageAnalyses();
        if (active) {
          setRecords(data.analyses || []);
        }
      } catch (err) {
        console.error("Failed to fetch damage analyses:", err);
        if (active) {
          setError(err.message || "Failed to load damage analyses");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  const importBounds = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const metadata = JSON.parse(await file.text());
      const raw = metadata.bbox || metadata.bounds || metadata;
      const b = Array.isArray(raw) ? { min_lon: raw[0], min_lat: raw[1], max_lon: raw[2], max_lat: raw[3] } : raw;
      if (![b.min_lon, b.min_lat, b.max_lon, b.max_lat].every(v => typeof v === "number" && Number.isFinite(v)) || b.min_lon >= b.max_lon || b.min_lat >= b.max_lat || Math.abs(b.min_lon) > 180 || Math.abs(b.max_lon) > 180 || Math.abs(b.min_lat) > 90 || Math.abs(b.max_lat) > 90) throw new Error("Metadata must contain the full image bbox [west, south, east, north] in WGS84. Building annotation extents are not image bounds.");
      setMinLat(String(b.min_lat)); setMinLon(String(b.min_lon)); setMaxLat(String(b.max_lat)); setMaxLon(String(b.max_lon)); setAnalyzeError("");
    } catch (error) { setAnalyzeError(error.message); }
  };
  const applyPreset = (preset) => {
    setLocation(preset.location);
    setMinLat(preset.min_lat);
    setMinLon(preset.min_lon);
    setMaxLat(preset.max_lat);
    setMaxLon(preset.max_lon);
  };

  const handleRunAnalysis = async (e) => {
    e.preventDefault();
    if (!preFile || !postFile) {
      setAnalyzeError("Please select both pre-disaster and post-disaster images.");
      return;
    }

    try {
      setAnalyzing(true);
      setAnalyzeError("");
      const formData = new FormData();
      formData.append("pre_image", preFile);
      formData.append("post_image", postFile);
      if (preMetadata) formData.append("pre_metadata", preMetadata);
      if (postMetadata) formData.append("post_metadata", postMetadata);
      formData.append("title", title || "AOI Bi-Temporal Assessment");
      formData.append("location", location || "Uploaded image area");
      formData.append("hazard_type", hazardType);
      if (incidentId) formData.append("incident_id", incidentId);
      for (const [key, value] of Object.entries({ min_lat: minLat, min_lon: minLon, max_lat: maxLat, max_lon: maxLon })) {
        if (value !== "") formData.append(key, value);
      }
      if (affectedInput !== "") formData.append("affected_people", affectedInput);

      const res = await runDamageAnalysis(formData);
      if (res.analysis) {
        setRecords((prev) => [res.analysis, ...prev]);
        setSelectedDamage(res.analysis);
      } else {
        await loadAnalyses();
      }

      setShowAnalyzeModal(false);
      setPreFile(null);
      setPostFile(null);
      setPreMetadata(null); setPostMetadata(null);
      setAffectedInput("");
      setPopPreview(null);
    } catch (err) {
      console.error("Run damage analysis error:", err);
      setAnalyzeError(err.message || "Damage analysis failed");
    } finally {
      setAnalyzing(false);
    }
  };

  const filteredRecords = useMemo(() => {
    return records.filter((item) => {
      const matchesSearch =
        (item.title || "").toLowerCase().includes(search.toLowerCase()) ||
        (item.location || "").toLowerCase().includes(search.toLowerCase()) ||
        (item.id || "").toLowerCase().includes(search.toLowerCase());

      const matchesSeverity = severity === "ALL" || item.severity === severity;
      const matchesType = type === "ALL" || item.type === type;

      return matchesSearch && matchesSeverity && matchesType;
    });
  }, [records, search, severity, type]);

  const totalBuildings = records.reduce((sum, item) => sum + Number(item.buildings || 0), 0);
  const totalAffected = records.reduce((sum, item) => sum + Number(item.affected || 0), 0);
  const severeCount = records.filter(
    (item) => item.severity === "SEVERE" || item.severity === "HIGH"
  ).length;
  const averageConfidence = records.length
    ? Math.round(
        records.reduce((sum, item) => sum + Number(item.confidence || 0), 0) / records.length
      )
    : 0;

  return (
    <div className="legacy-page min-h-screen bg-[#020b13] text-white">
      {/* BACKGROUND */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute left-1/3 top-0 h-96 w-96 rounded-full bg-cyan-500/5 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-96 w-96 rounded-full bg-blue-500/5 blur-3xl" />
      </div>

      <main className="relative p-6 lg:p-8">
        {/* HEADER */}
        <div className="mb-7 flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <p className="text-[10px] tracking-[0.25em] text-cyan-400">
              GEOREASONER / DAMAGE INTELLIGENCE
            </p>
            <h1 className="mt-2 text-2xl font-semibold">Damage Analysis</h1>
            <p className="mt-1 text-sm text-slate-500">
              Bi-temporal ResNet-18 assessment of disaster damage and affected building footprints.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => setShowAnalyzeModal(true)}
              className="flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-[#021018] transition hover:bg-cyan-300"
            >
              <Plus size={15} />
              Run Damage Analysis
            </button>

            <div className="flex items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-2">
              <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
              <span className="text-[10px] text-cyan-400">
                PRE / POST IMAGE ASSESSMENT
              </span>
            </div>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            {error}
          </div>
        )}

        {/* SUMMARY */}
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Glass className="rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-[9px] text-slate-500">ASSESSED FEATURES ANALYZED</p>
              <Building2 size={16} className="text-cyan-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold">{totalBuildings}</p>
            <p className="mt-1 text-[9px] text-slate-500">Across affected zones</p>
          </Glass>

          <Glass className="rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-[9px] text-slate-500">HIGH IMPACT AREAS</p>
              <ShieldAlert size={16} className="text-red-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold">{severeCount}</p>
            <p className="mt-1 text-[9px] text-red-400">Requires immediate review</p>
          </Glass>

          <Glass className="rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-[9px] text-slate-500">PEOPLE AFFECTED</p>
              <TrendingUp size={16} className="text-orange-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold">{records.some(r => r.affected != null) ? totalAffected.toLocaleString() : "Unknown"}</p>
            <p className="mt-1 text-[9px] text-orange-400">Assessment estimates may overlap</p>
          </Glass>

          <Glass className="rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-[9px] text-slate-500">MODEL CONFIDENCE</p>
              <BrainCircuit size={16} className="text-cyan-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-cyan-400">{records.length ? `${averageConfidence}%` : "N/A"}</p>
            <p className="mt-1 text-[9px] text-slate-500">Average detection confidence</p>
          </Glass>
        </div>

        {/* FILTERS */}
        <Glass className="mb-4 rounded-xl p-3">
          <div className="flex flex-col gap-3 lg:flex-row">
            <div className="relative flex-1">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search damage records or locations..."
                className="w-full rounded-lg border border-white/10 bg-black/20 py-2.5 pl-9 pr-3 text-xs text-white outline-none placeholder:text-slate-600 focus:border-cyan-400/30"
              />
            </div>

            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#071522] px-3 py-2.5 text-xs text-slate-300 outline-none"
            >
              <option value="ALL">All Severity</option>
              <option value="SEVERE">Severe</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#071522] px-3 py-2.5 text-xs text-slate-300 outline-none"
            >
              <option value="ALL">All Damage Types</option>
              <option value="Flood Damage">Flood Damage</option>
              <option value="Fire Damage">Fire Damage</option>
              <option value="Structural Damage">Structural Damage</option>
              <option value="Facility Damage">Facility Damage</option>
            </select>
          </div>
        </Glass>

        {/* DAMAGE GRID */}
        {loading ? (
          <Glass className="mt-4 rounded-xl p-12 text-center">
            <p className="text-sm text-slate-400">Loading damage analyses...</p>
          </Glass>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredRecords.map((item) => {
              const certMeta = getModelConfidenceMeta(item.certainty, item.confidence);
              const imgSrc = resolveImageUrl(item.image);

              return (
                <Glass
                  key={item.id}
                  className={`overflow-hidden rounded-xl transition hover:border-cyan-400/30 ${certMeta.cardClass}`}
                >
                  {/* IMAGE */}
                  <div className="relative h-44 overflow-hidden bg-slate-900">
                    {imgSrc ? (
                      <EvidenceImage
                        src={imgSrc}
                        alt={item.title}
                        className="h-full w-full object-cover transition duration-500 hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-slate-500">
                        Bi-temporal AOI Analysis
                      </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-[#071522] via-transparent to-transparent" />

                    <div className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                      <span
                        className={`rounded-md border px-2 py-1 text-[9px] font-semibold ${
                          severityStyles[item.severity] || severityStyles.LOW
                        }`}
                      >
                        {item.severity}
                      </span>

                      <span className={certMeta.badgeClass}>
                        {certMeta.label}
                      </span>
                    </div>

                    <div className="absolute bottom-3 left-3 right-3">
                      <p className="text-[9px] text-slate-400">{item.id}</p>
                      <h2 className="mt-1 text-sm font-semibold">{item.title}</h2>
                    </div>
                  </div>

                  {/* CARD CONTENT */}
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2 text-[9px] text-slate-500">
                      <div className="flex items-center gap-1.5">
                        <MapPin size={12} className="text-cyan-400" />
                        {item.location}
                      </div>
                      <span className="mono uppercase">
                        {item.dominant_damage_class}
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2">
                      <div className="rounded-lg border border-white/10 bg-white/[0.02] p-2">
                        <p className="text-[8px] text-slate-500">ASSESSED FEATURES</p>
                        <p className="mt-1 text-sm font-semibold">{item.summary?.geometry_source === "image_pair" ? "Not localized" : item.buildings}</p>
                      </div>

                      <div className="rounded-lg border border-white/10 bg-white/[0.02] p-2">
                        <p className="text-[8px] text-slate-500">AFFECTED</p>
                        <p className="mt-1 text-sm font-semibold">
                          {item.affected == null ? "Unknown" : Number(item.affected).toLocaleString()}
                        </p>
                      </div>

                      <div className="rounded-lg border border-white/10 bg-white/[0.02] p-2">
                        <p className="text-[8px] text-slate-500">AI</p>
                        <p className="mt-1 text-sm font-semibold text-cyan-400">
                          {item.confidence}%
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between">
                      <div>
                        <p className="text-[8px] text-slate-500">STATUS</p>
                        <p
                          className={`mt-1 text-[9px] font-medium ${
                            statusStyles[item.status] || "text-cyan-400"
                          }`}
                        >
                          ● {item.status}
                        </p>
                      </div>

                      <button
                        onClick={() => setSelectedDamage(item)}
                        className="flex items-center gap-1.5 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-2 text-[9px] text-cyan-400 transition hover:bg-cyan-400/10"
                      >
                        View Analysis
                        <ChevronDown size={12} />
                      </button>
                    </div>
                  </div>
                </Glass>
              );
            })}
          </div>
        )}

        {!loading && filteredRecords.length === 0 && (
          <Glass className="mt-4 rounded-xl p-12 text-center">
            <FileWarning size={28} className="mx-auto text-slate-600" />
            <p className="mt-3 text-sm text-slate-400">No damage analyses recorded yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Upload a pre/post image pair. Use RGB GeoTIFFs or full-image bounds to map assessments.
            </p>
            <button
              onClick={() => setShowAnalyzeModal(true)}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-[#021018] hover:bg-cyan-300"
            >
              <Plus size={14} />
              Run First Analysis
            </button>
          </Glass>
        )}
      </main>

      {/* ================================================= */}
      {/* DAMAGE DETAILS MODAL */}
      {/* ================================================= */}

      {selectedDamage && (() => {
        const certMeta = getModelConfidenceMeta(selectedDamage.certainty, selectedDamage.confidence);
        const postSrc = resolveImageUrl(selectedDamage.post_image_url || selectedDamage.image);
        const preSrc = resolveImageUrl(selectedDamage.pre_image_url);
        const counts = selectedDamage.summary?.counts_by_damage_class || {};
        const rescuePlan = selectedDamage.rescue_plan;

        return (
          <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div
              role="dialog"
              aria-modal="true"
              aria-label={selectedDamage.title}
              tabIndex={-1}
              className={`flex h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-cyan-400/20 bg-[#071522] shadow-[0_0_60px_#22d3ee18] ${certMeta.cardClass}`}
            >
              {/* HEADER */}
              <div className="flex shrink-0 items-center justify-between border-b border-white/10 p-5">
                <div>
                  <p className="text-[9px] tracking-[0.2em] text-cyan-400">
                    AI DAMAGE ASSESSMENT · {selectedDamage.summary?.geometry_source || "geojson"}
                  </p>
                  <div className="mt-1 flex items-center gap-3">
                    <h2 className="text-lg font-semibold">{selectedDamage.title}</h2>
                    <span className={certMeta.badgeClass}>{certMeta.label}</span>
                  </div>
                  <p className="mt-1 font-mono text-[9px] text-slate-500">{selectedDamage.id}</p>
                </div>

                <button
                  onClick={() => setSelectedDamage(null)}
                  className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>

              {/* SCROLLABLE CONTENT */}
              <div className="min-h-0 flex-1 overflow-y-auto p-5 scrollbar-thin scrollbar-thumb-cyan-400/30 scrollbar-track-transparent">
                <div className="space-y-5">
                  {selectedDamage.summary?.warning && <p role="status" className="operation-caveat">{selectedDamage.summary.warning}</p>}
                  {selectedDamage.summary?.georeferencing_source === "geotiff" && <p className="operation-caveat">Location read from GeoTIFF metadata · Both dates aligned to WGS84.</p>}
                  {selectedDamage.summary?.georeferencing_source === "xbd_label_control_points" && <p className="operation-caveat">Location recovered from matching xBD geographic control points · Both dates aligned to WGS84.</p>}
                  {/* PRE / POST IMAGES */}
                  {(postSrc || preSrc) && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {preSrc && (
                        <div className="relative overflow-hidden rounded-xl border border-white/10">
                          <EvidenceImage
                            src={preSrc}
                            alt="Pre-disaster"
                            className="h-52 w-full object-cover"
                          />
                          <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-white/10 bg-black/70 px-3 py-1.5 backdrop-blur-xl">
                            <Camera size={12} className="text-cyan-400" />
                            <span className="text-[9px] text-slate-300">Pre-Disaster</span>
                          </div>
                        </div>
                      )}
                      {postSrc && (
                        <div className="relative overflow-hidden rounded-xl border border-white/10">
                          <EvidenceImage
                            src={postSrc}
                            alt="Post-disaster"
                            className="h-52 w-full object-cover"
                          />
                          <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-white/10 bg-black/70 px-3 py-1.5 backdrop-blur-xl">
                            <Camera size={12} className="text-cyan-400" />
                            <span className="text-[9px] text-slate-300">Post-Disaster</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* BASIC INFO */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-white/10 p-3">
                      <p className="text-[8px] text-slate-500">DAMAGE TYPE</p>
                      <p className="mt-1 text-xs font-semibold">{selectedDamage.type}</p>
                    </div>

                    <div className="rounded-lg border border-white/10 p-3">
                      <p className="text-[8px] text-slate-500">DOMINANT CLASS</p>
                      <p
                        className={`mt-1 text-xs font-semibold ${
                          selectedDamage.severity === "SEVERE" || selectedDamage.severity === "HIGH"
                            ? "text-red-400"
                            : "text-cyan-400"
                        }`}
                      >
                        {selectedDamage.dominant_damage_class}
                      </p>
                    </div>

                    <div className="rounded-lg border border-white/10 p-3">
                      <p className="text-[8px] text-slate-500">AI CONFIDENCE</p>
                      <p className="mt-1 text-xs font-semibold text-cyan-400">
                        {selectedDamage.confidence}% ({certMeta.label})
                      </p>
                    </div>

                    <div className="rounded-lg border border-white/10 p-3">
                      <p className="text-[8px] text-slate-500">MODEL SEVERITY</p>
                      <p className="mt-1 text-xs font-semibold">{selectedDamage.structural}</p>
                    </div>
                  </div>

                  {/* PER-CLASS BREAKDOWN */}
                  {selectedDamage.summary?.geometry_source !== "image_pair" && <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
                    <p className="mb-3 text-[9px] tracking-wider text-cyan-400">
                      FOOTPRINT / CELL CLASSIFICATION BREAKDOWN
                    </p>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {["no-damage", "minor-damage", "major-damage", "destroyed"].map((cls) => (
                        <div key={cls} className="rounded-lg border border-white/10 p-2">
                          <p className="mono text-[9px] text-slate-500">{cls}</p>
                          <p className="mt-1 text-base font-semibold">{counts[cls] || 0}</p>
                        </div>
                      ))}
                    </div>
                  </div>}

                  {/* DESCRIPTION */}
                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
                    <p className="text-[9px] tracking-wider text-cyan-400">ASSESSMENT SUMMARY</p>
                    <p className="mt-2 text-xs leading-relaxed text-slate-300">
                      {selectedDamage.description}
                    </p>
                  </div>

                  {selectedDamage.summary?.reference_annotations && <section className="operation-panel">
                    <h3>Historical benchmark comparison</h3>
                    <p className="operation-caveat">Model output is not field confirmation. These columns use different geometries: model OSM footprints / grid cells versus original xBD building annotations. This is not a matched-building accuracy score.</p>
                    <table style={{ width: '100%', fontSize: 12, textAlign: 'left', borderCollapse: 'collapse' }}>
                      <thead><tr><th>Damage class</th><th>Model features</th><th>xBD human labels</th></tr></thead>
                      <tbody>{['no-damage', 'minor-damage', 'major-damage', 'destroyed'].map(damageClass => <tr key={damageClass}>
                        <td style={{ padding: '7px 0' }}>{damageClass}</td><td>{counts[damageClass] ?? 0}</td>
                        <td>{selectedDamage.summary.reference_annotations.counts_by_damage_class[damageClass] ?? 0}</td>
                      </tr>)}</tbody>
                    </table>
                    <a href={selectedDamage.summary.reference_annotations.source_url} target="_blank" rel="noreferrer" className="text-xs text-cyan-500">Original xBD annotation source ↗</a>
                    <p className="mt-2 text-xs">{selectedDamage.summary.historical_caveat}</p>
                  </section>}

                  {/* DAMAGE STATISTICS */}
                  <div>
                    <p className="mb-3 text-[9px] tracking-wider text-cyan-400">
                      DAMAGE STATISTICS
                    </p>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div className="rounded-xl border border-red-400/15 bg-red-500/5 p-4">
                        <Building2 size={17} className="text-red-400" />
                        <p className="mt-3 text-[9px] text-slate-500">FOOTPRINTS / CELLS</p>
                        <p className="mt-1 text-xl font-semibold">{selectedDamage.summary?.geometry_source === "image_pair" ? "Not localized" : selectedDamage.buildings}</p>
                      </div>

                      <div className="rounded-xl border border-orange-400/15 bg-orange-500/5 p-4">
                        <UsersIcon />
                        <p className="mt-3 text-[9px] text-slate-500">
                          {selectedDamage.affected_source === "worldpop_2026"
                            ? "EST. POPULATION IN AOI (WORLDPOP)"
                            : "PEOPLE AFFECTED"}
                        </p>
                        <p className="mt-1 text-xl font-semibold">
                          {selectedDamage.affected == null ? "Unknown" : Number(selectedDamage.affected).toLocaleString()}
                        </p>
                        {selectedDamage.population_estimate && (
                          <p className="mt-1 text-[10px] text-slate-500">
                            {selectedDamage.population_estimate.area_km2} km² ·{" "}
                            {Math.round(selectedDamage.population_estimate.population_density_per_km2 || 0).toLocaleString()}/km² · 100 m residential baseline
                          </p>
                        )}
                        <button
                          type="button"
                          disabled={popBusy}
                          onClick={() => handleEstimateExistingPopulation(selectedDamage)}
                          className="mt-2 rounded border border-cyan-400/25 bg-cyan-400/10 px-2 py-1 text-[10px] font-medium text-cyan-300 hover:bg-cyan-400/20 disabled:opacity-50"
                        >
                          {popBusy ? "Estimating…" : "Refresh WorldPop baseline"}
                        </button>
                      </div>

                      <div className="rounded-xl border border-cyan-400/15 bg-cyan-400/5 p-4">
                        <BrainCircuit size={17} className="text-cyan-400" />
                        <p className="mt-3 text-[9px] text-slate-500">AI CONFIDENCE</p>
                        <p className="mt-1 text-xl font-semibold text-cyan-400">
                          {selectedDamage.confidence}%
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* DETERMINISTIC RESCUE PLAN */}
                  {rescuePlan && (
                    <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-4">
                      <div className="flex items-center justify-between">
                        <p className="text-[9px] tracking-wider text-cyan-400">
                          RULE-BASED RESCUE PLAN ({rescuePlan.rule_id})
                        </p>
                        <span className={getModelConfidenceMeta(rescuePlan.certainty, rescuePlan.confidence).badgeClass}>
                          Project recommendation
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-300">
                        Priority: <strong className="uppercase">{rescuePlan.priority}</strong> · Project planning target:{" "}
                        <strong>{rescuePlan.response_window_minutes} min</strong>
                      </p>
                      <p className="mt-2 text-xs text-slate-300">
                        Units: {rescuePlan.recommended_units?.join(", ")}
                      </p>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-400">
                        {(rescuePlan.actions || []).map((act) => (
                          <li key={act}>{act}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* AI INSIGHTS */}
                  <div className="rounded-xl border border-cyan-400/15 bg-cyan-400/[0.03] p-4">
                    <div className="flex items-center gap-2">
                      <BrainCircuit size={16} className="text-cyan-400" />
                      <p className="text-[9px] tracking-wider text-cyan-400">
                        AI DETECTED INDICATORS
                      </p>
                    </div>
                    <div className="mt-3 space-y-2">
                      {(selectedDamage.insights || []).map((insight) => (
                        <p key={insight} className="flex gap-2 text-[10px] text-slate-300">
                          <ShieldAlert size={13} className="shrink-0 text-red-400" />
                          {insight}
                        </p>
                      ))}
                    </div>
                  </div>

                  {/* LOCATION */}
                  <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.02] p-3">
                    <MapPin size={15} className="text-cyan-400" />
                    <div>
                      <p className="text-[8px] text-slate-500">AFFECTED LOCATION</p>
                      <p className="mt-1 text-xs">{selectedDamage.location}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* FOOTER */}
              <div className="flex shrink-0 items-center justify-between border-t border-white/10 p-5">
                <p className="text-[8px] text-amber-400">
                  ⚠ AI assessment requires human verification
                </p>
                <button
                  onClick={() => setSelectedDamage(null)}
                  className="rounded-lg bg-cyan-400 px-4 py-2 text-[10px] font-semibold text-black hover:bg-cyan-300"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================= */}
      {/* RUN DAMAGE ANALYSIS MODAL */}
      {/* ================================================= */}

      {showAnalyzeModal && (
        <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Run AOI Damage Analysis"
            tabIndex={-1}
            onSubmit={handleRunAnalysis}
            className="w-full max-w-xl rounded-2xl border border-cyan-400/20 bg-[#071522] p-6"
          >
            <div className="mb-5 flex items-start justify-between">
              <div>
                <p className="text-[10px] tracking-[0.2em] text-cyan-400">
                  STAGE 1 · BI-TEMPORAL RESNET-18
                </p>
                <h2 className="mt-1 text-lg font-semibold">Run AOI Damage Analysis</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAnalyzeModal(false)}
                className="text-slate-500 hover:text-white"
                aria-label="Close assessment form"
              >
                <X size={18} />
              </button>
            </div>

            {analyzeError && (
              <div className="mb-4 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-400">
                {analyzeError}
              </div>
            )}

            <div className="space-y-4 max-h-[65vh] overflow-y-auto">
              <label className="block">Linked incident<select className="w-full p-2" value={incidentId} onChange={e => setIncidentId(e.target.value)}><option value="">Unlinked assessment</option>{incidentOptions.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
              <label className="block">Import image bounds JSON<input type="file" accept=".json,application/json" onChange={importBounds} /></label>
              <details><summary>Have matching xBD label JSON files?</summary><p className="text-xs">Optional: geographic and pixel control points recover each image's full transform. Select the original matching label for each date and leave manual bounds blank.</p><label className="block">Pre-image xBD metadata<input type="file" accept=".json,application/json" onChange={e => setPreMetadata(e.target.files?.[0] || null)} /></label><label className="block">Post-image xBD metadata<input type="file" accept=".json,application/json" onChange={e => setPostMetadata(e.target.files?.[0] || null)} /></label></details>
              <p className="text-xs">Upload both dates for the same area. RGB GeoTIFFs use their embedded coordinates and align automatically. For PNG/JPEG pairs, enter full-image WGS84 bounds for mapping, or leave them blank for image-only assessment.</p>
              <div className="flex flex-wrap gap-2">
                {AOI_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] text-slate-300 hover:border-cyan-400/40"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="assessment-title" className="mb-1 block text-[10px] text-slate-500">TITLE</label>
                  <input
                    id="assessment-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="assessment-location" className="mb-1 block text-[10px] text-slate-500">LOCATION</label>
                  <input
                    id="assessment-location"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs"
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="assessment-hazardType" className="mb-1 block text-[10px] text-slate-500">HAZARD TYPE</label>
                <select
                  id="assessment-hazardType"
                    value={hazardType}
                  onChange={(e) => setHazardType(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#071522] px-3 py-2 text-xs"
                >
                  <option value="flood">Flood</option>
                  <option value="fire">Fire</option>
                  <option value="structural">Structural</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label htmlFor="assessment-minLat" className="mb-1 block text-[9px] text-slate-500">MIN LAT</label>
                  <input
                    id="assessment-minLat"
                    value={minLat}
                    onChange={(e) => setMinLat(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 text-xs"
                    inputMode="decimal"
                  />
                </div>
                <div>
                  <label htmlFor="assessment-minLon" className="mb-1 block text-[9px] text-slate-500">MIN LON</label>
                  <input
                    id="assessment-minLon"
                    value={minLon}
                    onChange={(e) => setMinLon(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 text-xs"
                    inputMode="decimal"
                  />
                </div>
                <div>
                  <label htmlFor="assessment-maxLat" className="mb-1 block text-[9px] text-slate-500">MAX LAT</label>
                  <input
                    id="assessment-maxLat"
                    value={maxLat}
                    onChange={(e) => setMaxLat(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 text-xs"
                    inputMode="decimal"
                  />
                </div>
                <div>
                  <label htmlFor="assessment-maxLon" className="mb-1 block text-[9px] text-slate-500">MAX LON</label>
                  <input
                    id="assessment-maxLon"
                    value={maxLon}
                    onChange={(e) => setMaxLon(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 text-xs"
                    inputMode="decimal"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[10px] text-slate-400">
                    REPORTED PEOPLE AFFECTED (optional)
                  </label>
                  <button
                    type="button"
                    disabled={popBusy}
                    onClick={handleEstimateModalPopulation}
                    className="rounded border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-1 text-[10px] font-medium text-cyan-300 hover:bg-cyan-400/20 disabled:opacity-50"
                  >
                    {popBusy ? "Querying WorldPop…" : "Preview WorldPop baseline"}
                  </button>
                </div>
                <input
                  type="number"
                  min="0"
                  value={affectedInput}
                  onChange={(e) => setAffectedInput(e.target.value)}
                  placeholder="Leave blank to auto-estimate AOI population via WorldPop 100m"
                  className="mt-2 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs"
                />
                {popPreview && (
                  <p className="mt-1.5 text-[10px] text-slate-400">
                    WorldPop baseline: ~{popPreview.estimated_population.toLocaleString()} residents ({popPreview.area_km2} km² · {Math.round(popPreview.population_density_per_km2 || 0).toLocaleString()}/km²).
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/20 p-4 text-center hover:border-cyan-400/40">
                  <Upload size={18} className="mb-1 text-cyan-400" />
                  <span className="text-xs font-medium">Pre-Disaster Image</span>
                  <span className="mt-1 text-[10px] text-slate-500">
                    {preFile ? preFile.name : "Select RGB GeoTIFF / PNG / JPG"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => setPreFile(e.target.files?.[0] || null)}
                  />
                </label>

                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/20 p-4 text-center hover:border-cyan-400/40">
                  <Upload size={18} className="mb-1 text-cyan-400" />
                  <span className="text-xs font-medium">Post-Disaster Image</span>
                  <span className="mt-1 text-[10px] text-slate-500">
                    {postFile ? postFile.name : "Select RGB GeoTIFF / PNG / JPG"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => setPostFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAnalyzeModal(false)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-400"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={analyzing}
                className="rounded-lg bg-cyan-400 px-5 py-2 text-xs font-semibold text-[#021018] hover:bg-cyan-300 disabled:opacity-50"
              >
                {analyzing ? "Analyzing Footprints..." : "Analyze AOI"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function UsersIcon() {
  return <Users size={17} className="text-orange-400" />;
}
