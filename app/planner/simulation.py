"""Discrete-event simulation with committed edges and no position teleportation."""
from __future__ import annotations

from dataclasses import dataclass
import heapq
import itertools
from math import isfinite
from typing import Any
import numpy as np
from app.domain.states import OrderStatus
from app.geo.network import RoadNetwork
from .engine import Planner, Strategy
from .models import Courier, Order


@dataclass(frozen=True)
class Scenario:
    orders: list[tuple[str, str, str, float]]
    courier_nodes: list[str]
    seed: int


def generate_scenario(network: RoadNetwork, orders: int, couriers: int,
                      arrival_rate_per_minute: float, seed: int) -> Scenario:
    if orders < 1 or couriers < 1 or not isfinite(arrival_rate_per_minute) or arrival_rate_per_minute <= 0:
        raise ValueError("Orders/couriers/rate must be positive")
    pickups = [p.node for p in network.pois.values() if p.type == "pickup"]
    deliveries = [p.node for p in network.pois.values() if p.type == "delivery"]
    if not pickups or not deliveries:
        raise ValueError("Simulation needs pickup and delivery POIs")
    rng = np.random.default_rng(seed)
    nodes = list(network.graph.nodes)
    initial = [str(rng.choice(nodes)) for _ in range(couriers)]
    arrivals = np.cumsum(rng.exponential(60/arrival_rate_per_minute, size=orders))
    records = [(f"O{i+1:05d}", str(rng.choice(pickups)), str(rng.choice(deliveries)), float(time)) for i, time in enumerate(arrivals)]
    return Scenario(records, initial, seed)


def run_scenario(network: RoadNetwork, scenario: Scenario, strategy: Strategy,
                 capacity: int = 5, walking_speed_mps: float = 1.2,
                 max_local_search_passes: int = 20) -> dict[str, Any]:
    couriers = [Courier(f"C{i+1:03d}", node, capacity) for i, node in enumerate(scenario.courier_nodes)]
    planner = Planner(network, couriers, walking_speed_mps, strategy, max_local_search_passes)
    counter = itertools.count()
    # (time, event priority, serial, event type, payload)
    events: list[tuple[float, int, int, str, Any]] = []
    for record in scenario.orders:
        heapq.heappush(events, (record[3], 1, next(counter), "order", record))
    moving = {c.id: False for c in couriers}
    distances = {c.id: 0.0 for c in couriers}
    now = 0.0

    def kick(courier: Courier) -> None:
        """At an edge start, lock that edge; replanning uses its next-node anchor.

        The whole edge still consumes real simulated time and distance. A new
        order can change subsequent edges, never cancel already committed travel.
        """
        while courier.route and not moving[courier.id]:
            stop = courier.route[0]
            if courier.current_node == stop.node:
                planner.complete_stop(courier.id, stop.order_id, stop.kind, now)
                continue
            path = network.node_path(courier.current_node, stop.node)
            next_node = path[1]
            length = float(network.edge(courier.current_node, next_node)["length"])
            courier.current_node = next_node  # planning anchor, not a position teleport
            moving[courier.id] = True
            heapq.heappush(events, (now+length/walking_speed_mps, 0, next(counter), "edge", (courier.id, length)))

    while events:
        now, _, _, kind, payload = heapq.heappop(events)
        if kind == "order":
            ident, pickup, delivery, created = payload
            planner.submit(Order(ident, pickup, delivery, created))
        else:
            courier_id, length = payload
            moving[courier_id] = False
            distances[courier_id] += length
        for courier in couriers:
            kick(courier)
    if len(planner.orders) != len(scenario.orders) or any(o.status != OrderStatus.DELIVERED for o in planner.orders.values()):
        raise RuntimeError("Simulation ended with unserved orders; check connectivity/online couriers")
    delays = [(o.delivered_at-o.created_at) for o in planner.orders.values() if o.delivered_at is not None]
    workloads = np.array(list(distances.values()), dtype=float)
    mean = float(workloads.mean())
    return {"strategy":strategy,"seed":scenario.seed,"order_count":len(scenario.orders),"courier_count":len(couriers),
            "total_distance_m":float(workloads.sum()),"average_delivery_s":float(np.mean(delays)),
            "maximum_delivery_s":float(np.max(delays)),"load_cv":float(workloads.std()/mean) if mean else 0.0,
            "completion_rate":1.0,"finished_at_s":now,"courier_distances_m":distances,
            "delivery_times_s":{o.id:o.delivered_at-o.created_at for o in planner.orders.values() if o.delivered_at is not None}}
