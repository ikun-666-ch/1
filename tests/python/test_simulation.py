import pytest
from app.geo.network import POI
from app.planner.simulation import Scenario,generate_scenario,run_scenario


def test_mid_edge_insertion_counts_committed_travel_and_waiting(line_network) -> None:
    scenario=Scenario([('A','2','4',0),('B','2','4',15)],['0'],42)
    dynamic=run_scenario(line_network,scenario,'dynamic',capacity=2,walking_speed_mps=1)
    assert dynamic['total_distance_m']==40
    assert dynamic['delivery_times_s']=={'A':40,'B':25}
    fcfs=run_scenario(line_network,scenario,'fcfs',capacity=2,walking_speed_mps=1)
    assert fcfs['total_distance_m']==80
    assert fcfs['delivery_times_s']=={'A':40,'B':65}
    assert fcfs['average_delivery_s']==52.5
    assert dynamic['completion_rate']==1


def test_repeated_seed_reproduces_all_strategies_and_scenario_unchanged(line_network) -> None:
    line_network.pois={'P':POI('P','Example pickup','pickup',120.0001,30,'1',0,True),'D':POI('D','Example delivery','delivery',120.0004,30,'4',0,True)}
    scenario=generate_scenario(line_network,10,2,1,42)
    assert scenario==generate_scenario(line_network,10,2,1,42)
    assert scenario!=generate_scenario(line_network,10,2,1,43)
    for strategy in ('fcfs','nearest','dynamic'):
        first=run_scenario(line_network,scenario,strategy,capacity=1)
        second=run_scenario(line_network,scenario,strategy,capacity=1)
        assert first==second
        assert first['order_count']==10
        assert first['load_cv']>=0
        assert first['maximum_delivery_s']>=first['average_delivery_s']>=0


@pytest.mark.parametrize('orders,couriers,rate',[(0,1,1),(1,0,1),(1,1,0),(1,1,float('nan'))])
def test_invalid_simulation_inputs(line_network,orders,couriers,rate) -> None:
    with pytest.raises(ValueError):generate_scenario(line_network,orders,couriers,rate,42)
