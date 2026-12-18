#!/usr/bin/env python3
"""Run concurrency and delivery checks against a fresh, isolated loopback demo."""
import argparse
import csv
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4
from xml.etree import ElementTree as ET
from collections import Counter

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("base")
parser.add_argument("--jmeter", default="jmeter")
parser.add_argument("--output", type=Path, required=True)
args = parser.parse_args()
base = urlsplit(args.base)
if base.scheme != "http" or base.hostname != "127.0.0.1" or base.port is None or base.path or base.query or base.fragment or base.username:
    parser.error("Use the exact loopback origin of the isolated demo")
output = args.output.resolve()
output.mkdir(parents=True, exist_ok=True)
suffix = uuid4().hex[:12]


def api(path, token=None, body=None, code=200, *, method=None, headers=None):
    payload = json.dumps(body).encode() if body is not None else None
    headers = dict(headers or {})
    if token:
        headers["Authorization"] = "Bearer " + token
    if payload is not None:
        headers["Content-Type"] = "application/json"
    req = Request(args.base + path, data=payload, headers=headers, method=method)
    try:
        response = urlopen(req, timeout=12)
    except HTTPError as error:
        response = error
    with response:
        data = response.read()
        assert response.code == code, (path, response.code, code, data[:240])
    return json.loads(data) if data else None


def element(group, kind, name=None, value=None, **attrs):
    if name is not None:
        attrs["name"] = name
    node = ET.SubElement(group, kind, attrs)
    if value is not None:
        node.text = value
    return node


def burst(label, path, tokens, body=None, key=None, threads=20):
    with TemporaryDirectory(prefix="campus-jmeter-") as directory:
        workspace = Path(directory)
        root = ET.Element("jmeterTestPlan", version="1.2", properties="5.0", jmeter="5.6.3")
        tree = element(root, "hashTree")
        element(tree, "TestPlan", testclass="TestPlan",guiclass="TestPlanGui", testname=label, enabled="true")
        plan = element(tree, "hashTree")
        group = element(plan, "ThreadGroup", testclass="ThreadGroup",guiclass="ThreadGroupGui", testname=label, enabled="true")
        element(group, "stringProp", "ThreadGroup.num_threads", str(threads))
        element(group, "stringProp", "ThreadGroup.ramp_time", "0")
        element(group, "stringProp", "ThreadGroup.on_sample_error", "continue")
        element(group, "boolProp", "ThreadGroup.scheduler", "true")
        element(group, "stringProp", "ThreadGroup.duration", "30")
        loop = element(group, "elementProp", "ThreadGroup.main_controller", elementType="LoopController", guiclass="LoopControlPanel", testclass="LoopController")
        element(loop, "boolProp", "LoopController.continue_forever", "false")
        element(loop, "stringProp", "LoopController.loops", "1")
        group_tree = element(plan, "hashTree")
        sampler = element(group_tree, "HTTPSamplerProxy", testclass="HTTPSamplerProxy",guiclass="HttpTestSampleGui", testname=label, enabled="true")
        for k, v in {"domain":base.hostname, "port":str(base.port), "protocol":base.scheme,
                     "path":path, "method":"POST", "connect_timeout":"5000", "response_timeout":"18000"}.items():
            element(sampler, "stringProp", "HTTPSampler."+k, v)
        inputs = element(sampler, "elementProp", "HTTPsampler.Arguments", elementType="Arguments")
        values = element(inputs, "collectionProp", "Arguments.arguments")
        if body is not None:
            element(sampler,"boolProp","HTTPSampler.postBodyRaw","true")
            value = element(values,"elementProp","",elementType="HTTPArgument")
            element(value,"boolProp","HTTPArgument.always_encode","false")
            element(value,"stringProp","Argument.value",json.dumps(body))
        sampler_tree = element(group_tree,"hashTree")
        headers = element(sampler_tree,"HeaderManager",testclass="HeaderManager",guiclass="HeaderPanel",testname="HTTP headers",enabled="true")
        entries = element(headers,"collectionProp","HeaderManager.headers")
        credential = tokens[0] if len(tokens)==1 else "${__groovy(ctx.getThreadNum() % 2 == 0 ? props.get('tokenA') : props.get('tokenB'))}"
        request_headers = {"Authorization":"Bearer "+credential}
        if body is not None:
            request_headers["Content-Type"]="application/json"
        if key:
            request_headers["Idempotency-Key"]=key
        for name,value in request_headers.items():
            entry=element(entries,"elementProp","",elementType="Header")
            element(entry,"stringProp","Header.name",name)
            element(entry,"stringProp","Header.value",value)
        element(sampler_tree,"hashTree")
        timer=element(sampler_tree,"SyncTimer",testclass="SyncTimer",guiclass="TestBeanGUI",testname="Start together",enabled="true")
        element(timer,"intProp","groupSize",str(threads))
        element(timer,"longProp","timeoutInMs","15000")
        element(sampler_tree,"hashTree")
        plan_file = workspace/"test.jmx"
        ET.ElementTree(root).write(plan_file,encoding="utf-8",xml_declaration=True)
        props = workspace/"accounts.properties"
        props.write_text(f"tokenA={tokens[0]}\ntokenB={tokens[-1]}\n")
        report = output/f"{label}.jtl"
        assert not report.exists(), f"Output file already exists: {report}"
        subprocess.run([args.jmeter,"-n","-t",str(plan_file),"-q",str(props),"-l",str(report),
                        "-j",str(output/f"{label}.log"),"-Jsampleresult.default.encoding=UTF-8",
                        "-Jjmeter.save.saveservice.url=false"],check=True,timeout=65)
    assert report.is_file(), f"JMeter did not create {report}; see its log"
    with report.open(newline="") as file:
        rows = list(csv.DictReader(file))
    assert len(rows)==threads, rows
    times = sorted(int(row["elapsed"]) for row in rows)
    summary = {"response_codes":dict(Counter(r["responseCode"] for r in rows)),
               "threads":threads,"p95_ms":times[(threads*95+99)//100-1]}
    print(label, json.dumps(summary), flush=True)
    return summary


health = api("/health")
assert health["data_mode"] == "example" and health["mock_login_enabled"] and health["wallet_enabled"]
login = {"username": "day5_" + suffix, "password": "Day5-" + uuid4().hex}
api("/api/auth/register",body=login,code=201)
owner = api("/api/auth/login",body=login)["access_token"]
admin = api("/api/auth/mock-login",body={"code":os.environ["ADMIN_BOOTSTRAP_CODE"]})["access_token"]
dependencies = api("/api/admin/platform/status",admin)["data"]
assert dependencies == {"minio":"up","redis":"up"}, dependencies
riders = []
for index in (1, 2):
    token = api("/api/auth/mock-login",body={"code":f"day5-rider-{suffix}-{index}"})["access_token"]
    application = api("/api/courier-applications",token,{"student_id":str(71+index).zfill(14),
        "full_name":"验收骑手","college":"测试学院","evidence_type":"enrollment_record",
        "evidence_reference":"isolated-test"},201)
    api(f"/api/admin/courier-applications/{application['id']}/review",admin,
        {"decision":"approved","expected_version":application["version"],"campus_student_verified":True})
    api("/api/couriers/me/location",token,{"longitude":120.004,"latitude":30.002,"sequence":1})
    api("/api/couriers/me/availability",token,{"online":True})
    riders.append((api("/api/me",token)["id"],token))

key = "day5-" + suffix
order_body = {"pickup_poi_id":"P1","delivery_poi_id":"D1"}
api("/api/customer/orders/quote",owner,order_body)
summary={}
summary["create"]=burst("create","/api/customer/orders",[owner],order_body,key)
assert summary["create"]["response_codes"] == {"201":20}
assert api("/api/customer/orders",owner)["total"]==1
order = api("/api/customer/order-requests/"+key,owner)
order_id = order["id"]
assert re.fullmatch(r"[0-9a-f]{32}",order_id)
summary["pay"]=burst("pay", f"/api/customer/orders/{order_id}/pay",[owner])
assert summary["pay"]["response_codes"] == {"200":20}
assert api("/api/customer/orders/"+order_id,owner)["status"]=="pending"
summary["claim"]=burst("claim",f"/api/couriers/me/offers/{order_id}/claim",[token for _,token in riders])
assert summary["claim"]["response_codes"] == {"200":10,"409":10}
assigned=api("/api/customer/orders/"+order_id,owner)
assert assigned["status"]=="accepted"
for rider_id, token in riders:
    route = api("/api/couriers/me/route",token)
    stops=[stop for stop in route["stops"] if stop["order_id"]==order_id]
    if rider_id == assigned["courier_id"]:
        assert [stop["kind"] for stop in stops]==["pickup","delivery"]
        winner=token
    else:
        assert not stops
for action in ("pickup","start-delivery"):
    api(f"/api/orders/{order_id}/{action}",winner,method="POST")
api("/api/couriers/me/location",winner,{"longitude":120.001,"latitude":30.004,"sequence":2})
api(f"/api/orders/{order_id}/deliver",winner,method="POST")
assert api(f"/api/customer/orders/{order_id}/confirm",owner,method="POST")["status"]=="completed"
summary["order_id"]=order_id
summary["request_key"]=key
(output/"summary.json").write_text(json.dumps(summary,indent=2)+"\n")
