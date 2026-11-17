"""Exhaustive legal insertion followed by capacity-safe local relocation."""
from __future__ import annotations
from dataclasses import dataclass
from math import inf, isfinite
from typing import Callable
from .models import Stop

Distance = Callable[[str, str], float]


def feasible(route: list[Stop], capacity: int, carried: set[str] | None = None) -> bool:
    """Every pickup/delivery is unique, precedence holds and onboard load is bounded."""
    onboard = set(carried or set())
    seen_pickups = set(onboard)
    seen_deliveries: set[str] = set()
    if len(onboard) > capacity:
        return False
    for stop in route:
        if stop.kind == "pickup":
            if stop.order_id in seen_pickups or stop.order_id in seen_deliveries:
                return False
            onboard.add(stop.order_id)
            seen_pickups.add(stop.order_id)
            if len(onboard) > capacity:
                return False
        elif stop.kind == "delivery":
            if stop.order_id not in onboard or stop.order_id in seen_deliveries:
                return False
            onboard.remove(stop.order_id)
            seen_deliveries.add(stop.order_id)
        else:
            return False
    return not onboard


def route_distance(start: str, route: list[Stop], distance: Distance) -> float:
    total = 0.0
    for stop in route:
        total += distance(start, stop.node)
        start = stop.node
    return total


@dataclass(frozen=True)
class Insertion:
    route: list[Stop]
    distance_m: float
    incremental_distance_m: float
    pickup_index: int
    delivery_index: int


def cheapest_insertion(start: str, route: list[Stop], pickup: Stop, delivery: Stop,
                       capacity: int, carried: set[str], distance: Distance) -> Insertion | None:
    if pickup.order_id != delivery.order_id or pickup.kind != "pickup" or delivery.kind != "delivery":
        raise ValueError("Insertion requires a matching pickup/delivery pair")
    baseline = route_distance(start, route, distance)
    if not isfinite(baseline) or not feasible(route, capacity, carried):
        raise ValueError("Existing courier route must be finite and feasible")
    best: Insertion | None = None
    for i in range(len(route)+1):
        with_pickup = route[:i]+[pickup]+route[i:]
        for j in range(i+1, len(with_pickup)+1):
            candidate = with_pickup[:j]+[delivery]+with_pickup[j:]
            if not feasible(candidate, capacity, carried):
                continue
            cost = route_distance(start, candidate, distance)
            if isfinite(cost) and (best is None or cost < best.distance_m-1e-8):
                best = Insertion(candidate, cost, cost-baseline, i, j)
    return best


def improve_route(start: str, route: list[Stop], capacity: int, carried: set[str],
                  distance: Distance, max_passes: int = 20) -> list[Stop]:
    """Or-opt(1): relocate a stop only if complete precedence/capacity checks pass."""
    if not feasible(route, capacity, carried):
        raise ValueError("Cannot optimize an infeasible route")
    result = route.copy()
    for _ in range(max_passes):
        best_cost = route_distance(start, result, distance)
        best_route = result
        for i, stop in enumerate(result):
            rest = result[:i]+result[i+1:]
            for j in range(len(rest)+1):
                if j == i:
                    continue
                candidate = rest[:j]+[stop]+rest[j:]
                if feasible(candidate, capacity, carried):
                    cost = route_distance(start, candidate, distance)
                    if cost < best_cost-1e-8:
                        best_cost, best_route = cost, candidate
        if best_route is result:
            break
        result = best_route
    return result


def nearest_neighbor(start: str, stops: list[Stop], capacity: int, carried: set[str], distance: Distance) -> list[Stop]:
    remaining, onboard, result = stops.copy(), set(carried), []
    while remaining:
        legal = [s for s in remaining if (s.kind == "delivery" and s.order_id in onboard) or
                 (s.kind == "pickup" and s.order_id not in onboard and len(onboard) < capacity)]
        if not legal:
            raise ValueError("No feasible nearest-neighbor continuation")
        stop = min(legal, key=lambda s: (distance(start, s.node), s.order_id, s.kind))
        remaining.remove(stop)
        result.append(stop)
        if stop.kind == "pickup":
            onboard.add(stop.order_id)
        else:
            onboard.remove(stop.order_id)
        start = stop.node
    if not feasible(result, capacity, carried):
        raise ValueError("Nearest-neighbor constraints failed")
    return result
