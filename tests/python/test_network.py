import json
from pathlib import Path
import networkx as nx
import numpy as np
import pytest
from shapely.geometry import LineString
from app.geo.graph import GEOD,graph_from_geojson,load_graph,save_graph,download_osm_graph
from app.geo.network import RoadNetwork


def write_roads(path: Path,coordinates: list) -> Path:
    path.write_text(json.dumps({'type':'FeatureCollection','features':[{'type':'Feature','properties':{'synthetic':True},'geometry':{'type':'LineString','coordinates':c}} for c in coordinates]}))
    return path


def test_crossing_lines_split_into_shared_intersection(tmp_path) -> None:
    path=write_roads(tmp_path/'roads.json',[[[120,30],[120.002,30.002]],[[120,30.002],[120.002,30]]])
    graph=graph_from_geojson(path)
    assert len(graph)==5
    assert graph.number_of_edges()==8
    center=[node for node in graph if graph.degree(node)==8]
    assert len(center)==1
    network=RoadNetwork(graph)
    start=network.nearest_node(120,30)[0];end=network.nearest_node(120,30.002)[0]
    assert center[0] in network.node_path(start,end)
    assert network.distance(start,end)>GEOD.inv(120,30,120,30.002)[2]


def test_curved_geometry_is_retained_and_reversed_correctly(tmp_path) -> None:
    path=write_roads(tmp_path/'roads.json',[[[120,30],[120.001,30.001],[120.002,30]]])
    network=RoadNetwork(graph_from_geojson(path))
    a=network.nearest_node(120,30)[0];b=network.nearest_node(120.002,30)[0]
    forward=network.coordinates(a,b);backward=network.coordinates(b,a)
    assert len(forward)==3
    assert backward==list(reversed(forward))
    assert forward[1]==pytest.approx([120.001,30.001])
    assert network.distance(a,b)>GEOD.inv(120,30,120.002,30)[2]*1.3
    save_graph(network.graph,tmp_path/'graph.graphml')
    restored=RoadNetwork(load_graph(tmp_path/'graph.graphml'))
    assert restored.coordinates(a,b)==forward
    assert restored.distance(a,b)==pytest.approx(network.distance(a,b))


def test_snapping_limit_rejects_far_points(line_network) -> None:
    with pytest.raises(ValueError):line_network.nearest_node(121,31,max_distance_m=100)


def test_precompute_cache_hit_and_graph_change_invalidates_cache(line_network,tmp_path) -> None:
    pois=tmp_path/'pois.json';pois.write_text(json.dumps([{'id':str(i),'name':f'Example {i}','type':'pickup' if i==0 else 'delivery','longitude':120+i*.0001,'latitude':30} for i in [0,4]]))
    line_network.load_pois(pois)
    first=line_network.precompute(tmp_path/'cache.npz').copy()
    assert first[0,1]==40 and not line_network.cache_hit
    other=RoadNetwork(line_network.graph.copy());other.load_pois(pois)
    np.testing.assert_array_equal(other.precompute(tmp_path/'cache.npz'),first)
    assert other.cache_hit
    graph=line_network.graph.copy();graph['0']['1'][0]['length']=20
    changed=RoadNetwork(graph);changed.load_pois(pois)
    assert changed.precompute(tmp_path/'cache.npz')[0,1]==50
    assert not changed.cache_hit


def test_disconnected_pois_fail_loudly(tmp_path) -> None:
    path=write_roads(tmp_path/'roads.json',[[[120,30],[120.001,30]],[[120.01,30],[120.011,30]]])
    net=RoadNetwork(graph_from_geojson(path))
    pois=tmp_path/'pois.json';pois.write_text(json.dumps([{'id':str(i),'name':'Example','type':'delivery','longitude':x,'latitude':30} for i,x in enumerate([120,120.01])]))
    net.load_pois(pois)
    with pytest.raises(ValueError,match='Disconnected'):net.precompute()


def test_parallel_edges_choose_shortest_geometry(line_network) -> None:
    graph=line_network.graph
    graph.add_edge('0','1',length=30,geometry=LineString([(120,30),(120.0001,30.001),(120.0001,30)]))
    assert line_network.distance('0','1')==10
    assert len(line_network.coordinates('0','1'))==2


def test_no_unconfigured_real_osm_download() -> None:
    with pytest.raises(ValueError,match='Configure your real campus'):download_osm_graph({'bbox':None,'center':None})


def test_cache_hit_serves_poi_pairs_without_dijkstra(line_network,tmp_path,monkeypatch) -> None:
    pois=tmp_path/'pois.json';pois.write_text(json.dumps([{'id':str(i),'name':'Example','type':'delivery','longitude':120+i*.0001,'latitude':30} for i in [0,4]]))
    line_network.load_pois(pois);line_network.precompute(tmp_path/'cache.npz')
    restored=RoadNetwork(line_network.graph.copy());restored.load_pois(pois);restored.precompute(tmp_path/'cache.npz')
    assert restored.cache_hit
    def forbidden(*args,**kwargs):raise AssertionError('POI pair should use precomputed matrix')
    monkeypatch.setattr(nx,'single_source_dijkstra_path_length',forbidden)
    assert restored.distance('0','4')==40
