"""Read-only DNS, TLS and homepage checks for public HTTPS domains."""
from contextlib import closing
from datetime import datetime, timezone
import http.client
from ipaddress import ip_address, ip_network
import re
import socket
import ssl

from security_audit.audit import Finding

LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
TRANSITION_NETWORKS = tuple(ip_network(value) for value in (
    "64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32",
))
HEADERS = (
    ("public-hsts", "Strict-Transport-Security"),
    ("public-csp", "Content-Security-Policy"),
    ("public-nosniff", "X-Content-Type-Options"),
)


def public_domain(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("请输入线上域名，例如 eurasia.help。")
    try:
        name = value.strip().removesuffix(".").encode("idna").decode("ascii").lower()
    except UnicodeError:
        raise ValueError("域名格式无效。") from None
    labels = name.split(".")
    if (len(name) > 253 or len(labels) < 2 or not all(LABEL.fullmatch(label) for label in labels)
            or labels[-1].isdigit()):
        raise ValueError("请输入完整域名，例如 eurasia.help，无需填写协议、端口或路径。")
    return name


def public_addresses(domain: str) -> list[str]:
    records = socket.getaddrinfo(domain + ".", 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    addresses = {ip_address(record[4][0]) for record in records}
    if not addresses:
        raise ValueError("域名未解析到地址。")
    for address in addresses:
        if (not address.is_global or address.is_multicast or address.is_reserved
                or getattr(address, "ipv4_mapped", None) is not None
                or any(address in network for network in TRANSITION_NETWORKS)):
            raise ValueError("解析结果包含非公网或过渡地址，已跳过网络请求。")
    return [str(value) for value in sorted(addresses, key=lambda item: (item.version, int(item)))]


class PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, domain: str, address: str):
        self.address = address
        self.context = ssl.create_default_context()
        super().__init__(domain, 443, timeout=5, context=self.context)

    def connect(self):
        family = socket.AF_INET6 if ":" in self.address else socket.AF_INET
        raw = socket.socket(family, socket.SOCK_STREAM)
        raw.settimeout(self.timeout)
        try:
            raw.connect((self.address, self.port))
            self.sock = self.context.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


def skipped_response_checks(reason: str):
    yield Finding("public-homepage", "SKIP", reason)
    yield from skipped_headers(reason)


def skipped_headers(reason: str):
    for rule, _ in HEADERS:
        yield Finding(rule, "SKIP", reason)


def inspect_public_domain(domain: str):
    try:
        addresses = public_addresses(domain)
    except (OSError, ValueError) as error:
        reason = str(error) if isinstance(error, ValueError) else "DNS 查询未返回可用结果。"
        yield Finding("public-dns", "FAIL", reason)
        yield Finding("public-tls", "SKIP", "缺少可用的公网地址。")
        yield from skipped_response_checks("缺少可用的公网地址。")
        return
    yield Finding("public-dns", "PASS", f"解析到 {len(addresses)} 个公网地址。")

    with closing(PinnedHTTPSConnection(domain, addresses[0])) as connection:
        try:
            connection.connect()
        except ssl.SSLCertVerificationError:
            yield Finding("public-tls", "FAIL", "未通过证书信任链、有效期或域名验证。")
            yield from skipped_response_checks("HTTPS 证书验证失败。")
            return
        except (OSError, http.client.HTTPException):
            yield Finding("public-tls", "SKIP", "所选公网地址未建立 TLS 连接。")
            yield from skipped_response_checks("HTTPS 未连接。")
            return

        certificate = connection.sock.getpeercert()
        days = int((ssl.cert_time_to_seconds(certificate["notAfter"])
                    - datetime.now(timezone.utc).timestamp()) // 86400)
        yield Finding("public-tls", "WARN" if days < 14 else "PASS",
                      f"证书链与域名验证通过，证书约 {days} 天后到期。")
        try:
            connection.request("HEAD", "/", headers={"Connection": "close", "User-Agent": "CampusAudit/1.0"})
            with connection.getresponse() as response:
                status = response.status
                headers = {name: response.getheader(name, "") for _, name in HEADERS}
        except (OSError, http.client.HTTPException):
            yield Finding("public-homepage", "SKIP", "首页 HEAD 请求未收到有效响应。")
            yield from skipped_headers("首页无可用响应。")
            return

    if not 200 <= status < 300:
        yield Finding("public-homepage", "WARN", f"首页 HEAD 返回 HTTP {status}。")
        yield from skipped_headers("本次未收到 2xx 首页响应。")
        return
    yield Finding("public-homepage", "PASS", f"首页 HEAD 返回 HTTP {status}。")
    for rule, name in HEADERS:
        value = headers[name].strip()
        if rule == "public-nosniff":
            valid = value.lower() == "nosniff"
        elif rule == "public-hsts":
            valid = bool(re.search(r"(?:^|;)\s*max-age\s*=\s*\"?0*[1-9][0-9]*\"?\s*(?:;|$)", value, re.I))
        else:
            valid = bool(value)
        evidence = f"首页响应包含 {name}。" if valid else f"首页缺少 {name} 或其值未通过检查。"
        yield Finding(rule, "PASS" if valid else "WARN", evidence)
