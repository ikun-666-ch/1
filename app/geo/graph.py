"""Build walking graphs without any online routing service."""
from __future__ import annotations

import json
from math import isfinite
from pathlib import Path
from typing import Any

import networkx as nx
from pyproj import CRS, Geod, Transformer
from shapely.geometry import LineString, MultiLineString, shape
from shapely import transform
from shapely.ops import unary_union

GEOD = Geod(ellps="WGS84")


def geometry_length(geometry: LineString) -> float:
    """Length in meters along all vertices, not endpoint straight-line distance."""
    return float(GEOD.geometry_length(geometry))


def graph_from_geojson(path: str | Path) -> nx.MultiDiGraph:
    """Node all same-level intersections in a local metric CRS, then return WGS84.

    Input lines represent mutually traversable ground-level walking paths.
    Bridges/tunnels at different levels must be supplied as separate topology.
    """
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    features = payload.get("features", [])
    lines: list[LineString] = []
    for feature in features:
        geom = shape(feature["geometry"])
        if isinstance(geom, LineString):
            lines.append(geom)
        elif isinstance(geom, MultiLineString):
            lines.extend(geom.geoms)
        else:
            raise ValueError("Roads must contain only LineString / MultiLineString")
    if not lines or any(line.is_empty or not line.is_valid for line in lines):
        raise ValueError("Roads contain no valid non-empty lines")
    for line in lines:
        for point in line.coords:
            x, y = point[:2]
            if not isfinite(x) or not isfinite(y) or not (-180 <= x <= 180 and -90 <= y <= 90):
                raise ValueError("Road coordinates must be WGS84")
    bounds = unary_union(lines).bounds
    lon, lat = (bounds[0]+bounds[2])/2, (bounds[1]+bounds[3])/2
    local = CRS.from_proj4(f"+proj=aeqd +lat_0={lat} +lon_0={lon} +datum=WGS84 +units=m")
    forward = Transformer.from_crs(4326, local, always_xy=True).transform
    backward = Transformer.from_crs(local, 4326, always_xy=True).transform
    noded = unary_union([transform(line, forward, interleaved=False) for line in lines])
    parts = [noded] if isinstance(noded, LineString) else list(noded.geoms)
    graph = nx.MultiDiGraph(crs="EPSG:4326", source="geojson", synthetic=all(f.get("properties", {}).get("synthetic", False) for f in features))
    endpoints: dict[tuple[float, float], str] = {}

    def node_id(point: tuple[float, ...]) -> str:
        key = round(point[0], 3), round(point[1], 3)
        if key not in endpoints:
            ident = str(len(endpoints))
            x, y = backward(point[0], point[1])
            graph.add_node(ident, x=float(x), y=float(y))
            endpoints[key] = ident
        return endpoints[key]

    for part in parts:
        if part.length < 0.001:
            continue
        start, end = node_id(part.coords[0]), node_id(part.coords[-1])
        geometry = transform(part, backward, interleaved=False)
        length = geometry_length(geometry)
        if not isfinite(length) or length <= 0:
            raise ValueError("Road length must be finite and positive")
        graph.add_edge(start, end, length=length, geometry=geometry)
        graph.add_edge(end, start, length=length, geometry=LineString(list(geometry.coords)[::-1]))
    if not graph.number_of_edges():
        raise ValueError("No traversable roads found")
    return graph


def download_osm_graph(settings: dict[str, Any]) -> nx.MultiDiGraph:
    """OSM is only a road-data source; routing is always computed locally."""
    import osmnx as ox

    bbox, center = settings.get("bbox"), settings.get("center")
    if bbox is not None and center is not None:
        raise ValueError("Set either osm.bbox or osm.center, not both")
    if bbox is not None:
        west, south, east, north = map(float, bbox)
        if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
            raise ValueError("Invalid bbox: use [west, south, east, north]")
        graph = ox.graph_from_bbox((west, south, east, north), network_type="walk", retain_all=True)
    elif center is not None:
        longitude, latitude = map(float, center)
        radius = float(settings.get("radius_m", 1000))
        if not (-180 <= longitude <= 180 and -90 <= latitude <= 90 and radius > 0):
            raise ValueError("Invalid OSM center or radius")
        graph = ox.graph_from_point((latitude, longitude), dist=radius, network_type="walk", retain_all=True)
    else:
        raise ValueError("Configure your real campus osm.bbox or osm.center before downloading")
    graph = nx.relabel_nodes(graph, lambda node: str(node), copy=True)
    graph.graph.update(source="osm", synthetic=False)
    # Keep disconnected components: POI validation must reveal inaccessible locations.
    graph.remove_edges_from(list(nx.selfloop_edges(graph, keys=True)))
    for u, v, key, attrs in list(graph.edges(keys=True, data=True)):
        geometry = attrs.get("geometry")
        if geometry is None:
            geometry = LineString([(graph.nodes[u]["x"], graph.nodes[u]["y"]), (graph.nodes[v]["x"], graph.nodes[v]["y"])])
        length = geometry_length(geometry)
        if length <= 0 or not isfinite(length):
            graph.remove_edge(u, v, key)
        else:
            attrs.update(geometry=geometry, length=length)
    graph.remove_nodes_from(list(nx.isolates(graph)))
    if not graph.number_of_edges():
        raise ValueError("OSM returned no walking roads")
    return graph


def save_graph(graph: nx.MultiDiGraph, path: str | Path) -> None:
    import osmnx as ox
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    ox.save_graphml(graph, target)


def load_graph(path: str | Path) -> nx.MultiDiGraph:
    import osmnx as ox
    graph = ox.load_graphml(Path(path), node_dtypes={"osmid": str})
    return nx.relabel_nodes(graph, lambda node: str(node), copy=True)
