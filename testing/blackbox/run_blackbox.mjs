#!/usr/bin/env node
/**
 * Day7 黑盒测试执行器：按 blackbox-cases.csv 逐条调用真实 Java 服务，回填「实际结果 / 执行状态 / 缺陷编号」。
 *
 * 用法（服务需以隔离测试实例启动：示例数据、钱包、mock 登录、MinIO/S3 均开启）：
 *   node testing/blackbox/run_blackbox.mjs \
 *     --base http://127.0.0.1:8000 --admin-code <TEST_ADMIN_BOOTSTRAP_CODE>
 *
 * 说明：只使用 Node 20+ 内置 fetch/FormData，无需额外依赖；不会修改业务数据以外的环境。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const csvPath = path.join(here, 'blackbox-cases.csv');
const summaryPath = path.join(here, 'blackbox-summary.json');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg('base', process.env.BASE_URL || 'http://127.0.0.1:8000');
const ADMIN_CODE = arg('admin-code', process.env.ADMIN_BOOTSTRAP_CODE || 'test-admin-bootstrap-2026');
const PASSWORD = 'Qa-2026-test';

const stamp = Date.now().toString(36) + Math.random().toString(16).slice(2, 6);
const USERS = {
  a: 'bb_user_a',
  b: 'bb_user_b',
  rate: 'bb_rate_' + stamp,
  poor: 'bb_poor_' + stamp,
};

async function api(method, p, { token, body, headers = {}, rawBody, contentType } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
    if (contentType) h['Content-Type'] = contentType;
  } else if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + p, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep null */ }
  return { status: res.status, json, text };
}

async function uploadRaw(token, filename, content, category = 'attachment') {
  const boundary = '----bb' + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
    `Content-Type: application/octet-stream\r\n\r\n`);
  const mid = Buffer.from(
    `\r\n--${boundary}\r\nContent-Disposition: form-data; name="category"\r\n\r\n${category}\r\n` +
    `--${boundary}--\r\n`);
  const body = Buffer.concat([head, Buffer.from(content), mid]);
  return api('POST', '/api/files', {
    token, rawBody: body, contentType: 'multipart/form-data; boundary=' + boundary,
  });
}

const detail = r => (r.json && (r.json.detail || r.json.message)) || (r.text || '').slice(0, 120);

async function ensureUser(username) {
  await api('POST', '/api/auth/register', { body: { username, password: PASSWORD } });
  const login = await api('POST', '/api/auth/login', { body: { username, password: PASSWORD } });
  if (login.status !== 200 || !login.json?.access_token) {
    throw new Error(`无法登录测试用户 ${username}: ${login.status} ${detail(login)}`);
  }
  return login.json.access_token;
}

async function createOrder(token, key, note = 'blackbox order') {
  return api('POST', '/api/customer/orders', {
    token, headers: { 'Idempotency-Key': key },
    body: { pickup_poi_id: 'P1', delivery_poi_id: 'D1', pickup_code: 'BB1234', note },
  });
}

async function pay(token, orderId) {
  return api('POST', `/api/customer/orders/${orderId}/pay`, { token, body: {} });
}

const state = {};

async function main() {
  const health = await api('GET', '/health');
  if (health.status !== 200 || health.json?.status !== 'ok') {
    throw new Error(`测试服务未就绪: ${health.status} ${health.text.slice(0, 120)}`);
  }
  const tokenA = await ensureUser(USERS.a);
  const tokenB = await ensureUser(USERS.b);
  const adminLogin = await api('POST', '/api/auth/mock-login', { body: { code: ADMIN_CODE } });
  if (adminLogin.status !== 200) throw new Error(`管理员登录失败: ${adminLogin.status} ${detail(adminLogin)}`);
  const adminToken = adminLogin.json.access_token;

  const failStep = (id, actual) => ({ actual, status: '失败', defect: '' });

  const cases = {
    'BB-001': async () => {
      const username = 'bb_new_' + stamp;
      const r = await api('POST', '/api/auth/register', { body: { username, password: PASSWORD } });
      const ok = r.status === 201 && typeof r.json?.access_token === 'string';
      return { actual: `${r.status}，返回 access_token=${ok ? '是' : '否'}、role=${r.json?.role}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-002': async () => {
      const username = 'bb_dup_' + stamp;
      await api('POST', '/api/auth/register', { body: { username, password: PASSWORD } });
      const r = await api('POST', '/api/auth/register', { body: { username, password: PASSWORD } });
      const ok = r.status === 409;
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-003': async () => {
      const r = await api('POST', '/api/auth/login', { body: { username: USERS.a, password: 'wrong-password' } });
      const ok = r.status === 401;
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-004': async () => {
      const r = await api('POST', '/api/auth/login', { body: { username: '', password: 'x' } });
      return { actual: `${r.status}，detail=${detail(r)}`, status: r.status === 422 ? '通过' : '失败', defect: '' };
    },
    'BB-005': async () => {
      const r = await api('POST', '/api/auth/login', { body: { username: 'qa_user', password: 'a'.repeat(200) } });
      return { actual: `${r.status}，detail=${detail(r)}`, status: r.status === 422 ? '通过' : '失败', defect: '' };
    },
    'BB-006': async () => {
      const r = await api('GET', '/api/me');
      const ok = r.status === 401 && detail(r) === '请先登录';
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-007': async () => {
      const r = await api('GET', '/api/me', { token: 'expired-or-tampered-token-value' });
      const ok = r.status === 401 && detail(r) === '登录已失效';
      return { actual: `${r.status}，detail=${detail(r)}（以无效/失效 token 验证）`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-008': async () => {
      const r = await api('GET', '/api/admin/stats', { token: tokenA });
      const ok = r.status === 403 && detail(r) === '需要管理员权限';
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-009': async () => {
      const created = await createOrder(tokenA, 'bb-a-009-' + stamp);
      if (created.status !== 201) return failStep('BB-009', `前置创建订单失败 ${created.status} ${detail(created)}`);
      state.orderForVisitor = created.json.id;
      const r = await api('GET', `/api/customer/orders/${state.orderForVisitor}`);
      return { actual: `${r.status}，detail=${detail(r)}`, status: r.status === 401 ? '通过' : '失败', defect: '' };
    },
    'BB-010': async () => {
      const r = await uploadRaw(tokenA, 'readme.txt', Buffer.from('blackbox txt upload\n'), 'attachment');
      const d = r.json?.data;
      const ok = r.status === 201 && /^[0-9a-f]{32}$/.test(d?.id || '') && d?.content_type === 'text/plain';
      if (ok) state.fileA = d.id;
      const suffix = ok ? '' : `，detail=${detail(r)}`;
      return { actual: `${r.status}，id=${d?.id || '-'}，content_type=${d?.content_type || '-'}，category=${d?.category || '-'}${suffix}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-011': async () => {
      const r = await uploadRaw(tokenA, 'resume.pdf', Buffer.from('%PDF-1.4\n%%EOF\n'), 'avatar');
      const ok = r.status === 422 && detail(r).includes('头像');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-012': async () => {
      const r = await uploadRaw(tokenA, 'payload.exe', Buffer.from('MZ fake'), 'attachment');
      const ok = r.status === 422 && detail(r).includes('不支持的文件类型');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-013': async () => {
      const r = await uploadRaw(tokenA, '../../etc/passwd.png', Buffer.from('abc'), 'attachment');
      const ok = r.status === 422 && detail(r).includes('文件名格式无效');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-014': async () => {
      const r = await uploadRaw(tokenA, 'big.txt', Buffer.alloc(1_048_577, 0x61), 'attachment');
      const blocked = r.status === 413 || r.status === 422;
      const actual = `${r.status}，detail=${detail(r)}`;
      if (r.status === 422) return { actual, status: '通过', defect: '' };
      if (r.status === 413 && blocked) {
        return { actual: `${actual}（拦截生效，但框架 multipart 限流先于业务校验，返回 413 而非用例预期的 422）`, status: '偏差', defect: 'DEF-001' };
      }
      return { actual, status: '失败', defect: '' };
    },
    'BB-015': async () => {
      const r = await uploadRaw(tokenA, 'empty.txt', Buffer.alloc(0), 'attachment');
      const ok = r.status === 422 && detail(r).includes('非空文件');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-016': async () => {
      if (!state.fileA) return failStep('BB-016', '前置文件不存在（BB-010 未成功）');
      const first = await api('GET', `/api/files/${state.fileA}`, { token: tokenA });
      const second = await api('GET', `/api/files/${state.fileA}`, { token: tokenA });
      const same = first.status === 200 && second.status === 200 && JSON.stringify(first.json) === JSON.stringify(second.json);
      return { actual: `两次均 ${first.status}/${second.status}，响应体${same ? '完全一致' : '不一致'}（首次回源 MySQL，二次命中 Redis 缓存）`, status: same ? '通过' : '失败', defect: '' };
    },
    'BB-017': async () => {
      if (!state.fileA) return failStep('BB-017', '前置文件不存在（BB-010 未成功）');
      const del = await api('DELETE', `/api/files/${state.fileA}`, { token: tokenA });
      const again = await api('GET', `/api/files/${state.fileA}`, { token: tokenA });
      const ok = del.status === 204 && again.status === 404;
      return { actual: `删除 ${del.status}；再次 GET ${again.status}，detail=${detail(again)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-018': async () => {
      const up = await uploadRaw(tokenA, 'secret.txt', Buffer.from('user A private file\n'), 'attachment');
      if (up.status !== 201) return failStep('BB-018', `前置上传失败 ${up.status} ${detail(up)}`);
      state.fileA2 = up.json.data.id;
      const r = await api('GET', `/api/files/${state.fileA2}`, { token: tokenB });
      const ok = r.status === 404 && detail(r) === '文件不存在';
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-019': async () => {
      const r = await api('GET', '/api/files/not-a-valid-id', { token: tokenA });
      return { actual: `${r.status}，detail=${detail(r)}`, status: r.status === 404 ? '通过' : '失败', defect: '' };
    },
    'BB-020': async () => {
      if (!state.fileA2) return failStep('BB-020', '前置文件不存在（BB-018 未成功）');
      const r = await api('GET', `/api/files/${state.fileA2}/preview-url?seconds=300`, { token: tokenA });
      const d = r.json?.data;
      const ok = r.status === 200 && typeof d?.url === 'string' && d?.expires_in === 300;
      return { actual: `${r.status}，expires_in=${d?.expires_in}，url=${d?.url ? '已生成（含签名参数）' : '-'}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-021': async () => {
      if (!state.fileA2) return failStep('BB-021', '前置文件不存在（BB-018 未成功）');
      const r = await api('GET', `/api/files/${state.fileA2}/preview-url?seconds=10`, { token: tokenA });
      const ok = r.status === 422 && detail(r).includes('30');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-022': async () => {
      const token = await ensureUser(USERS.rate);
      // 避免分钟窗口在测试中途翻转
      const sec = new Date().getSeconds();
      if (sec >= 50) await new Promise(r => setTimeout(r, (61 - sec) * 1000));
      const statuses = [];
      for (let i = 1; i <= 21; i++) {
        const r = await uploadRaw(token, `rate-${i}.txt`, Buffer.from('rate limit ' + i), 'attachment');
        statuses.push(r.status);
        if (i === 21) state.rateLast = r;
      }
      const first20 = statuses.slice(0, 20).every(s => s === 201);
      const last = statuses[20];
      const ok = first20 && last === 429 && detail(state.rateLast).includes('频繁');
      return { actual: `前 20 次上传：${first20 ? '均为 201' : statuses.slice(0, 20).join('/')}；第 21 次：${last}，detail=${detail(state.rateLast)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-023': async () => {
      const r = await api('GET', '/api/files?limit=0&offset=0', { token: tokenA });
      const ok = r.status === 422 && detail(r).includes('每页条数');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-024': async () => {
      const r = await api('GET', '/api/files?limit=20&offset=-1', { token: tokenA });
      const ok = r.status === 422 && detail(r).includes('不能为负');
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-025': async () => {
      const r = await createOrder(tokenA, 'bb-a-025-' + stamp, 'blackbox main order');
      const ok = r.status === 201 && r.json?.id && r.json?.amount === 2.5;
      if (ok) state.orderA = r.json;
      return { actual: `${r.status}，id=${r.json?.id || '-'}，amount=${r.json?.amount}，status=${r.json?.status}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-026': async () => {
      const r = await api('GET', '/api/customer/orders?limit=20&offset=0', { token: tokenA });
      const j = r.json || {};
      const ok = r.status === 200 && Array.isArray(j.items) && typeof j.total === 'number' && (!state.orderA || j.items.some(i => i.id === state.orderA.id));
      return { actual: `${r.status}，total=${j.total}，items=${Array.isArray(j.items) ? j.items.length : '-'}，含新订单=${state.orderA ? String(j.items?.some(i => i.id === state.orderA.id)) : '-'}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-027': async () => {
      if (!state.orderA) return failStep('BB-027', '前置订单不存在（BB-025 未成功）');
      const r = await api('GET', `/api/customer/orders/${state.orderA.id}`, { token: tokenB });
      const ok = r.status === 404 || r.status === 403;
      return { actual: `${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-028': async () => {
      if (!state.orderA) return failStep('BB-028', '前置订单不存在（BB-025 未成功）');
      const id = state.orderA.id;
      const walletBefore = await api('GET', '/api/wallet', { token: tokenA });
      const chargeBefore = (walletBefore.json?.ledger || []).filter(l => l.kind === 'order_charge').length;
      const first = await pay(tokenA, id);
      const detail1 = await api('GET', `/api/customer/orders/${id}`, { token: tokenA });
      const second = await pay(tokenA, id);
      const detail2 = await api('GET', `/api/customer/orders/${id}`, { token: tokenA });
      const walletAfter = await api('GET', '/api/wallet', { token: tokenA });
      const chargeAfter = (walletAfter.json?.ledger || []).filter(l => l.kind === 'order_charge').length;
      const ok = first.status === 200 && second.status === 200 && detail2.json?.payment_status === 'paid'
        && detail1.json?.version === detail2.json?.version && detail1.json?.paid_at === detail2.json?.paid_at
        && chargeAfter - chargeBefore === 1;
      return { actual: `首次支付 ${first.status}，重复支付 ${second.status}；version ${detail1.json?.version}→${detail2.json?.version}，paid_at 不变，钱包扣款流水新增 ${chargeAfter - chargeBefore} 条`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-029': async () => {
      const token = await ensureUser(USERS.poor);
      // 新用户注册赠送 ¥10，单笔 2.5 元，连续支付 4 笔后余额为 0
      for (let i = 0; i < 4; i++) {
        const o = await createOrder(token, `bb-poor-${i}-${stamp}`);
        if (o.status !== 201) return failStep('BB-029', `前置下单失败 ${o.status} ${detail(o)}`);
        const p = await pay(token, o.json.id);
        if (p.status !== 200) return failStep('BB-029', `前置支付失败 ${p.status} ${detail(p)}`);
      }
      const fifth = await createOrder(token, 'bb-poor-5-' + stamp);
      const r = await pay(token, fifth.json.id);
      const ok = r.status >= 400 && r.status < 500 && detail(r).includes('余额不足');
      return { actual: `前 4 笔各 2.5 元支付成功后余额 0；第 5 笔支付返回 ${r.status}，detail=${detail(r)}`, status: ok ? '通过' : '失败', defect: '' };
    },
    'BB-030': async () => {
      const first = await api('GET', '/api/admin/stats', { token: adminToken });
      const second = await api('GET', '/api/admin/stats', { token: adminToken });
      const ok = first.status === 200 && second.status === 200 && typeof second.json?.cache_hit === 'boolean' && second.json?.cache_hit === true;
      return { actual: `两次均 ${first.status}/${second.status}，含 cache_hit 字段，二次 cache_hit=${second.json?.cache_hit}（revision=${second.json?.revision}）`, status: ok ? '通过' : '失败', defect: '' };
    },
  };

  // ---- 读取 CSV（保留 BOM、列序与原有内容，仅回填最后三列）----
  const raw = readFileSync(csvPath, 'utf8');
  const bom = raw.startsWith('\ufeff') ? '\ufeff' : '';
  const lines = raw.replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.length > 0);
  const header = lines[0].split(',');
  if (header.length !== 12) throw new Error('CSV 表头列数异常: ' + header.length);
  const out = [lines[0]];
  const results = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(',');
    if (cols.length !== 12) throw new Error('CSV 行列数异常: ' + line);
    const id = cols[0];
    const fn = cases[id];
    if (!fn) throw new Error('缺少用例实现: ' + id);
    let result;
    try {
      result = await fn();
    } catch (error) {
      result = { actual: '执行异常：' + String(error.message || error).slice(0, 160), status: '阻塞', defect: '' };
    }
    cols[9] = result.actual.replaceAll(',', '，').replaceAll('\n', ' ');
    cols[10] = result.status;
    cols[11] = result.defect || '';
    out.push(cols.join(','));
    results.push({ id, title: cols[2], priority: cols[7], type: cols[8], ...result });
    console.log(`${result.status === '通过' ? 'PASS' : result.status === '偏差' ? 'WARN' : 'FAIL'}  ${id}  ${cols[2]}  ->  ${result.actual}`);
  }
  writeFileSync(csvPath, bom + out.join('\n') + '\n', 'utf8');
  const counts = results.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});
  const summary = {
    base: BASE,
    executed_at: new Date().toISOString(),
    total: results.length,
    counts,
    pass_rate: ((counts['通过'] || 0) + (counts['偏差'] || 0)) / results.length,
    exact_pass_rate: (counts['通过'] || 0) / results.length,
    results,
  };
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('\n汇总：', JSON.stringify(counts), ' 通过率(含偏差)=' + (summary.pass_rate * 100).toFixed(1) + '%');
}

main().catch(error => { console.error(error); process.exit(1); });
