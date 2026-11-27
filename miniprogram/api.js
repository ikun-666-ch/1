const origin = 'https://eurasia.help';
const sessionKey = 'qinghe-wechat-session';

function session() { return wx.getStorageSync(sessionKey) || ''; }
function clearSession() { wx.removeStorageSync(sessionKey); }

function request(path, { method = 'GET', data, auth = true, key } = {}) {
  if (!/^\/(api\/|health$)/.test(path)) return Promise.reject(new Error('接口地址无效'));
  const token = auth ? session() : '';
  return new Promise((resolve, reject) => wx.request({
    url: origin + path, method, data, timeout: 15000,
    header: {
      Accept: 'application/json',
      ...(data === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {})
    },
    success(response) {
      if (response.statusCode === 401 && token && token === session()) clearSession();
      if (response.statusCode >= 200 && response.statusCode < 300) return resolve(response.data);
      const error = new Error(response.data?.detail || '请求失败（' + response.statusCode + '）');
      error.status = response.statusCode;
      reject(error);
    },
    fail() { reject(new Error('网络连接失败，可稍后重试')); }
  }));
}

async function signIn(username, password, register = false) {
  const result = await request('/api/auth/' + (register ? 'register' : 'login'), {
    method: 'POST', auth: false, data: { username, password }
  });
  if (typeof result.access_token !== 'string') throw new Error('登录响应无效');
  wx.setStorageSync(sessionKey, result.access_token);
}

async function signOut() {
  try { await request('/api/auth/logout', { method: 'POST' }); }
  finally { clearSession(); }
}

function requestKey() {
  return 'mini-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function money(cents) { return (Number(cents || 0) / 100).toFixed(2); }
const statuses = {
  pending: '待接单', accepted: '待取件', picked: '已取件', delivering: '配送中',
  delivered: '待确认', completed: '已完成', cancelled: '已取消'
};

module.exports = { request, signIn, signOut, session, requestKey, money, statuses };
