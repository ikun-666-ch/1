"""Only non-authoritative aggregate data is cached. Failures fall back to SQL."""
from __future__ import annotations
import json
from threading import Lock
from time import monotonic
from typing import Any, Protocol


class JsonCache(Protocol):
    def get_json(self, key: str) -> dict[str, Any] | None: ...
    def set_json(self, key: str, value: dict[str, Any], ttl_seconds: int) -> None: ...


class MemoryCache:
    def __init__(self) -> None:
        self._values: dict[str, tuple[float, str]] = {}
        self._lock = Lock()

    def get_json(self, key: str) -> dict[str, Any] | None:
        with self._lock:
            cached = self._values.get(key)
            if cached is None:
                return None
            expires, payload = cached
            if expires <= monotonic():
                del self._values[key]
                return None
            return json.loads(payload)

    def set_json(self, key: str, value: dict[str, Any], ttl_seconds: int) -> None:
        with self._lock:
            now = monotonic()
            self._values = {k:v for k,v in self._values.items() if v[0] > now}
            self._values[key] = (now+ttl_seconds, json.dumps(value))


class RedisCache:
    def __init__(self, url: str, client: Any = None) -> None:
        try:
            import redis
        except ImportError as exc:
            raise RuntimeError("Install the redis extra: uv sync --extra redis") from exc
        self.client = client if client is not None else redis.Redis.from_url(
            url, decode_responses=True, socket_connect_timeout=0.2, socket_timeout=0.3,
        )
        self.available: bool | None = None

    def get_json(self, key: str) -> dict[str, Any] | None:
        import redis
        try:
            payload = self.client.get(key)
            self.available = True
            result = json.loads(payload) if payload is not None else None
            return result if isinstance(result,dict) else None
        except (redis.RedisError, ValueError, TypeError):
            self.available = False
            return None

    def set_json(self, key: str, value: dict[str, Any], ttl_seconds: int) -> None:
        import redis
        try:
            self.client.set(key, json.dumps(value), ex=ttl_seconds)
            self.available = True
        except redis.RedisError:
            self.available = False
