import http.client
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

from security_audit.audit import Finding
from security_audit.history import History, RULES
from security_audit.web_app import AuditServer


class WebAuditTests(unittest.TestCase):
    def setUp(self):
        self.server = AuditServer(0, {"localhost": "http://127.0.0.1:8000"}, {
            "profile": "development", "token_env": {},
        })
        self.thread = Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01})
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.thread.join)
        self.addCleanup(self.server.shutdown)
        self.client = http.client.HTTPConnection(self.server.host, timeout=5)
        self.addCleanup(self.client.close)

    def post(self, body, *, origin=None, host=None):
        self.client.request("POST", "/api/check", body=json.dumps(body), headers={
            "Content-Type": "application/json",
            "Origin": origin or self.server.origin, "Host": host or self.server.host,
        })
        response = self.client.getresponse()
        return response.status, response.read().decode()

    def test_demo_stream_and_reports(self):
        status, body = self.post({"target": "localhost", "demo": True})
        self.assertEqual(status, 200)
        events = [json.loads(line) for line in body.splitlines()]
        self.assertEqual([event["stage"] for event in events if event["type"] == "stage"],
                         ["部署配置", "本地业务接口"])
        rules = [event["finding"]["rule"] for event in events if event["type"] == "finding"]
        self.assertEqual(len(rules), 12)
        self.assertEqual(rules[-1], "order-isolation")
        result = events[-1]
        report = json.loads(result["json"])
        self.assertEqual(result["coverage"]["status"], "PASS")
        self.assertEqual(report["summary"], {"PASS": 9, "FAIL": 0, "WARN": 0, "SKIP": 3})
        self.assertIn("合成 HTTP 响应", report["source"])
        self.assertIn("合成 HTTP 响应", result["html"])

    def test_public_mode_uses_public_checks_and_downloads(self):
        results = [Finding(rule, "PASS", "公网规则已检查") for rule in sorted(RULES)]
        with TemporaryDirectory() as directory:
            history_path = Path(directory) / "history.sqlite3"
            with patch.dict("os.environ", {"AUDIT_HISTORY_PATH": str(history_path), "AUDIT_SERVER_URL": ""}):
                with patch("security_audit.web_app.inspect_public_domain", return_value=iter(results)) as check:
                    status, body = self.post({"target": "EXAMPLE.COM.", "mode": "public"})
                self.assertEqual(len(History().pending()), 1)
        self.assertEqual(status, 200)
        check.assert_called_once_with("example.com")
        events = [json.loads(line) for line in body.splitlines()]
        report = json.loads(events[-1]["json"])
        self.assertEqual(report["source"], "线上 HTTPS 首页（example.com）")
        self.assertNotIn("permission_coverage", report)
        self.assertIn("公网规则已检查", events[-1]["html"])
        self.assertEqual(events[-1]["history"], "unconfigured")
        self.assertEqual(len(report["scan_id"]), 32)

    def test_rejects_unregistered_targets_and_cross_origin_requests_before_scan(self):
        with patch("security_audit.web_app.scan") as scan:
            for body, headers, expected in [
                ({"target": "example.org", "demo": False}, {}, 400),
                ({"target": "http://127.0.0.1:22", "demo": False}, {}, 400),
                ({"target": "localhost", "demo": False, "order": "../admin"}, {}, 400),
                ({"target": "localhost", "demo": True}, {"origin": "http://other.test"}, 403),
                ({"target": "localhost", "demo": True}, {"host": "other.test"}, 403),
            ]:
                with self.subTest(body=body, headers=headers):
                    self.assertEqual(self.post(body, **headers)[0], expected)
            scan.assert_not_called()


if __name__ == "__main__":
    unittest.main()
