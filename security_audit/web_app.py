"""Serve the campus security audit UI on the current machine."""
import argparse
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory
import time
from typing import Optional

import httpx
import yaml

from security_audit.audit import (
    iter_deployment_checks, iter_online_checks, local_origin, permission_coverage, write_reports,
)

from security_audit.history import History, scan_record, SOURCE_PREFIX
from security_audit.public_checks import inspect_public_domain, public_domain

MODULE = Path(__file__).resolve().parent
TARGET_NAME = re.compile(r"[a-z0-9][a-z0-9.-]{0,252}", re.ASCII)
ORDER_ID = re.compile(r"[a-zA-Z0-9_-]{1,64}")
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}


def demo_response(request: httpx.Request) -> httpx.Response:
    role = request.headers.get("authorization", "").removeprefix("Bearer ")
    path = request.url.path
    if path == "/health":
        return httpx.Response(200, json={
            "scope": "identity-and-orders-api", "status": "ok", "mock_login_enabled": True,
        }, headers={"X-Content-Type-Options": "nosniff"})
    if path == "/api/me" and role in {"admin", "owner", "other"}:
        roles = ["user", "admin"] if role == "admin" else ["user"]
        return httpx.Response(200, json={"id": role, "roles": roles})
    if path == "/api/admin/stats":
        if role == "admin":
            return httpx.Response(200, json={"users": 3, "orders": {}})
        return httpx.Response(403 if role else 401)
    if path == "/api/customer/orders/demo-order" and role == "owner":
        return httpx.Response(200, json={"id": "demo-order"})
    return httpx.Response(404)


def target_origin(data: dict, targets: dict[str, str]) -> tuple[str, Optional[str], bool]:
    name = data.get("target")
    order = data.get("order") or None
    demo = data.get("demo")
    if not isinstance(name, str) or name.strip().lower() not in targets:
        raise ValueError("请输入已登记的本机测试域名，例如 localhost。")
    if order is not None and (not isinstance(order, str) or not ORDER_ID.fullmatch(order)):
        raise ValueError("测试订单编号只能包含字母、数字、下划线或连字符，最多 64 位。")
    if not isinstance(demo, bool):
        raise ValueError("请选择检查模式。")
    return targets[name.strip().lower()], order, demo


def scan(origin: str, order: Optional[str], demo: bool, policy: dict):
    source = "演示样例（合成 HTTP 响应）" if demo else "本机测试服务"
    tokens = {role: os.environ[env] for role, env in policy["token_env"].items()
              if role in {"owner", "other", "admin"} and os.environ.get(env)}
    transport = None
    if demo:
        # The demo uses an in-process fixture and never contacts the configured origin.
        transport = httpx.MockTransport(demo_response)
        tokens = {role: role for role in ("admin", "owner", "other")}
        order = "demo-order"

    yield {"type": "start", "source": source}
    findings = []
    with httpx.Client(base_url=origin, timeout=5, transport=transport, trust_env=False,
                      follow_redirects=False) as client:
        stages = (
            ("部署配置", iter_deployment_checks(MODULE.parent)),
            ("本地业务接口", iter_online_checks(client, policy["profile"], order, tokens)),
        )
        for stage, checks in stages:
            yield {"type": "stage", "stage": stage}
            for finding in checks:
                findings.append(finding)
                yield {"type": "finding", "finding": asdict(finding)}

    yield report_event(findings, source, coverage=permission_coverage(findings))


def public_scan(domain: str):
    source = f"{SOURCE_PREFIX}{domain}）"
    checked_at = time.time_ns() // 1_000_000
    yield {"type": "start", "source": source}
    yield {"type": "stage", "stage": "公网 DNS、TLS 与首页响应头"}
    findings = []
    for finding in inspect_public_domain(domain):
        findings.append(finding)
        yield {"type": "finding", "finding": asdict(finding)}
    record = scan_record(domain, [asdict(finding) for finding in findings], checked_at)
    yield {"type": "stage", "stage": "保存检查历史"}
    try:
        history = History()
        history.enqueue(record)
    except (OSError, sqlite3.Error):
        history_status = "unsaved"
    else:
        try:
            _, history_status = history.sync()
        except (OSError, ValueError, sqlite3.Error):
            history_status = "pending"
    result = report_event(findings, source)
    report = json.loads(result["json"])
    report.update(scan_id=record["scan_id"], checked_at_ms=checked_at)
    result["json"] = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    result["history"] = history_status
    yield result


def report_event(findings, source: str, *, coverage=None):
    with TemporaryDirectory() as directory:
        output = Path(directory)
        summary = write_reports(output, findings, coverage=coverage, source=source)
        return {
            "type": "done", "summary": summary, "coverage": coverage,
            "json": (output / "audit.json").read_text(encoding="utf-8"),
            "html": (output / "audit.html").read_text(encoding="utf-8"),
        }


class AuditServer(ThreadingHTTPServer):
    def __init__(self, port: int, targets: dict[str, str], policy: dict):
        super().__init__(("127.0.0.1", port), AuditHandler)
        self.targets = targets
        self.policy = policy
        self.host = f"127.0.0.1:{self.server_port}"
        self.origin = "http://" + self.host


class AuditHandler(BaseHTTPRequestHandler):
    def send_content(self, status: int, content_type: str, body: Optional[bytes] = None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'")
        if body is not None:
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body is not None:
            self.wfile.write(body)

    def error_json(self, status: int, message: str):
        self.send_content(status, "application/json; charset=utf-8",
                          json.dumps({"error": message}, ensure_ascii=False).encode())

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            self.error_json(403, "请使用终端显示的本机访问地址。")
            return
        if self.path not in ASSETS:
            self.error_json(404, "页面不存在。")
            return
        file, content_type = ASSETS[self.path]
        self.send_content(200, content_type, (MODULE / "web" / file).read_bytes())

    def do_POST(self):
        if (self.headers.get("Host") != self.server.host
                or self.headers.get("Origin") != self.server.origin):
            self.error_json(403, "只接受来自本机答辩页面的请求。")
            return
        if self.path != "/api/check":
            self.error_json(404, "接口不存在。")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if (not 0 < length <= 4096 or self.headers.get_content_type() != "application/json"
                    or self.headers.get("Transfer-Encoding")):
                raise ValueError("检查参数格式有误。")
            try:
                data = json.loads(self.rfile.read(length))
            except (UnicodeError, ValueError):
                raise ValueError("检查参数格式有误。") from None
            if not isinstance(data, dict):
                raise ValueError("检查参数格式有误。")
            if data.get("mode") == "public":
                events = public_scan(public_domain(data.get("target")))
            else:
                origin, order, demo = target_origin(data, self.server.targets)
                events = scan(origin, order, demo, self.server.policy)
        except ValueError as error:
            self.error_json(400, str(error))
            return
        try:
            self.send_content(200, "application/x-ndjson; charset=utf-8")
            for event in events:
                self.write_event(event)
        except (BrokenPipeError, ConnectionResetError):
            return
        except (OSError, ValueError, TypeError, KeyError, AttributeError, yaml.YAMLError):
            self.write_event({"type": "error", "error": "检查中止，请核对本机服务和项目配置。"})

    def write_event(self, event: dict):
        self.wfile.write((json.dumps(event, ensure_ascii=False) + "\n").encode())
        self.wfile.flush()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--target", action="append", default=[], metavar="DOMAIN=LOOPBACK_URL",
                        help="Register a local target name and pin it to a loopback origin")
    args = parser.parse_args(argv)
    targets = {"localhost": "http://127.0.0.1:8000", "127.0.0.1": "http://127.0.0.1:8000"}
    try:
        for entry in args.target:
            name, _, url = entry.partition("=")
            name = name.lower()
            if not TARGET_NAME.fullmatch(name):
                raise ValueError("目标名称格式无效。")
            targets[name] = local_origin(url)
        policy = yaml.safe_load((MODULE / "policy.yaml").read_text(encoding="utf-8"))
        if policy["profile"] not in {"development", "production"}:
            raise ValueError("profile must be development or production")
        server = AuditServer(args.port, targets, policy)
    except (OSError, ValueError, OverflowError, KeyError, TypeError, yaml.YAMLError) as error:
        parser.error(str(error))
    with server:
        print(f"答辩检查台：{server.origin}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
