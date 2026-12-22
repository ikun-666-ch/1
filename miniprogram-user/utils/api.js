/**
 * 真实后端接口层：对接课程项目线上服务 https://eurasia.help（Java 21 + MySQL 8.4）。
 * 契约来源：线上 /v3/api-docs 与 repo/backend 源码；后端 Jackson 全局 SNAKE_CASE，
 * 因此所有请求体字段均使用下划线命名，响应字段亦为下划线。
 */
const ORIGIN = 'https://eurasia.help';
const SESSION_KEY = 'campus_mp_session';

function session() {
  try { return wx.getStorageSync(SESSION_KEY) || ''; } catch (e) { return ''; }
}
function setSession(token) {
  try { wx.setStorageSync(SESSION_KEY, token); } catch (e) { /* 忽略存储异常 */ }
}
function clearSession() {
  try { wx.removeStorageSync(SESSION_KEY); } catch (e) { /* 忽略存储异常 */ }
}
function isSignedIn() { return !!session(); }

/** 把后端错误翻译成用户能直接行动的说明。 */
function friendly(message, status) {
  const text = String(message || '');
  if (status === 401 || text.indexOf('请先登录') >= 0 || text.indexOf('登录已失效') >= 0) return '登录已失效，请重新登录';
  if (text.indexOf('14 位学号') >= 0) return '请先在「我的 → 账号设置」填写 14 位学号';
  if (text.indexOf('验证手机号') >= 0) return '请先在「我的 → 账号设置」验证手机号';
  if (text.indexOf('Idempotency-Key') >= 0) return '下单请求编号无效，请重试';
  if (text.indexOf('路网不连通') >= 0) return '这两个取送点之间路网不连通，请更换点位';
  if (text.indexOf('非法订单状态流转') >= 0 || status === 409) return text || '订单状态已变化，请刷新后重试';
  if (text.indexOf('滑块') >= 0) return text;
  return text || ('请求失败（' + status + '）');
}

/**
 * 统一请求封装。resolve 后端响应体；reject Error（带 status、action 字段）。
 * action 用于提示页面引导用户去补齐账号条件。
 */
function request(path, options) {
  const opt = options || {};
  const method = opt.method || 'GET';
  const data = opt.data;
  const auth = opt.auth !== false;
  const key = opt.key;
  const token = auth ? session() : '';
  return new Promise(function (resolve, reject) {
    if (!/^\/(api\/|health$)/.test(path)) {
      const e = new Error('接口地址无效');
      e.status = 0;
      reject(e);
      return;
    }
    const header = { Accept: 'application/json' };
    if (data !== undefined) header['content-type'] = 'application/json';
    if (token) header.Authorization = 'Bearer ' + token;
    if (key) header['Idempotency-Key'] = key;
    wx.request({
      url: ORIGIN + path,
      method: method,
      data: data,
      header: header,
      timeout: 25000,
      success(response) {
        const status = response.statusCode;
        if (status === 401 && token && token === session()) clearSession();
        if (status >= 200 && status < 300) return resolve(response.data);
        const body = response.data || {};
        const raw = body.detail || body.message || '';
        const err = new Error(friendly(raw, status));
        err.status = status;
        err.raw = raw;
        if (status === 403 && String(raw).indexOf('学号') >= 0) err.action = 'student';
        if (status === 403 && String(raw).indexOf('手机号') >= 0) err.action = 'phone';
        if (status === 401) err.action = 'login';
        reject(err);
      },
      fail() {
        const err = new Error('网络连接失败，请检查网络后重试');
        err.status = 0;
        reject(err);
      }
    });
  });
}

/** 把后端异常统一转成页面使用的 { data, error, message } 形状，避免各处 try/catch。 */
function wrap(promise) {
  return promise.then(function (data) {
    return { data: data, error: null };
  }).catch(function (e) {
    return { data: null, error: e.status ? 'HTTP_' + e.status : 'CLIENT_EXCEPTION', message: e.message, action: e.action || '' };
  });
}

async function signIn(username, password) {
  const result = await request('/api/auth/login', {
    method: 'POST', auth: false, data: { username: username, password: password }
  });
  if (typeof result.access_token !== 'string') throw new Error('登录响应无效');
  setSession(result.access_token);
  return result;
}

async function signUp(username, password) {
  const result = await request('/api/auth/register', {
    method: 'POST', auth: false, data: { username: username, password: password }
  });
  if (typeof result.access_token !== 'string') throw new Error('注册响应无效');
  setSession(result.access_token);
  return result;
}

async function signOut() {
  try { await request('/api/auth/logout', { method: 'POST' }); }
  finally { clearSession(); }
}

module.exports = {
  ORIGIN, SESSION_KEY, request, wrap, friendly,
  session, setSession, clearSession, isSignedIn,
  signIn, signUp, signOut
};
