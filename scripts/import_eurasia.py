#!/usr/bin/env python3
"""Download sourced Eurasia University boundary + local OSM walking data.

No navigation API is used. Existing graph files are changed only after the
new graph and configured reference POIs pass validation.
"""
from pathlib import Path
import argparse
import json
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import requests
import yaml
from app.geo.graph import download_osm_graph,save_graph
from app.geo.network import RoadNetwork


def main() -> None:
    root=Path(__file__).resolve().parents[1]
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',type=Path,default=root/'config/campus.yaml')
    args=parser.parse_args()
    config=yaml.safe_load(args.config.read_text(encoding='utf-8'))
    response=requests.get('https://nominatim.openstreetmap.org/lookup',params={'osm_ids':'W246285594','format':'jsonv2','polygon_geojson':1},headers={'User-Agent':'QingheCampusRoutingResearch/0.2'},timeout=30)
    response.raise_for_status();items=response.json()
    if len(items)!=1 or items[0].get('osm_id')!=246285594 or items[0].get('geojson',{}).get('type')!='Polygon':
        raise ValueError('Expected verified Eurasia University OSM polygon')
    import osmnx as ox
    ox.settings.requests_timeout=45
    ox.settings.overpass_rate_limit=False
    ox.settings.cache_folder=str(root/'data/osm_cache')
    graph=download_osm_graph(config['osm'])
    graph.graph.update(campus='西安欧亚学院',license='ODbL-1.0')
    net=RoadNetwork(graph);net.load_pois(root/config['pois_path'],config.get('max_snap_distance_m',100));net.precompute(root/config['cache_path'])
    folder=root/'data/eurasia';folder.mkdir(parents=True,exist_ok=True)
    boundary={'type':'FeatureCollection','features':[{'type':'Feature','properties':{'name':'西安欧亚学院','osm_type':'way','osm_id':246285594,'source':'https://www.openstreetmap.org/way/246285594','coordinate_system':'WGS84','license':'ODbL-1.0'},'geometry':items[0]['geojson']}]}
    (folder/'campus_boundary.geojson').write_text(json.dumps(boundary,ensure_ascii=False,indent=2)+'\n')
    save_graph(graph,root/config['graph_path'])
    print(f'Imported {len(graph)} real OSM nodes, {graph.number_of_edges()} directed edges. Run scripts/export_campus_map.py next.')


if __name__=='__main__':main()
