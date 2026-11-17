from itertools import permutations
import pytest
from app.planner.insertion import cheapest_insertion,feasible,improve_route,route_distance
from app.planner.models import Stop


def pair(ident: str,pickup: str='1',delivery: str='4') -> list[Stop]:
    return [Stop(ident,'pickup',pickup),Stop(ident,'delivery',delivery)]


def test_pickup_delivery_precedence_and_uniqueness() -> None:
    p,d=pair('A')
    assert feasible([p,d],1)
    assert not feasible([d,p],1)
    assert not feasible([p,p,d],2)
    assert not feasible([p,d,d],1)
    assert not feasible([p],1)
    assert feasible([d],1,{'A'})
    assert not feasible([p,d],1,{'A'})
    assert not feasible([],1,{'A'})


def test_capacity_is_onboard_load_not_number_of_accepted_orders() -> None:
    a,b=pair('A'),pair('B')
    assert feasible(a+b,1)
    assert not feasible([a[0],b[0],a[1],b[1]],1)
    assert feasible([a[0],b[0],a[1],b[1]],2)
    assert not feasible([b[0],b[1],a[1]],1,{'A'})


@pytest.mark.parametrize('capacity',[1,2,3])
@pytest.mark.parametrize('start',['0','2','4'])
def test_insertion_matches_independent_permutation_enumeration(line_network,capacity,start) -> None:
    # Exhaust every permutation preserving the old sequence, rather than reuse
    # insertion loops or the production feasibility checker in the oracle.
    old=pair('A','3','0')+pair('B','2','4')
    p,d=pair('NEW','1','3')
    best=float('inf')
    for candidate in permutations(old+[p,d]):
        if [s for s in candidate if s.order_id!='NEW']!=old:continue
        onboard=set();valid=True
        for s in candidate:
            if s.kind=='pickup':
                if s.order_id in onboard:valid=False;break
                onboard.add(s.order_id)
                if len(onboard)>capacity:valid=False;break
            elif s.order_id not in onboard:
                valid=False;break
            else:onboard.remove(s.order_id)
        if not valid or onboard:continue
        nodes=[start]+[s.node for s in candidate]
        cost=sum(abs(int(a)-int(b))*10 for a,b in zip(nodes,nodes[1:]))
        best=min(best,cost)
    actual=cheapest_insertion(start,old,p,d,capacity,set(),line_network.distance)
    assert actual is not None
    assert actual.distance_m==pytest.approx(best)
    assert actual.incremental_distance_m==pytest.approx(best-route_distance(start,old,line_network.distance))


def test_insert_with_existing_picked_order_never_adds_second_pickup(line_network) -> None:
    old=[Stop('A','delivery','4')]
    p,d=pair('B','1','3')
    result=cheapest_insertion('2',old,p,d,1,{'A'},line_network.distance)
    assert result is not None
    assert result.route[0].order_id=='A'
    assert feasible(result.route,1,{'A'})


def test_local_search_never_increases_cost_or_breaks_constraints(line_network) -> None:
    route=pair('A','4','0')+pair('B','3','1')+pair('C','2','4')
    optimized=improve_route('0',route,2,set(),line_network.distance)
    assert feasible(optimized,2)
    assert set(optimized)==set(route)
    assert route_distance('0',optimized,line_network.distance)<=route_distance('0',route,line_network.distance)
    assert optimized!=route


def test_insertion_rejects_invalid_pair(line_network) -> None:
    with pytest.raises(ValueError):cheapest_insertion('0',[],pair('A')[0],pair('B')[1],1,set(),line_network.distance)


def test_tiny_complete_route_matches_unrestricted_exact_optimum(line_network) -> None:
    from app.planner.engine import Planner
    from app.planner.models import Courier,Order
    planner=Planner(line_network,[Courier('C','0',2)])
    planner.submit(Order('A','3','0'))
    planner.submit(Order('B','2','4'))
    all_stops=pair('A','3','0')+pair('B','2','4')
    exact=float('inf')
    for perm in permutations(all_stops):
        positions={(s.order_id,s.kind):i for i,s in enumerate(perm)}
        if any(positions[(ident,'pickup')]>positions[(ident,'delivery')] for ident in ['A','B']):continue
        nodes=[0]+[int(s.node) for s in perm]
        exact=min(exact,sum(abs(a-b)*10 for a,b in zip(nodes,nodes[1:])))
    assert exact==80
    assert planner.plan_route('C')['total_distance_m']==exact
