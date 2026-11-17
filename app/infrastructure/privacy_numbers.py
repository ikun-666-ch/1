"""Order-scoped provider contract. No fake callable numbers or paid API calls."""
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class ProtectedNumber:
    binding_id: str
    order_id: str
    number: str
    expires_at: float


class PrivacyNumberProvider(Protocol):
    def bind(self, order_id: str, user_phone: str, courier_phone: str, expires_at: float) -> ProtectedNumber: ...
    def release(self, binding_id: str) -> None: ...


class PrivacyNumberUnavailable(RuntimeError):
    pass


class DisabledPrivacyNumbers:
    def bind(self, order_id: str, user_phone: str, courier_phone: str, expires_at: float) -> ProtectedNumber:
        raise PrivacyNumberUnavailable("尚未开通号码保护服务，不生成或回传虚假可拨打号码")

    def release(self, binding_id: str) -> None:
        raise PrivacyNumberUnavailable("尚未配置号码保护服务商")
