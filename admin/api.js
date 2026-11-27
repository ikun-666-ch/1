/** Same-origin API only. Sessions stay in this tab; no demo business data is read. */
const SESSION_KEY = 'qinghe-admin-session-v1';
export class ApiError extends Error {
  constructor(status, message) { super(message); this.name = 'ApiError'; this.status = status; }
}
export class ApiClient {
  constructor({fetcher = globalThis.fetch.bind(globalThis), storage = globalThis.sessionStorage, sessionKey = SESSION_KEY, requiredRole = 'admin', onExpired = () => {}} = {}) {
    this.fetcher = fetcher; this.storage = storage; this.sessionKey = sessionKey; this.requiredRole = requiredRole; this.onExpired = onExpired;
    try { this.token = storage?.getItem(this.sessionKey) || ''; } catch { this.token = ''; }
  }
  setToken(token, persist = true) {
    this.token = token || '';
    if (persist) try { this.token ? this.storage?.setItem(this.sessionKey, this.token) : this.storage?.removeItem(this.sessionKey); } catch { /* Memory-only session if storage is unavailable. */ }
  }
  async request(path, {method = 'GET', body, signal, auth = true, idempotencyKey} = {}) {
    if (!(path === '/health' || path.startsWith('/api/')) || path.includes('\\') || path.includes('#')) throw new Error('仅允许同源业务接口');
    if (idempotencyKey !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(idempotencyKey)) throw new ApiError(422, '下单请求编号格式无效');
    const requestToken = auth ? this.token : '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const cancel = () => controller.abort();
    if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, {once:true});
    try {
      const response = await this.fetcher(path, {
        method, credentials:'same-origin', cache:'no-store', signal:controller.signal,
        headers:{Accept:'application/json', ...(idempotencyKey ? {'Idempotency-Key':idempotencyKey} : {}), ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(auth && requestToken ? {Authorization:'Bearer ' + requestToken} : {})},
        ...(body === undefined ? {} : {body:JSON.stringify(body)})
      });
      if (response.status === 401 && auth && this.token === requestToken) { this.setToken(''); this.onExpired(); }
      const raw = await response.text();
      let value;
      try { value = raw ? JSON.parse(raw) : {}; } catch { throw new ApiError(response.ok ? 502 : response.status, '后台返回了非 JSON 响应，请检查服务地址'); }
      if (!response.ok) {
        throw new ApiError(response.status, typeof value.detail === 'string' ? value.detail : '请求失败（HTTP ' + response.status + '）');
      }
      return value;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (controller.signal.aborted) throw new ApiError(0, signal?.aborted ? '请求已取消' : '后台响应超时，请重试');
      throw new ApiError(0, '无法连接后台，请检查服务后重试');
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', cancel);
    }
  }
  async me() {
    const user = await this.request('/api/me');
    if (this.requiredRole && !user.roles?.includes(this.requiredRole)) throw new ApiError(403, '当前账号没有管理员权限');
    return user;
  }
  login(code) {
    return this.startSession('/api/auth/mock-login', {code});
  }
  loginWithPassword(username, password) {
    return this.startSession('/api/auth/login', {username,password});
  }
  register(username, password) {
    return this.startSession('/api/auth/register', {username,password});
  }
  loginWithPhone(phone, code) {
    return this.startSession('/api/auth/phone/login',{phone,code});
  }
  async startSession(path, body) {
    const session = await this.request(path, {method:'POST', body, auth:false});
    if (typeof session.access_token !== 'string') throw new ApiError(502, '后台没有返回有效会话');
    this.setToken(session.access_token, false);
    try { const user = await this.me(); this.setToken(session.access_token); return user; }
    catch (error) { await this.logout(); throw error; }
  }
  async logout() {
    try { if (this.token) await this.request('/api/auth/logout', {method:'POST'}); return true; }
    catch { return false; }
    finally { this.setToken(''); }
  }
}
export function queryString(values) {
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(values)) if (value !== '' && value !== undefined && value !== null) params.set(key, String(value));
  return params.toString();
}
