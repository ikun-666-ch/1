from pathlib import Path
import networkx as nx
import pytest
from shapely.geometry import LineString
from app.geo.network import RoadNetwork

ROOT=Path(__file__).resolve().parents[2]


@pytest.fixture
def line_network() -> RoadNetwork:
    graph=nx.MultiDiGraph(crs='EPSG:4326')
    for i in range(5):graph.add_node(str(i),x=120+i*.0001,y=30.0)
    for i in range(4):
        a,b=str(i),str(i+1)
        coords=[(graph.nodes[a]['x'],30),(graph.nodes[b]['x'],30)]
        graph.add_edge(a,b,length=10.,geometry=LineString(coords))
        graph.add_edge(b,a,length=10.,geometry=LineString(coords[::-1]))
    return RoadNetwork(graph)
