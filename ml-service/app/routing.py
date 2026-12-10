"""Classical road-network routing (Dijkstra / A*) over OSMnx graphs with damage penalties."""

import logging
import math
import time
from typing import Any, Dict, List, Optional, Tuple

import networkx as nx
import osmnx as ox
from app.overpass import bounded_overpass, endpoints_for_point, serialized_osmnx
from shapely.geometry import LineString, shape

from app.certainty import confidence_to_certainty, weakest_certainty

logger = logging.getLogger(__name__)

# Damage multiplier lookup: (damage_class, certainty) -> float multiplier or None (blocked)
DAMAGE_PENALTY_TABLE: Dict[Tuple[str, str], Optional[float]] = {
    ("destroyed", "confirmed"): None,
    ("destroyed", "likely"): 6.0,
    ("destroyed", "unknown"): 2.5,
    ("major-damage", "confirmed"): 4.0,
    ("major-damage", "likely"): 3.0,
    ("major-damage", "unknown"): 1.75,
    ("minor-damage", "confirmed"): 1.8,
    ("minor-damage", "likely"): 1.4,
    ("minor-damage", "unknown"): 1.15,
    ("no-damage", "confirmed"): 1.0,
    ("no-damage", "likely"): 1.0,
    ("no-damage", "unknown"): 1.0,
}

# Simple in-memory cache of raw OSMnx MultiDiGraphs keyed by rounded bbox
_GRAPH_CACHE: Dict[Tuple[float, float, float, float], nx.MultiDiGraph] = {}


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in meters."""
    r = 6371000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def parse_damage_zones(damage_geojson: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Convert GeoJSON FeatureCollection or feature list into buffered Shapely damage zones."""
    if not damage_geojson:
        return []

    features = (
        damage_geojson.get("features", [])
        if isinstance(damage_geojson, dict)
        else list(damage_geojson)
    )

    zones: List[Dict[str, Any]] = []
    for feat in features:
        geom_raw = feat.get("geometry")
        props = feat.get("properties") or {}
        if not geom_raw:
            continue
        try:
            geom = shape(geom_raw)
        except Exception:
            continue
        if geom.is_empty:
            continue

        damage_class = str(props.get("damage_class", "no-damage")).lower()
        if damage_class == "no-damage":
            continue
        certainty = str(props.get("certainty", "unknown")).lower()
        if certainty not in ("confirmed", "likely", "unknown"):
            certainty = "unknown"
        if certainty == "confirmed" and (props.get("verification_status") == "unverified" or props.get("assessment_source") == "image_model"):
            certainty = "likely"

        # Buffer ~12m (~0.00011 deg) so roads bordering damaged footprints are weighted
        zones.append(
            {
                "geom": geom.buffer(0.00011),
                "damage_class": damage_class,
                "certainty": certainty,
            }
        )
    return zones


@serialized_osmnx
def get_road_graph(bbox: Tuple[float, float, float, float]) -> nx.MultiDiGraph:
    """Fetch (and cache) the drivable road graph via OSMnx for (min_lon, min_lat, max_lon, max_lat)."""
    cache_key = tuple(round(v, 6) for v in bbox)
    cached = _GRAPH_CACHE.get(cache_key)
    if cached is not None and time.monotonic() - cached.graph.get("cached_monotonic", 0) < 900:
        return cached

    endpoints = endpoints_for_point((bbox[1] + bbox[3]) / 2, (bbox[0] + bbox[2]) / 2)

    last_exc: Exception | None = None
    graph = None
    for ep in endpoints:
        try:
            with bounded_overpass(ep):
                graph = ox.graph_from_bbox(bbox=bbox, network_type="drive", simplify=True)
            if graph is not None and len(graph.nodes) > 0:
                graph.graph["overpass_endpoint"] = ep
                break
            graph = None
        except Exception as exc:
            graph = None
            last_exc = exc
            logger.warning("Overpass mirror %s failed for %s: %s", ep, bbox, exc)

    if graph is None:
        raise last_exc or RuntimeError("All Overpass mirrors failed")

    if len(_GRAPH_CACHE) >= 24:
        _GRAPH_CACHE.pop(next(iter(_GRAPH_CACHE)))
    graph.graph["cached_monotonic"] = time.monotonic()
    _GRAPH_CACHE[cache_key] = graph
    return graph


def find_nearest_node(graph: nx.Graph, lat: float, lon: float) -> Any:
    """Find nearest graph node to (lat, lon)."""
    if graph.graph.get("crs") is not None:
        try:
            return ox.nearest_nodes(graph, X=lon, Y=lat)
        except Exception:
            pass

    best_node = None
    best_dist = float("inf")
    for node_id, data in graph.nodes(data=True):
        n_lat = data.get("y")
        n_lon = data.get("x")
        if n_lat is None or n_lon is None:
            continue
        d = haversine_m(lat, lon, float(n_lat), float(n_lon))
        if d < best_dist:
            best_dist = d
            best_node = node_id
    if best_node is None:
        raise ValueError("Road graph contains no valid coordinate nodes")
    return best_node


def build_weighted_digraph(
    raw_graph: nx.MultiDiGraph,
    damage_zones: List[Dict[str, Any]],
) -> Tuple[nx.DiGraph, Dict[str, Any]]:
    """Build a directed graph weighted by base distance * damage multiplier, removing blocked edges."""
    digraph = nx.DiGraph()
    for node_id, data in raw_graph.nodes(data=True):
        digraph.add_node(node_id, x=data.get("x"), y=data.get("y"))

    blocked_edges = 0
    penalized_edges = 0
    blocking_certainties: List[str] = []

    for u, v, _key, data in raw_graph.edges(keys=True, data=True):
        u_data = raw_graph.nodes[u]
        v_data = raw_graph.nodes[v]
        if "x" not in u_data or "x" not in v_data:
            continue

        base_length = float(
            data.get("length")
            or haversine_m(u_data["y"], u_data["x"], v_data["y"], v_data["x"])
        )
        edge_geom = data.get("geometry")
        if edge_geom is None:
            edge_geom = LineString([(u_data["x"], u_data["y"]), (v_data["x"], v_data["y"])])

        max_multiplier = 1.0
        is_blocked = False
        intersecting_certainties: List[str] = []

        for zone in damage_zones:
            if edge_geom.intersects(zone["geom"]):
                mult = DAMAGE_PENALTY_TABLE.get((zone["damage_class"], zone["certainty"]), 1.0)
                if mult is None:
                    is_blocked = True
                    blocking_certainties.append(zone["certainty"])
                    break
                if mult > 1.0:
                    intersecting_certainties.append(zone["certainty"])
                    if mult > max_multiplier:
                        max_multiplier = mult

        if is_blocked:
            blocked_edges += 1
            continue

        if max_multiplier > 1.0:
            penalized_edges += 1

        weighted_cost = base_length * max_multiplier
        existing = digraph.get_edge_data(u, v)
        if existing is None or weighted_cost < existing["weight"]:
            digraph.add_edge(
                u,
                v,
                weight=weighted_cost,
                length=base_length,
                multiplier=max_multiplier,
                geometry=edge_geom,
                zone_certainties=intersecting_certainties,
            )

    stats = {
        "blocked_edges_count": blocked_edges,
        "penalized_edges_count": penalized_edges,
        "blocking_certainties": blocking_certainties,
    }
    return digraph, stats


def default_bbox_for_points(
    points: List[Tuple[float, float]],
    pad_deg: float = 0.006,
) -> Tuple[float, float, float, float]:
    lats = [p[0] for p in points]
    lons = [p[1] for p in points]
    return (
        min(lons) - pad_deg,
        min(lats) - pad_deg,
        max(lons) + pad_deg,
        max(lats) + pad_deg,
    )


def solve_shortest_path_on_digraph(
    digraph: nx.DiGraph,
    stats: Dict[str, Any],
    start: Tuple[float, float],
    end: Tuple[float, float],
    algorithm: str = "astar",
) -> Dict[str, Any]:
    """Run Dijkstra or A* on a pre-built weighted digraph between start and end (lat, lon)."""
    from fastapi import HTTPException
    if digraph.number_of_nodes() == 0:
        raise HTTPException(status_code=422, detail="No drivable road nodes found in this area.")
    orig_node = find_nearest_node(digraph, start[0], start[1])
    dest_node = find_nearest_node(digraph, end[0], end[1])

    for point, node in [(start, orig_node), (end, dest_node)]:
        data = digraph.nodes[node]
        if haversine_m(point[0], point[1], data["y"], data["x"]) > 1000:
            raise HTTPException(status_code=422, detail="Endpoint is more than 1 km from the road graph. Verify coordinates and access.")

    algo = (algorithm or "astar").strip().lower()
    if algo not in ("astar", "dijkstra"):
        algo = "astar"

    try:
        if orig_node == dest_node:
            node_path = [orig_node]
        elif algo == "dijkstra":
            node_path = nx.dijkstra_path(digraph, orig_node, dest_node, weight="weight")
        else:
            dest_y = float(digraph.nodes[dest_node]["y"])
            dest_x = float(digraph.nodes[dest_node]["x"])

            def heuristic(n1: Any, _n2: Any) -> float:
                n_data = digraph.nodes[n1]
                return haversine_m(float(n_data["y"]), float(n_data["x"]), dest_y, dest_x)

            node_path = nx.astar_path(
                digraph, orig_node, dest_node, heuristic=heuristic, weight="weight"
            )
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        # A disconnected/directional OSM graph is not a field observation of closure.
        certainty, confidence = "unknown", 0.0
        return {
            "reachable": False,
            "algorithm": algo,
            "graph_source": "osmnx",
            "distance_km": None,
            "weighted_cost": None,
            "eta_minutes": None,
            "road_status": "No Route Found",
            "blocked_edges_avoided": stats["blocked_edges_count"],
            "penalized_edges_on_route": 0,
            "coordinates": [],
            "geojson": None,
            "certainty": certainty,
            "confidence": confidence,
            "message": "No route was found in the available road graph under the supplied constraints. This does not confirm a road closure.",
        }

    coords: List[List[float]] = []
    total_length_m = 0.0
    total_weighted = 0.0
    penalized_on_route = 0
    route_certainties: List[str] = []

    for idx in range(len(node_path) - 1):
        u = node_path[idx]
        v = node_path[idx + 1]
        edge = digraph.get_edge_data(u, v)
        total_length_m += float(edge["length"])
        total_weighted += float(edge["weight"])
        if float(edge.get("multiplier", 1.0)) > 1.0:
            penalized_on_route += 1
        route_certainties.extend(edge.get("zone_certainties") or [])

        geom = edge.get("geometry")
        if geom is not None:
            pts = [[round(lat, 6), round(lon, 6)] for lon, lat in geom.coords]
            # OSM bidirectional edges can share a LineString with one orientation.
            # Orient each geometry in the traversal direction before joining legs.
            if len(pts) >= 2:
                source = digraph.nodes[u]
                if haversine_m(source["y"], source["x"], *pts[-1]) < haversine_m(source["y"], source["x"], *pts[0]):
                    pts.reverse()
            if coords and pts and coords[-1] == pts[0]:
                coords.extend(pts[1:])
            else:
                coords.extend(pts)

    if not coords:
        raise HTTPException(status_code=422, detail="Endpoints snap to the same road node; a distinct road route cannot be computed.")

    distance_km = round(total_length_m / 1000.0, 3)
    # Emergency vehicle average speed ~35 km/h (~583 m/min), slowed proportionally by damage penalty
    effective_km = max(distance_km, total_weighted / 1000.0)
    eta_minutes = max(1, round((effective_km / 35.0) * 60.0))

    road_status = "Partial Blockage" if penalized_on_route > 0 else "Unverified"
    # Road topology and building classifications are not observations of road passability.
    certainty = "unknown"
    confidence = 0.0

    geojson_feature = {
        "type": "Feature",
        "geometry": {
            "type": "LineString",
            "coordinates": [[lon, lat] for lat, lon in coords],
        },
        "properties": {
            "distance_km": distance_km,
            "eta_minutes": eta_minutes,
            "road_status": road_status,
            "certainty": certainty,
            "confidence": confidence,
            "algorithm": algo,
        },
    }

    return {
        "reachable": True,
        "algorithm": algo,
        "graph_source": "osmnx",
        "distance_km": distance_km,
        "weighted_cost": round(total_weighted, 2),
        "eta_minutes": eta_minutes,
        "road_status": road_status,
        "blocked_edges_avoided": stats["blocked_edges_count"],
        "penalized_edges_on_route": penalized_on_route,
        "coordinates": coords,
        "geojson": geojson_feature,
        "certainty": certainty,
        "confidence": confidence,
        "message": "Advisory road-network route. Road passability is unverified; ETA assumes 35 km/h before damage penalties.",
    }


def compute_safe_route(
    start: Tuple[float, float],
    end: Tuple[float, float],
    bbox: Optional[Tuple[float, float, float, float]] = None,
    damage_geojson: Optional[Dict[str, Any]] = None,
    algorithm: str = "astar",
    raw_graph: Optional[nx.MultiDiGraph] = None,
    fallback_on_osm_error: bool = False,
) -> Dict[str, Any]:
    """Compute shortest safe route between start=(lat, lon) and end=(lat, lon)."""
    from fastapi import HTTPException
    for lat, lon in [start, end]:
        if not math.isfinite(lat) or not math.isfinite(lon) or abs(lat) > 90 or abs(lon) > 180:
            raise HTTPException(status_code=422, detail="Invalid endpoint coordinates.")
    resolved_bbox = bbox or default_bbox_for_points([start, end])
    if resolved_bbox[2] - resolved_bbox[0] > 0.6 or resolved_bbox[3] - resolved_bbox[1] > 0.6:
        raise HTTPException(status_code=422, detail="Route area too large. Use endpoints within one local response area.")
    damage_zones = parse_damage_zones(damage_geojson)

    graph = raw_graph
    if graph is None:
        try:
            graph = get_road_graph(resolved_bbox)
        except Exception as exc:
            logger.warning("OSMnx graph_from_bbox failed for %s: %s", resolved_bbox, exc)
            from fastapi import HTTPException
            raise HTTPException(status_code=503, detail="Road network unavailable. No route was generated; retry when OpenStreetMap is reachable.") from exc

    digraph, stats = build_weighted_digraph(graph, damage_zones)
    return solve_shortest_path_on_digraph(digraph, stats, start, end, algorithm=algorithm)
