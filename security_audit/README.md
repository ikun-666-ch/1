# 校园代取系统安全检查器

Python 课程作业。检查器读取本仓库的 Compose 配置，并可对指定的本地测试实例执行固定的只读 GET 检查。规则覆盖管理员权限矩阵、订单归属、模拟登录状态、HTTPS、跨域头观察、nosniff、数据库端口映射和示例密码，结果写为 JSON 和 HTML。浏览器界面还可按域名检查公网 DNS、HTTPS 证书和首页安全响应头。

在仓库根目录执行：

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r security_audit/requirements.txt
python -m unittest security_audit.test_audit -v
python security_audit/audit.py
```

最后一步审计真实项目的 `compose.yaml` 与 `.env.example`。查看 `audit-output/audit.html` 或 `audit-output/audit.json`。工具不读取实际部署的 `.env`。

## 在 Mac 上答辩

在仓库根目录打开终端，用 Python 3.9 或更新版本启动：

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r security_audit/requirements.txt
python -m security_audit.web_app
```

在 Safari 或 Chrome 打开终端显示的 `http://127.0.0.1:8765`。默认是「线上域名」，输入获授权的域名（如 `eurasia.help`），点「开始检查」。页面逐项显示 DNS、证书、首页响应、HSTS、CSP 和 nosniff，并提供 HTML 和 JSON 下载。Java 和 MySQL 可保持关闭。

线上模式只在 HTTPS 443 对首页发一次只读 HEAD 请求，不跟随跳转、不读取响应正文、不发送测试会话。解析结果包含非公网地址时跳过后续操作。首页未返回 2xx 时，报告保留状态码并跳过响应头判定。CSP 检查只记录是否存在，不能验证策略有效性。

要展示管理员权限和订单隔离，可输入 `localhost` 并选择「样例演示」。在线业务规则使用合成响应，静态规则读取仓库配置示例，报告会标明数据来源。

要检查自己的本机测试实例，先按下节准备 Java/MySQL，在启动检查台的同一终端设置测试会话环境变量，然后在页面选择「本机测试服务」。输入测试订单编号可验收订单隔离。默认 `localhost` 和 `127.0.0.1` 都指向 `http://127.0.0.1:8000`。如需自定义答辩域名或业务端口，可登记一个固定映射：

```sh
python -m security_audit.web_app --target campus.test=http://127.0.0.1:9000
```

此时在页面输入 `campus.test`。目标通过启动参数登记，绑定数字回环地址，无需修改 Mac 的 hosts。本机模式只访问登记后的本机服务，采用固定的只读检查。若检查台端口被占用，使用 `--port 8766` 并打开终端显示的新地址。

答辩前可运行 `python -m unittest discover -s security_audit -v`，并先跑一次完整的样例演示。

## 线上域名检查历史

部署本版本 Java 后端并重启后，Flyway 的 `V12__security_audit_scans.sql` 会在现有 MySQL 创建 `security_audit_scans`。该表保存每次线上域名检查的域名、检查时间、六项结果和上传管理员。重复检查同一个域名会新增一条记录，重试同一条记录不会重复入库。

在 Mac 上的同一终端设置后端地址和该后端签发的管理员 Bearer 会话，再启动检查台：

```zsh
export AUDIT_SERVER_URL='https://eurasia.help'
read -rs 'AUDIT_HISTORY_TOKEN?管理员会话令牌：'
export AUDIT_HISTORY_TOKEN
./.venv/bin/python -m security_audit.web_app --port 0
```

Python 通过后端的 `POST /api/admin/security-audit/scans` 同步，不需要在 Mac 上填写 MySQL 密码。完成的线上域名检查先保存到 `~/.campus-audit/history.sqlite3`，服务器未配置、会话失效或网络中断时也保留。配置恢复后，新一轮检查会补传待同步记录，也可单独执行 `./.venv/bin/python -m security_audit.history`。

以前下载的线上检查 JSON 可以补录：

```sh
./.venv/bin/python -m security_audit.history --import ~/Downloads/campus-audit-public.json
```

可以在 `--import` 后列出多个文件。旧报告没有检查时间时，该字段留空，服务器另记入库时间。内容完全相同的旧报告只导入一次。样例和本地服务报告不进入该表。

### 公网查看历史

新版后端提供 `/cheak`。在运行 Java 后端的服务环境配置 `AUDIT_HISTORY_PASSCODE` 并重启。使用 Compose 时将该配置加入服务器上的 `.env`，再重新构建并启动后端服务。站点的 HTTPS 反向代理须将 `/cheak`、`/cheak/history`、`/audit-viewer.js`、`/audit-viewer.css` 转发给同一个 Java 后端。

访客可以直接打开入口页。点击「查看站点记录」后才显示口令输入框，校验通过后分页读取 MySQL。点击「锁定」或关闭页面后需重新输入口令。历史接口仅用于查询，检查和同步仍通过 Mac 上的 Python 工具完成。未设置口令时，服务不会返回历史。口令校验失败达到 10 次后，后端在当前一分钟窗口内暂停校验。

## 用本地业务实例验收

1. 按根 README 启动 Java 服务，连接独立测试数据库。测试实例可使用显式示例数据配置。
2. 准备测试管理员和两个不同的普通用户。让其中一个用户在测试库创建一笔订单，记下订单 ID。
3. 将已有测试会话的访问令牌分别配置为 `AUDIT_ADMIN_TOKEN`、`AUDIT_OWNER_TOKEN`、`AUDIT_OTHER_TOKEN` 环境变量。报告只记录状态和最小证据，省略身份、订单 ID、令牌和响应正文。
4. 执行 `python security_audit/audit.py --url http://127.0.0.1:8000 --order-id 示例订单ID`，将参数替换为实际测试订单的 ID。

默认 YAML 使用开发配置。可复制 `policy.yaml` 并将 `profile` 改为 `production`，通过 `--policy` 传入，检查模拟部署策略。在线目标接受数字回环地址，例如 `127.0.0.1` 或 `[::1]`，请求禁用代理及自动跳转。

检查器先匿名读取 `/health`。只有健康接口确认校园代取服务已就绪，才会发送测试会话。地址指向其他应用或服务仍在启动时，报告会说明原因，跳过在线业务检查。

## 判断与演示

- **PASS** 表示符合这条规则。**FAIL** 表示观察到预期之外的管理数据、测试订单内容或生产模拟登录开启。
- **WARN** 表示需结合环境复核。Compose 的宿主机映射、健康接口的响应头和本地 HTTP 都按部署上下文解释。
- **SKIP** 表示缺少有效证据。权限检查会区分缺少会话、会话无效或角色不匹配、重复账号、缺少订单和订单本人读取失败等情况。
- 对订单隔离，先核对两个账号的身份不同，再确认订单本人能读取指定订单。另一个账号返回 403 或 404 时才判定通过。
- 单元测试以合成响应演示权限通过、错误放行和基准失效的差别。它们是扫描器验证材料，校园系统的实际在线结果需另跑本地实例。
- 进程在出现 FAIL 时返回 1，输入或文件配置错误返回 2。WARN 和 SKIP 会保留在报告中。

安全响应头观察只覆盖健康接口。项目的业务鉴权使用 Bearer 会话，本版不推断 Cookie 策略，也不根据单次跨域头判定敏感接口可被浏览器跨域读取。

答辩可参考[仓库已有的本地 Java 联调报告](reports/2026-12-04-local/README.md)。该报告保留当时的测试范围、结果和使用的检查器版本。

## 权限验收

准备上述测试账号后，用测试库中的订单 ID 替换命令中的 `示例订单ID`：

```sh
python security_audit/audit.py --url http://127.0.0.1:8000 \
  --order-id 示例订单ID --require-permissions --output audit-output/acceptance
```

此模式要求五项都通过，包括服务就绪、匿名访问管理员接口被拒绝、普通用户访问管理员接口被拒绝、管理员能读取统计、订单对其他用户隔离。JSON 的 `permission_coverage` 字段和 HTML 的权限验收表会显示每项状态，其中 `NOT_RUN` 表示当前报告没有记录该项检查。

所有必查项通过且本次无 `FAIL` 时退出码为 0。有任一规则明确失败时返回 1，输入或配置错误返回 2，必查项证据不足且无明确失败时返回 3。证据不足时仍会生成两份报告。省略 `--require-permissions` 时沿用默认退出规则。

## 对比两次检查

使用 `--baseline` 读取先前的 `audit.json`，并把本次结果写到另一个目录。以下命令演示如何将仅含静态检查的本次报告与历史报告比较：

```sh
python security_audit/audit.py \
  --baseline security_audit/reports/2026-12-04-local/audit.json \
  --output audit-output/compare
```

JSON 的 `comparison` 和 HTML 的对比表列出状态改变、新增或本次缺失的规则。比较结果只记录规则名和前后状态。要判断某项问题是否解决，请使用相同的测试范围和账号条件重新检查；本次跳过或未覆盖的规则仍需验证。退出码由本次结果决定。
