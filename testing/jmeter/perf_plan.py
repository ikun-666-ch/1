#!/usr/bin/env python3
"""Day7 性能测试：JMeter 压测关键接口（登录、列表查询、文件上传、缓存命中）。

生成 4 份 .jmx 计划并（默认）调用 JMeter 非 GUI 模式执行，解析 JTL 输出统计：
 - login        POST /api/auth/login            （JSON 登录）
 - list         GET  /api/files?limit=10&offset=0（走 MySQL 分页查询）
 - upload       POST /api/files（multipart，多用户令牌轮转以规避单用户 20 次/分钟限流）
 - cache-hit    GET  /api/files/{id}            （二次读取命中 Redis 元数据缓存）

用法：
    python3 testing/jmeter/perf_plan.py --base http://127.0.0.1:8000 \
        --jmeter /path/to/jmeter --threads 20 --loops 10

依赖：Python 3 标准库；真实执行需可用的 Apache JMeter 5.6.x（--jmeter 或 PATH 中的 jmeter）。
可选：redis-cli / mysql 客户端存在时自动采集缓存命中与数据库查询增量，用于瓶颈定位。
"""
import argparse
import csv
import json
import math
import os
import shutil
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--base", default="http://127.0.0.1:8000")
p.add_argument("--threads", type=int, default=20, help="login/list/upload 并发线程数")
p.add_argument("--loops", type=int, default=10, help="每个线程循环次数")
p.add_argument("--ramp", type=int, default=2, help="ramp-up 秒数")
p.add_argument("--out", type=Path, default=HERE / "results")
p.add_argument("--plans", type=Path, default=HERE / "plans")
p.add_argument("--report-dir", type=Path, default=REPO / "testing" / "reports")
p.add_argument("--jmeter", default=os.environ.get("JMETER_BIN", "jmeter"))
p.add_argument("--no-run", action="store_true", help="仅生成计划，不执行 JMeter")
p.add_argument("--redis-port", type=int, default=6380)
p.add_argument("--mysql-port", type=int, default=3307)
args = p.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
if not args.plans.exists():
    args.plans.mkdir(parents=True)
if not args.report_dir.exists():
    args.report_dir.mkdir(parents=True)

u = urlsplit(args.base)
DOMAIN, PORT, PROTO = u.hostname, str(u.port or 80), u.scheme
PASSWORD = "Qa-2026-test"
STAMP = datetime.now().strftime("%H%M%S") + str(int(time.time() * 1000) % 1000)
MAIN_USER = "perf_main_" + STAMP
UPLOAD_USERS = [f"perf_up_{STAMP}_{i:02d}" for i in range(args.threads)]


# ---------------------------------------------------------------- HTTP helpers
def http(method, path, *, token=None, json_body=None, raw_body=None, headers=None):
    h = dict(headers or {})
    if token:
        h["Authorization"] = "Bearer " + token
    if json_body is not None:
        h["Content-Type"] = "application/json"
        data = json.dumps(json_body).encode()
    else:
        data = raw_body
    req = urllib.request.Request(args.base + path, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            text = res.read().decode()
            return res.status, (json.loads(text) if text else None), text
    except urllib.error.HTTPError as exc:
        text = exc.read().decode()
        try:
            payload = json.loads(text)
        except ValueError:
            payload = None
        return exc.code, payload, text


def ensure_user(username):
    status, payload, text = http("POST", "/api/auth/register", json_body={"username": username, "password": PASSWORD})
    if status not in (200, 201, 409):
        raise RuntimeError(f"注册压测用户失败 {username}: {status} {text[:160]}")
    status, payload, text = http("POST", "/api/auth/login", json_body={"username": username, "password": PASSWORD})
    if status != 200 or not payload or not payload.get("access_token"):
        raise RuntimeError(f"登录压测用户失败 {username}: {status} {text[:160]}")
    return payload["access_token"]


def multipart_upload(token, filename, content, category="attachment"):
    boundary = "----perf" + STAMP
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
        f"Content-Type: text/plain\r\n\r\n"
    ).encode() + content + (
        f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"category\"\r\n\r\n{category}\r\n"
        f"--{boundary}--\r\n"
    ).encode()
    return http("POST", "/api/files", token=token, raw_body=body,
                headers={"Content-Type": "multipart/form-data; boundary=" + boundary})


# --------------------------------------------------------- probe helpers
def parse_info_stats(text):
    values = {}
    section = None
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("#"):
            section = line[1:].strip().upper()
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            values[(section, k)] = v
    return values


def probe_redis(redis_cli):
    if not redis_cli:
        return None
    try:
        out = subprocess.run([redis_cli, "-p", str(args.redis_port), "info", "stats"],
                             capture_output=True, text=True, timeout=10)
        if out.returncode != 0:
            return None
        stats = parse_info_stats(out.stdout)
        return {
            "keyspace_hits": int(stats.get(("STATS", "keyspace_hits"), 0)),
            "keyspace_misses": int(stats.get(("STATS", "keyspace_misses"), 0)),
        }
    except Exception:  # noqa: BLE001
        return None


def probe_mysql(mysql_cli):
    if not mysql_cli:
        return None
    try:
        out = subprocess.run(
            [mysql_cli, "-h127.0.0.1", "-P", str(args.mysql_port), "-uroot", "-N", "-B", "-e",
             "SHOW GLOBAL STATUS WHERE Variable_name IN ('Com_select','Slow_queries','Questions')"],
            capture_output=True, text=True, timeout=10)
        if out.returncode != 0:
            return None
        values = {}
        for line in out.stdout.splitlines():
            parts = line.strip().split("\t")
            if len(parts) == 2:
                values[parts[0]] = int(parts[1])
        return {"com_select": values.get("Com_select", 0), "slow_queries": values.get("Slow_queries", 0)}
    except Exception:  # noqa: BLE001
        return None


# ---------------------------------------------------------------- JMX builder
def el(parent, tag, name=None, value=None, **attrs):
    if name is not None:
        attrs["name"] = name
    node = ET.SubElement(parent, tag, attrs)
    if value is not None:
        node.text = str(value)
    return node


def prop(parent, tag, name, value):
    node = el(parent, tag, name=name)
    node.text = str(value)
    return node


def build_plan(name, method, path, *, json_body=None, get_args=None, headers=None,
               multipart_file=None, csv_file=None, threads=None, loops=None, ramp=None):
    threads = threads or args.threads
    loops = loops or args.loops
    ramp = ramp or args.ramp
    root = ET.Element("jmeterTestPlan", version="1.2", properties="5.0", jmeter="5.6.3")
    tree = el(root, "hashTree")
    el(tree, "TestPlan", testclass="TestPlan", guiclass="TestPlanGui", testname=name, enabled="true")
    plan = el(tree, "hashTree")
    group = el(plan, "ThreadGroup", testclass="ThreadGroup", guiclass="ThreadGroupGui", testname=name, enabled="true")
    prop(group, "stringProp", "ThreadGroup.num_threads", threads)
    prop(group, "stringProp", "ThreadGroup.ramp_time", ramp)
    prop(group, "boolProp", "ThreadGroup.scheduler", "false")
    prop(group, "stringProp", "ThreadGroup.on_sample_error", "continue")
    loop = el(group, "elementProp", "ThreadGroup.main_controller", elementType="LoopController",
              guiclass="LoopControlPanel", testclass="LoopController")
    prop(loop, "boolProp", "LoopController.continue_forever", "false")
    prop(loop, "stringProp", "LoopController.loops", loops)
    gtree = el(plan, "hashTree")

    if csv_file:
        csv_ds = el(gtree, "CSVDataSet", guiclass="TestBeanGUI", testclass="CSVDataSet", testname="tokens", enabled="true")
        prop(csv_ds, "stringProp", "filename", str(csv_file))
        prop(csv_ds, "stringProp", "fileEncoding", "UTF-8")
        prop(csv_ds, "stringProp", "variableNames", "token")
        prop(csv_ds, "boolProp", "ignoreFirstLine", "true")
        prop(csv_ds, "stringProp", "delimiter", ",")
        prop(csv_ds, "boolProp", "quotedData", "false")
        prop(csv_ds, "boolProp", "recycle", "true")
        prop(csv_ds, "boolProp", "stopThread", "false")
        prop(csv_ds, "stringProp", "shareMode", "shareMode.all")
        el(gtree, "hashTree")

    sampler = el(gtree, "HTTPSamplerProxy", testclass="HTTPSamplerProxy", guiclass="HttpTestSampleGui",
                 testname=name, enabled="true")
    if multipart_file:
        files = el(sampler, "elementProp", "HTTPsampler.Files", elementType="HTTPFileArgs")
        col = el(files, "collectionProp", "HTTPFileArgs.files")
        f = el(col, "elementProp", str(multipart_file), elementType="HTTPFileArg")
        prop(f, "stringProp", "File.path", str(multipart_file))
        prop(f, "stringProp", "File.paramname", "file")
        prop(f, "stringProp", "File.mimetype", "text/plain")

    args_node = el(sampler, "elementProp", "HTTPsampler.Arguments", elementType="Arguments",
                   guiclass="HTTPArgumentsPanel", testclass="Arguments")
    values = el(args_node, "collectionProp", "Arguments.arguments")
    if json_body is not None:
        prop(sampler, "boolProp", "HTTPSampler.postBodyRaw", "true")
        item = el(values, "elementProp", "", elementType="HTTPArgument")
        prop(item, "boolProp", "HTTPArgument.always_encode", "false")
        prop(item, "stringProp", "Argument.value", json_body)
        prop(item, "stringProp", "Argument.metadata", "=")
        prop(item, "boolProp", "HTTPArgument.use_equals", "true")
        prop(item, "stringProp", "Argument.name", "")
    else:
        prop(sampler, "boolProp", "HTTPSampler.postBodyRaw", "false")
        for k, v in (get_args or {}).items():
            item = el(values, "elementProp", k, elementType="HTTPArgument")
            prop(item, "boolProp", "HTTPArgument.always_encode", "false")
            prop(item, "stringProp", "Argument.name", k)
            prop(item, "stringProp", "Argument.value", str(v))
            prop(item, "stringProp", "Argument.metadata", "=")
            prop(item, "boolProp", "HTTPArgument.use_equals", "true")

    for k, v in {"domain": DOMAIN, "port": PORT, "protocol": PROTO, "path": path,
                 "contentEncoding": "UTF-8", "method": method,
                 "connect_timeout": "5000", "response_timeout": "15000"}.items():
        prop(sampler, "stringProp", "HTTPSampler." + k, v)
    prop(sampler, "boolProp", "HTTPSampler.follow_redirects", "true")
    prop(sampler, "boolProp", "HTTPSampler.auto_redirects", "false")
    prop(sampler, "boolProp", "HTTPSampler.use_keepalive", "true")
    prop(sampler, "boolProp", "HTTPSampler.DO_MULTIPART_POST", "true" if multipart_file else "false")

    st = el(gtree, "hashTree")
    hm = el(st, "HeaderManager", testclass="HeaderManager", guiclass="HeaderPanel", testname="headers", enabled="true")
    hdrs = el(hm, "collectionProp", "HeaderManager.headers")
    for k, v in (headers or {}).items():
        e = el(hdrs, "elementProp", "", elementType="Header")
        prop(e, "stringProp", "Header.name", k)
        prop(e, "stringProp", "Header.value", v)
    el(st, "hashTree")
    path_out = args.plans / f"{name}.jmx"
    ET.ElementTree(root).write(path_out, encoding="utf-8", xml_declaration=True)
    return path_out


# ---------------------------------------------------------------- JTL parsing
def pct(sorted_values, q):
    if not sorted_values:
        return 0.0
    idx = max(0, min(len(sorted_values) - 1, math.ceil(q * len(sorted_values)) - 1))
    return sorted_values[idx]


def analyze_jtl(jtl_path):
    with open(jtl_path, newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        rows = list(reader)
    if not rows:
        return {"samples": 0, "error": "JTL 为空"}
    elapsed = sorted(float(r["elapsed"]) for r in rows)
    stamps = [int(r["timeStamp"]) for r in rows]
    success = [r for r in rows if str(r.get("success", "")).lower() == "true"]
    failures = [r for r in rows if str(r.get("success", "")).lower() != "true"]
    duration_s = max(0.001, (max(stamps[i] + float(rows[i]["elapsed"]) for i in range(len(rows))) - min(stamps)) / 1000.0)
    error_codes = {}
    for r in failures:
        key = f"{r.get('responseCode', '?')} {r.get('failureMessage') or r.get('responseMessage') or ''}".strip()[:120]
        error_codes[key] = error_codes.get(key, 0) + 1
    latencies = [float(r["Latency"]) for r in rows if r.get("Latency") not in (None, "")]
    connects = [float(r["Connect"]) for r in rows if r.get("Connect") not in (None, "")]
    threads = [int(r["allThreads"]) for r in rows if r.get("allThreads") not in (None, "", "0")]
    by_label = {}
    for r in rows:
        lbl = r.get("label", "?")
        by_label.setdefault(lbl, []).append(float(r["elapsed"]))
    return {
        "samples": len(rows),
        "success": len(success),
        "errors": len(failures),
        "error_rate_pct": round(len(failures) / len(rows) * 100, 2),
        "avg_ms": round(statistics.fmean(elapsed), 1),
        "min_ms": round(min(elapsed), 1),
        "p50_ms": round(pct(elapsed, 0.50), 1),
        "p90_ms": round(pct(elapsed, 0.90), 1),
        "p95_ms": round(pct(elapsed, 0.95), 1),
        "p99_ms": round(pct(elapsed, 0.99), 1),
        "max_ms": round(max(elapsed), 1),
        "avg_latency_ms": round(statistics.fmean(latencies), 1) if latencies else None,
        "avg_connect_ms": round(statistics.fmean(connects), 1) if connects else None,
        "duration_s": round(duration_s, 2),
        "throughput_rps": round(len(rows) / duration_s, 1),
        "max_concurrency": max(threads) if threads else None,
        "error_breakdown": error_codes,
    }


def main():
    jmeter_bin = shutil.which(args.jmeter) or (args.jmeter if Path(args.jmeter).exists() else None)

    # ---- 准备数据 ----
    main_token = ensure_user(MAIN_USER)
    fixture = args.out / "_perf-upload.txt"
    fixture.write_text("perf upload payload " + STAMP + "\n", encoding="utf-8")
    status, payload, text = multipart_upload(main_token, "perf-upload.txt", fixture.read_bytes())
    if status != 201:
        raise RuntimeError(f"准备缓存命中样本失败: {status} {text[:160]}")
    file_id = payload["data"]["id"]
    for _ in range(2):  # 预热并确认缓存可命中
        st, _, _ = http("GET", f"/api/files/{file_id}", token=main_token)
        if st != 200:
            raise RuntimeError(f"预热文件元数据失败: {st}")
    print(f"压测数据就绪：主用户 {MAIN_USER}，样本文件 {file_id}")

    upload_tokens_csv = args.out / "upload-tokens.csv"
    upload_tokens = [ensure_user(name) for name in UPLOAD_USERS]
    with open(upload_tokens_csv, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["token"])
        for t in upload_tokens:
            w.writerow([t])

    # ---- 生成 4 个场景 ----
    scenarios = {
        "login": build_plan(
            "login", "POST", "/api/auth/login",
            json_body=json.dumps({"username": MAIN_USER, "password": PASSWORD}),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        ),
        "list": build_plan(
            "list", "GET", "/api/files",
            get_args={"limit": "10", "offset": "0"},
            headers={"Authorization": "Bearer " + main_token, "Accept": "application/json"},
        ),
        "upload": build_plan(
            "upload", "POST", "/api/files", multipart_file=fixture, csv_file=upload_tokens_csv,
            get_args={"category": "attachment"},
            headers={"Authorization": "Bearer ${token}", "Accept": "application/json"},
        ),
        "cache-hit": build_plan(
            "cache-hit", "GET", f"/api/files/{file_id}",
            headers={"Authorization": "Bearer " + main_token, "Accept": "application/json"},
            threads=args.threads * 2,
        ),
    }
    print("已生成 JMeter 计划：")
    for name, path in scenarios.items():
        print(f" - {name}: {path}")

    if args.no_run:
        print("已指定 --no-run，跳过执行。")
        return 0
    if not jmeter_bin:
        print("未找到 JMeter 可执行文件，请使用 --jmeter 指定路径。", file=sys.stderr)
        return 2

    redis_cli = shutil.which("redis-cli") or ("/tmp/redis-src/src/redis-cli" if Path("/tmp/redis-src/src/redis-cli").exists() else None)
    mysql_cli = shutil.which("mysql") or ("/usr/local/mysql/bin/mysql" if Path("/usr/local/mysql/bin/mysql").exists() else None)
    heap = os.environ.get("HEAP", "-Xms256m -Xmx768m")
    summary = {}
    for idx, (name, jmx) in enumerate(scenarios.items(), 1):
        jtl = args.out / f"{name}.jtl"
        log = args.out / f"{name}.log"
        if jtl.exists():
            jtl.unlink()
        print(f"\n[{idx}/4] 执行场景 {name} ...", flush=True)
        redis_before, mysql_before = probe_redis(redis_cli), probe_mysql(mysql_cli)
        cmd = [jmeter_bin, "-n", "-t", str(jmx), "-l", str(jtl), "-j", str(log),
               f"-Jjmeter.save.saveservice.output_format=csv",
               f"-Jjmeter.save.saveservice.timestamp_format=ms",
               f"-Jjmeter.save.saveservice.thread_counts=true",
               f"-Jjmeter.save.saveservice.latency=true",
               f"-Jjmeter.save.saveservice.connect_time=true",
               f"-Jjmeter.save.saveservice.successful=true",
               f"-Jjmeter.save.saveservice.response_code=true",
               f"-Jjmeter.save.saveservice.response_message=true",
               "-Jjmeter.save.saveservice.autoflush=true"]
        started = time.time()
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
        wall = round(time.time() - started, 1)
        if proc.returncode != 0 or not jtl.exists():
            print("JMeter 执行失败：\n", (proc.stderr or proc.stdout)[-2000:], file=sys.stderr)
            return 1
        stats = analyze_jtl(jtl)
        stats["wall_time_s"] = wall
        stats["configured_threads"] = args.threads * 2 if name == "cache-hit" else args.threads
        stats["configured_loops"] = args.loops
        redis_after, mysql_after = probe_redis(redis_cli), probe_mysql(mysql_cli)
        if redis_before and redis_after:
            stats["redis_keyspace_hits_delta"] = redis_after["keyspace_hits"] - redis_before["keyspace_hits"]
            stats["redis_keyspace_misses_delta"] = redis_after["keyspace_misses"] - redis_before["keyspace_misses"]
        if mysql_before and mysql_after:
            stats["mysql_com_select_delta"] = mysql_after["com_select"] - mysql_before["com_select"]
            stats["mysql_slow_queries_delta"] = mysql_after["slow_queries"] - mysql_before["slow_queries"]
        summary[name] = stats
        print(f"  samples={stats['samples']} errors={stats['errors']} ({stats['error_rate_pct']}%) "
              f"avg={stats['avg_ms']}ms p95={stats['p95_ms']}ms p99={stats['p99_ms']}ms "
              f"throughput={stats['throughput_rps']} req/s wall={wall}s")
        if stats.get("error_breakdown"):
            print("  错误分布:", json.dumps(stats["error_breakdown"], ensure_ascii=False))

    out_json = {
        "executed_at": datetime.now().isoformat(timespec="seconds"),
        "base": args.base,
        "tool": "Apache JMeter 5.6.3 (non-GUI)",
        "config": {"threads": args.threads, "loops": args.loops, "ramp_s": args.ramp,
                   "cache_hit_threads": args.threads * 2, "upload_users": len(UPLOAD_USERS)},
        "fixture_file_id": file_id,
        "scenarios": summary,
    }
    (args.report_dir / "performance-summary.json").write_text(
        json.dumps(out_json, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_markdown(out_json)
    print(f"\n报告已写出：{args.report_dir / 'performance-summary.json'}、{args.report_dir / 'performance-report.md'}")
    return 0


def write_markdown(out_json):
    rows = []
    labels = {
        "login": "POST /api/auth/login（登录，JSON）",
        "list": "GET /api/files?limit=10&offset=0（文件列表，走 MySQL）",
        "upload": "POST /api/files（multipart 上传，多用户轮转令牌）",
        "cache-hit": "GET /api/files/{id}（文件元数据，命中 Redis 缓存）",
    }
    for name, s in out_json["scenarios"].items():
        rows.append(
            f"| {labels.get(name, name)} | {s['configured_threads']} 线程 × {s['configured_loops']} 次 | "
            f"{s['samples']} | {s['avg_ms']} | {s['p50_ms']} | {s['p95_ms']} | {s['p99_ms']} | {s['max_ms']} | "
            f"{s['throughput_rps']} | {s['error_rate_pct']}% ({s['errors']}/{s['samples']}) |"
        )
    extra = []
    for name, s in out_json["scenarios"].items():
        bits = []
        if "redis_keyspace_hits_delta" in s:
            bits.append(f"Redis keyspace_hits 增量 {s['redis_keyspace_hits_delta']}、misses 增量 {s['redis_keyspace_misses_delta']}")
        if "mysql_com_select_delta" in s:
            bits.append(f"MySQL Com_select 增量 {s['mysql_com_select_delta']}、Slow_queries 增量 {s['mysql_slow_queries_delta']}")
        if s.get("error_breakdown"):
            bits.append("错误分布 " + "；".join(f"{k}×{v}" for k, v in s["error_breakdown"].items()))
        if bits:
            extra.append(f"- **{name}**：" + "；".join(bits))
    content = [
        f"# 性能测试结果（JMeter 5.6.3 非 GUI 模式）",
        "",
        f"- 执行时间：{out_json['executed_at']}",
        f"- 目标服务：{out_json['base']}",
        f"- 压测配置：login/list/upload 各 {out_json['config']['threads']} 线程、cache-hit {out_json['config']['cache_hit_threads']} 线程，"
        f"每线程循环 {out_json['config']['loops']} 次，ramp-up {out_json['config']['ramp_s']}s",
        f"- 样本文件 id：`{out_json['fixture_file_id']}`",
        "",
        "| 场景 | 并发与循环 | 样本数 | 平均(ms) | P50(ms) | P95(ms) | P99(ms) | 最大(ms) | 吞吐量(req/s) | 错误率 |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
        *rows,
        "",
        "## 资源与缓存观测",
        "",
        *(extra or ["- 未采集到 Redis/MySQL 增量（客户端不可用）"]),
        "",
    ]
    (args.report_dir / "performance-report.md").write_text("\n".join(content), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
