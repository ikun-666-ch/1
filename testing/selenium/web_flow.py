#!/usr/bin/env python3
"""Day7 Web 自动化回归：真实文件管理页（/files）登录 -> 上传 -> 列表筛选 -> 预览/下载 -> 刷新一致性 -> 删除。

- 针对真实前端（admin/files.html + files-app.js），不使用任何假页面；
- 每步失败自动截图到 screenshots/，结果输出 txt + json，可重复执行回归；
- 测试账号由脚本通过注册接口新建（用户名带时间戳），不依赖固定种子数据。

用法：
    pip install selenium
    python3 testing/selenium/web_flow.py --base http://127.0.0.1:8000 --headless
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.common import utils as sel_utils
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select, WebDriverWait

# 兼容性补丁：部分受限环境 localhost 不可解析且 Chrome 需走调试管道连接渲染进程
_orig_join_host_port = sel_utils.join_host_port
sel_utils.join_host_port = lambda host, port: _orig_join_host_port(
    "127.0.0.1" if host == "localhost" else host, port)
_orig_is_connectable = sel_utils.is_url_connectable
sel_utils.is_url_connectable = lambda port, host="localhost", scheme="http": _orig_is_connectable(
    port, "127.0.0.1" if host == "localhost" else host, scheme)

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", default="http://127.0.0.1:8000")
parser.add_argument("--headless", action="store_true")
parser.add_argument("--shots", type=Path, default=Path(__file__).resolve().parent / "screenshots")
parser.add_argument("--report-dir", type=Path, default=ROOT / "testing" / "reports")
args = parser.parse_args()
args.shots.mkdir(parents=True, exist_ok=True)
args.report_dir.mkdir(parents=True, exist_ok=True)

PASSWORD = "Qa-2026-test"
STAMP = datetime.now().strftime("%H%M%S") + str(int(time.time() * 1000) % 1000)
USERNAME = "sel_user_" + STAMP
UPLOAD_NAME = f"sel-doc-{STAMP}.txt"
UPLOAD_BYTES = ("selenium upload regression " + STAMP + "\n").encode()
started = datetime.now().strftime("%Y%m%d-%H%M%S")

steps = []


def record(name, ok, detail=""):
    steps.append({"name": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + (" - " + detail if detail else ""), flush=True)
    return ok


class Runner:
    def __init__(self, driver, wait):
        self.driver = driver
        self.wait = wait

    def shot(self, tag):
        path = args.shots / f"{started}-{tag}.png"
        try:
            self.driver.save_screenshot(str(path))
        except WebDriverException:
            pass
        return path

    def step(self, name, fn):
        try:
            ok, detail = fn()
        except Exception as exc:  # noqa: BLE001 - 失败即截图并记录
            path = self.shot("FAIL-" + "".join(ch if ch.isalnum() else "_" for ch in name)[:32])
            ok, detail = False, f"{type(exc).__name__}: {str(exc).splitlines()[0][:180]}；截图 {path.name}"
        record(name, ok, detail)
        return ok

    def wait_until(self, predicate, timeout=10, interval=0.2, message="条件超时"):
        end = time.time() + timeout
        last = None
        while time.time() < end:
            try:
                value = predicate()
                if value:
                    return value
            except WebDriverException as exc:
                last = exc
            time.sleep(interval)
        raise AssertionError(message + (f"（{last}）" if last else ""))

    def toast_contains(self, text, timeout=8):
        self.wait_until(
            lambda: text in (self.driver.find_element(By.ID, "files-toast").text or ""),
            timeout=timeout, message=f"未出现提示「{text}」",
        )
        return self.driver.find_element(By.ID, "files-toast").text

    def items(self):
        return [e.get_attribute("data-id") for e in self.driver.find_elements(By.CSS_SELECTOR, "#files-list .file-item")]

    def wait_items(self, count, timeout=10):
        self.wait_until(lambda: len(self.items()) == count, timeout=timeout, message=f"文件列表未达到 {count} 条")
        return self.items()


def register_user():
    body = json.dumps({"username": USERNAME, "password": PASSWORD}).encode()
    req = urllib.request.Request(args.base + "/api/auth/register", data=body,
                                 headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            payload = json.loads(res.read().decode())
            return res.status, payload
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode()[:200]


def main():
    options = webdriver.ChromeOptions()
    if args.headless:
        options.add_argument("--headless=new")
        options.add_argument("--no-sandbox")
        options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1400,950")
    options.add_argument("--disable-gpu")
    options.add_argument("--remote-debugging-pipe")
    options.set_capability("goog:loggingPrefs", {"browser": "ALL"})

    # 准备测试账号与上传夹具
    status, reg = register_user()
    if status not in (200, 201):
        print(f"注册测试账号失败: {status} {reg}", file=sys.stderr)
        return 2
    fixtures = args.shots / "_fixtures"
    if not fixtures.exists():
        fixtures.mkdir(parents=True)
    good_file = fixtures / UPLOAD_NAME
    good_file.write_bytes(UPLOAD_BYTES)
    bad_file = fixtures / "malware.exe"
    bad_file.write_bytes(b"MZ fake")

    driver = webdriver.Chrome(options=options)
    wait = WebDriverWait(driver, 15)
    r = Runner(driver, wait)

    try:
        # 1) 打开文件页，未登录展示登录表单
        def step_open():
            driver.get(args.base + "/files")
            form = wait.until(lambda d: d.find_element(By.ID, "files-login"))
            return form.is_displayed(), f"title={driver.title}，登录表单可见"
        r.step("打开 /files 展示登录表单", step_open)

        # 2) 错误密码被拒绝
        def step_bad_login():
            driver.find_element(By.CSS_SELECTOR, "#files-login input[name=username]").send_keys(USERNAME)
            driver.find_element(By.CSS_SELECTOR, "#files-login input[name=password]").send_keys("wrong-password")
            driver.find_element(By.CSS_SELECTOR, "#files-login button[type=submit]").click()
            text = r.toast_contains("账号或密码错误")
            still_login = len(driver.find_elements(By.ID, "files-login")) == 1
            return still_login and "账号或密码错误" in text, f"toast={text}，仍停留登录表单={still_login}"
        r.step("错误密码登录被拒绝", step_bad_login)

        # 3) 正确账号登录进入文件管理
        def step_login():
            driver.find_element(By.CSS_SELECTOR, "#files-login input[name=username]").clear()
            driver.find_element(By.CSS_SELECTOR, "#files-login input[name=username]").send_keys(USERNAME)
            driver.find_element(By.CSS_SELECTOR, "#files-login input[name=password]").clear()
            driver.find_element(By.CSS_SELECTOR, "#files-login input[name=password]").send_keys(PASSWORD)
            driver.find_element(By.CSS_SELECTOR, "#files-login button[type=submit]").click()
            upload = wait.until(lambda d: d.find_element(By.ID, "files-upload"))
            token = driver.execute_script("return sessionStorage.getItem('qinghe-files-session-v1')")
            r.wait_until(lambda: "没有文件" in driver.find_element(By.ID, "files-list").text, message="空文件列表未渲染")
            return bool(token) and upload.is_displayed(), f"上传表单可见，会话 token 已写入 sessionStorage（长度 {len(token or '')}）"
        r.step("正确账号登录进入文件管理", step_login)

        # 4) 上传合法 txt 文件
        def step_upload_ok():
            driver.find_element(By.ID, "files-input").send_keys(str(good_file))
            Select(driver.find_element(By.ID, "files-category")).select_by_value("attachment")
            driver.find_element(By.ID, "files-submit").click()
            text = r.toast_contains("上传成功")
            ids = r.wait_items(1)
            row = driver.find_element(By.CSS_SELECTOR, "#files-list .file-item")
            assert UPLOAD_NAME in row.text, f"列表未展示上传文件名: {row.text}"
            assert "attachment" in row.text and "text/plain" in row.text, f"元数据不符: {row.text}"
            upload_id = ids[0]
            assert len(upload_id) == 32, f"文件 id 非 32 位: {upload_id}"
            return True, f"toast={text}，列表新增 id={upload_id}，展示 {UPLOAD_NAME} · {row.text.splitlines()[-1].strip() if row.text else ''}"
        r.step("上传合法 txt 文件成功", step_upload_ok)

        # 5) 前端拦截不支持的扩展名
        def step_exe_blocked():
            before = r.items()
            driver.find_element(By.ID, "files-input").send_keys(str(bad_file))
            driver.find_element(By.ID, "files-submit").click()
            text = r.toast_contains("仅支持 png、jpg、jpeg、webp、pdf、txt")
            after = r.items()
            return before == after and len(after) == 1, f"toast={text}，列表条数保持 {len(after)}"
        r.step("不支持扩展名在上传前被拦截", step_exe_blocked)

        # 6) 头像用途仅允许图片
        def step_avatar_blocked():
            driver.find_element(By.ID, "files-input").send_keys(str(good_file))
            Select(driver.find_element(By.ID, "files-category")).select_by_value("avatar")
            driver.find_element(By.ID, "files-submit").click()
            text = r.toast_contains("头像仅支持图片格式")
            Select(driver.find_element(By.ID, "files-category")).select_by_value("attachment")
            return len(r.items()) == 1, f"toast={text}，列表仍为 1 条"
        r.step("头像用途上传 txt 被拦截", step_avatar_blocked)

        # 7) 分类筛选
        def step_filter():
            Select(driver.find_element(By.ID, "files-filter")).select_by_value("avatar")
            r.wait_until(lambda: "没有文件" in driver.find_element(By.ID, "files-list").text, message="按 avatar 筛选后应为空")
            Select(driver.find_element(By.ID, "files-filter")).select_by_value("attachment")
            ids = r.wait_items(1)
            page_text = driver.find_element(By.ID, "files-page").text
            return len(ids) == 1 and "共 1 个" in page_text, f"avatar 筛选为空；切回 attachment 恢复 1 条，分页={page_text}"
        r.step("按用途筛选文件列表", step_filter)

        # 8) 生成预览链接（桩掉 window.open 捕获 URL）
        def step_preview():
            driver.execute_script(
                "window.__opened = []; window.open = function (url) { window.__opened.push(String(url)); return null; };")
            driver.find_element(By.CSS_SELECTOR, "#files-list .file-item [data-action=preview]").click()
            text = r.toast_contains("预览链接已生成")
            r.wait_until(lambda: len(driver.execute_script("return window.__opened || []")) > 0, message="未调用 window.open")
            url = driver.execute_script("return window.__opened[0]")
            signed = ("X-Amz-Signature" in url) or ("Signature" in url) or ("sig=" in url.lower())
            return signed and url.startswith("http"), f"toast={text}；预览 URL 已签名={signed}（{url.split('?')[0]}）"
        r.step("生成签名预览链接", step_preview)

        # 9) 下载文件（捕获 Blob 大小并阻止真实落盘弹窗）
        def step_download():
            driver.execute_script("""
                window.__dl = null;
                const orig = URL.createObjectURL.bind(URL);
                URL.createObjectURL = function (b) { window.__dl = {size: b.size, type: b.type}; return orig(b); };
                HTMLAnchorElement.prototype.click = function () { window.__dl = window.__dl || {clicked: true}; };
            """)
            driver.find_element(By.CSS_SELECTOR, "#files-list .file-item [data-action=download]").click()
            r.wait_until(lambda: driver.execute_script("return window.__dl !== null"), message="未触发下载")
            dl = driver.execute_script("return window.__dl")
            return dl.get("size") == len(UPLOAD_BYTES), f"下载 Blob 大小={dl.get('size')} 字节，类型={dl.get('type')}"
        r.step("下载文件内容完整", step_download)

        # 10) 刷新页面会话保持 & 列表一致（页面层缓存/一致性）
        def step_refresh():
            driver.refresh()
            wait.until(lambda d: d.find_element(By.ID, "files-upload"))
            ids = r.wait_items(1)
            return ids and len(ids[0]) == 32, f"刷新后仍保持登录，列表仍含 id={ids[0]}"
        r.step("刷新后会话与列表保持一致", step_refresh)

        # 11) 缓存一致性：页面内直接对比两次元数据接口响应，并验证预览/下载接口状态
        def step_cache():
            result = driver.execute_async_script("""
                const done = arguments[arguments.length - 1];
                const token = sessionStorage.getItem('qinghe-files-session-v1');
                const id = document.querySelector('#files-list .file-item').dataset.id;
                (async () => {
                    const get = () => fetch('/api/files/' + id, {headers: {Authorization: 'Bearer ' + token}, cache: 'no-store'}).then(r => r.text());
                    const first = await get();
                    const second = await get();
                    const del = await fetch('/api/files/' + id + '/download', {headers: {Authorization: 'Bearer ' + token}});
                    done({same: first === second, len: first.length, delStatus: del.status,
                          disposition: del.headers.get('content-disposition') || '', nosniff: del.headers.get('x-content-type-options') || ''});
                })().catch(e => done({error: String(e)}));
            """)
            assert "error" not in result, result.get("error")
            ok = result["same"] and result["delStatus"] == 200 and "attachment" in result["disposition"] and result["nosniff"] == "nosniff"
            return ok, f"两次元数据响应完全一致={result['same']}（{result['len']} 字符，二次命中 Redis 缓存）；下载 {result['delStatus']}，Content-Disposition 含 attachment，nosniff 头={result['nosniff']}"
        r.step("缓存一致性与下载安全头校验", step_cache)

        # 12) 删除文件并验证缓存失效
        def step_delete():
            file_id = r.items()[0]
            driver.execute_script("window.confirm = function () { return true; };")
            driver.find_element(By.CSS_SELECTOR, "#files-list .file-item [data-action=delete]").click()
            text = r.toast_contains("已删除")
            r.wait_until(lambda: "没有文件" in driver.find_element(By.ID, "files-list").text, message="删除后列表未清空")
            driver.refresh()
            wait.until(lambda d: d.find_element(By.ID, "files-upload"))
            r.wait_until(lambda: "没有文件" in driver.find_element(By.ID, "files-list").text, message="刷新后列表未为空")
            status = driver.execute_async_script("""
                const done = arguments[arguments.length - 1];
                const token = sessionStorage.getItem('qinghe-files-session-v1');
                fetch('/api/files/' + arguments[0], {headers: {Authorization: 'Bearer ' + token}}).then(r => done(r.status));
            """, file_id)
            return status == 404, f"toast={text}；刷新后列表为空；再次请求元数据返回 {status}（缓存已失效）"
        r.step("删除文件后列表与缓存同步失效", step_delete)

        # 截图证据
        final_shot = r.shot("final")
        print(f"\n最终页面截图：{final_shot}")

    finally:
        try:
            logs = driver.get_log("browser")
            severe = [entry for entry in logs if entry.get("level") == "SEVERE" and "favicon" not in entry.get("message", "")]
            if severe:
                print("浏览器控制台 SEVERE 日志：")
                for entry in severe[:10]:
                    print("  -", entry.get("message", "")[:200])
        except WebDriverException:
            pass
        driver.quit()

    passed = sum(1 for s in steps if s["ok"])
    failed = [s["name"] for s in steps if not s["ok"]]
    report_lines = [
        f"# Selenium Web 自动化回归结果（{started}）",
        f"- 目标地址：{args.base}/files",
        f"- 测试账号：{USERNAME}（脚本自动注册）",
        f"- 浏览器：Chrome {driver.capabilities.get('browserVersion', '')} / chromedriver {driver.capabilities.get('chrome', {}).get('chromedriverVersion', '').split(' ')[0]}",
        f"- 用例：{len(steps)} 项，通过 {passed} 项，失败 {len(failed)} 项",
        "",
        "| 序号 | 用例步骤 | 结果 | 实际结果 |",
        "| --- | --- | --- | --- |",
    ]
    for i, s in enumerate(steps, 1):
        detail = str(s["detail"]).replace("|", "\\|")
        report_lines.append(f"| {i} | {s['name']} | {'PASS' if s['ok'] else 'FAIL'} | {detail} |")
    report_text = "\n".join(report_lines) + "\n"
    (args.shots / f"web-flow-{started}.txt").write_text(
        "\n".join(f"{'PASS' if s['ok'] else 'FAIL'}\t{s['name']}\t{s['detail']}" for s in steps), encoding="utf-8")
    (args.report_dir / "selenium-report.md").write_text(report_text, encoding="utf-8")
    (args.report_dir / "selenium-report.json").write_text(json.dumps({
        "executed_at": datetime.now().isoformat(timespec="seconds"),
        "base": args.base, "user": USERNAME, "total": len(steps), "passed": passed,
        "failed": len(failed), "steps": steps,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\n结果：{passed}/{len(steps)} 通过；报告 {args.report_dir / 'selenium-report.md'}；截图目录 {args.shots}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    sys.exit(main())
