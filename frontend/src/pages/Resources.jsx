import { useMemo, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Filter,
  Globe,
  MapPin,
  Navigation,
  Package,
  Plus,
  Search,
  Shield,
  Trash2,
  Truck,
  Users,
  X,
} from "lucide-react";

import {
  getResources,
  updateResource,
  deleteResource,
  createResource as createResourceAPI,
  getResourceAssignments,
  createResourceAssignment,
  updateResourceAssignment,
  getAllAssignments,
  getDocumentedDeployments,
  autoAllocateResources,
  matchNearestResources,
  fetchLiveOsmResources,
  importOsmResources,
} from "../api/resources";

import { getIncidents } from "../api/incidents";
import { getCertaintyMeta } from "../utils/certainty";
import { coordinates } from "../utils/coordinates";
import OperationalMap from "../components/OperationalMap";
import useEscapeKey from "../hooks/useEscapeKey";
import Glass from "../components/SurfaceCard";
import ResourceCapabilityFields from "../components/ResourceCapabilityFields";
import { DocumentedDeployments } from "../components/IncidentSources";





/* =========================
   HELPERS
========================= */

function statusStyle(status) {
  switch (status) {
    case "Available":
      return "border-emerald-400/20 bg-emerald-400/10 text-emerald-400";

    case "Deployed":
      return "border-red-400/20 bg-red-400/10 text-red-400";

    case "En Route":
      return "border-cyan-400/20 bg-cyan-400/10 text-cyan-400";

    case "Limited":
      return "border-orange-400/20 bg-orange-400/10 text-orange-400";

    case "Active":
      return "border-cyan-400/20 bg-cyan-400/10 text-cyan-400";

    default:
      return "border-slate-700 bg-slate-800 text-slate-400";
  }
}

function categoryIcon(category) {
  if (category === "Rescue Teams") {
    return <Users size={20} className="text-cyan-400" />;
  }

  if (category === "Vehicles") {
    return <Truck size={20} className="text-orange-400" />;
  }

  if (category === "Supplies") {
    return <Package size={20} className="text-purple-400" />;
  }

  return <Shield size={20} className="text-emerald-400" />;
}

function resourceIcon(category) {
  if (category === "Rescue Teams") {
    return <Users size={18} className="text-cyan-400" />;
  }

  if (category === "Vehicles") {
    return <Truck size={18} className="text-orange-400" />;
  }

  if (category === "Supplies") {
    return <Box size={18} className="text-purple-400" />;
  }

  return <Shield size={18} className="text-emerald-400" />;
}

/* =========================
   PAGE
========================= */

export default function Resources() {
  const navigate = useNavigate();
  const [resources, setResources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] =
    useState("All Categories");
  const [statusFilter, setStatusFilter] =
    useState("All Status");

  const [selectedResource, setSelectedResource] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [incidents, setIncidents] = useState([]);
  const [documentedDeployments, setDocumentedDeployments] = useState([]);
  useEffect(() => {
    let active = true;
    getDocumentedDeployments().then(rows => { if (active) setDocumentedDeployments(rows); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);
  const [showAssignmentForm, setShowAssignmentForm] = useState(false);
  const [assignmentIncident, setAssignmentIncident] = useState("");
  const [assignmentQuantity, setAssignmentQuantity] = useState("");

  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] =
    useState("Rescue Teams");
  const [newType, setNewType] = useState("");
  const [savingCoordinates, setSavingCoordinates] = useState(false);
  const [newLatitude, setNewLatitude] = useState("");
  const [newLongitude, setNewLongitude] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [newQuantity, setNewQuantity] = useState("");
  const [newCapabilities, setNewCapabilities] = useState([]);
  const [newInventoryUnit, setNewInventoryUnit] = useState("unit");
  const [newAvailabilityVerified, setNewAvailabilityVerified] = useState(false);
  const [savingInventory, setSavingInventory] = useState(false);

  const [showAllocateModal, setShowAllocateModal] = useState(false);
  const [allocating, setAllocating] = useState(false);
  const [allocationResult, setAllocationResult] = useState(null);
  const [allocationError, setAllocationError] = useState("");
  const [updatingAssignmentId, setUpdatingAssignmentId] = useState(null);

  const [showLiveMatcher, setShowLiveMatcher] = useState(false);
  const [matchIncidentId, setMatchIncidentId] = useState("");
  const [matchLat, setMatchLat] = useState("");
  const [matchLon, setMatchLon] = useState("");
  const [matchType, setMatchType] = useState("Flood");
  const [matchRadius, setMatchRadius] = useState("5000");
  const [matcherLoading, setMatcherLoading] = useState(false);
  const [matcherError, setMatcherError] = useState("");
  const [matcherNotice, setMatcherNotice] = useState("");
  const [matcherResult, setMatcherResult] = useState(null);
  const matchPoint = coordinates({ latitude: matchLat, longitude: matchLon });

  useEscapeKey(Boolean(selectedResource), () => setSelectedResource(null));
  useEscapeKey(showCreate, () => setShowCreate(false));
  useEscapeKey(showAllocateModal, () => setShowAllocateModal(false));
  useEscapeKey(showLiveMatcher, () => setShowLiveMatcher(false));

  const openResourceDetails = async (resource) => {
    try {
      setSelectedResource({
        ...resource,
        assignments: [],
      });

      const assignments = await getResourceAssignments(
        resource.resourceUuid
      );

      setSelectedResource({
        ...resource,
        assignments,
      });
    } catch (err) {
      console.error("Failed to load assignments:", err);

      setSelectedResource({
        ...resource,
        assignments: [],
      });
    }
  };

  const handleCreateAssignment = async () => {
    if (!selectedResource || !assignmentIncident || !assignmentQuantity) {
      return;
    }

    try {
      await createResourceAssignment({
        resource_id: selectedResource.resourceUuid,
        incident_id: assignmentIncident,
        quantity: Number(assignmentQuantity),
      });

      // Refresh assignments
      const assignments = await getResourceAssignments(
        selectedResource.resourceUuid
      );

      setSelectedResource({
        ...selectedResource,
        assignments,
      });

      // Reset form
      setAssignmentIncident("");
      setAssignmentQuantity("");
      setShowAssignmentForm(false);

      // Refresh resource list so quantity/status update
      const data = await getResources();

      const formattedResources = data.map((resource) => ({
        ...resource,
        id: resource.resource_code,
        resourceUuid: resource.id,
        capacity: `${resource.quantity} units`,
      }));

      setResources(formattedResources);
    } catch (err) {
      console.error("Failed to create assignment:", err);
      setError(err.message || "Failed to assign resource");
    }
  };

  const handleAssignmentStatus = async (assignmentId, nextStatus) => {
    if (!selectedResource) return;
    try {
      setUpdatingAssignmentId(assignmentId);
      setError("");
      await updateResourceAssignment(assignmentId, { status: nextStatus });
      const [assignments, formattedResources] = await Promise.all([
        getResourceAssignments(selectedResource.resourceUuid),
        fetchFormattedResources(),
      ]);
      const refreshed = formattedResources.find(
        (r) => r.resourceUuid === selectedResource.resourceUuid
      );
      setSelectedResource({
        ...(refreshed || selectedResource),
        assignments,
      });
      setResources(formattedResources);
    } catch (err) {
      console.error("Failed to update assignment:", err);
      setError(err.message || "Failed to update assignment");
    } finally {
      setUpdatingAssignmentId(null);
    }
  };

  const handleDeleteSelectedResource = async () => {
    if (!selectedResource) return;
    if (!window.confirm(`Delete resource ${selectedResource.name}?`)) return;
    try {
      setError("");
      await deleteResource(selectedResource.resourceUuid);
      setResources((prev) =>
        prev.filter((r) => r.resourceUuid !== selectedResource.resourceUuid)
      );
      setSelectedResource(null);
    } catch (err) {
      console.error("Failed to delete resource:", err);
      setError(err.message || "Failed to delete resource");
    }
  };

  const fetchFormattedResources = async () => {
    const [data, allAssignments] = await Promise.all([
      getResources(),
      getAllAssignments().catch(() => []),
    ]);

    const certMap = {};
    for (const a of allAssignments || []) {
      if (a.certainty && !certMap[a.resource_id]) {
        certMap[a.resource_id] = a.certainty;
      }
    }

    return data.map((resource) => ({
      ...resource,
      id: resource.resource_code,
      resourceUuid: resource.id,
      capacity: `${resource.quantity} units`,
      certainty: resource.certainty || certMap[resource.id] || null,
    }));
  };

  const loadAllResourceData = async () => {
    try {
      setLoading(true);
      setError("");
      const formattedResources = await fetchFormattedResources();
      setResources(formattedResources);
    } catch (err) {
      console.error("Failed to load resources:", err);
      setError(err.message || "Failed to load resources");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const formattedResources = await fetchFormattedResources();
        if (active) {
          setResources(formattedResources);
        }
      } catch (err) {
        console.error("Failed to load resources:", err);
        if (active) {
          setError(err.message || "Failed to load resources");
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

  const handlePreviewAutoAllocate = async () => {
    setShowAllocateModal(true);
    setAllocating(true);
    setAllocationError("");
    try {
      const result = await autoAllocateResources({ apply: false });
      setAllocationResult(result);
    } catch (err) {
      console.error("Auto-allocate error:", err);
      setAllocationError(err.message || "Failed to compute allocation");
    } finally {
      setAllocating(false);
    }
  };

  const handleApplyAutoAllocate = async () => {
    setAllocating(true);
    setAllocationError("");
    try {
      const result = await autoAllocateResources({
        apply: true,
        run_id: allocationResult?.run_id || undefined,
      });
      setAllocationResult(result);
      await loadAllResourceData();
    } catch (err) {
      console.error("Apply auto-allocate error:", err);
      setAllocationError(err.message || "Failed to apply allocation");
    } finally {
      setAllocating(false);
    }
  };

  useEffect(() => {
    const loadIncidents = async () => {
      try {
        const data = await getIncidents();

        const formattedIncidents = (data.incidents || data).map((incident) => ({
          ...incident,
          dbId: incident.id,
        }));

        setIncidents(formattedIncidents);
        const firstLocated = formattedIncidents.find(
          (i) => i.latitude != null && i.longitude != null && i.status !== "Resolved"
        );
        if (firstLocated) {
          setMatchIncidentId(String(firstLocated.id));
          setMatchLat(String(firstLocated.latitude));
          setMatchLon(String(firstLocated.longitude));
          setMatchType(firstLocated.type || "Flood");
        }
      } catch (err) {
        console.error("Failed to load incidents:", err);
      }
    };

    loadIncidents();
  }, []);

  const handleMatcherIncidentChange = (incId) => {
    setMatchIncidentId(incId);
    const found = incidents.find((i) => String(i.id) === String(incId));
    if (found && found.latitude != null && found.longitude != null) {
      setMatchLat(String(found.latitude));
      setMatchLon(String(found.longitude));
      setMatchType(found.type || "Flood");
    }
  };

  const handleRunLiveMatch = async (onlyOsm = false) => {
    setMatcherLoading(true);
    setMatcherError("");
    setMatcherNotice("");
    try {
      if (!matchIncidentId && !matchPoint) throw new Error("Select a located incident or provide valid target coordinates.");
      const payload = matchIncidentId
        ? {
            incident_id: matchIncidentId,
            incident_type: matchType,
            include_live: true,
            radius_m: Number(matchRadius) || 5000,
            limit: 15,
          }
        : {
            latitude: Number(matchLat),
            longitude: Number(matchLon),
            incident_type: matchType,
            include_live: true,
            radius_m: Number(matchRadius) || 5000,
            limit: 15,
          };

      if (onlyOsm) {
        const live = await fetchLiveOsmResources(payload);
        setMatcherResult((prev) => ({
          target: live.target || prev?.target,
          registry_matches: prev?.registry_matches || [],
          live_osm_matches: live.resources || [],
          live_osm_meta: {
            source: live.source,
            overpass_endpoint: live.overpass_endpoint,
            total_found: live.total_found,
            radius_m: live.radius_m,
          },
          nearest_match: prev?.registry_matches?.[0] || live.nearest_match || null,
        }));
        setMatcherNotice(
          `Fetched ${live.total_found || 0} live emergency facility(ies) around target via OpenStreetMap Overpass.`
        );
      } else {
        const res = await matchNearestResources(payload);
        setMatcherResult(res);
        setMatcherNotice(
          `Ranked ${res.registry_matches?.length || 0} registry unit(s) and ${res.live_osm_matches?.length || 0} live OSM facility(ies) for ${res.target?.incidentType || matchType}.`
        );
      }
    } catch (err) {
      setMatcherError(err.message || "Failed to fetch or match live resources");
    } finally {
      setMatcherLoading(false);
    }
  };

  const handleImportLiveItems = async (items) => {
    if (!items?.length) return;
    setMatcherLoading(true);
    setMatcherError("");
    try {
      const res = await importOsmResources(items);
      setMatcherNotice(res.message);
      await loadAllResourceData();
      await handleRunLiveMatch(false);
    } catch (err) {
      setMatcherError(err.message || "Failed to import live resources");
    } finally {
      setMatcherLoading(false);
    }
  };

  const handleAssignMatchedUnit = async (unit) => {
    if (!matchIncidentId || !unit?.id) {
      setMatcherError("Select an active incident first to assign this unit.");
      return;
    }
    setMatcherLoading(true);
    setMatcherError("");
    try {
      await createResourceAssignment({
        resource_id: unit.id,
        incident_id: matchIncidentId,
        quantity: 1,
      });
      setMatcherNotice(`Assigned ${unit.resource_code || ""} · ${unit.name} (${unit.distance_km} km away).`);
      await loadAllResourceData();
      await handleRunLiveMatch(false);
    } catch (err) {
      setMatcherError(err.message || "Failed to assign matched resource");
    } finally {
      setMatcherLoading(false);
    }
  };

  /* =========================
     FILTER
  ========================= */

  const filteredResources = useMemo(() => {
    return resources.filter((resource) => {
      const matchesSearch =
        resource.name
          .toLowerCase()
          .includes(search.toLowerCase()) ||
        resource.type
          .toLowerCase()
          .includes(search.toLowerCase()) ||
        resource.location
          .toLowerCase()
          .includes(search.toLowerCase());

      const matchesCategory =
        categoryFilter === "All Categories" ||
        resource.category === categoryFilter;

      const matchesStatus =
        statusFilter === "All Status" ||
        resource.status === statusFilter;

      return (
        matchesSearch &&
        matchesCategory &&
        matchesStatus
      );
    });
  }, [
    resources,
    search,
    categoryFilter,
    statusFilter,
  ]);

  /* =========================
     SUMMARY
  ========================= */

  const availableTeams = resources.filter(
    (r) =>
      r.category === "Rescue Teams" &&
      r.status === "Available"
  ).length;

  const availableVehicles = resources.filter(
    (r) =>
      r.category === "Vehicles" &&
      r.status === "Available"
  ).length;

  const activeShelters = resources.filter(
    (r) =>
      r.category === "Shelters" &&
      r.status === "Active"
  ).length;

  const limitedResources = resources.filter(
    (r) => r.status === "Limited"
  ).length;

  /* =========================
     CREATE RESOURCE
  ========================= */

  const createResource = async () => {
  if (
    !newName ||
    !newType ||
    !newLocation ||
    !newQuantity
  ) {
    setError("Please fill in all required fields.");
    return;
  }
  if (newAvailabilityVerified && !newCapabilities.length) { setError("Select the confirmed capabilities before verifying availability."); return; }

  try {
    setError("");

    const createdResource = await createResourceAPI({
      name: newName,
      category: newCategory,
      type: newType,
      location: newLocation,
      latitude: newLatitude === "" ? null : Number(newLatitude),
      longitude: newLongitude === "" ? null : Number(newLongitude),
      status: "Available",
      quantity: Number(newQuantity),
      ...(newCapabilities.length ? { capabilities: newCapabilities } : {}),
      inventory_unit: newInventoryUnit,
      availability_verified: newAvailabilityVerified,
      description:
        "New emergency resource added to the GeoReasoner resource registry.",
    });

    const formattedResource = {
      ...createdResource,
      id: createdResource.resource_code,
      resourceUuid: createdResource.id,
      assigned: 0,
      capacity: `${createdResource.quantity} units`,
    };

    setResources((prev) => [
      formattedResource,
      ...prev,
    ]);

    setShowCreate(false);

    setNewName("");
    setNewCategory("Rescue Teams");
    setNewType("");
    setNewLocation("");
    setNewQuantity("");
    setNewCapabilities([]); setNewInventoryUnit("unit"); setNewAvailabilityVerified(false);
    window.dispatchEvent(new Event("operations:changed"));
  } catch (err) {
    console.error("Failed to create resource:", err);
    setError(err.message || "Failed to create resource");
  }

  
};



  return (
    <div className="legacy-page h-screen overflow-hidden bg-[#020b13] text-slate-100">
      {error && <div role="alert" className="operation-error">{error}</div>}
      {loading && <p role="status">Loading resources…</p>}
      <main className="legacy-page flex h-screen min-h-0 flex-col overflow-hidden p-7">
        {/* =========================
            HEADER
        ========================= */}

        <div className="mb-7 flex items-start justify-between">
          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-[0.28em] text-cyan-400">
              GEOREASONER / RESOURCE INTELLIGENCE
            </div>

            <h1 className="text-3xl font-semibold tracking-tight">
              Resources
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              Monitor emergency teams, vehicles, supplies and shelters.
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-cyan-400/20 bg-cyan-400/5 px-4 py-2.5">
            <div className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_12px_#34d399]" />

            <span className="text-xs text-cyan-300">
              RESOURCE REGISTRY
            </span>
          </div>
        </div>

        {/* =========================
            SUMMARY CARDS
        ========================= */}

        <div className="mb-6 grid grid-cols-4 gap-4">
          <Glass className="rounded-xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Available Teams
              </span>

              <Users
                size={18}
                className="text-cyan-400"
              />
            </div>

            <div className="text-3xl font-semibold">
              {availableTeams}
            </div>

            <div className="mt-1 text-xs text-cyan-400">
              Ready for deployment
            </div>
          </Glass>

          <Glass className="rounded-xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Available Vehicles
              </span>

              <Truck
                size={18}
                className="text-orange-400"
              />
            </div>

            <div className="text-3xl font-semibold">
              {availableVehicles}
            </div>

            <div className="mt-1 text-xs text-orange-400">
              Ready for dispatch
            </div>
          </Glass>

          <Glass className="rounded-xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Active Shelters
              </span>

              <Shield
                size={18}
                className="text-emerald-400"
              />
            </div>

            <div className="text-3xl font-semibold">
              {activeShelters}
            </div>

            <div className="mt-1 text-xs text-emerald-400">
              Currently operational
            </div>
          </Glass>

          <Glass className="rounded-xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                Limited Resources
              </span>

              <Package
                size={18}
                className="text-red-400"
              />
            </div>

            <div className="text-3xl font-semibold">
              {limitedResources}
            </div>

            <div className="mt-1 text-xs text-red-400">
              Requires replenishment
            </div>
          </Glass>
        </div>

        {/* =========================
            CATEGORY OVERVIEW
        ========================= */}

        <div className="mb-6 grid grid-cols-4 gap-4">
          {[
            {
              title: "Rescue Teams",
              count: resources.filter(
                (r) => r.category === "Rescue Teams"
              ).length,
              subtitle: "Response personnel",
            },
            {
              title: "Vehicles",
              count: resources.filter(
                (r) => r.category === "Vehicles"
              ).length,
              subtitle: "Emergency vehicles",
            },
            {
              title: "Supplies",
              count: resources.filter(
                (r) => r.category === "Supplies"
              ).length,
              subtitle: "Relief inventory",
            },
            {
              title: "Shelters",
              count: resources.filter(
                (r) => r.category === "Shelters"
              ).length,
              subtitle: "Emergency facilities",
            },
          ].map((item) => (
            <Glass
              key={item.title}
              className="rounded-xl p-4"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-cyan-400/15 bg-cyan-400/5">
                  {categoryIcon(
                    item.title
                  )}
                </div>

                <div>
                  <div className="text-sm font-semibold">
                    {item.title}
                  </div>

                  <div className="mt-1 text-xs text-slate-500">
                    {item.count} resources ·{" "}
                    {item.subtitle}
                  </div>
                </div>
              </div>
            </Glass>
          ))}
        </div>

        <details className="mb-4 rounded-xl border p-3" style={{ borderColor: 'var(--line)', flexShrink: 0 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Official historical deployments ({documentedDeployments.length}) · separate from live inventory</summary>
          <div style={{ maxHeight: 280, overflowY: 'auto', paddingTop: 12 }}>
            <DocumentedDeployments deployments={documentedDeployments} />
          </div>
        </details>

        {/* =========================
            TOOLBAR
        ========================= */}

        <Glass className="mb-5 rounded-xl p-3">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search
                size={18}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"
              />

              <input
                value={search}
                onChange={(e) =>
                  setSearch(e.target.value)
                }
                placeholder="Search resources, types or locations..."
                className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] pl-11 pr-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
              />
            </div>

            <div className="flex h-11 items-center gap-2 rounded-lg border border-slate-700/60 bg-[#06131f] px-3">
              <Filter
                size={16}
                className="text-slate-500"
              />

              <select
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(
                    e.target.value
                  )
                }
                className="bg-transparent text-sm text-slate-300 outline-none"
              >
                <option>
                  All Categories
                </option>
                <option>
                  Rescue Teams
                </option>
                <option>
                  Vehicles
                </option>
                <option>
                  Supplies
                </option>
                <option>
                  Shelters
                </option>
              </select>
            </div>

            <div className="flex h-11 items-center rounded-lg border border-slate-700/60 bg-[#06131f] px-3">
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value
                  )
                }
                className="bg-transparent text-sm text-slate-300 outline-none"
              >
                <option>All Status</option>
                <option>Available</option>
                <option>Deployed</option>
                <option>En Route</option>
                <option>Limited</option>
                <option>Active</option>
              </select>
            </div>

            <button
              onClick={() => {
                setShowLiveMatcher(true);
                if (!matcherResult) handleRunLiveMatch(false);
              }}
              className="flex h-11 items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-4 text-sm font-semibold text-cyan-300 transition hover:bg-cyan-400/10"
            >
              <Globe size={16} />
              Live OSM & Nearest
            </button>

            <button
              onClick={handlePreviewAutoAllocate}
              className="flex h-11 items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-4 text-sm font-semibold text-cyan-300 transition hover:bg-cyan-400/10"
            >
              Auto-Allocate
            </button>

            <button
              onClick={() =>
                setShowCreate(true)
              }
              className="flex h-11 items-center gap-2 rounded-lg bg-cyan-400 px-4 text-sm font-semibold text-[#021018] transition hover:bg-cyan-300"
            >
              <Plus size={17} />
              Add Resource
            </button>
          </div>
        </Glass>

        {/* =========================
            RESOURCE REGISTRY
        ========================= */}

        <Glass className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
          <div className="border-b border-cyan-400/10 px-5 py-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-semibold">
                  Resource Registry
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  {filteredResources.length} resources available
                </p>
              </div>

              <div className="text-xs text-slate-500">
                Live resource allocation
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 divide-y divide-cyan-400/10 overflow-y-auto scrollbar-thin scrollbar-thumb-cyan-400/30 scrollbar-track-transparent">
            {filteredResources.map(
              (resource) => {
                const utilization =
                  resource.quantity > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (resource.assigned /
                            resource.quantity) *
                            100
                        )
                      )
                    : 0;

                const certMeta = resource.certainty
                  ? getCertaintyMeta(resource.certainty)
                  : null;

                return (
                  <div
                    key={resource.id}
                    className={`group flex items-center gap-5 px-5 py-4 transition hover:bg-cyan-400/[0.025] ${
                      certMeta ? certMeta.cardClass : ""
                    }`}
                  >
                    {/* ICON */}

                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-cyan-400/15 bg-cyan-400/5">
                      {resourceIcon(
                        resource.category
                      )}
                    </div>

                    {/* MAIN */}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-3">
                        <h3 className="truncate text-sm font-semibold">
                          {resource.name}
                        </h3>

                        <span
                          className={`rounded-md border px-2 py-0.5 text-[9px] font-semibold ${statusStyle(
                            resource.status
                          )}`}
                        >
                          {resource.status}
                        </span>

                        {certMeta && (
                          <span className={certMeta.badgeClass}>
                            {certMeta.label}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex items-center gap-4 text-xs text-slate-500">
                        <span>
                          {resource.id}
                        </span>

                        <span className="flex items-center gap-1">
                          <MapPin size={13} />
                          {resource.location}
                        </span>

                        <span>
                          {resource.type}
                        </span>
                      </div>
                    </div>

                    {/* QUANTITY */}

                    <div className="w-28 shrink-0">
                      <div className="mb-1 text-[9px] uppercase text-slate-600">
                        Quantity
                      </div>

                      <div className="text-sm font-semibold">
                        {resource.quantity.toLocaleString()}
                      </div>

                      <div className="mt-1 text-[9px] text-slate-600">
                        {resource.capacity}
                      </div>
                    </div>


              {/* UTILIZATION */}

                    <div className="w-32 shrink-0">
                      <div className="mb-1 flex justify-between text-[9px] uppercase text-slate-600">
                        <span>Allocated</span>
                        <span>
                          {utilization}%
                        </span>
                      </div>

                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-cyan-400"
                          style={{
                            width: `${utilization}%`,
                          }}
                        />
                      </div>

                      <div className="mt-1 text-[9px] text-slate-600">
                        {resource.assigned.toLocaleString()}{" "}
                        assigned
                      </div>
                    </div>

                    

                    {/* ACTION */}

                    <button
                      onClick={() => openResourceDetails(resource)}
                      className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 text-xs text-cyan-300 transition hover:bg-cyan-400/10"
                    >
                      View
                      <ChevronDown
                        size={14}
                      />
                    </button>
                  </div>
                );
              }
            )}

            {filteredResources.length ===
              0 && (
              <div className="px-5 py-16 text-center">
                <Package
                  size={35}
                  className="mx-auto mb-3 text-slate-700"
                />

                <p className="text-sm text-slate-400">
                  No resources found
                </p>

                <p className="mt-1 text-xs text-slate-600">
                  Try changing your search or filters.
                </p>
              </div>
            )}
          </div>
        </Glass>
      </main>

      {/* =========================
          RESOURCE DETAILS MODAL
      ========================= */}

      {selectedResource && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedResource.name}
            tabIndex={-1}
            className="flex h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-cyan-400/20 bg-[#071522] shadow-[0_0_70px_#22d3ee12]"
          >
            {/* HEADER */}

            <div className="flex shrink-0 items-start justify-between border-b border-cyan-400/10 px-6 py-5">
              <div>
                <div className="mb-2 text-[10px] font-semibold tracking-[0.25em] text-cyan-400">
                  RESOURCE DETAILS
                </div>

                <h2 className="text-xl font-semibold">
                  {selectedResource.name}
                </h2>

                <div className="mt-1 text-xs text-slate-500">
                  {selectedResource.id}
                </div>
              </div>

              <button
                onClick={() => setSelectedResource(null)}
                className="rounded-lg p-2 text-slate-500 transition hover:bg-white/5 hover:text-slate-200"
              >
                <X size={21} />
              </button>
            </div>

            {/* CONTENT */}

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6 scrollbar-thin scrollbar-thumb-cyan-400/30 scrollbar-track-transparent">
              {/* RESOURCE IDENTITY */}

              <div className="flex items-center gap-4 rounded-xl border border-cyan-400/10 bg-[#06131f] p-5">
                <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-cyan-400/15 bg-cyan-400/5">
                  {categoryIcon(
                    selectedResource.category
                  )}
                </div>

                <div>
                  <div className="text-lg font-semibold">
                    {selectedResource.name}
                  </div>

                  <div className="mt-1 text-xs text-slate-500">
                    {selectedResource.type} ·{" "}
                    {selectedResource.category}
                  </div>
                </div>

                <span
                  className={`ml-auto rounded-lg border px-3 py-1.5 text-xs font-semibold ${statusStyle(
                    selectedResource.status
                  )}`}
                >
                  {selectedResource.status}
                </span>
              </div>

              {/* METRICS */}

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-700/60 bg-[#06131f] p-4">
                  <div className="text-[9px] uppercase text-slate-600">
                    Quantity
                  </div>

                  <div className="mt-2 text-2xl font-semibold">
                    {selectedResource.quantity.toLocaleString()}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-700/60 bg-[#06131f] p-4">
                  <div className="text-[9px] uppercase text-slate-600">
                    Assigned
                  </div>

                  <div className="mt-2 text-2xl font-semibold text-cyan-400">
                    {selectedResource.assigned.toLocaleString()}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-700/60 bg-[#06131f] p-4">
                  <div className="text-[9px] uppercase text-slate-600">
                    Available
                  </div>

                  <div className="mt-2 text-2xl font-semibold text-emerald-400">
                    {Math.max(
                      0,
                      selectedResource.quantity -
                        selectedResource.assigned
                    ).toLocaleString()}
                  </div>
                </div>
              </div>

              {/* LOCATION */}

              <div className="rounded-xl border border-cyan-400/10 bg-[#06131f] p-5">
                <div className="mb-3 flex items-center gap-2">
                  <MapPin
                    size={17}
                    className="text-cyan-400"
                  />

                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Current Location
                  </span>
                </div>

                <div className="text-sm font-semibold">
                  {selectedResource.location}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <label className="text-xs">
                    Latitude
                    <input
                      className="mt-1 w-full rounded border p-2 text-xs"
                      type="number"
                      min="-90"
                      max="90"
                      step="any"
                      value={selectedResource.latitude ?? ""}
                      onChange={(e) =>
                        setSelectedResource({ ...selectedResource, latitude: e.target.value })
                      }
                    />
                  </label>
                  <label className="text-xs">
                    Longitude
                    <input
                      className="mt-1 w-full rounded border p-2 text-xs"
                      type="number"
                      min="-180"
                      max="180"
                      step="any"
                      value={selectedResource.longitude ?? ""}
                      onChange={(e) =>
                        setSelectedResource({ ...selectedResource, longitude: e.target.value })
                      }
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={savingCoordinates}
                  className="mt-3 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-1.5 text-xs text-cyan-300 hover:bg-cyan-400/10"
                  onClick={async () => {
                    setSavingCoordinates(true);
                    setError("");
                    try {
                      if (
                        selectedResource.latitude === "" ||
                        selectedResource.longitude === "" ||
                        selectedResource.latitude == null ||
                        selectedResource.longitude == null
                      ) {
                        throw new Error("Enter both coordinates.");
                      }
                      const saved = await updateResource(selectedResource.resourceUuid, {
                        latitude: Number(selectedResource.latitude),
                        longitude: Number(selectedResource.longitude),
                      });
                      setResources((previous) =>
                        previous.map((r) =>
                          r.resourceUuid === saved.id
                            ? { ...r, latitude: saved.latitude, longitude: saved.longitude }
                            : r
                        )
                      );
                    } catch (e) {
                      setError(e.message);
                    } finally {
                      setSavingCoordinates(false);
                    }
                  }}
                >
                  {savingCoordinates ? "Saving…" : "Save verified coordinates"}
                </button>
              </div>

              <section className="resource-inventory-editor">
                <ResourceCapabilityFields capabilities={selectedResource.capabilities || []} onCapabilitiesChange={(capabilities) => setSelectedResource({ ...selectedResource, capabilities })} inventoryUnit={selectedResource.inventory_unit || "unit"} onUnitChange={(inventory_unit) => setSelectedResource({ ...selectedResource, inventory_unit })} verified={selectedResource.availability_verified} onVerifiedChange={(availability_verified) => setSelectedResource({ ...selectedResource, availability_verified })} />
                <div className="resource-inventory-controls"><label>Recorded quantity<input type="number" min="0" step="1" value={selectedResource.quantity} onChange={(event) => setSelectedResource({ ...selectedResource, quantity: event.target.value })} /></label><label>Operational status<select value={selectedResource.status} onChange={(event) => setSelectedResource({ ...selectedResource, status: event.target.value })}>{["Available", "Active", "Limited", "Deployed", "En Route", "Unverified", "Unavailable"].map((status) => <option key={status}>{status}</option>)}</select></label></div>
                <p className="text-xs text-slate-500">Source: {selectedResource.source || "registry"}{selectedResource.verified_at ? ` · Last verified ${new Date(selectedResource.verified_at).toLocaleString()}` : " · Availability has not been verified"}</p>
                <button type="button" className="operations-btn mt-3" disabled={savingInventory} onClick={async () => {
                  setSavingInventory(true); setError("");
                  try {
                    if (selectedResource.availability_verified && !selectedResource.capabilities?.length) throw new Error("Select at least one confirmed capability.");
                    const saved = await updateResource(selectedResource.resourceUuid, { quantity: Number(selectedResource.quantity), status: selectedResource.status, capabilities: selectedResource.capabilities || [], inventory_unit: selectedResource.inventory_unit || "unit", availability_verified: Boolean(selectedResource.availability_verified) });
                    const updated = { ...selectedResource, ...saved, id: saved.resource_code, resourceUuid: saved.id };
                    setSelectedResource(updated); setResources((previous) => previous.map((resource) => resource.resourceUuid === saved.id ? updated : resource));
                    window.dispatchEvent(new Event("operations:changed"));
                  } catch (failure) { setError(failure.message); }
                  finally { setSavingInventory(false); }
                }}>{savingInventory ? "Saving inventory…" : "Save inventory and capabilities"}</button>
              </section>

              {/* UTILIZATION */}

              <div className="rounded-xl border border-cyan-400/10 bg-[#06131f] p-5">
                <div className="mb-3 flex justify-between">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-cyan-400">
                    Resource Allocation
                  </div>

                  <div className="text-xs text-cyan-400">
                    {selectedResource.quantity > 0
                      ? Math.round(
                          (selectedResource.assigned /
                            selectedResource.quantity) *
                            100
                        )
                      : 0}
                    %
                  </div>
                </div>

                <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-cyan-400"
                    style={{
                      width: `${
                        selectedResource.quantity > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (selectedResource.assigned /
                                  selectedResource.quantity) *
                                  100
                              )
                            )
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>

              {/* Resource Assignment */}
              <div className="mt-6 border-t border-white/10 pt-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Resource Assignment
                  </h3>

                  <button
                    onClick={() => setShowAssignmentForm(!showAssignmentForm)}
                    className="rounded-lg bg-cyan-500/20 px-3 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/30"
                  >
                    + Assign Resource
                  </button>
                </div>

                {showAssignmentForm && (
                  <div className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4">

                    <div>
                      <label className="mb-1 block text-xs text-slate-400">
                        Incident
                      </label>

                      <select
                        value={assignmentIncident}
                        onChange={(e) => setAssignmentIncident(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white"
                      >
                        <option value="">Select incident</option>

                        {incidents.filter(incident => !incident.is_historical && !['Resolved', 'Closed'].includes(incident.status)).map((incident) => (
                          <option
                            key={incident.dbId}
                            value={incident.dbId}
                          >
                            {incident.incident_code} — {incident.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-slate-400">
                        Quantity
                      </label>

                      <input
                        type="number"
                        min="1"
                        value={assignmentQuantity}
                        onChange={(e) => setAssignmentQuantity(e.target.value)}
                        placeholder="Enter quantity"
                        className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white"
                      />
                    </div>

                    <button
                      onClick={handleCreateAssignment}
                      disabled={!assignmentIncident || !assignmentQuantity}
                      className="w-full rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Assign Resource
                    </button>
                  </div>
                )}
              </div>

              {/* CURRENT ASSIGNMENTS */}

              {selectedResource.assignments?.length > 0 && (
                <div className="rounded-xl border border-cyan-400/10 bg-[#06131f] p-5">
                  <div className="mb-4 text-[10px] font-semibold uppercase tracking-wide text-cyan-400">
                    Current Assignments
                  </div>

                  <div className="space-y-3">
                    {selectedResource.assignments.map((assignment) => {
                      const assignCert = assignment.certainty
                        ? getCertaintyMeta(assignment.certainty, assignment.confidence)
                        : null;
                      return (
                        <div
                          key={assignment.id}
                          className={`rounded-lg border border-slate-700/50 bg-[#071522] p-4 ${
                            assignCert ? assignCert.cardClass : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div>
                              <div className="text-sm font-semibold text-slate-200">
                                {assignment.incident_code}
                              </div>

                              <div className="mt-1 text-xs text-slate-500">
                                {assignment.incident_title}
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              {assignCert && (
                                <span className={assignCert.badgeClass}>
                                  {assignCert.label}
                                </span>
                              )}
                              <span className="rounded-md border border-cyan-400/20 bg-cyan-400/10 px-2 py-1 text-[10px] font-semibold text-cyan-400">
                                {assignment.status}
                              </span>
                            </div>
                          </div>

                          <div className="mt-3 flex items-center justify-between text-xs">
                            <span className="text-slate-500">
                              Quantity
                            </span>

                            <span className="font-semibold text-slate-300">
                              {assignment.quantity}
                            </span>
                          </div>

                          {!["Completed", "Cancelled"].includes(assignment.status) && (
                            <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                              {assignment.status === "Assigned" && (
                                <button
                                  type="button"
                                  disabled={updatingAssignmentId === assignment.id}
                                  onClick={() => handleAssignmentStatus(assignment.id, "Dispatched")}
                                  className="rounded border border-cyan-400/20 bg-cyan-400/5 px-2.5 py-1 text-xs text-cyan-300 hover:bg-cyan-400/10 disabled:opacity-50"
                                >
                                  Mark Dispatched
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={updatingAssignmentId === assignment.id}
                                onClick={() => handleAssignmentStatus(assignment.id, "Completed")}
                                className="rounded border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-xs text-emerald-400 hover:bg-emerald-400/20 disabled:opacity-50"
                              >
                                Complete
                              </button>
                              <button
                                type="button"
                                disabled={updatingAssignmentId === assignment.id}
                                onClick={() => handleAssignmentStatus(assignment.id, "Cancelled")}
                                className="rounded border border-red-400/20 bg-red-500/10 px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/20 disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* DESCRIPTION */}

              <div className="rounded-xl border border-slate-700/50 bg-[#06131f] p-5">
                <div className="mb-3 text-[10px] font-semibold uppercase tracking-wide text-cyan-400">
                  Description
                </div>

                <p className="text-sm leading-6 text-slate-300">
                  {selectedResource.description}
                </p>
              </div>

              {/* STATUS INFO */}

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-700/50 bg-[#06131f] p-4">
                  <div className="flex items-center gap-2 text-[9px] uppercase text-slate-600">
                    <Clock3 size={13} />
                    Current Status
                  </div>

                  <div className="mt-2 text-sm text-slate-300">
                    {selectedResource.status}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-700/50 bg-[#06131f] p-4">
                  <div className="text-[9px] uppercase text-slate-600">
                    Capacity
                  </div>

                  <div className="mt-2 text-sm text-slate-300">
                    {selectedResource.capacity}
                  </div>
                </div>
              </div>
            </div>

            {/* FOOTER */}

            <div className="flex shrink-0 items-center justify-between border-t border-cyan-400/10 px-6 py-4">
              <div className="flex items-center gap-2 text-[10px] text-emerald-400">
                <CheckCircle2 size={14} />
                Resource data operational
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDeleteSelectedResource}
                  className="flex items-center gap-1.5 rounded-lg border border-red-400/20 bg-red-500/5 px-3 py-2 text-xs text-red-400 hover:bg-red-500/10"
                >
                  <Trash2 size={13} />
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedResource(null)}
                  className="rounded-lg bg-cyan-400 px-5 py-2.5 text-xs font-semibold text-[#021018] transition hover:bg-cyan-300"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================
          ADD RESOURCE MODAL
      ========================= */}

      {showCreate && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add Resource"
            tabIndex={-1}
            className="w-full max-w-lg rounded-2xl border border-cyan-400/20 bg-[#071522] p-6 shadow-[0_0_70px_#22d3ee12]"
          >
            {/* HEADER */}

            <div className="mb-6 flex items-start justify-between">
              <div>
                <div className="mb-2 text-[10px] font-semibold tracking-[0.25em] text-cyan-400">
                  RESOURCE MANAGEMENT
                </div>

                <h2 className="text-xl font-semibold">
                  Add Resource
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  Add a new emergency resource to the registry.
                </p>
              </div>

              <button
                onClick={() =>
                  setShowCreate(false)
                }
                className="text-slate-500 hover:text-slate-200"
              >
                <X size={20} />
              </button>
            </div>

            {/* FORM */}

            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                  Resource Name
                </label>

                <input
                  value={newName}
                  onChange={(e) =>
                    setNewName(
                      e.target.value
                    )
                  }
                  placeholder="e.g. Rescue Unit 04"
                  className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                    Category
                  </label>

                  <select
                    value={newCategory}
                    onChange={(e) =>
                      setNewCategory(
                        e.target.value
                      )
                    }
                    className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-sm text-slate-300 outline-none"
                  >
                    <option>
                      Rescue Teams
                    </option>

                    <option>
                      Vehicles
                    </option>

                    <option>
                      Supplies
                    </option>

                    <option>
                      Shelters
                    </option>
                  </select>
                </div>

                <div>
                  <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                    Type
                  </label>

                  <input
                    value={newType}
                    onChange={(e) =>
                      setNewType(
                        e.target.value
                      )
                    }
                    placeholder="e.g. Medical Team"
                    className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                    Location
                  </label>

                  <input
                    value={newLocation}
                    onChange={(e) =>
                      setNewLocation(
                        e.target.value
                      )
                    }
                    placeholder="e.g. Riverside District"
                    className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                    Quantity
                  </label>

                  <input
                    type="number"
                    min="0"
                    value={newQuantity}
                    onChange={(e) =>
                      setNewQuantity(
                        e.target.value
                      )
                    }
                    placeholder="e.g. 10"
                    className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                    Latitude (WGS84)
                  </label>
                  <input
                    type="number"
                    min="-90"
                    max="90"
                    step="any"
                    value={newLatitude}
                    onChange={(e) => setNewLatitude(e.target.value)}
                    placeholder="e.g. 19.0726"
                    className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-500">
                    Longitude (WGS84)
                  </label>
                  <input
                    type="number"
                    min="-180"
                    max="180"
                    step="any"
                    value={newLongitude}
                    onChange={(e) => setNewLongitude(e.target.value)}
                    placeholder="e.g. 72.8845"
                    className="h-11 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-4 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Verified coordinates are required for routing and automated allocation.
              </p>
              <ResourceCapabilityFields capabilities={newCapabilities} onCapabilitiesChange={setNewCapabilities} inventoryUnit={newInventoryUnit} onUnitChange={setNewInventoryUnit} verified={newAvailabilityVerified} onVerifiedChange={setNewAvailabilityVerified} />
              {error && <p role="alert" className="operation-error">{error}</p>}
            </div>

            {/* FOOTER */}

            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() =>
                  setShowCreate(false)
                }
                className="rounded-lg border border-slate-700 px-4 py-2.5 text-xs text-slate-400 transition hover:bg-white/5"
              >
                Cancel
              </button>

              <button
                onClick={createResource}
                className="flex items-center gap-2 rounded-lg bg-cyan-400 px-5 py-2.5 text-xs font-semibold text-[#021018] transition hover:bg-cyan-300"
              >
                <Plus size={15} />
                Add Resource
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================
          AUTO-ALLOCATE MODAL
      ========================= */}

      {showAllocateModal && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Automated Resource Allocation"
            tabIndex={-1}
            className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-cyan-400/20 bg-[#071522] p-6 shadow-[0_0_70px_#22d3ee12]"
          >
            <div className="mb-4 flex items-start justify-between">
              <div>
                <div className="mb-1 text-[10px] font-semibold tracking-[0.25em] text-cyan-400">
                  OPTIMAL DISPATCH · HUNGARIAN / OR-TOOLS VRP
                </div>
                <h2 className="text-xl font-semibold">Automated Resource Allocation & Dispatch Map</h2>
              </div>
              <button
                onClick={() => setShowAllocateModal(false)}
                className="text-slate-500 hover:text-slate-200"
              >
                <X size={20} />
              </button>
            </div>

            {allocationError && (
              <div className="mb-4 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-400">
                {allocationError}
              </div>
            )}

            {allocating && !allocationResult ? (
              <div className="py-12 text-center text-sm text-slate-400">
                Computing optimal unit-to-incident assignments...
              </div>
            ) : allocationResult ? (
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto pr-1 lg:grid-cols-2">
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-lg border border-white/10 p-3">
                      <div className="text-[9px] uppercase text-slate-500">Solver</div>
                      <div className="mt-1 text-xs font-semibold">{allocationResult.solver_used}</div>
                    </div>
                    <div className="rounded-lg border border-white/10 p-3">
                      <div className="text-[9px] uppercase text-slate-500">Total Distance</div>
                      <div className="mt-1 text-xs font-semibold">
                        {allocationResult.total_distance_km} km
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/10 p-3">
                      <div className="text-[9px] uppercase text-slate-500">Plan Certainty</div>
                      <div className="mt-1">
                        <span
                          className={
                            getCertaintyMeta(allocationResult.certainty, allocationResult.confidence)
                              .badgeClass
                          }
                        >
                          {allocationResult.certainty}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {(allocationResult.assignments || []).map((a, idx) => {
                      const meta = getCertaintyMeta(a.certainty, a.confidence);
                      return (
                        <div
                          key={`${a.unit_id}-${a.incident_id}-${idx}`}
                          className={`rounded-xl border border-white/10 p-3 ${meta.cardClass}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-sm font-semibold">
                              {a.unit_name} → {a.incident_title}
                            </div>
                            <span className={meta.badgeClass}>{meta.label}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-500">
                            <span>Distance: {a.route_distance_km} km</span>
                            <span>ETA: {a.eta_minutes} min</span>
                            <span>Stop #{a.stop_order}</span>
                            <span>Road: {a.road_status}</span>
                          </div>
                        </div>
                      );
                    })}

                    {(allocationResult.assignments || []).length === 0 && (
                      <p className="py-6 text-center text-xs text-slate-500">
                        No available units or active incidents found to allocate.
                      </p>
                    )}

                    {(allocationResult.unassigned_incidents || []).length > 0 && (
                      <div className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-500">
                          Unassigned Incidents ({allocationResult.unassigned_incidents.length})
                        </div>
                        <ul className="mt-1 space-y-1 text-xs text-slate-400">
                          {allocationResult.unassigned_incidents.map((u) => (
                            <li key={u.incident_id}>
                              {u.incident_title} — {u.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>

                <div className="min-h-[340px]">
                  <OperationalMap
                    kicker="DISPATCH CORRIDOR MAP"
                    title={
                      allocationResult.applied
                        ? `Dispatched ${allocationResult.assignments?.length || 0} unit(s) (Saved to Map)`
                        : `Preview: ${allocationResult.assignments?.length || 0} proposed dispatch corridor(s)`
                    }
                    incidents={incidents.filter(coordinates)}
                    resources={resources.filter(coordinates)}
                    assignments={(allocationResult.assignments || []).map((a) => ({
                      ...a,
                      resource_id: a.unit_id,
                      status: "Assigned",
                    }))}
                    routes={(allocationResult.assignments || [])
                      .filter((a) => Array.isArray(a.route_coordinates) && a.route_coordinates.length > 1)
                      .map((a, idx) => ({
                        id: `alloc-route-${idx}`,
                        name: `${a.unit_name} → ${a.incident_title}`,
                        roadStatus: a.road_status || "Clear",
                        distance: `${a.route_distance_km} km`,
                        certainty: a.certainty,
                        coordinates: a.route_coordinates,
                      }))}
                    focus={
                      allocationResult.assignments?.[0]?.incident_lat != null &&
                      allocationResult.assignments?.[0]?.incident_lon != null
                        ? [
                            Number(allocationResult.assignments[0].incident_lat),
                            Number(allocationResult.assignments[0].incident_lon),
                          ]
                        : null
                    }
                  />
                </div>
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-white/10 pt-4">
              <button
                onClick={() => {
                  setShowAllocateModal(false);
                  navigate("/map");
                }}
                className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-400/20"
              >
                Open on Disaster Map
              </button>
              <button
                onClick={() => setShowAllocateModal(false)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-400"
              >
                Close
              </button>
              {allocationResult?.assignments?.length > 0 && !allocationResult.applied && (
                <button
                  onClick={handleApplyAutoAllocate}
                  disabled={allocating}
                  className="rounded-lg bg-cyan-400 px-5 py-2 text-xs font-semibold text-[#021018] hover:bg-cyan-300 disabled:opacity-50"
                >
                  {allocating ? "Applying..." : "Apply & Dispatch"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =========================
          LIVE OSM & NEAREST RESOURCE MATCHER MODAL
      ========================= */}

      {showLiveMatcher && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Live OSM Resources & Nearest Incident Matcher"
            tabIndex={-1}
            className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-cyan-400/20 bg-[#071522] p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <div className="mb-1 text-[10px] font-semibold tracking-[0.25em] text-cyan-400">
                  LIVE OPENSTREETMAP OVERPASS · INCIDENT-TYPE RESOURCE MATCHER
                </div>
                <h2 className="text-xl font-semibold">Live Resources & Nearest Incident Match</h2>
              </div>
              <button
                onClick={() => setShowLiveMatcher(false)}
                className="text-slate-500 hover:text-slate-200"
              >
                <X size={20} />
              </button>
            </div>

            {matcherError && (
              <div className="mb-3 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-400">
                {matcherError}
              </div>
            )}
            {matcherNotice && (
              <div className="mb-3 rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
                {matcherNotice}
              </div>
            )}

            <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-6">
              <div className="md:col-span-2">
                <label className="mb-1 block text-[10px] uppercase text-slate-500">Target Incident</label>
                <select
                  value={matchIncidentId}
                  onChange={(e) => handleMatcherIncidentChange(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs outline-none"
                >
                  <option value="">Custom Coordinates</option>
                  {incidents
                    .filter((i) => i.latitude != null && i.longitude != null)
                    .map((inc) => (
                      <option key={inc.id} value={inc.id}>
                        {inc.incident_code} · {inc.type} · {inc.location}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] uppercase text-slate-500">Incident Type</label>
                <select
                  value={matchType}
                  onChange={(e) => setMatchType(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs outline-none"
                >
                  <option value="Flood">Flood</option>
                  <option value="Fire">Fire</option>
                  <option value="Cyclone">Cyclone</option>
                  <option value="Earthquake">Earthquake</option>
                  <option value="Structural">Structural</option>
                  <option value="Infrastructure">Infrastructure</option>
                  <option value="Shelter">Shelter</option>
                  <option value="Medical">Medical</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] uppercase text-slate-500">Latitude</label>
                <input
                  type="number"
                  step="any"
                  value={matchLat}
                  onChange={(e) => {
                    setMatchIncidentId("");
                    setMatchLat(e.target.value);
                  }}
                  className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] uppercase text-slate-500">Longitude</label>
                <input
                  type="number"
                  step="any"
                  value={matchLon}
                  onChange={(e) => {
                    setMatchIncidentId("");
                    setMatchLon(e.target.value);
                  }}
                  className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] uppercase text-slate-500">Radius</label>
                <select
                  value={matchRadius}
                  onChange={(e) => setMatchRadius(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-700/60 bg-[#06131f] px-3 text-xs outline-none"
                >
                  <option value="3000">3 km</option>
                  <option value="5000">5 km</option>
                  <option value="10000">10 km</option>
                  <option value="15000">15 km</option>
                </select>
              </div>
            </div>

            <div className="mb-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={matcherLoading}
                onClick={() => handleRunLiveMatch(false)}
                className="flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-[#021018] hover:bg-cyan-300 disabled:opacity-50"
              >
                <Navigation size={14} />
                {matcherLoading ? "Matching..." : "Match Nearest & Fetch Live OSM"}
              </button>
              <button
                type="button"
                disabled={matcherLoading || !(matcherResult?.live_osm_matches?.length)}
                onClick={() => handleImportLiveItems((matcherResult?.live_osm_matches || []).slice(0, 3))}
                className="flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-400/20 disabled:opacity-40"
              >
                <Plus size={14} />
                Import top 3 facility records
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto pr-1 lg:grid-cols-2">
              <div className="space-y-4">
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Nearest Registry Resources ({matcherResult?.registry_matches?.length || 0})
                  </h3>
                  <div className="space-y-2">
                    {(matcherResult?.registry_matches || []).map((u) => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 p-3"
                      >
                        <div>
                          <div className="text-xs font-semibold">
                            {u.resource_code} · {u.name}{" "}
                            <span className="text-cyan-400">({u.distance_km} km)</span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            {u.match_reason} · {u.available_quantity} free
                          </div>
                        </div>
                        {matchIncidentId && (
                          <button
                            type="button"
                            disabled={matcherLoading}
                            onClick={() => handleAssignMatchedUnit(u)}
                            className="shrink-0 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-semibold text-[#021018] hover:bg-cyan-300 disabled:opacity-50"
                          >
                            Assign
                          </button>
                        )}
                      </div>
                    ))}
                    {!(matcherResult?.registry_matches?.length) && (
                      <p className="text-xs text-slate-500">No available registry units within matched list.</p>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    OpenStreetMap facility directory ({matcherResult?.live_osm_matches?.length || 0})
                  </h3>
                  <div className="space-y-2">
                    {(matcherResult?.live_osm_matches || []).map((osm) => (
                      <div
                        key={osm.osm_id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-cyan-400/25 p-3"
                      >
                        <div>
                          <div className="text-xs font-semibold">
                            {osm.name}{" "}
                            <span className="text-cyan-400">({osm.distance_km} km)</span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            {osm.type} ({osm.category}) · {osm.match_reason}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={matcherLoading}
                          onClick={() => handleImportLiveItems([osm])}
                          className="shrink-0 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-400/20 disabled:opacity-50"
                        >
                          Import
                        </button>
                      </div>
                    ))}
                    {matcherResult?.live_error && (
                      <p className="text-xs text-red-400">{matcherResult.live_error}</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="min-h-[340px]">
                <OperationalMap
                  kicker="FACILITY DISCOVERY MAP"
                  title={
                    matcherResult?.nearest_match
                      ? `Nearest: ${matcherResult.nearest_match.name} (${matcherResult.nearest_match.distance_km} km)`
                      : "Target & nearby resources"
                  }
                  incidents={
                    matchPoint
                      ? [
                          {
                            id: matchIncidentId || "target",
                            title:
                              incidents.find((i) => String(i.id) === String(matchIncidentId))?.title ||
                              `${matchType} Target`,
                            location: `${Number(matchLat).toFixed(4)}, ${Number(matchLon).toFixed(4)}`,
                            severity: incidents.find((incident) => String(incident.id) === String(matchIncidentId))?.severity || "Unknown",
                            status: incidents.find((incident) => String(incident.id) === String(matchIncidentId))?.status || "Target",
                            latitude: Number(matchLat),
                            longitude: Number(matchLon),
                          },
                        ]
                      : incidents
                  }
                  resources={resources.filter(coordinates)}
                  liveResources={matcherResult?.live_osm_matches || []}
                  matchLinks={
                    matchPoint
                      ? [
                          ...(matcherResult?.registry_matches || []).slice(0, 2),
                          ...(matcherResult?.live_osm_matches || []).slice(0, 2),
                        ]
                          .filter(coordinates)
                          .map((r) => ({
                            positions: [
                              [Number(matchLat), Number(matchLon)],
                              coordinates(r),
                            ],
                            label: `Proximity link, not a road route: ${r.name} · ${r.distance_km} km (${r.match_reason})`,
                          }))
                      : []
                  }
                  focus={
                    matchPoint
                      ? [Number(matchLat), Number(matchLon)]
                      : null
                  }
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
