"""Event-triggered dispatcher with immutable picked-order ownership."""
from __future__ import annotations

from math import isfinite
from typing import Any, Literal
from app.domain.states import OrderStatus, transition
from app.geo.network import RoadNetwork
from .models import Courier, Order, Stop
from .insertion import cheapest_insertion, feasible, improve_route, nearest_neighbor, route_distance

Strategy = Literal["dynamic", "fcfs", "nearest"]


class Planner:
    def __init__(self, network: RoadNetwork, couriers: list[Courier], walking_speed_mps: float = 1.2,
                 strategy: Strategy = "dynamic", max_local_search_passes: int = 20) -> None:
        if not isfinite(walking_speed_mps) or walking_speed_mps <= 0:
            raise ValueError("Walking speed must be finite and positive")
        if strategy not in ("dynamic", "fcfs", "nearest"):
            raise ValueError("Unknown strategy")
        self.network = network
        self.couriers = {c.id: c for c in couriers}
        if len(self.couriers) != len(couriers):
            raise ValueError("Duplicate courier ids")
        self.orders: dict[str, Order] = {}
        self.walking_speed_mps = walking_speed_mps
        self.strategy = strategy
        self.max_local_search_passes = max_local_search_passes

    def submit(self, order: Order) -> str | None:
        if order.id in self.orders:
            raise ValueError("Duplicate order id")
        if order.status != OrderStatus.PENDING or order.courier_id is not None:
            raise ValueError("New orders must be unassigned and pending")
        if not isfinite(self.network.distance(order.pickup, order.delivery)):
            raise ValueError("Pickup and delivery are disconnected")
        self.orders[order.id] = order
        self.retry_queue()
        return order.courier_id

    def retry_queue(self) -> None:
        # Creation time and id make ties and FIFO retry deterministic.
        queue = sorted((o for o in self.orders.values() if o.status == OrderStatus.PENDING), key=lambda o: (o.created_at, o.id))
        for order in queue:
            self._assign(order)

    def _assign(self, order: Order) -> bool:
        if order.status != OrderStatus.PENDING:
            return False
        pickup, delivery = Stop(order.id, "pickup", order.pickup), Stop(order.id, "delivery", order.delivery)
        candidates: list[tuple[float, str, Courier, list[Stop]]] = []
        for courier in sorted(self.couriers.values(), key=lambda c: c.id):
            if not courier.online:
                continue
            if self.strategy == "fcfs" and (courier.route or courier.carried):
                continue
            if self.strategy == "dynamic":
                insertion = cheapest_insertion(courier.current_node, courier.route, pickup, delivery,
                                               courier.capacity, courier.carried, self.network.distance)
                if insertion is not None:
                    candidates.append((insertion.incremental_distance_m, courier.id, courier, insertion.route))
            else:
                route = courier.route+[pickup, delivery]
                if feasible(route, courier.capacity, courier.carried) and isfinite(route_distance(courier.current_node, route, self.network.distance)):
                    if self.strategy == "nearest":
                        route = nearest_neighbor(courier.current_node, route, courier.capacity, courier.carried, self.network.distance)
                    candidates.append((self.network.distance(courier.current_node, order.pickup), courier.id, courier, route))
        if not candidates:
            return False
        _, _, courier, route = min(candidates, key=lambda c: (c[0], c[1]))
        if self.strategy == "dynamic":
            route = improve_route(courier.current_node, route, courier.capacity, courier.carried,
                                  self.network.distance, self.max_local_search_passes)
        courier.route = route
        order.courier_id = courier.id
        order.status = transition(order.status, OrderStatus.ACCEPTED)
        return True

    def _optimize(self, courier: Courier) -> None:
        if self.strategy == "dynamic":
            courier.route = improve_route(courier.current_node, courier.route, courier.capacity, courier.carried,
                                          self.network.distance, self.max_local_search_passes)
        elif self.strategy == "nearest":
            courier.route = nearest_neighbor(courier.current_node, courier.route, courier.capacity, courier.carried, self.network.distance)

    def cancel(self, order_id: str) -> None:
        order = self.orders[order_id]
        target = transition(order.status, OrderStatus.CANCELLED)  # validate before mutating
        if order.courier_id is not None:
            courier = self.couriers[order.courier_id]
            courier.route = [s for s in courier.route if s.order_id != order_id]
            self._optimize(courier)
        order.status = target
        order.courier_id = None
        self.retry_queue()

    def set_online(self, courier_id: str, online: bool) -> None:
        courier = self.couriers[courier_id]
        if not online and courier.carried:
            raise ValueError("Cannot go offline while carrying picked orders")
        courier.online = online
        if not online:
            for order in self.orders.values():
                if order.courier_id == courier_id and order.status == OrderStatus.ACCEPTED:
                    # Assignment release is an internal dispatch event, not a public status transition.
                    order.status, order.courier_id = OrderStatus.PENDING, None
            courier.route.clear()
        for current in self.couriers.values():
            if current.online:
                self._optimize(current)
        self.retry_queue()

    def complete_stop(self, courier_id: str, order_id: str, kind: str, now: float) -> None:
        courier = self.couriers[courier_id]
        if not courier.route:
            raise ValueError("Courier has no stop to complete")
        stop = courier.route[0]
        if (stop.order_id, stop.kind) != (order_id, kind):
            raise ValueError("Must complete the next planned stop")
        if stop.node != courier.current_node:
            raise ValueError("Courier has not reached the stop node")
        order = self.orders[order_id]
        if order.courier_id != courier_id:
            raise ValueError("Order belongs to another courier")
        if kind == "pickup":
            new_status = transition(order.status, OrderStatus.PICKED)
            if len(courier.carried) >= courier.capacity:
                raise ValueError("Courier capacity exceeded")
            courier.carried.add(order_id)
            order.picked_at = now
        else:
            if order_id not in courier.carried:
                raise ValueError("Cannot deliver an unpicked order")
            # Walking departure is an implicit simulation event between these statuses.
            current = transition(order.status, OrderStatus.DELIVERING) if order.status == OrderStatus.PICKED else order.status
            new_status = transition(current, OrderStatus.DELIVERED)
            courier.carried.remove(order_id)
            order.delivered_at = now
        courier.route.pop(0)
        order.status = new_status
        self._optimize(courier)
        self.retry_queue()

    def plan_route(self, courier_id: str) -> dict[str, Any]:
        courier = self.couriers[courier_id]
        if not feasible(courier.route, courier.capacity, courier.carried):
            raise ValueError("Courier route violates constraints")
        start = courier.current_node
        total = 0.0
        coordinates: list[list[float]] = []
        stops: list[dict[str, Any]] = []
        for stop in courier.route:
            distance = self.network.distance(start, stop.node)
            if not isfinite(distance):
                raise ValueError("Route contains unreachable stops")
            path = self.network.coordinates(start, stop.node)
            coordinates.extend(path[1:] if coordinates and coordinates[-1] == path[0] else path)
            total += distance
            stops.append({"order_id":stop.order_id,"kind":stop.kind,"node":stop.node,"segment_distance_m":distance,
                          "segment_duration_s":distance/self.walking_speed_mps,"eta_s":total/self.walking_speed_mps})
            start = stop.node
        if not coordinates:
            coordinates = self.network.coordinates(start, start)
        return {"courier_id":courier_id,"stops":stops,"total_distance_m":total,"estimated_duration_s":total/self.walking_speed_mps,
                "walking_speed_mps":self.walking_speed_mps,"coordinate_system":"WGS84","coordinates":coordinates}
