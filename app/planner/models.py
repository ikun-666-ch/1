from __future__ import annotations
from dataclasses import dataclass, field
from typing import Literal
from app.domain.states import OrderStatus


@dataclass(frozen=True)
class Stop:
    order_id: str
    kind: Literal["pickup", "delivery"]
    node: str


@dataclass
class Order:
    id: str
    pickup: str
    delivery: str
    created_at: float = 0.0
    status: OrderStatus = OrderStatus.PENDING
    courier_id: str | None = None
    picked_at: float | None = None
    delivered_at: float | None = None


@dataclass
class Courier:
    id: str
    current_node: str
    capacity: int = 5
    online: bool = True
    route: list[Stop] = field(default_factory=list)
    carried: set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        if isinstance(self.capacity, bool) or not isinstance(self.capacity, int) or self.capacity < 1:
            raise ValueError("Courier capacity must be a positive integer")
