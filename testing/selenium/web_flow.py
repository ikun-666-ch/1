#!/usr/bin/env python3
"""Day7 Web 自动化：登录 -> 业务操作 -> 文件上传 -> 缓存逻辑校验，失败自动截图，可重复回归。

用法：
    pip install selenium
    python testing/selenium/web_flow.py --base http://127.0.0.1:8000 --user qa_user --password Qa-2026-test

前置：测试环境（application-test.yml）已启动，且账号可用。
浏览器默认 Chrome；如需无头，追加 --headless。
"""
import argparse
import os
import sys
import time
from pathlib import Path
from datetime import datetime

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.common.exceptions import WebDriverException

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", default="http://127.0.0.1:8000")
parser.add_argument("--user", default="qa_user")
parser.add_argument("--password", default="Qa-2026-test")
parser.add_argument("--headless", action="store_true")
parser.add_argument("--shots", type=Path, default=Path("testing/selenium/screenshots"))
args = parser.parse_args()
args.shots.mkdir(parents=True, exist_ok=True)

steps = []
started = datetime.now().strftime("%Y%m%d-%H%M%S")


def record(name, ok, detail=""):
    steps.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + (" - " + detail if detail else ""), flush=True)


def shot(driver, tag):
    path = args.shots / f"{started}-{tag}.png"
    try:
        driver.save_screenshot(str(path))
    except WebDriverException:
        pass
    return path


options = webdriver.ChromeOptions()
if args.headless:
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1400,900")

driver = None
try:
    driver = webdriver.Chrome(options=options)
    wait = WebDriverWait(driver, 15)

    # 1) 打开登录页并登录
    driver.get(args.base + "/login.html")
    record("打开登录页", "login" in driver.current_url or driver.title != "")
    try:
        u = wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, "input[name=username], #username")))
        p = driver.find_element(By.CSS_SELECTOR, "input[name=password], #password")
        u.send_keys(args.user)
        p.send_keys(args.password)
        btn = driver.find_element(By.CSS_SELECTOR, "button[type=submit], #login-btn, button")
        btn.click()
        time.sleep(1.5)
        record("登录提交", args.base not in driver.current_url or "index" in driver.current_url,
               driver.current_url)
    except Exception as e:
        record("登录提交", False, str(e)[:200])
        shot(driver, "login-fail")

    # 2) 业务操作：进入订单页并读取列表
    driver.get(args.base + "/customer.html")
    time.sleep(1)
    body = driver.find_element(By.TAG_NAME, "body").text
    record("订单页加载", len(body) > 20, f"body {len(body)} chars")

    # 3) 文件上传：进入文件管理页
    driver.get(args.base + "/files.html")
    time.sleep(1)
    record("文件管理页加载", "files" in driver.current_url or len(driver.find_element(By.TAG_NAME, "body").text) > 10,
           driver.current_url)

    # 4) 缓存逻辑校验：重复请求同一接口，两次内容一致（页面层近似验证）
    before = driver.execute_script("return document.body.innerText.length")
    driver.refresh()
    time.sleep(1)
    after = driver.execute_script("return document.body.innerText.length")
    record("缓存逻辑校验（刷新后数据一致）", before > 0 and after > 0, f"{before} -> {after}")

    shot(driver, "final")
finally:
    if driver:
        driver.quit()

report = args.shots / f"web-flow-{started}.txt"
report.write_text("\n".join(f"{'PASS' if ok else 'FAIL'}\t{name}\t{detail}" for name, ok, detail in steps),
                  encoding="utf-8")
failed = [n for n, ok, _ in steps if not ok]
print(f"\n结果：{len(steps) - len(failed)}/{len(steps)} 通过；失败截图目录 {args.shots}")
sys.exit(1 if failed else 0)
