from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import httpx

from security_audit.audit import (
    Finding, compare_reports, deployment_checks, local_origin, main, online_checks, write_reports,
)


class AuditTests(unittest.TestCase):
    def scenario(self, *, leak=False, same_user=False, owner_status=200, html=False):
        roles = {"admin": ["user", "admin"], "owner": ["user"], "other": ["user"]}

        def respond(request):
            self.assertEqual(request.method, "GET")
            self.assertEqual(request.url.host, "127.0.0.1")
            role = request.headers.get("authorization", "").removeprefix("Bearer ")
            path = request.url.path
            if path == "/health":
                return httpx.Response(200, json={"scope": "identity-and-orders-api", "status": "ok",
                                                 "mock_login_enabled": leak},
                                      headers={"x-content-type-options": "nosniff"})
            if path == "/api/me":
                return httpx.Response(200, json={"id": "owner" if same_user and role == "other" else role,
                                                 "roles": roles[role]})
            if path == "/api/admin/stats":
                if html:
                    return httpx.Response(200, text="<html>Sign in</html>")
                if role == "admin" or leak:
                    return httpx.Response(200, json={"users": 3, "orders": {}})
                return httpx.Response(403 if role else 401)
            self.assertEqual(path, "/api/customer/orders/test-order")
            if role == "owner":
                return httpx.Response(owner_status, json={"id": "test-order"})
            self.assertEqual(role, "other")
            return httpx.Response(200, json={"id": "test-order"}) if leak else httpx.Response(404)

        transport = httpx.MockTransport(respond)
        with httpx.Client(base_url="http://127.0.0.1:8000", transport=transport) as client:
            findings = online_checks(client, "production", "test-order", {k: k for k in roles})
        return {f.rule: f.status for f in findings}

    def test_expected_access_matrix(self):
        results = self.scenario()
        for name in ("admin-anonymous", "admin-ordinary-user", "admin-positive-control", "order-isolation"):
            self.assertEqual(results[name], "PASS")

    def test_simulated_leaks_and_development_mode(self):
        results = self.scenario(leak=True)
        for name in ("admin-anonymous", "admin-ordinary-user", "order-isolation", "mock-login"):
            self.assertEqual(results[name], "FAIL")

    def test_invalid_baselines_are_inconclusive(self):
        self.assertEqual(self.scenario(same_user=True)["order-isolation"], "SKIP")
        self.assertEqual(self.scenario(owner_status=404)["order-isolation"], "SKIP")
        self.assertEqual(self.scenario(html=True)["admin-anonymous"], "SKIP")

    def test_wrong_or_starting_service_receives_only_anonymous_health_request(self):
        for scope, status, code in (("other", "ok", 200), ("identity-and-orders-api", "starting", 503)):
            with self.subTest(scope=scope, status=status):
                calls = []

                def respond(request):
                    calls.append(request)
                    return httpx.Response(code, json={"scope": scope, "status": status})

                with httpx.Client(base_url="http://127.0.0.1:8000",
                                  transport=httpx.MockTransport(respond)) as client:
                    result = online_checks(client, "development", "test-order",
                                           {"admin": "test-session"})
                self.assertEqual([(row.rule, row.status) for row in result], [("target-readiness", "SKIP")])
                self.assertEqual([request.url.path for request in calls], ["/health"])
                self.assertNotIn("authorization", calls[0].headers)

    def test_origins_are_loopback_only(self):
        self.assertEqual(local_origin("https://[::1]:8000/"), "https://[::1]:8000")
        for url in ("https://example.org", "http://localhost", "http://127.0.0.1:80/path",
                    "http://test@127.0.0.1/", "http://127.0.0.1:80/?foo=bar"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                local_origin(url)

    def test_real_repo_compose_and_example_passwords(self):
        findings = deployment_checks(Path(__file__).resolve().parents[1])
        self.assertEqual([finding.status for finding in findings], ["PASS", "PASS", "PASS"])

    def test_reports_escape_html(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            totals = write_reports(directory, [Finding("sample", "FAIL", "<script>")])
            self.assertEqual(totals["FAIL"], 1)
            self.assertIn("&lt;script&gt;", (directory / "audit.html").read_text())
            self.assertTrue((directory / "audit.json").exists())

    def test_permission_acceptance_exit_codes_and_reports(self):
        scenarios = (
            ({}, False, 0, "PASS", "PASS"),
            ({"same_user": True}, False, 3, "INCOMPLETE", "SKIP"),
            ({"leak": True, "same_user": True}, False, 1, "FAIL", "SKIP"),
            ({}, True, 3, "INCOMPLETE", "NOT_RUN"),
        )
        for options, offline, code, status, order_status in scenarios:
            with self.subTest(options=options, offline=offline), tempfile.TemporaryDirectory() as temp:
                directory = Path(temp)
                args = ["--require-permissions", "--output", temp]
                if not offline:
                    args += ["--url", "http://127.0.0.1:8000", "--order-id", "test-order"]
                findings = [Finding(rule, result, "") for rule, result in self.scenario(**options).items()]
                with patch("security_audit.audit.online_checks", return_value=findings) as online:
                    with redirect_stdout(io.StringIO()):
                        self.assertEqual(main(args), code)
                    self.assertEqual(online.call_count, int(not offline))
                report = json.loads((directory / "audit.json").read_text())
                coverage = report["permission_coverage"]
                self.assertEqual(coverage["status"], status)
                self.assertEqual(coverage["checks"]["order-isolation"], order_status)
                self.assertIn("权限验收", (directory / "audit.html").read_text())

    def test_baseline_comparison_keeps_missing_and_skipped_results_distinct(self):
        baseline = {"findings": [
            {"rule": "access", "status": "FAIL", "evidence": "not-for-export"},
            {"rule": "retired", "status": "WARN"},
            {"rule": "static", "status": "PASS"},
        ]}
        current = [Finding("access", "SKIP", ""), Finding("new-rule", "PASS", ""), Finding("static", "PASS", "")]
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            counts = write_reports(directory, current, baseline=baseline)
            report = json.loads((directory / "audit.json").read_text())
            self.assertEqual(counts["FAIL"], 0)
            self.assertEqual(report["comparison"], [
                {"rule": "access", "before": "FAIL", "after": "SKIP"},
                {"rule": "new-rule", "before": None, "after": "PASS"},
                {"rule": "retired", "before": "WARN", "after": None},
            ])
            html = (directory / "audit.html").read_text()
            self.assertIn("与基准报告比较", html)
            self.assertNotIn("not-for-export", html)

    def test_baseline_rejects_duplicate_rules(self):
        baseline = {"findings": [{"rule": "access", "status": "PASS"}] * 2}
        with self.assertRaises(ValueError):
            compare_reports(baseline, [])


if __name__ == "__main__":
    unittest.main()
