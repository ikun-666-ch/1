#!/usr/bin/env python3
"""Build configured OSM walking data or node a local hand-drawn GeoJSON."""
from pathlib import Path
import argparse
import json
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import networkx as nx
import yaml
from app.geo.graph import download_osm_graph, graph_from_geojson, save_graph
from app.geo.network import RoadNetwork


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("config/campus.yaml"))
    parser.add_argument("--source", choices=["osm", "geojson"])
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    config = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    source = args.source or config["data_source"]
    graph = download_osm_graph(config["osm"]) if source == "osm" else graph_from_geojson(root / config["geojson_path"])
    network = RoadNetwork(graph)
    network.load_pois(root / config["pois_path"], config.get("max_snap_distance_m", 100))
    network.precompute(root / config["cache_path"])
    # Save only after validation; a bad replacement must not overwrite a valid graph.
    save_graph(graph, root / config["graph_path"])
    print(json.dumps({"source":source,"synthetic":bool(graph.graph.get("synthetic")),"nodes":len(graph),"directed_edges":graph.number_of_edges(),"components":nx.number_weakly_connected_components(graph),"pois":len(network.pois),"matrix_shape":list(network.poi_matrix.shape),"graph_path":config["graph_path"]},ensure_ascii=False,indent=2))


if __name__ == "__main__":
    main()
