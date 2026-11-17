import json
from pathlib import Path
import yaml
from app.geo.graph import load_graph
from app.geo.network import RoadNetwork

ROOT=Path(__file__).resolve().parents[2]


def test_checked_in_real_osm_snapshot_has_campus_coverage_and_no_fake_stations(tmp_path) -> None:
    config=yaml.safe_load((ROOT/'config/campus.yaml').read_text())
    graph=load_graph(ROOT/config['graph_path'])
    assert str(graph.graph['synthetic']).lower()=='false'
    assert graph.graph['source']=='osm'
    assert len(graph)==360
    network=RoadNetwork(graph);network.load_pois(ROOT/config['pois_path'])
    assert network.precompute(tmp_path/'matrix.npz').shape==(3,3)
    assert all(p.type not in ('pickup','delivery') for p in network.pois.values())
    stations=json.loads((ROOT/'config/stations.json').read_text())
    assert all(s['longitude'] is None and s['latitude'] is None for s in stations)
    assert all(not s['routing_enabled'] for s in stations)
    assert len([s for s in stations if s['scope']=='campus'])==3


def test_example_and_real_configs_cannot_silently_mix() -> None:
    example=yaml.safe_load((ROOT/'config/example.yaml').read_text())
    real=yaml.safe_load((ROOT/'config/campus.yaml').read_text())
    assert example['graph_path']!=real['graph_path']
    assert example['pois_path']!=real['pois_path']
    pois=json.loads((ROOT/example['pois_path']).read_text())
    assert len(pois)==8 and all(p['example'] for p in pois)
    assert real['data_source']=='osm'
