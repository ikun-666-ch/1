import pytest
from app.domain.states import OrderStatus,transition
from app.planner.engine import Planner
from app.planner.models import Courier,Order
from app.planner.insertion import feasible


def test_global_dispatch_chooses_minimum_incremental_distance(line_network) -> None:
    p=Planner(line_network,[Courier('far','0'),Courier('near','3')])
    assert p.submit(Order('A','3','4'))=='near'
    assert feasible(p.couriers['near'].route,5)


def test_online_and_offline_events_retry_queue_and_release_only_unpicked(line_network) -> None:
    p=Planner(line_network,[Courier('C1','0',online=False),Courier('C2','4',online=False)])
    assert p.submit(Order('A','1','4')) is None
    p.set_online('C1',True)
    assert p.orders['A'].courier_id=='C1'
    p.set_online('C1',False)
    assert p.orders['A'].status==OrderStatus.PENDING
    p.set_online('C2',True)
    assert p.orders['A'].courier_id=='C2'
    c=p.couriers['C2'];c.current_node='1'
    p.complete_stop('C2','A','pickup',10)
    with pytest.raises(ValueError):p.set_online('C2',False)
    assert c.online and p.orders['A'].courier_id=='C2'
    p.set_online('C1',True)
    p.submit(Order('B','0','1',11))
    assert p.orders['A'].courier_id=='C2'
    assert all(not(s.order_id=='A' and s.kind=='pickup') for s in c.route)


def test_cancellation_removes_both_stops_and_rejects_after_pickup(line_network) -> None:
    p=Planner(line_network,[Courier('C','0')])
    p.submit(Order('A','1','4'))
    p.cancel('A')
    assert not p.couriers['C'].route
    assert p.orders['A'].status==OrderStatus.CANCELLED
    p.submit(Order('B','0','4'))
    p.complete_stop('C','B','pickup',1)
    before=p.couriers['C'].route.copy()
    with pytest.raises(ValueError):p.cancel('B')
    assert p.couriers['C'].route==before
    assert p.orders['B'].status==OrderStatus.PICKED


def test_stops_must_be_completed_in_order_and_at_location(line_network) -> None:
    p=Planner(line_network,[Courier('C','0')]);p.submit(Order('A','1','4'))
    with pytest.raises(ValueError):p.complete_stop('C','A','delivery',0)
    with pytest.raises(ValueError):p.complete_stop('C','A','pickup',0)
    p.couriers['C'].current_node='1';p.complete_stop('C','A','pickup',10)
    p.couriers['C'].current_node='4';p.complete_stop('C','A','delivery',40)
    assert p.orders['A'].status==OrderStatus.DELIVERED
    assert p.orders['A'].picked_at==10 and p.orders['A'].delivered_at==40
    assert not p.couriers['C'].route and not p.couriers['C'].carried


def test_route_response_contains_all_segments_times_and_wgs84_geometry(line_network) -> None:
    p=Planner(line_network,[Courier('C','0')],walking_speed_mps=2)
    p.submit(Order('A','1','4'))
    response=p.plan_route('C')
    assert response['coordinate_system']=='WGS84'
    assert response['total_distance_m']==40
    assert response['estimated_duration_s']==20
    assert [s['segment_distance_m'] for s in response['stops']]==[10,30]
    assert response['coordinates'][0]==[120,30]
    assert response['coordinates'][-1]==[120.0004,30]
    assert len(response['coordinates'])==5


def test_duplicates_speed_and_capacity_are_validated(line_network) -> None:
    with pytest.raises(ValueError):Courier('C','0',capacity=0)
    with pytest.raises(ValueError):Planner(line_network,[],walking_speed_mps=0)
    with pytest.raises(ValueError):Planner(line_network,[Courier('C','0'),Courier('C','1')])
    p=Planner(line_network,[Courier('C','0')]);p.submit(Order('A','1','4'))
    with pytest.raises(ValueError):p.submit(Order('A','2','3'))


@pytest.mark.parametrize('start,target',[(OrderStatus.PENDING,OrderStatus.PICKED),(OrderStatus.ACCEPTED,OrderStatus.DELIVERED),(OrderStatus.PICKED,OrderStatus.CANCELLED),(OrderStatus.COMPLETED,OrderStatus.ACCEPTED)])
def test_illegal_state_machine_transitions(start,target) -> None:
    with pytest.raises(ValueError):transition(start,target)


def test_fcfs_does_not_stack_orders_and_retries_after_delivery(line_network) -> None:
    p=Planner(line_network,[Courier('C','0')],strategy='fcfs')
    p.submit(Order('A','0','1'));p.submit(Order('B','1','4',1))
    assert p.orders['B'].status==OrderStatus.PENDING
    p.complete_stop('C','A','pickup',0);p.couriers['C'].current_node='1';p.complete_stop('C','A','delivery',10)
    assert p.orders['B'].status==OrderStatus.ACCEPTED
