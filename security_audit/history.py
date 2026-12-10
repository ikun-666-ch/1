"""Queue public scan summaries locally and synchronize them to the campus backend."""
import argparse
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
from urllib.parse import urlsplit
from uuid import uuid4

import httpx

from security_audit.audit import local_origin
from security_audit.public_checks import public_domain

RULES = {"public-dns", "public-tls", "public-homepage", "public-hsts", "public-csp", "public-nosniff"}
SOURCE_PREFIX = "线上 HTTPS 首页（"


def scan_record(domain, findings, checked_at_ms, scan_id=None):
    if checked_at_ms is not None and (type(checked_at_ms) is not int or not 0 <= checked_at_ms < 2**63):
        raise ValueError("检查时间格式无效")
    rows = []
    for item in findings:
        rule, status, evidence = item["rule"], item["status"], item["evidence"]
        if (rule not in RULES or status not in {"PASS", "FAIL", "WARN", "SKIP"}
                or not isinstance(evidence, str) or not evidence.strip() or len(evidence) > 250):
            raise ValueError("检查记录格式无效")
        rows.append({"rule": rule, "status": status, "evidence": evidence})
    if len(rows) != len(RULES) or {row["rule"] for row in rows} != RULES:
        raise ValueError("需要完整的线上域名 JSON 报告")
    if scan_id is None:
        scan_id = uuid4().hex
    if (not isinstance(scan_id, str) or len(scan_id) != 32
            or any(char not in "0123456789abcdef" for char in scan_id)):
        raise ValueError("检查记录编号无效")
    return {"scan_id": scan_id, "domain": public_domain(domain),
            "checked_at_ms": checked_at_ms, "findings": rows}


def record_from_report(report):
    source = report["source"]
    if not isinstance(source, str) or not source.startswith(SOURCE_PREFIX) or not source.endswith("）"):
        raise ValueError("只导入线上域名检查的 JSON 报告")
    domain = source[len(SOURCE_PREFIX):-1]
    record = scan_record(domain, report["findings"], report.get("checked_at_ms"), report.get("scan_id"))
    if "scan_id" not in report:
        # Old exports had no ID. Content-based IDs make importing the same export repeatable.
        record.pop("scan_id")
        value = json.dumps(record, ensure_ascii=False, sort_keys=True)
        record["scan_id"] = sha256(value.encode()).hexdigest()[:32]
    return record


class History:
    def __init__(self, path=None):
        default = Path.home() / ".campus-audit" / "history.sqlite3"
        self.path = Path(path or os.environ.get("AUDIT_HISTORY_PATH", str(default))).expanduser()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS pending_scans (
                       id TEXT PRIMARY KEY, payload TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0)""")

    def enqueue(self, record):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("INSERT OR IGNORE INTO pending_scans(id, payload) VALUES (?, ?)",
                       (record["scan_id"], json.dumps(record, ensure_ascii=False)))

    def pending(self):
        with closing(sqlite3.connect(self.path)) as db:
            return db.execute("SELECT id, payload FROM pending_scans WHERE synced=0 ORDER BY rowid").fetchall()

    def sync(self):
        rows = self.pending()
        endpoint = os.environ.get("AUDIT_SERVER_URL", "").strip()
        token = os.environ.get("AUDIT_HISTORY_TOKEN", "")
        if not rows:
            return 0, "synced"
        if not endpoint or not token:
            return len(rows), "unconfigured"
        url = urlsplit(endpoint)
        if url.scheme == "http":
            endpoint = local_origin(endpoint)
        elif (url.scheme != "https" or not url.hostname or url.username is not None
              or url.path not in {"", "/"} or url.query or url.fragment):
            raise ValueError("AUDIT_SERVER_URL 需要是校园后端的 HTTPS 根地址")
        endpoint = endpoint.rstrip("/") + "/api/admin/security-audit/scans"
        with httpx.Client(timeout=5, follow_redirects=False, trust_env=False) as client:
            for scan_id, payload in rows:
                try:
                    response = client.post(endpoint, json=json.loads(payload),
                                           headers={"Authorization": "Bearer " + token})
                    if response.status_code != 200 or response.json().get("scan_id") != scan_id:
                        break
                except (httpx.HTTPError, httpx.InvalidURL, AttributeError, ValueError):
                    break
                with closing(sqlite3.connect(self.path)) as db, db:
                    db.execute("UPDATE pending_scans SET synced=1 WHERE id=?", (scan_id,))
        pending = len(self.pending())
        return pending, "pending" if pending else "synced"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--import", dest="reports", type=Path, nargs="+", default=[],
                        help="Import one or more saved public scan JSON reports before syncing")
    args = parser.parse_args(argv)
    try:
        records = [record_from_report(json.loads(path.read_text(encoding="utf-8"))) for path in args.reports]
        history = History()
        for record in records:
            history.enqueue(record)
        pending, _ = history.sync()
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
        parser.error(str(error))
    print(f"待同步：{pending} 条")
    return 1 if pending else 0


if __name__ == "__main__":
    raise SystemExit(main())
