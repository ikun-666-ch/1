"use strict";

const form = document.querySelector("#check-form");
const mode = document.querySelector("#mode");
const order = document.querySelector("#order");
const target = document.querySelector("#target");
const targetLabel = document.querySelector("#target-label");
const targetHint = document.querySelector("#target-hint");
const orderField = document.querySelector("#order-field");
const progress = document.querySelector("#progress");
const findings = document.querySelector("#findings");
const source = document.querySelector("#source");
const error = document.querySelector("#error");
const empty = document.querySelector("#empty");
const start = document.querySelector("#start");
const downloads = document.querySelector("#downloads");
const metrics = new Map(Array.from(document.querySelectorAll("[data-count]"), (node) => [node.dataset.count, node]));
const ruleNames = {
    "public-dns": "公网 DNS 解析",
    "public-tls": "HTTPS 证书",
    "public-homepage": "HTTPS 首页响应",
    "public-hsts": "HSTS",
    "public-csp": "内容安全策略（CSP）",
    "public-nosniff": "nosniff 响应头",
    "mysql-ports": "MySQL 宿主机端口映射",
    "redis-ports": "Redis 宿主机端口映射",
    "example-passwords": "示例密码配置",
    "target-readiness": "校园服务就绪",
    "mock-login": "模拟登录配置",
    "https": "HTTPS 访问",
    "cors-observation": "跨域响应头",
    "nosniff": "nosniff 响应头",
    "admin-anonymous": "匿名用户访问管理统计",
    "admin-ordinary-user": "普通用户访问管理统计",
    "admin-positive-control": "管理员读取统计",
    "order-isolation": "订单归属隔离",
};
let reportUrls = [];

let previousMode;

function updateMode() {
    const isPublic = mode.value === "public";
    const isLocal = mode.value === "local";
    if (previousMode && (previousMode === "public") !== isPublic) target.value = isPublic ? "" : "localhost";
    previousMode = mode.value;
    targetLabel.textContent = isPublic ? "线上域名" : "本机测试域名";
    target.placeholder = isPublic ? "例如 eurasia.help" : "localhost";
    order.disabled = orderField.hidden = !isLocal;
    targetHint.textContent = {
        public: "输入你可检查的域名，无需填写协议、端口或路径。",
        local: "填写已登记的本机测试域名。测试会话由 Python 服务读取。",
        demo: "使用合成 HTTP 响应，无需启动 Java / MySQL。",
    }[mode.value];
}

function appendFinding(finding) {
    const row = document.createElement("li");
    const badge = document.createElement("span");
    badge.classList.add("badge", finding.status);
    badge.textContent = finding.status;
    const details = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = ruleNames[finding.rule] || finding.rule;
    const evidence = document.createElement("small");
    evidence.textContent = finding.evidence;
    details.append(title, evidence);
    if (finding.recommendation && finding.status !== "PASS") {
        const suggestion = document.createElement("small");
        suggestion.textContent = finding.recommendation;
        details.append(suggestion);
    }
    row.append(badge, details);
    findings.append(row);
    empty.hidden = true;
    const metric = metrics.get(finding.status);
    metric.textContent = Number(metric.textContent) + 1;
}

function setDownload(id, content, type, file) {
    const url = URL.createObjectURL(new Blob([content], {type}));
    reportUrls.push(url);
    const link = document.querySelector(id);
    link.href = url;
    link.download = file;
}

function showEvent(event, mode) {
    switch (event.type) {
        case "start":
            source.textContent = "数据来源：" + event.source;
            source.hidden = false;
            break;
        case "stage":
            progress.textContent = "正在检查 " + event.stage;
            break;
        case "finding":
            appendFinding(event.finding);
            break;
        case "done": {
            const statuses = {PASS: "通过", FAIL: "失败", INCOMPLETE: "证据不足"};
            const label = mode === "demo" ? "样例权限验收：" : "本机权限验收：";
            progress.textContent = event.coverage ? label + statuses[event.coverage.status] : "线上检查完成";
            const prefix = {demo: "campus-audit-demo", public: "campus-audit-public", local: "campus-audit"}[mode];
            setDownload("#download-html", event.html, "text/html;charset=utf-8", prefix + ".html");
            setDownload("#download-json", event.json, "application/json", prefix + ".json");
            downloads.hidden = false;
            const historyStatus = {
                synced: "已保存到服务器数据库。",
                unconfigured: "已存在本机，配置服务器后可补传。",
                pending: "已存在本机，服务器同步待重试。",
                unsaved: "历史未写入，请下载 JSON 备份。",
            };
            if (event.history) source.textContent += " " + historyStatus[event.history];
            break;
        }
        case "error":
            throw new Error(event.error);
    }
}

mode.addEventListener("change", updateMode);
updateMode();

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = {
        target: target.value,
        mode: mode.value,
        order: order.disabled ? "" : order.value.trim(),
        demo: mode.value === "demo",
    };
    for (const url of reportUrls) URL.revokeObjectURL(url);
    reportUrls = [];
    for (const counter of metrics.values()) counter.textContent = "0";
    findings.replaceChildren();
    error.hidden = source.hidden = empty.hidden = downloads.hidden = true;
    progress.textContent = "正在准备检查";
    start.disabled = true;
    try {
        const response = await fetch("/api/check", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error((await response.json()).error);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let doneEvent = false;
        try {
            while (true) {
                const chunk = await reader.read();
                if (chunk.done) break;
                buffer += decoder.decode(chunk.value, {stream: true});
                const lines = buffer.split("\n");
                buffer = lines.pop();
                for (const line of lines) {
                    const result = JSON.parse(line);
                    showEvent(result, payload.mode);
                    doneEvent = doneEvent || result.type === "done";
                }
            }
        } finally {
            await reader.cancel();
        }
        if (!doneEvent) throw new Error("检查连接中断，请重试。");
    } catch (failure) {
        error.textContent = failure.message || "检查未完成，请重试。";
        error.hidden = false;
        progress.textContent = "检查未完成";
    } finally {
        start.disabled = false;
    }
});
