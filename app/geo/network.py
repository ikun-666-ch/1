"""POI snapping, keyed distance caches and actual edge geometry restoration."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from math import inf, isfinite
from pathlib import Path
from typing import Any

import networkx as nx
import numpy as np
from shapely.geometry import LineString
from .graph import GEOD, load_graph


@dataclass(frozen=True)
class POI:
    id: str
    name: str
    type: str
    longitude: float
    latitude: float
    node: str
    snap_distance_m: float
    example: bool = False


class RoadNetwork:
    """WGS84 graph, meter distances; coordinate sequences use [longitude, latitude]."""

    def __init__(self, graph: nx.MultiDiGraph) -> None:
        if not graph.nodes:
            raise ValueError("Graph is empty")
        self.graph = graph
        self.pois: dict[str, POI] = {}
        self.poi_matrix: np.ndarray = np.empty((0, 0))
        self._distances: dict[str, dict[str, float]] = {}
        self.cache_hit = False
        self._poi_indices: dict[str, int] = {}
        for _, _, attrs in graph.edges(data=True):
            if not isfinite(float(attrs["length"])) or float(attrs["length"]) <= 0:
                raise ValueError("Invalid edge length")

    def nearest_node(self, longitude: float, latitude: float, max_distance_m: float = inf) -> tuple[str, float]:
        if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
            raise ValueError("Invalid POI coordinate")
        best_node, best_distance = "", inf
        for node, attrs in self.graph.nodes(data=True):
            distance = GEOD.inv(longitude, latitude, attrs["x"], attrs["y"])[2]
            if distance < best_distance:
                best_node, best_distance = str(node), distance
        if best_distance > max_distance_m:
            raise ValueError(f"Point is {best_distance:.1f}m from graph; exceeds {max_distance_m}m snapping limit")
        return best_node, best_distance

    def load_pois(self, path: str | Path, max_snap_distance_m: float = 100) -> None:
        result: dict[str, POI] = {}
        for item in json.loads(Path(path).read_text(encoding="utf-8")):
            ident = str(item["id"])
            if ident in result:
                raise ValueError(f"Duplicate POI id: {ident}")
            node, distance = self.nearest_node(float(item["longitude"]), float(item["latitude"]), max_snap_distance_m)
            result[ident] = POI(ident, item["name"], item["type"], item["longitude"], item["latitude"], node, distance, item.get("example", False))
        if not result:
            raise ValueError("POIs are empty")
        self.pois = result
        self.poi_matrix = np.empty((0, 0))
        self._poi_indices = {p.node: i for i, p in enumerate(result.values())}

    def _fingerprint(self) -> str:
        nodes = sorted((str(n), float(a["x"]), float(a["y"])) for n, a in self.graph.nodes(data=True))
        edges = sorted((str(u), str(v), str(k), float(a["length"]), str(a.get("geometry", ""))) for u, v, k, a in self.graph.edges(keys=True, data=True))
        pois = [(p.id, p.node) for p in self.pois.values()]
        return hashlib.sha256(json.dumps([nodes, edges, pois]).encode()).hexdigest()

    def precompute(self, cache_path: str | Path | None = None) -> np.ndarray:
        """Eagerly calculate all POI pairs; reject disconnected POIs explicitly."""
        if not self.pois:
            raise ValueError("Load POIs before precomputing")
        key = self._fingerprint()
        path = Path(cache_path) if cache_path is not None else None
        self.cache_hit = False
        if path is not None and path.exists():
            try:
                with np.load(path, allow_pickle=False) as cached:
                    matrix = cached["matrix"]
                    if str(cached["key"].item()) == key and matrix.shape == (len(self.pois), len(self.pois)) and np.isfinite(matrix).all():
                        self.poi_matrix = matrix.copy()
                        self.cache_hit = True
                        return self.poi_matrix
            except (ValueError, KeyError, OSError, EOFError):
                pass
        points = list(self.pois.values())
        matrix = np.array([[self.distance(a.node, b.node) for b in points] for a in points], dtype=float)
        if not np.isfinite(matrix).all():
            bad = np.argwhere(~np.isfinite(matrix))[0]
            raise ValueError(f"Disconnected POIs: {points[bad[0]].id} → {points[bad[1]].id}")
        self.poi_matrix = matrix
        if path is not None:
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_suffix('.tmp.npz')
            np.savez_compressed(temporary, matrix=matrix, key=np.array(key))
            temporary.replace(path)
        return matrix

    def distance(self, start: str, end: str) -> float:
        if start not in self.graph or end not in self.graph:
            raise ValueError("Route references a missing graph node")
        if self.poi_matrix.shape == (len(self.pois), len(self.pois)) and start in self._poi_indices and end in self._poi_indices:
            return float(self.poi_matrix[self._poi_indices[start], self._poi_indices[end]])
        if start not in self._distances:
            self._distances[start] = nx.single_source_dijkstra_path_length(self.graph, start, weight="length")
        return self._distances[start].get(end, inf)

    def node_path(self, start: str, end: str) -> list[str]:
        return nx.shortest_path(self.graph, start, end, weight="length")

    def edge(self, start: str, end: str) -> dict[str, Any]:
        edges = self.graph.get_edge_data(start, end)
        if not edges:
            raise nx.NetworkXNoPath(f"No edge {start} → {end}")
        return min(edges.values(), key=lambda attrs: float(attrs["length"]))

    def coordinates(self, start: str, end: str) -> list[list[float]]:
        nodes = self.node_path(start, end)
        if len(nodes) == 1:
            p = self.graph.nodes[start]
            return [[float(p["x"]), float(p["y"])]]
        result: list[list[float]] = []
        for u, v in zip(nodes, nodes[1:]):
            origin = self.graph.nodes[u]
            attrs = self.edge(u, v)
            geom = attrs.get("geometry")
            if geom is None:
                destination = self.graph.nodes[v]
                geom = LineString([(origin["x"], origin["y"]), (destination["x"], destination["y"])])
            coords = [[float(x), float(y)] for x, y, *_ in geom.coords]
            if (coords[0][0]-origin["x"])**2+(coords[0][1]-origin["y"])**2 > (coords[-1][0]-origin["x"])**2+(coords[-1][1]-origin["y"])**2:
                coords.reverse()
            if result and result[-1] == coords[0]:
                result.extend(coords[1:])
            else:
                result.extend(coords)
        return result

    @classmethod
    def from_config(cls, config: dict[str, Any], root: Path) -> RoadNetwork:
        network = cls(load_graph(root / config["graph_path"]))
        network.load_pois(root / config["pois_path"], config.get("max_snap_distance_m", 100))
        network.precompute(root / config["cache_path"])
        return network
