from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx

from security_audit.history import History, RULES, record_from_report, scan_record


class HistoryTests(unittest.TestCase):
    def test_import_and_retry_use_same_id(self):
        findings = [{"rule": rule, "status": "SKIP", "evidence": "示例证据"} for rule in sorted(RULES)]
        report = {"source": "线上 HTTPS 首页（example.com）", "findings": findings}
        record = record_from_report(report)
        self.assertEqual(record, record_from_report(report))
        self.assertIsNone(record["checked_at_ms"])
        self.assertNotEqual(scan_record("example.com", findings, 100)["scan_id"],
                            scan_record("example.com", findings, 100)["scan_id"])
        with TemporaryDirectory() as temp:
            history = History(Path(temp) / "history.sqlite3")
            history.enqueue(record)
            history.enqueue(record_from_report(report))
            value = record["scan_id"]
            with patch.dict("os.environ", {"AUDIT_SERVER_URL": "https://backend.example",
                                          "AUDIT_HISTORY_TOKEN": "test-session"}):
                with patch("security_audit.history.httpx.Client") as make_client:
                    post = make_client.return_value.__enter__.return_value.post
                    post.side_effect = [
                        httpx.ConnectError("test unavailable"),
                        httpx.Response(200, json={"scan_id": value}),
                    ]
                    self.assertEqual(history.sync(), (1, "pending"))
                    self.assertEqual(History(history.path).sync(), (0, "synced"))
                    self.assertEqual(post.call_count, 2)
                    self.assertEqual(post.call_args.args[0], "https://backend.example/api/admin/security-audit/scans")
                    self.assertEqual(post.call_args.kwargs["json"], record)

    def test_nonpublic_report_cannot_be_imported(self):
        with self.assertRaises(ValueError):
            record_from_report({"source": "演示样例（合成 HTTP 响应）", "findings": []})
