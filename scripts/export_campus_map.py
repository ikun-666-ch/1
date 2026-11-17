#!/usr/bin/env python3
"""Export real WGS84 OSM roads and sourced station records for the admin map."""
from pathlib import Path
import argparse
import json
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import networkx as nx
from shapely.geometry import Point, mapping, shape
from app.geo.graph import load_graph


def main() -> None:
    root=Path(__file__).resolve().parents[1]
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--graph',type=Path,default=root/'data/campus_graph.graphml')
    parser.add_argument('--output',type=Path,default=root/'docs/results/campus_map.json')
    args=parser.parse_args()
    graph=load_graph(args.graph)
    boundary=json.loads((root/'data/eurasia/campus_boundary.geojson').read_text())
    polygon=shape(boundary['features'][0]['geometry'])
    roads=[];seen=set()
    for u,v,attrs in graph.edges(data=True):
        geom=attrs.get('geometry')
        coords=list(geom.coords) if geom is not None else [(graph.nodes[u]['x'],graph.nodes[u]['y']),(graph.nodes[v]['x'],graph.nodes[v]['y'])]
        key=min(tuple(coords),tuple(coords[::-1]))
        if key in seen:continue
        seen.add(key)
        roads.append({'type':'Feature','properties':{'length_m':float(attrs['length']),'name':attrs.get('name',''),'highway':attrs.get('highway',''),'source':'OpenStreetMap'},'geometry':{'type':'LineString','coordinates':coords}})
    stations=json.loads((root/'config/stations.json').read_text())
    result={'campus':'西安欧亚学院','coordinate_system':'WGS84','source':'https://www.openstreetmap.org/way/246285594','license':'ODbL-1.0','synthetic':False,
            'discovery_radius_m':1000,'discovery_note':'学校边界外约1公里为初筛范围，未核实站点不声称满足步行距离限制。',
            'center':[34.1794866,108.9186537], 'boundary':boundary,'roads':{'type':'FeatureCollection','features':roads},
            'stations':stations,'references':json.loads((root/'config/pois.json').read_text()),
            'coverage':{'nodes':len(graph),'directed_edges':graph.number_of_edges(),'campus_nodes':sum(polygon.covers(Point(a['x'],a['y'])) for _,a in graph.nodes(data=True)),
                        'components':nx.number_weakly_connected_components(graph),'station_coordinates_verified':sum(s.get('coordinate_status')=='verified' for s in stations)}}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result['coverage'],indent=2))


if __name__=='__main__':main()
