from dataclasses import dataclass
import os


@dataclass(frozen=True)
class Settings:
    database_url: str = "sqlite:///data/application.db"
    mock_login_enabled: bool = False
    admin_bootstrap_code: str = ""
    session_ttl_seconds: int = 43200
    cache_backend: str = "memory"
    redis_url: str = "redis://127.0.0.1:6379/0"
    cache_ttl_seconds: int = 15
    privacy_number_provider: str = "disabled"

    def __post_init__(self) -> None:
        if self.cache_backend not in {"memory", "redis"}:
            raise ValueError("CACHE_BACKEND must be memory or redis")
        if self.admin_bootstrap_code and (not self.mock_login_enabled or len(self.admin_bootstrap_code) < 16):
            raise ValueError("Admin bootstrap requires mock login enabled and a random code of at least 16 characters")
        if self.session_ttl_seconds <= 0 or not 1 <= self.cache_ttl_seconds <= 300:
            raise ValueError("Invalid session or cache TTL")
        if self.privacy_number_provider != "disabled":
            raise ValueError("A provisioned provider adapter is required; privacy numbers are currently disabled")

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            database_url=os.getenv("DATABASE_URL", "sqlite:///data/application.db"),
            mock_login_enabled=os.getenv("MOCK_LOGIN_ENABLED", "false").lower() == "true",
            admin_bootstrap_code=os.getenv("ADMIN_BOOTSTRAP_CODE", ""),
            session_ttl_seconds=int(os.getenv("SESSION_TTL_SECONDS", "43200")),
            cache_backend=os.getenv("CACHE_BACKEND", "memory"),
            redis_url=os.getenv("REDIS_URL", "redis://127.0.0.1:6379/0"),
            cache_ttl_seconds=int(os.getenv("CACHE_TTL_SECONDS", "15")),
            privacy_number_provider=os.getenv("PRIVACY_NUMBER_PROVIDER", "disabled"),
        )
