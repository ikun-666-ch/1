"""Read-only checks for an explicitly selected local campus-parcel test instance."""
import argparse
from dataclasses import asdict, dataclass
from html import escape
from ipaddress import ip_address
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

import httpx
import yaml


REQUIRED_PERMISSION_RULES = (
    "target-readiness",
    "admin-anonymous",
    "admin-ordinary-user",
    "admin-positive-control",
    "order-isolation",
)


@dataclass(frozen=True)
class Finding:
    rule: str
    status: str
    evidence: str
    recommendation: str = ""


def local_origin(value):
    url = urlsplit(value)
    try:
        local = ip_address(url.hostname or "").is_loopback
        port = url.port
    except ValueError:
        local, port = False, None
    if (not local or url.scheme not in {"http", "https"} or url.username is not None
            or url.path not in {"", "/"} or url.query or url.fragment or port == 0):
        raise ValueError("Use an HTTP(S) loopback origin such as http://127.0.0.1:8000")
    return f"{url.scheme}://{url.netloc}"


def deployment_checks(root):
    return list(iter_deployment_checks(root))


def iter_deployment_checks(root):
    compose = yaml.safe_load((root / "compose.yaml").read_text(encoding="utf-8"))
    for name in ("mysql", "redis"):
        service = compose.get("services", {}).get(name)
        if not isinstance(service, dict):
            yield Finding(name + "-ports", "SKIP", "未找到预期服务")
            continue
        exposed = bool(service.get("ports")) or service.get("network_mode") == "host"
        yield Finding(name + "-ports", "WARN" if exposed else "PASS",
                               "存在宿主机网络映射，需核对绑定地址" if exposed else "Compose 未声明宿主机端口映射",
                               "仅向需要访问的接口开放数据库")
    placeholders = re.compile(r"(?i)(?:change.?me|password|example|123456|root|redis|admin)")
    example = (root / ".env.example").read_text(encoding="utf-8")
    values = dict(re.findall(r"^\s*(MYSQL_ROOT_PASSWORD|MYSQL_PASSWORD|REDIS_PASSWORD)=(.*)$", example, re.M))
    risky = any(placeholders.fullmatch(v.strip().strip("\"'")) for v in values.values())
    status = "WARN" if risky else "PASS" if len(values) == 3 and not any(v.strip() for v in values.values()) else "SKIP"
    yield Finding("example-passwords", status, {
        "WARN": "示例包含常见弱密码", "PASS": "三项示例密码均留空",
        "SKIP": "示例文件需要人工核对，部署密码未验证"
    }[status], "部署时配置独立随机密码")


def online_checks(client, profile, order_id, tokens):
    return list(iter_online_checks(client, profile, order_id, tokens))


def iter_online_checks(client, profile, order_id, tokens):

    def get(path, role=None):
        headers = {"Authorization": "Bearer " + tokens[role]} if role else {}
        client.cookies.clear()
        try:
            return client.get(path, headers=headers)
        except httpx.RequestError:
            return None

    def payload(response):
        if response is not None and response.status_code == 200:
            try:
                body = response.json()
                return body if isinstance(body, dict) else {}
            except ValueError:
                pass
        return {}

    def code(response):
        return str(response.status_code) if response is not None else "无响应"

    def blocked(rule, response, expected, matches):
        if response is not None and response.status_code in expected:
            status = "PASS"
        elif matches(payload(response)):
            status = "FAIL"
        else:
            status = "SKIP"
        return Finding(rule, status, f"预期 HTTP {'/'.join(map(str, expected))}；实际 {code(response)}",
                               "核对服务端角色或订单归属校验")

    health = get("/health")
    health_body = payload(health)
    if health_body.get("scope") != "identity-and-orders-api" or health_body.get("status") != "ok":
        yield Finding("target-readiness", "SKIP",
                        f"未确认本地校园代取服务已就绪。健康接口 HTTP {code(health)}",
                        "检查目标地址、服务启动状态和后台日志")
        return
    yield Finding("target-readiness", "PASS", "健康接口确认校园代取服务已就绪")

    mock = health_body.get("mock_login_enabled")
    if not isinstance(mock, bool):
        yield Finding("mock-login", "SKIP", "未读到有效的健康接口配置")
    elif profile == "production":
        yield Finding("mock-login", "FAIL" if mock else "PASS",
                               f"生产配置模拟登录：{'开启' if mock else '关闭'}",
                               "生产环境关闭模拟登录")
    else:
        yield Finding("mock-login", "SKIP", f"开发配置模拟登录：{'开启' if mock else '关闭'}")

    encrypted = client.base_url.scheme == "https"
    yield Finding("https", "PASS" if encrypted and health is not None
                           else "WARN" if profile == "production" and not encrypted else "SKIP",
                           "本地 HTTPS 可达" if encrypted and health is not None
                           else "本地 HTTPS 未验证" if encrypted else "实例使用本地 HTTP",
                           "生产入口启用 HTTPS")
    policy = health.headers.get("access-control-allow-origin") if health is not None else None
    yield Finding("cors-observation", "WARN" if policy == "*" else "SKIP",
                           "健康接口返回通配跨域头" if policy == "*" else "单次请求不足以验证跨域策略",
                           "核对敏感接口允许的来源")
    if health is None:
        yield Finding("nosniff", "SKIP", "健康接口不可达")
    else:
        present = health.headers.get("x-content-type-options", "").lower() == "nosniff"
        yield Finding("nosniff", "PASS" if present else "WARN",
                               "健康接口包含 nosniff" if present else "健康接口未返回 nosniff",
                               "为 Web 响应配置 X-Content-Type-Options")

    identities = {role: payload(get("/api/me", role)) for role in tokens}

    def valid(role, expected):
        identity = identities.get(role, {})
        roles = identity.get("roles")
        return (bool(identity.get("id")) and isinstance(roles, list)
                and all(isinstance(value, str) for value in roles) and set(roles) == expected)

    def stats_payload(body):
        return isinstance(body.get("users"), int) and isinstance(body.get("orders"), dict)

    identity_problems = {}
    for role, expected in (("admin", {"user", "admin"}), ("owner", {"user"}), ("other", {"user"})):
        if role not in tokens:
            identity_problems[role] = f"未设置 {role} 测试会话"
        elif not valid(role, expected):
            identity_problems[role] = f"{role} 测试会话无效或角色不匹配"

    stats = "/api/admin/stats"
    yield blocked("admin-anonymous", get(stats), (401, 403), stats_payload)
    if "owner" in identity_problems:
        yield Finding("admin-ordinary-user", "SKIP", identity_problems["owner"])
    else:
        yield blocked("admin-ordinary-user", get(stats, "owner"), (403, 404), stats_payload)
    if "admin" in identity_problems:
        yield Finding("admin-positive-control", "SKIP", identity_problems["admin"])
    else:
        response = get(stats, "admin")
        yield Finding("admin-positive-control", "PASS" if stats_payload(payload(response)) else "SKIP",
                               f"管理员接口实际 HTTP {code(response)}")

    prerequisites = [identity_problems[role] for role in ("owner", "other") if role in identity_problems]
    if not order_id:
        prerequisites.append("未指定测试订单")
    if not prerequisites and identities["owner"]["id"] == identities["other"]["id"]:
        prerequisites.append("两份测试会话属于同一个账号")
    if prerequisites:
        yield Finding("order-isolation", "SKIP", "；".join(prerequisites))
    else:
        path = "/api/customer/orders/" + order_id

        def expected_order(body):
            return body.get("id") == order_id

        baseline = get(path, "owner")
        if expected_order(payload(baseline)):
            yield blocked("order-isolation", get(path, "other"), (403, 404), expected_order)
        else:
            yield Finding("order-isolation", "SKIP",
                                   f"未验证订单本人能读取指定订单。实际 HTTP {code(baseline)}")


def compare_reports(baseline, findings):
    """Compare rule statuses without copying evidence or conclusions from the baseline."""
    if not isinstance(baseline, dict) or not isinstance(baseline.get("findings"), list):
        raise ValueError("基准报告必须包含 findings 列表")
    previous = {}
    for row in baseline["findings"]:
        if not isinstance(row, dict):
            raise ValueError("基准报告含无效检查条目")
        rule, status = row.get("rule"), row.get("status")
        if (not isinstance(rule, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", rule)
                or status not in ("PASS", "FAIL", "WARN", "SKIP") or rule in previous):
            raise ValueError("基准报告含无效或重复的规则状态")
        previous[rule] = status
    current = {finding.rule: finding.status for finding in findings}
    return [
        {"rule": rule, "before": previous.get(rule), "after": current.get(rule)}
        for rule in sorted(previous.keys() | current.keys())
        if previous.get(rule) != current.get(rule)
    ]


def table_rows(rows):
    return "\n".join("<tr>" + "".join(f"<td>{escape(value)}</td>" for value in row) + "</tr>"
                     for row in rows)


def permission_coverage(findings: list[Finding]) -> dict:
    statuses = {finding.rule: finding.status for finding in findings}
    checks = {rule: statuses.get(rule, "NOT_RUN") for rule in REQUIRED_PERMISSION_RULES}
    if "FAIL" in checks.values():
        status = "FAIL"
    elif all(result == "PASS" for result in checks.values()):
        status = "PASS"
    else:
        status = "INCOMPLETE"
    return {"status": status, "checks": checks}


def write_reports(output, findings, *, baseline=None, coverage=None, source=None):
    comparison = compare_reports(baseline, findings) if baseline is not None else None
    output.mkdir(parents=True, exist_ok=True)
    counts = {status: sum(f.status == status for f in findings) for status in ("PASS", "FAIL", "WARN", "SKIP")}
    report = {"summary": counts, "findings": [asdict(row) for row in findings]}
    source_html = ""
    if source is not None:
        report["source"] = source
        source_html = "<p>数据来源：" + escape(source) + "</p>"
    coverage_html = ""
    if coverage is not None:
        report["permission_coverage"] = coverage
        checks = table_rows(coverage["checks"].items())
        coverage_html = (
            '<h2>权限验收</h2><p>' + escape(coverage["status"]) +
            '</p><table><thead><tr><th>必查规则</th><th>状态</th></tr></thead>'
            '<tbody>' + checks + '</tbody></table>'
        )
    comparison_html = ""
    if comparison is not None:
        report["comparison"] = comparison
        changes = table_rows((row["rule"], row["before"] or "未记录", row["after"] or "未记录")
                             for row in comparison)
        comparison_html = (
            '<h2>与基准报告比较</h2><p>仅比较规则状态。跳过或本次未记录的规则需要重新检查。</p>'
            '<table><thead><tr><th>规则</th><th>基准</th><th>本次</th></tr></thead>'
            '<tbody>' + changes + '</tbody></table>' if comparison else
            '<h2>与基准报告比较</h2><p>规则状态没有变化。</p>'
        )
    (output / "audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                                     encoding="utf-8")
    rows = table_rows((row.rule, row.status, row.evidence, row.recommendation) for row in findings)
    (output / "audit.html").write_text(
        '<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><title>校园代取安全检查</title>'
        '<style>body{font:16px system-ui;margin:2rem}table{border-collapse:collapse}'
        'th,td{border:1px solid #bbb;text-align:left;padding:.5rem}</style>'
        '<h1>校园代取安全检查</h1><p>' + " · ".join(f"{k} {v}" for k, v in counts.items()) +
        '</p>' + source_html + '<table><thead><tr><th>规则</th><th>状态</th><th>证据</th><th>建议</th></tr></thead>'
        '<tbody>' + rows + '</tbody></table>' + coverage_html + comparison_html + '</html>', encoding="utf-8"
    )
    return counts


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--policy", type=Path, default=Path(__file__).with_name("policy.yaml"))
    parser.add_argument("--project", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path, default=Path("audit-output"))
    parser.add_argument("--baseline", type=Path, help="Previous audit.json to compare")
    parser.add_argument("--url", help="Local HTTP(S) origin; omit for static configuration checks")
    parser.add_argument("--order-id", help="Existing synthetic order owned by the test owner")
    parser.add_argument("--require-permissions", action="store_true",
                        help="Require all permission acceptance checks to pass")
    args = parser.parse_args(argv)
    try:
        policy = yaml.safe_load(args.policy.read_text(encoding="utf-8"))
        profile = policy["profile"]
        if profile not in {"development", "production"}:
            raise ValueError("profile must be development or production")
        if args.order_id and not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", args.order_id):
            raise ValueError("Invalid test order ID")
        findings = deployment_checks(args.project)
        if args.url:
            tokens = {role: os.environ[env] for role, env in policy["token_env"].items()
                      if role in {"owner", "other", "admin"} and os.environ.get(env)}
            with httpx.Client(base_url=local_origin(args.url), timeout=5, trust_env=False,
                              follow_redirects=False) as client:
                findings.extend(online_checks(client, profile, args.order_id, tokens))
        else:
            findings.append(Finding("online-checks", "SKIP", "未指定本地业务实例"))
        baseline = None
        if args.baseline:
            if args.baseline.resolve() == (args.output / "audit.json").resolve():
                raise ValueError("请为本次报告使用另一个输出目录，保留原基准报告")
            baseline = json.loads(args.baseline.read_text(encoding="utf-8"))
            if not isinstance(baseline, dict):
                raise ValueError("基准报告必须为 JSON 对象")
        coverage = permission_coverage(findings) if args.require_permissions else None
        counts = write_reports(args.output, findings, baseline=baseline, coverage=coverage)
    except (OSError, ValueError, KeyError, TypeError, yaml.YAMLError) as error:
        parser.error(str(error))
    print(" · ".join(f"{k} {v}" for k, v in counts.items()))
    if coverage is not None:
        print(f"权限验收 {coverage['status']}")
    if counts["FAIL"]:
        return 1
    if coverage is not None and coverage["status"] == "INCOMPLETE":
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
