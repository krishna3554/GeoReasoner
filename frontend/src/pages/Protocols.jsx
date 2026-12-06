import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Filter,
  Flame,
  MapPin,
  Search,
  Shield,
  ShieldCheck,
  X,
  Zap,
} from "lucide-react";
import { checkProtocol, getProtocolChecks } from "../api/protocols";

function Glass({ children, className = "" }) {
  return (
    <div
      className={`border border-cyan-400/15 bg-[#071522]/80 backdrop-blur-xl ${className}`}
    >
      {children}
    </div>
  );
}

const SAMPLE_ACTIONS = [
  {
    label: "Flood ground rescue",
    hazard_type: "flood",
    damage_class: "major-damage",
    proposed_action: "Deploy inflatable rescue boats and swift-water rescue teams before ground vehicles enter submerged streets",
  },
  {
    label: "Earthquake building entry",
    hazard_type: "earthquake",
    damage_class: "destroyed",
    proposed_action: "Send rescue crew into collapsed multi-storey structure without structural shoring or engineer clearance",
  },
  {
    label: "Fire tender dispatch",
    hazard_type: "fire",
    damage_class: "major-damage",
    proposed_action: "Dispatch fire tender with thermal imaging cameras and SCBA breathing apparatus for building fire rescue",
  },
];

function complianceStyle(status) {
  switch (status) {
    case "consistent":
      return "protocol-status-consistent";
    case "flagged":
      return "protocol-status-flagged";
    default:
      return "protocol-status-insufficient_protocol_match";
  }
}

function complianceLabel(status) {
  switch (status) {
    case "consistent":
      return "Consistent (Confirmed)";
    case "flagged":
      return "Flagged (Warning)";
    default:
      return "Insufficient Protocol Match (Unknown)";
  }
}

function categoryIcon(hazard) {
  switch ((hazard || "").toLowerCase()) {
    case "flood":
      return <Zap size={19} className="text-cyan-400" />;
    case "earthquake":
    case "structural":
      return <AlertTriangle size={19} className="text-orange-400" />;
    case "cyclone":
      return <MapPin size={19} className="text-purple-400" />;
    case "fire":
      return <Flame size={19} className="text-red-400" />;
    default:
      return <BookOpen size={19} className="text-cyan-400" />;
  }
}

export default function Protocols() {
  const [checks, setChecks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All Status");
  const [hazardFilter, setHazardFilter] = useState("All Hazards");

  const [selectedCheck, setSelectedCheck] = useState(null);

  const [hazardType, setHazardType] = useState("flood");
  const [damageClass, setDamageClass] = useState("major-damage");
  const [proposedAction, setProposedAction] = useState(
    "Deploy ground vehicle rescue team to flooded residential block"
  );
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const [latestResult, setLatestResult] = useState(null);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const data = await getProtocolChecks();
        if (active) {
          const list = data.checks || [];
          setChecks(list);
          if (list.length > 0) {
            setLatestResult(list[0]);
          }
        }
      } catch (err) {
        console.error("Failed to fetch protocol checks:", err);
        if (active) {
          setError(err.message || "Failed to load protocol checks");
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

  const handleRunCheck = async (e) => {
    if (e) e.preventDefault();
    if (!proposedAction.trim()) return;

    try {
      setChecking(true);
      setCheckError("");
      const res = await checkProtocol({
        hazard_type: hazardType,
        damage_class: damageClass,
        proposed_action: proposedAction.trim(),
      });
      const record = res.check || {
        id: `PRO-${String(checks.length + 1).padStart(3, "0")}`,
        hazard_type: hazardType,
        damage_class: damageClass,
        proposed_action: proposedAction.trim(),
        retrieved_protocols: res.retrieved_protocols || [],
        compliance: res.compliance,
        created_at: new Date().toISOString(),
      };
      setLatestResult(record);
      setChecks((prev) => [record, ...prev]);
    } catch (err) {
      console.error("Protocol compliance check failed:", err);
      setCheckError(err.message || "Protocol check failed");
    } finally {
      setChecking(false);
    }
  };

  const filteredChecks = useMemo(() => {
    return checks.filter((item) => {
      const q = search.toLowerCase();
      const matchesSearch =
        (item.proposed_action || "").toLowerCase().includes(q) ||
        (item.hazard_type || "").toLowerCase().includes(q) ||
        (item.compliance?.notes || "").toLowerCase().includes(q) ||
        (item.id || "").toLowerCase().includes(q);
      const matchesStatus =
        statusFilter === "All Status" || item.compliance?.status === statusFilter;
      const matchesHazard =
        hazardFilter === "All Hazards" || item.hazard_type === hazardFilter;
      return matchesSearch && matchesStatus && matchesHazard;
    });
  }, [checks, search, statusFilter, hazardFilter]);

  const consistentCount = checks.filter((c) => c.compliance?.status === "consistent").length;
  const flaggedCount = checks.filter((c) => c.compliance?.status === "flagged").length;
  const insufficientCount = checks.filter(
    (c) => c.compliance?.status === "insufficient_protocol_match"
  ).length;

  return (
    <div className="legacy-page min-h-screen bg-[#020b13] text-slate-100">
      <main className="legacy-page flex min-h-screen flex-col p-7">
        {/* HEADER */}
        <div className="mb-5 flex shrink-0 items-start justify-between">
          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-[0.28em] text-cyan-400">
              GEOREASONER / NDMA PROTOCOL COMPLIANCE (RAG)
            </div>
            <h1 className="text-3xl font-semibold tracking-tight">Protocols</h1>
            <p className="mt-1 text-sm text-slate-500">
              Verify proposed disaster-response actions against ingested NDMA guideline documents.
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-cyan-400/20 bg-cyan-400/5 px-4 py-2.5">
            <div className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_12px_#34d399]" />
            <span className="text-xs text-cyan-300">PROTOCOL RAG ONLINE</span>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            {error}
          </div>
        )}

        {/* SUMMARY CARDS */}
        <div className="mb-4 grid shrink-0 grid-cols-4 gap-4">
          <Glass className="rounded-xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Total Checks
              </span>
              <BookOpen size={18} className="text-cyan-400" />
            </div>
            <div className="text-3xl font-semibold">{checks.length}</div>
            <div className="mt-1 text-xs text-cyan-400">Verified against NDMA corpus</div>
          </Glass>

          <Glass className="rounded-xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Consistent
              </span>
              <ShieldCheck size={18} className="text-emerald-400" />
            </div>
            <div className="text-3xl font-semibold">{consistentCount}</div>
            <div className="mt-1 text-xs text-emerald-400">Confirmed aligned</div>
          </Glass>

          <Glass className="rounded-xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Flagged
              </span>
              <AlertTriangle size={18} className="text-orange-400" />
            </div>
            <div className="text-3xl font-semibold">{flaggedCount}</div>
            <div className="mt-1 text-xs text-orange-400">Constraint violations noted</div>
          </Glass>

          <Glass className="rounded-xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Insufficient Match
              </span>
              <FileText size={18} className="text-slate-400" />
            </div>
            <div className="text-3xl font-semibold">{insufficientCount}</div>
            <div className="mt-1 text-xs text-slate-500">Low retrieval confidence</div>
          </Glass>
        </div>

        {/* PROTOCOL COMPLIANCE CHECK FORM + LIVE CITATIONS */}
        <Glass className="mb-5 rounded-xl p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-semibold tracking-[0.2em] text-cyan-400">
                LIVE PROTOCOL VERIFICATION
              </div>
              <h2 className="mt-1 text-base font-semibold">
                Check Proposed Action Against NDMA Protocols
              </h2>
            </div>

            <div className="flex flex-wrap gap-2">
              {SAMPLE_ACTIONS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  onClick={() => {
                    setHazardType(sample.hazard_type);
                    setDamageClass(sample.damage_class);
                    setProposedAction(sample.proposed_action);
                  }}
                  className="rounded-md border border-slate-700/60 bg-[#06131f] px-2.5 py-1 text-[10px] text-slate-300 hover:border-cyan-400/40"
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleRunCheck} className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-[10px] uppercase text-slate-500">
                Hazard Type
              </label>
              <select
                value={hazardType}
                onChange={(e) => setHazardType(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs text-slate-200 outline-none"
              >
                <option value="flood">flood</option>
                <option value="earthquake">earthquake</option>
                <option value="cyclone">cyclone</option>
                <option value="fire">fire</option>
                <option value="structural">structural</option>
              </select>
            </div>

            <div className="lg:col-span-2">
              <label className="mb-1 block text-[10px] uppercase text-slate-500">
                Damage Class
              </label>
              <select
                value={damageClass}
                onChange={(e) => setDamageClass(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs text-slate-200 outline-none"
              >
                <option value="no-damage">no-damage</option>
                <option value="minor-damage">minor-damage</option>
                <option value="major-damage">major-damage</option>
                <option value="destroyed">destroyed</option>
              </select>
            </div>

            <div className="lg:col-span-6">
              <label className="mb-1 block text-[10px] uppercase text-slate-500">
                Proposed Action
              </label>
              <input
                value={proposedAction}
                onChange={(e) => setProposedAction(e.target.value)}
                placeholder="Describe proposed dispatch or rescue action..."
                className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs text-slate-200 outline-none"
                required
              />
            </div>

            <div className="flex items-end lg:col-span-2">
              <button
                type="submit"
                disabled={checking || !proposedAction.trim()}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-xs font-semibold text-[#021018] transition hover:bg-cyan-300 disabled:opacity-50"
              >
                <Shield size={14} />
                {checking ? "Checking..." : "Verify Protocol"}
              </button>
            </div>
          </form>

          {checkError && (
            <p className="mt-3 text-xs text-red-400">{checkError}</p>
          )}

          {latestResult && (
            <div className="mt-5 space-y-4 border-t border-cyan-400/10 pt-4">
              <div
                className={`rounded-xl p-4 ${complianceStyle(
                  latestResult.compliance?.status
                )}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="mono text-xs font-semibold uppercase">
                    Compliance: {complianceLabel(latestResult.compliance?.status)}
                  </span>
                  <span className="mono text-[10px]">
                    {latestResult.hazard_type} · {latestResult.damage_class}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed">
                  {latestResult.compliance?.notes}
                </p>
              </div>

              <div>
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-cyan-400">
                  Retrieved Protocol Citations ({latestResult.retrieved_protocols?.length || 0})
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {(latestResult.retrieved_protocols || []).map((cit, idx) => (
                    <div
                      key={`${cit.source}-${cit.page}-${idx}`}
                      className="rounded-lg border border-slate-700/60 bg-[#06131f] p-3"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2 text-[10px]">
                        <span className="mono font-semibold text-cyan-400">
                          {cit.source} · Page {cit.page}
                        </span>
                        <span className="mono text-slate-500">
                          Relevance: {Math.round(Number(cit.relevance_score || 0) * 100)}%
                        </span>
                      </div>
                      <p className="text-xs leading-5 text-slate-300">{cit.excerpt}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Glass>

        {/* TOOLBAR */}
        <Glass className="mb-4 shrink-0 rounded-xl p-3">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search
                size={18}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search verified actions, citations, or notes..."
                className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] pl-11 pr-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
              />
            </div>

            <div className="flex h-11 items-center gap-2 rounded-lg border border-slate-700/60 bg-[#06131f] px-3">
              <Filter size={16} className="text-slate-500" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-transparent text-sm text-slate-300 outline-none"
              >
                <option>All Status</option>
                <option value="consistent">consistent</option>
                <option value="flagged">flagged</option>
                <option value="insufficient_protocol_match">insufficient_protocol_match</option>
              </select>
            </div>

            <div className="flex h-11 items-center rounded-lg border border-slate-700/60 bg-[#06131f] px-3">
              <select
                value={hazardFilter}
                onChange={(e) => setHazardFilter(e.target.value)}
                className="bg-transparent text-sm text-slate-300 outline-none"
              >
                <option>All Hazards</option>
                <option value="flood">flood</option>
                <option value="earthquake">earthquake</option>
                <option value="cyclone">cyclone</option>
                <option value="fire">fire</option>
                <option value="structural">structural</option>
              </select>
            </div>
          </div>
        </Glass>

        {/* PROTOCOL CHECK HISTORY REGISTRY */}
        <Glass className="flex flex-1 flex-col overflow-hidden rounded-xl">
          <div className="shrink-0 border-b border-cyan-400/10 px-5 py-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-semibold">Protocol Verification History</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {filteredChecks.length} protocol checks recorded
                </p>
              </div>
              <div className="text-xs text-slate-500">Grounded in NDMA PDFs</div>
            </div>
          </div>

          <div className="divide-y divide-cyan-400/10">
            {loading ? (
              <div className="px-5 py-12 text-center text-sm text-slate-400">
                Loading protocol checks...
              </div>
            ) : (
              filteredChecks.map((item) => (
                <div
                  key={item.id}
                  className="group flex items-center gap-5 px-5 py-4 transition hover:bg-cyan-400/[0.025]"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-cyan-400/15 bg-cyan-400/5">
                    {categoryIcon(item.hazard_type)}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold">
                        {item.proposed_action}
                      </h3>
                      <span
                        className={`mono rounded-md px-2 py-0.5 text-[9px] font-semibold uppercase ${complianceStyle(
                          item.compliance?.status
                        )}`}
                      >
                        {item.compliance?.status}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-4 text-xs text-slate-500">
                      <span>{item.id}</span>
                      <span>
                        {item.hazard_type} · {item.damage_class}
                      </span>
                      <span>{item.retrieved_protocols?.length || 0} citations</span>
                      {item.created_at && (
                        <span className="flex items-center gap-1">
                          <Clock3 size={12} />
                          {new Date(item.created_at).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => setSelectedCheck(item)}
                    className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 text-xs text-cyan-300 transition hover:bg-cyan-400/10"
                  >
                    Citations
                    <ChevronDown size={14} />
                  </button>
                </div>
              ))
            )}

            {!loading && filteredChecks.length === 0 && (
              <div className="px-5 py-12 text-center">
                <BookOpen size={32} className="mx-auto mb-3 text-slate-700" />
                <p className="text-sm text-slate-400">No protocol checks recorded yet</p>
                <p className="mt-1 text-xs text-slate-600">
                  Submit a proposed action above to verify compliance against NDMA guidelines.
                </p>
              </div>
            )}
          </div>
        </Glass>
      </main>

      {/* DETAILS MODAL */}
      {selectedCheck && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
          <div className="flex h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-cyan-400/20 bg-[#071522] shadow-[0_0_70px_#22d3ee12]">
            <div className="flex shrink-0 items-start justify-between border-b border-cyan-400/10 px-6 py-5">
              <div>
                <div className="mb-1 text-[10px] font-semibold tracking-[0.25em] text-cyan-400">
                  PROTOCOL COMPLIANCE AUDIT
                </div>
                <h2 className="text-lg font-semibold">{selectedCheck.proposed_action}</h2>
                <div className="mt-1 text-xs text-slate-500">
                  {selectedCheck.id} · {selectedCheck.hazard_type} · {selectedCheck.damage_class}
                </div>
              </div>
              <button
                onClick={() => setSelectedCheck(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-slate-200"
              >
                <X size={20} />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
              <div
                className={`rounded-xl p-4 ${complianceStyle(
                  selectedCheck.compliance?.status
                )}`}
              >
                <div className="mono text-xs font-semibold uppercase">
                  {complianceLabel(selectedCheck.compliance?.status)}
                </div>
                <p className="mt-2 text-sm leading-6">{selectedCheck.compliance?.notes}</p>
              </div>

              <div>
                <div className="mb-3 text-[10px] font-semibold uppercase tracking-wide text-cyan-400">
                  Attributed Protocol Citations
                </div>
                <div className="space-y-3">
                  {(selectedCheck.retrieved_protocols || []).map((cit, idx) => (
                    <div
                      key={`${cit.source}-${cit.page}-${idx}`}
                      className="rounded-xl border border-slate-700/60 bg-[#06131f] p-4"
                    >
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="mono font-semibold text-cyan-400">
                          {cit.source} — Page {cit.page}
                        </span>
                        <span className="mono text-slate-500">
                          Relevance: {Math.round(Number(cit.relevance_score || 0) * 100)}%
                        </span>
                      </div>
                      <p className="text-sm leading-6 text-slate-300">{cit.excerpt}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-between border-t border-cyan-400/10 px-6 py-4">
              <div className="flex items-center gap-2 text-[10px] text-emerald-400">
                <CheckCircle2 size={14} />
                Grounded in ingested NDMA protocol documents
              </div>
              <button
                onClick={() => setSelectedCheck(null)}
                className="rounded-lg bg-cyan-400 px-5 py-2.5 text-xs font-semibold text-[#021018]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
