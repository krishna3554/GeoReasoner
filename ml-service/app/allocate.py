"""Classical resource-to-incident allocation via SciPy Hungarian or Google OR-Tools CVRP."""

import logging
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from ortools.constraint_solver import pywrapcp, routing_enums_pb2
from scipy.optimize import linear_sum_assignment

from app.certainty import (
    aggregate_confidence_and_certainty,
    resolve_confidence_and_certainty,
    weakest_certainty,
)
from app.routing import (
    build_weighted_digraph,
    compute_safe_route,
    default_bbox_for_points,
    get_road_graph,
    haversine_m,
    parse_damage_zones,
    solve_shortest_path_on_digraph,
)

logger = logging.getLogger(__name__)

DAMAGE_PRIORITY_WEIGHT = {
    "destroyed": 4.0,
    "major-damage": 3.0,
    "minor-damage": 2.0,
    "no-damage": 1.0,
}

SEVERITY_PRIORITY_WEIGHT = {
    "SEVERE": 4.0,
    "CRITICAL": 4.0,
    "HIGH": 3.0,
    "MEDIUM": 2.0,
    "LOW": 1.0,
}


def incident_priority_weight(incident: Dict[str, Any]) -> float:
    damage_class = str(incident.get("damage_class") or "").strip().lower()
    if damage_class in DAMAGE_PRIORITY_WEIGHT:
        return DAMAGE_PRIORITY_WEIGHT[damage_class]
    severity = str(incident.get("severity") or "MEDIUM").strip().upper()
    return SEVERITY_PRIORITY_WEIGHT.get(severity, 2.0)


def _compatible(unit, incident):
    required = {str(cap).strip().lower() for cap in incident.get("required_capabilities") or []}
    available = {str(cap).strip().lower() for cap in unit.get("capabilities") or []}
    # Explicit capability requirements cannot be satisfied by unknown capability.
    if str(unit.get("status") or "Available").strip().lower() not in ("available", "active", "limited", "en route", "deployed"):
        return False
    if unit.get("availability_verified") is False and (unit.get("source") or "registry") != "registry":
        return False
    if unit.get("country") and incident.get("country") and unit["country"] != incident["country"]:
        return False
    return not required or bool(required & available)


def _compute_route_matrix(
    units: List[Dict[str, Any]],
    incidents: List[Dict[str, Any]],
    damage_geojson: Optional[Dict[str, Any]] = None,
    raw_graph: Any = None,
) -> Tuple[Dict[Tuple[int, int], Dict[str, Any]], np.ndarray]:
    """
    Build pairwise route metrics between unit i and location j.
    Locations index space: [0..U-1] = units, [U..U+I-1] = incidents.
    """
    all_points: List[Tuple[float, float]] = [
        (float(u["latitude"]), float(u["longitude"])) for u in units
    ] + [(float(inc["latitude"]), float(inc["longitude"])) for inc in incidents]

    damage_zones = parse_damage_zones(damage_geojson)
    digraph = None
    stats = None

    if all_points:
        bbox = default_bbox_for_points(all_points, pad_deg=0.015)
        span_ok = (bbox[2] - bbox[0]) <= 0.6 and (bbox[3] - bbox[1]) <= 0.6
        if raw_graph is not None:
            digraph, stats = build_weighted_digraph(raw_graph, damage_zones)
        elif span_ok:
            try:
                graph = get_road_graph(bbox)
                digraph, stats = build_weighted_digraph(graph, damage_zones)
            except Exception as exc:
                logger.warning("Shared OSMnx graph unavailable during allocation: %s", exc)

    n_total = len(all_points)
    dist_matrix_m = np.zeros((n_total, n_total), dtype=np.float64)
    route_details: Dict[Tuple[int, int], Dict[str, Any]] = {}
    regional_graphs: Dict[Tuple[float, float], Optional[Tuple[Any, Any]]] = {}
    regional_errors: List[str] = []

    for i in range(n_total):
        for j in range(n_total):
            if i == j:
                continue
            p_i = all_points[i]
            p_j = all_points[j]
            local_pair = abs(p_i[0] - p_j[0]) <= 0.45 and abs(p_i[1] - p_j[1]) <= 0.45

            if digraph is not None and stats is not None:
                try:
                    res = solve_shortest_path_on_digraph(digraph, stats, p_i, p_j, algorithm="astar")
                except Exception as exc:
                    from fastapi import HTTPException
                    if not isinstance(exc, HTTPException) or exc.status_code != 422:
                        raise
                    res = {"reachable": False, "distance_km": None, "certainty": "unknown", "road_status": "Unresolved", "coordinates": []}
            elif not span_ok and local_pair:
                pair_bbox = default_bbox_for_points([p_i, p_j], pad_deg=0.015)
                region_key = (round((p_i[0] + p_j[0]) / 2.0, 1), round((p_i[1] + p_j[1]) / 2.0, 1))
                if region_key not in regional_graphs:
                    try:
                        # Include nearby points belonging to the same local operational cluster
                        cluster_pts = [
                            pt for pt in all_points
                            if abs(pt[0] - region_key[0]) <= 0.35 and abs(pt[1] - region_key[1]) <= 0.35
                        ] or [p_i, p_j]
                        cluster_bbox = default_bbox_for_points(cluster_pts, pad_deg=0.015)
                        graph = get_road_graph(cluster_bbox if (cluster_bbox[2] - cluster_bbox[0]) <= 0.6 and (cluster_bbox[3] - cluster_bbox[1]) <= 0.6 else pair_bbox)
                        regional_graphs[region_key] = build_weighted_digraph(graph, damage_zones)
                    except Exception as exc:
                        regional_graphs[region_key] = None
                        regional_errors.append(str(exc))
                        logger.warning("Regional road graph unavailable for %s: %s", region_key, exc)

                region_entry = regional_graphs.get(region_key)
                if region_entry is not None:
                    reg_digraph, reg_stats = region_entry
                    try:
                        res = solve_shortest_path_on_digraph(reg_digraph, reg_stats, p_i, p_j, algorithm="astar")
                    except Exception as exc:
                        from fastapi import HTTPException
                        if not isinstance(exc, HTTPException) or exc.status_code != 422:
                            raise
                        res = {"reachable": False, "distance_km": None, "certainty": "unknown", "road_status": "Unresolved", "coordinates": []}
                else:
                    res = {"reachable": False, "distance_km": None}
            elif span_ok:
                from fastapi import HTTPException
                raise HTTPException(
                    status_code=503,
                    detail="Road network unavailable or operation area too large. Allocation requires verified endpoint coordinates in one local response area; no straight-line substitute is used.",
                )
            else:
                # Cross-region pairs (>0.45 deg apart) are left unreachable rather than using straight lines
                res = {"reachable": False, "distance_km": None}

            if res["reachable"] and res["distance_km"] is not None:
                dist_m = max(1.0, float(res["distance_km"]) * 1000.0)
            else:
                # Unreachable via passable roads -> prohibitive cost
                dist_m = 1e9

            dist_matrix_m[i, j] = dist_m
            if i < len(units) and j >= len(units):
                route_details[(i, j - len(units))] = res
            # Matrix indices identify the actual previous stop in a multi-stop tour.
            route_details[("leg", i, j)] = res

    if regional_errors and not any(v is not None for v in regional_graphs.values()):
        from fastapi import HTTPException
        raise HTTPException(
            status_code=503,
            detail=f"Road network unavailable for regional allocation: {regional_errors[0]}. No straight-line substitute is used.",
        )

    return route_details, dist_matrix_m


def _solve_hungarian(
    units: List[Dict[str, Any]],
    incidents: List[Dict[str, Any]],
    route_details: Dict[Tuple[int, int], Dict[str, Any]],
    dist_matrix_m: np.ndarray,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """One-to-one optimal matching via scipy.optimize.linear_sum_assignment."""
    n_u = len(units)
    n_i = len(incidents)
    cost_matrix = np.zeros((n_u, n_i), dtype=np.float64)

    for i in range(n_u):
        unit_cap = int(units[i].get("capacity", 1))
        for j in range(n_i):
            inc_demand = int(incidents[j].get("demand", 1))
            dist_m = dist_matrix_m[i, n_u + j]
            if dist_m >= 1e8 or inc_demand > unit_cap or not _compatible(units[i], incidents[j]):
                cost_matrix[i, j] = 1e9
            else:
                prio = incident_priority_weight(incidents[j])
                cost_matrix[i, j] = (dist_m / 1000.0 + 0.1) / prio

    row_ind, col_ind = linear_sum_assignment(cost_matrix)

    assigned_incident_indices = set()
    assignments: List[Dict[str, Any]] = []

    for u_idx, i_idx in zip(row_ind.tolist(), col_ind.tolist()):
        if cost_matrix[u_idx, i_idx] >= 1e8:
            continue
        unit = units[u_idx]
        inc = incidents[i_idx]
        route = route_details.get((u_idx, i_idx), {})
        inc_conf, inc_cert = resolve_confidence_and_certainty(
            inc.get("confidence"), inc.get("certainty"), default_confidence=0.0
        )
        route_cert = route.get("certainty", "unknown")
        route_conf = float(route.get("confidence", 0.5))
        pair_cert = weakest_certainty([inc_cert, route_cert])
        pair_conf = round(min(inc_conf, route_conf), 4)

        assigned_incident_indices.add(i_idx)
        assignments.append(
            {
                "unit_id": unit["id"],
                "unit_name": unit.get("name") or str(unit["id"]),
                "unit_lat": float(unit["latitude"]),
                "unit_lon": float(unit["longitude"]),
                "incident_id": inc["id"],
                "incident_title": inc.get("title") or str(inc["id"]),
                "incident_lat": float(inc["latitude"]),
                "incident_lon": float(inc["longitude"]),
                "priority_score": incident_priority_weight(inc),
                "demand": int(inc.get("demand", 1)),
                "stop_order": 1,
                "route_distance_km": route.get("distance_km"),
                "eta_minutes": route.get("eta_minutes"),
                "road_status": route.get("road_status", "Unverified"),
                "route_coordinates": route.get("coordinates", []),
                "certainty": pair_cert,
                "confidence": pair_conf,
                "solver": "scipy_hungarian",
            }
        )

    unassigned = [
        {
            "incident_id": incidents[j]["id"],
            "incident_title": incidents[j].get("title") or str(incidents[j]["id"]),
            "reason": "No compatible available unit with sufficient capacity and a computed road route",
        }
        for j in range(n_i)
        if j not in assigned_incident_indices
    ]
    return assignments, unassigned


def _solve_ortools_vrp(
    units: List[Dict[str, Any]],
    incidents: List[Dict[str, Any]],
    route_details: Dict[Tuple[int, int], Dict[str, Any]],
    dist_matrix_m: np.ndarray,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Capacitated multi-stop dispatch via Google OR-Tools VRP solver."""
    n_u = len(units)
    n_i = len(incidents)
    sink_node = n_u + n_i
    num_locations = n_u + n_i + 1

    starts = list(range(n_u))
    ends = [sink_node] * n_u

    manager = pywrapcp.RoutingIndexManager(num_locations, n_u, starts, ends)
    routing = pywrapcp.RoutingModel(manager)
    for origin in range(n_u + n_i):
        for destination in range(n_u, n_u + n_i):
            if origin != destination and dist_matrix_m[origin, destination] >= 1e8:
                routing.NextVar(manager.NodeToIndex(origin)).RemoveValue(manager.NodeToIndex(destination))

    def distance_callback(from_index: int, to_index: int) -> int:
        from_node = manager.IndexToNode(from_index)
        to_node = manager.IndexToNode(to_index)
        if from_node == sink_node or to_node == sink_node:
            return 0
        val = dist_matrix_m[from_node, to_node]
        if val >= 1e8:
            return 10_000_000
        # Weight arc cost inversely by destination incident priority so higher priority comes first
        if n_u <= to_node < n_u + n_i:
            prio = incident_priority_weight(incidents[to_node - n_u])
            return max(1, int(round(val / prio)))
        return max(1, int(round(val)))

    transit_cb = routing.RegisterTransitCallback(distance_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_cb)

    demands = [0] * n_u + [max(1, int(inc.get("demand", 1))) for inc in incidents] + [0]
    capacities = [max(1, int(u.get("capacity", 1))) for u in units]

    def demand_callback(from_index: int) -> int:
        return demands[manager.IndexToNode(from_index)]

    demand_cb = routing.RegisterUnaryTransitCallback(demand_callback)
    routing.AddDimensionWithVehicleCapacity(
        demand_cb,
        0,
        capacities,
        True,
        "Capacity",
    )

    for j, inc in enumerate(incidents):
        node_idx = n_u + j
        prio = incident_priority_weight(inc)
        drop_penalty = int(50_000_000 * prio)
        routing.AddDisjunction([manager.NodeToIndex(node_idx)], drop_penalty)
        allowed = [idx for idx, unit in enumerate(units) if _compatible(unit, inc)]
        if allowed:
            for vehicle in range(n_u):
                if vehicle not in allowed:
                    routing.VehicleVar(manager.NodeToIndex(node_idx)).RemoveValue(vehicle)
        else:
            routing.ActiveVar(manager.NodeToIndex(node_idx)).SetValue(0)

    search_params = pywrapcp.DefaultRoutingSearchParameters()
    search_params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    search_params.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    search_params.time_limit.FromSeconds(2)

    solution = routing.SolveWithParameters(search_params)
    if solution is None:
        return [], [
            {
                "incident_id": inc["id"],
                "incident_title": inc.get("title") or str(inc["id"]),
                "reason": "OR-Tools VRP found no feasible solution",
            }
            for inc in incidents
        ]

    assignments: List[Dict[str, Any]] = []
    assigned_incident_indices = set()

    for v_idx, unit in enumerate(units):
        index = routing.Start(v_idx)
        prev_node = manager.IndexToNode(index)
        stop_order = 0
        while not routing.IsEnd(index):
            next_index = solution.Value(routing.NextVar(index))
            next_node = manager.IndexToNode(next_index)
            if n_u <= next_node < n_u + n_i:
                i_idx = next_node - n_u
                inc = incidents[i_idx]
                leg_dist_m = dist_matrix_m[prev_node, next_node]
                if leg_dist_m >= 1e8:
                    index = next_index
                    continue
                stop_order += 1
                assigned_incident_indices.add(i_idx)
                leg_dist_km = round(float(leg_dist_m) / 1000.0, 3)

                route = route_details.get(("leg", prev_node, next_node), {})
                inc_conf, inc_cert = resolve_confidence_and_certainty(
                    inc.get("confidence"), inc.get("certainty"), default_confidence=0.0
                )
                route_cert = route.get("certainty", "unknown")
                route_conf = float(route.get("confidence", 0.0))
                pair_cert = weakest_certainty([inc_cert, route_cert])
                pair_conf = round(min(inc_conf, route_conf), 4)
                start_point = ((unit["latitude"], unit["longitude"]) if prev_node < n_u else
                               (incidents[prev_node - n_u]["latitude"], incidents[prev_node - n_u]["longitude"]))

                assignments.append(
                    {
                        "unit_id": unit["id"],
                        "unit_name": unit.get("name") or str(unit["id"]),
                        "unit_lat": float(unit["latitude"]),
                        "unit_lon": float(unit["longitude"]),
                        "incident_id": inc["id"],
                        "incident_title": inc.get("title") or str(inc["id"]),
                        "incident_lat": float(inc["latitude"]),
                        "incident_lon": float(inc["longitude"]),
                        "priority_score": incident_priority_weight(inc),
                        "demand": max(1, int(inc.get("demand", 1))),
                        "stop_order": stop_order,
                        "route_distance_km": leg_dist_km,
                        "eta_minutes": route.get("eta_minutes"),
                        "road_status": route.get("road_status", "Unverified"),
                        "route_coordinates": route.get("coordinates", []),
                        "route_start_lat": float(start_point[0]),
                        "route_start_lon": float(start_point[1]),
                        "certainty": pair_cert,
                        "confidence": pair_conf,
                        "solver": "ortools_vrp",
                    }
                )
                prev_node = next_node
            index = next_index

    unassigned = [
        {
            "incident_id": incidents[j]["id"],
            "incident_title": incidents[j].get("title") or str(incidents[j]["id"]),
            "reason": "Insufficient unit capacity or unreachable route",
        }
        for j in range(n_i)
        if j not in assigned_incident_indices
    ]
    return assignments, unassigned


def solve_allocation(
    units: List[Dict[str, Any]],
    incidents: List[Dict[str, Any]],
    damage_geojson: Optional[Dict[str, Any]] = None,
    raw_graph: Any = None,
) -> Dict[str, Any]:
    """Allocate rescue units to incidents via Hungarian (1-to-1) or OR-Tools VRP (capacitated)."""
    if not units or not incidents:
        return {
            "solver_used": "none",
            "assignments": [],
            "unassigned_incidents": [
                {
                    "incident_id": inc["id"],
                    "incident_title": inc.get("title") or str(inc["id"]),
                    "reason": "No units or incidents supplied",
                }
                for inc in incidents
            ],
            "total_distance_km": 0.0,
            "certainty": "unknown",
            "confidence": 0.0,
        }

    use_vrp = any(int(u.get("capacity", 1)) > 1 for u in units)
    route_details, dist_matrix_m = _compute_route_matrix(
        units, incidents, damage_geojson=damage_geojson, raw_graph=raw_graph
    )

    if use_vrp:
        solver_used = "ortools_vrp"
        assignments, unassigned = _solve_ortools_vrp(
            units, incidents, route_details, dist_matrix_m
        )
    else:
        solver_used = "scipy_hungarian"
        assignments, unassigned = _solve_hungarian(
            units, incidents, route_details, dist_matrix_m
        )

    total_distance_km = round(
        sum(float(a["route_distance_km"]) for a in assignments), 3
    )
    if assignments:
        overall_conf, _ = aggregate_confidence_and_certainty(
            [a["confidence"] for a in assignments]
        )
        overall_cert = weakest_certainty([a["certainty"] for a in assignments])
    else:
        overall_conf, overall_cert = 0.0, "unknown"

    return {
        "solver_used": solver_used,
        "assignments": assignments,
        "unassigned_incidents": unassigned,
        "total_distance_km": total_distance_km,
        "certainty": overall_cert,
        "confidence": overall_conf,
    }
