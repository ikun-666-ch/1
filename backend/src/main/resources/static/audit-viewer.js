"use strict";

const form = document.querySelector("#unlock");
const openButton = document.querySelector("#open-history");
const cancelButton = document.querySelector("#cancel");
const field = document.querySelector("#passcode");
const status = document.querySelector("#status");
const historyPanel = document.querySelector("#history");
const entries = document.querySelector("#entries");
const submit = document.querySelector("#submit");
const prev = document.querySelector("#previous");
const next = document.querySelector("#next");
const lockButton = document.querySelector("#close");
const pageSize = 20;
const labels = {
    "public-dns": "DNS", "public-tls": "HTTPS 证书", "public-homepage": "首页响应",
    "public-hsts": "HSTS", "public-csp": "CSP", "public-nosniff": "nosniff",
};
const checks = {PASS: "通过", FAIL: "失败", WARN: "警告", SKIP: "跳过"};
let passcode = "";
let offset = 0;
let more = false;

function lock(message = "", isError = false) {
    passcode = "";
    field.value = "";
    offset = 0;
    more = false;
    entries.replaceChildren();
    historyPanel.hidden = true;
    openButton.hidden = isError;
    form.hidden = !isError;
    status.textContent = message;
    status.classList.toggle("error", isError);
    if (isError) field.focus();
}

function row(entry) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const domain = document.createElement("strong");
    domain.textContent = entry.domain;
    const time = document.createElement("time");
    const timestamp = entry.checked_at_ms ?? entry.received_at_ms;
    time.textContent = (entry.checked_at_ms == null ? "入库时间 " : "检查时间 ")
        + new Date(timestamp).toLocaleString("zh-CN");
    summary.append(domain, time);
    const rules = document.createElement("ul");
    for (const item of entry.findings) {
        const li = document.createElement("li");
        li.textContent = (labels[item.rule] || item.rule) + " · " + (checks[item.status] || item.status) + " · " + item.evidence;
        rules.append(li);
    }
    details.append(summary, rules);
    return details;
}

async function load(position) {
    submit.disabled = prev.disabled = next.disabled = lockButton.disabled = cancelButton.disabled = true;
    status.classList.remove("error");
    status.textContent = "正在读取历史记录";
    try {
        const response = await fetch("/cheak/history", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            cache: "no-store",
            body: JSON.stringify({passcode, offset: position}),
        });
        if (!response.ok) {
            const errors = {403: "口令不正确", 429: "尝试次数过多，请稍后再试", 503: "历史查看尚未配置"};
            lock(errors[response.status] || "暂时无法读取历史记录", true);
            return;
        }
        const page = await response.json();
        offset = position;
        more = page.has_more;
        entries.replaceChildren(...page.items.map(row));
        document.querySelector("#page").textContent = "第 " + (offset / pageSize + 1) + " 页";
        field.value = "";
        form.hidden = true;
        historyPanel.hidden = false;
        status.textContent = page.items.length ? "" : "暂无线上域名检查记录";
    } catch {
        lock("连接失败，请稍后再试", true);
    } finally {
        submit.disabled = lockButton.disabled = cancelButton.disabled = false;
        prev.disabled = offset === 0;
        next.disabled = !more;
    }
}

openButton.addEventListener("click", () => {
    openButton.hidden = true;
    form.hidden = false;
    field.focus();
});
form.addEventListener("submit", (event) => {
    event.preventDefault();
    passcode = field.value;
    load(0);
});
prev.addEventListener("click", () => load(offset - pageSize));
next.addEventListener("click", () => load(offset + pageSize));
function returnToEntrance() {
    lock();
    openButton.focus();
}
cancelButton.addEventListener("click", returnToEntrance);
lockButton.addEventListener("click", returnToEntrance);
