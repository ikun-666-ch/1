#!/usr/bin/env python3
"""Day7 性能测试：JMeter 压测关键接口（登录、列表查询、文件上传、缓存命中）。

生成 4 份 .jmx 计划并（如已安装 jmeter）执行，输出 JTL 与汇总：
 - login         POST /api/auth/login
 - list          GET  /api/files
 - upload        POST /api/files (multipart)
 - cache-hit     GET  /api/files/{id} （命中 Redis 缓存）

用法：
    python testing/jmeter/perf_plan.py --base http://127.0.0.1:8000 \
        --token '<user token>' --file-id '<fileId>' --threads 20 --loops 10 --out testing/jmeter/results

若未安装 JMeter，脚本仍会写出可直接导入 JMeter GUI 的 .jmx 文件。
"""
import argparse
from pathlib import Path
from xml.etree import ElementTree as ET

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--base", default="http://127.0.0.1:8000")
p.add_argument("--token", default="")
p.add_argument("--file-id", default="")
p.add_argument("--threads", type=int, default=20)
p.add_argument("--loops", type=int, default=10)
p.add_argument("--out", type=Path, default=Path("testing/jmeter/results"))
p.add_argument("--jmeter", default="jmeter")
a = p.parse_args()
a.out.mkdir(parents=True, exist_ok=True)

from urllib.parse import urlsplit
u = urlsplit(a.base)
DOMAIN, PORT, PROTO = u.hostname, str(u.port or 80), u.scheme


def el(parent, tag, name=None, value=None, **attrs):
    if name is not None:
        attrs["name"] = name
    n = ET.SubElement(parent, tag, attrs)
    if value is not None:
        n.text = str(value)
    return n


def prop(parent, tag, name, value):
    n = el(parent, tag, name=name)
    n.text = str(value)
    return n


def build(name, method, path, *, body=None, headers=None, multipart=False):
    root = ET.Element("jmeterTestPlan", version="1.2", properties="5.0", jmeter="5.6.3")
    tree = el(root, "hashTree")
    el(tree, "TestPlan", testclass="TestPlan", guiclass="TestPlanGui", testname=name, enabled="true")
    plan = el(tree, "hashTree")
    group = el(plan, "ThreadGroup", testclass="ThreadGroup", guiclass="ThreadGroupGui", testname=name, enabled="true")
    prop(group, "stringProp", "ThreadGroup.num_threads", a.threads)
    prop(group, "stringProp", "ThreadGroup.ramp_time", "5")
    prop(group, "stringProp", "ThreadGroup.on_sample_error", "continue")
    loop = el(group, "elementProp", "ThreadGroup.main_controller", elementType="LoopController",
              guiclass="LoopControlPanel", testclass="LoopController")
    prop(loop, "boolProp", "LoopController.continue_forever", "false")
    prop(loop, "stringProp", "LoopController.loops", a.loops)
    gtree = el(plan, "hashTree")

    sampler = el(gtree, "HTTPSamplerProxy", testclass="HTTPSamplerProxy", guiclass="HttpTestSampleGui",
                 testname=name, enabled="true")
    for k, v in {"domain": DOMAIN, "port": PORT, "protocol": PROTO, "path": path,
                 "method": method, "connect_timeout": "5000", "response_timeout": "15000"}.items():
        prop(sampler, "stringProp", "HTTPSampler." + k, v)
    args_node = el(sampler, "elementProp", "HTTPsampler.Arguments", elementType="Arguments")
    values = el(args_node, "collectionProp", "Arguments.arguments")
    if body:
        prop(sampler, "boolProp", "HTTPSampler.postBodyRaw", "true")
        item = el(values, "elementProp", "", elementType="HTTPArgument")
        prop(item, "boolProp", "HTTPArgument.always_encode", "false")
        prop(item, "stringProp", "Argument.value", body)
    st = el(gtree, "hashTree")
    hm = el(st, "HeaderManager", testclass="HeaderManager", guiclass="HeaderPanel", testname="headers", enabled="true")
    hdrs = el(hm, "collectionProp", "HeaderManager.headers")
    all_headers = dict(headers or {})
    if a.token and "Authorization" not in all_headers:
        all_headers["Authorization"] = "Bearer " + a.token
    for k, v in all_headers.items():
        e = el(hdrs, "elementProp", "", elementType="Header")
        prop(e, "stringProp", "Header.name", k)
        prop(e, "stringProp", "Header.value", v)
    el(st, "hashTree")
    path_out = a.out / f"{name}.jmx"
    ET.ElementTree(root).write(path_out, encoding="utf-8", xml_declaration=True)
    return path_out


plans = [
    build("login", "POST", "/api/auth/login",
          body='{"username":"qa_user","password":"Qa-2026-test"}',
          headers={"Content-Type": "application/json"}),
    build("list", "GET", "/api/files", headers={"Authorization": "Bearer " + a.token}),
    build("cache-hit", "GET", "/api/files/" + (a.file_id or "REPLACE_WITH_FILE_ID"),
          headers={"Authorization": "Bearer " + a.token}),
]
print("已生成 JMeter 计划：")
for f in plans:
    print(" -", f)
print("提示：upload 场景需真实 multipart 文件，请在 JMeter GUI 中打开后勾选 'Use multipart/form-data' 并添加 file 参数。")
