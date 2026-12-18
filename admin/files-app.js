/** Personal file manager: same-origin API only, session kept in the current tab. */
import {ApiClient} from './api.js';

const SESSION_KEY = 'qinghe-files-session-v1';
const CATEGORIES = ['attachment', 'avatar', 'delivery_photo', 'certificate'];
const EXTENSIONS = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain'};
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export function validateUpload(file, category) {
  if (!file || !file.name) return '请先选择文件';
  if (!CATEGORIES.includes(category)) return '请选择文件用途';
  var dot = file.name.lastIndexOf('.');
  if (dot < 1) return '文件缺少扩展名';
  var extension = file.name.slice(dot + 1).toLowerCase();
  if (!EXTENSIONS[extension]) return '仅支持 png、jpg、jpeg、webp、pdf、txt';
  if (category === 'avatar' && !IMAGE_EXTENSIONS.has(extension)) return '头像仅支持图片格式';
  if (!file.size || file.size > 1048576) return '文件须为 1 MiB 以内的非空文件';
  return null;
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const sizeText = bytes => bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(2) + ' MiB' : Math.max(1, Math.round(bytes / 1024)) + ' KiB';

export class FilesApp {
  constructor({win = globalThis.window, client, sessionKey = SESSION_KEY, fetcher} = {}) {
    this.win = win;
    this.doc = win.document;
    this.root = this.doc.querySelector('#files-app') || this.doc.body;
    this.toastNode = this.doc.querySelector('#files-toast');
    this.client = client || new ApiClient({storage: win.sessionStorage, sessionKey, requiredRole: null,
      fetcher: fetcher || globalThis.fetch.bind(globalThis), onExpired: () => this.renderLogin()});
    this.category = '';
    this.limit = 10;
    this.offset = 0;
    this.busy = false;
    this.toastTimer = null;
  }

  start() {
    if (!this.client.token) return this.renderLogin();
    return this.renderManager().then(() => this.load());
  }

  toast(message) {
    if (!this.toastNode) return;
    this.toastNode.textContent = message;
    this.toastNode.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastNode.classList.remove('show'), 3200);
  }

  renderLogin() {
    this.root.innerHTML = `<main class="file-shell"><div class="file-card"><h1>野猪代取 · 我的文件</h1>
      <p class="file-sub">登录后管理本人文件。</p>
      <form id="files-login" class="file-login">
        <label>账号<input name="username" autocomplete="username" required></label>
        <label>密码<input name="password" type="password" autocomplete="current-password" required></label>
        <button type="submit">登录</button>
      </form></div></main>`;
    this.root.querySelector('#files-login').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await this.client.loginWithPassword(form.elements.username.value.trim(), form.elements.password.value);
        await this.start();
      } catch (error) {
        this.toast(error.message || '登录失败');
      } finally {
        button.disabled = false;
      }
    });
    return Promise.resolve();
  }

  renderManager() {
    this.root.innerHTML = `<main class="file-shell">
      <header class="file-head"><h1>我的文件</h1><p>仅显示本人上传的文件。</p></header>
      <section class="file-card"><h2>上传</h2>
        <form id="files-upload" class="file-form">
          <label>文件<input type="file" id="files-input" name="file" required></label>
          <label>用途<select id="files-category" name="category">
            ${CATEGORIES.map(c => `<option value="${c}">${c}</option>`).join('')}
          </select></label>
          <button type="submit" id="files-submit">上传</button>
        </form>
      </section>
      <section class="file-card"><h2>文件列表</h2>
        <div class="file-login"><label>筛选<select id="files-filter">
          <option value="">全部</option>${CATEGORIES.map(c => `<option value="${c}">${c}</option>`).join('')}
        </select></label></div>
        <ul class="file-list" id="files-list"><li class="file-empty">正在加载…</li></ul>
        <div class="file-pager"><button class="file-action secondary small" data-page="prev">上一页</button>
          <span id="files-page"></span><button class="file-action secondary small" data-page="next">下一页</button></div>
      </section></main>`;
    this.root.querySelector('#files-upload').addEventListener('submit', event => { event.preventDefault(); this.upload(); });
    this.root.querySelector('#files-filter').addEventListener('change', event => {
      this.category = event.target.value; this.offset = 0; this.load();
    });
    this.root.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => {
      var step = button.dataset.page === 'next' ? this.limit : -this.limit;
      var next = Math.max(0, this.offset + step);
      if (next !== this.offset) { this.offset = next; this.load(); }
    }));
    return Promise.resolve();
  }

  async load() {
    var query = new URLSearchParams({limit: String(this.limit), offset: String(this.offset)});
    if (this.category) query.set('category', this.category);
    try {
      var result = await this.client.request('/api/files?' + query);
      var list = this.root.querySelector('#files-list');
      var items = result.data?.items || [];
      list.innerHTML = items.length ? items.map(file => `<li class="file-item" data-id="${esc(file.id)}">
        <div class="file-meta"><div class="file-name">${esc(file.name)}<span class="file-badge">${esc(file.category)}</span></div>
          <div class="file-sub">${sizeText(file.size_bytes)} · ${esc(file.content_type || '')}</div></div>
        <button class="file-action secondary small" data-action="preview">预览链接</button>
        <button class="file-action secondary small" data-action="download">下载</button>
        <button class="file-action danger small" data-action="delete">删除</button></li>`).join('')
        : '<li class="file-empty">没有文件</li>';
      this.root.querySelector('#files-page').textContent = `第 ${Math.floor(this.offset / this.limit) + 1} 页 / 共 ${result.data?.total || 0} 个`;
      list.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () =>
        this.action(button.closest('.file-item').dataset.id, button.dataset.action)));
    } catch (error) { this.toast(error.message || '加载失败'); }
  }

  async action(id, action) {
    if (this.busy) return;
    this.busy = true;
    try {
      if (action === 'delete') {
        if (!this.win.confirm('确认删除这个文件？')) return;
        await this.client.request('/api/files/' + id, {method: 'DELETE'});
        this.toast('已删除'); await this.load();
      } else if (action === 'preview') {
        var link = await this.client.request('/api/files/' + id + '/preview-url?seconds=300');
        this.toast('预览链接已生成（5 分钟内有效）');
        if (this.win.open) this.win.open(link.data.url, '_blank', 'noopener');
      } else if (action === 'download') {
        var response = await this.client.fetcher('/api/files/' + id + '/download', {
          method: 'GET', credentials: 'same-origin', cache: 'no-store',
          headers: {Authorization: 'Bearer ' + this.client.token}});
        if (!response.ok) throw new Error('下载失败');
        var blob = await response.blob();
        var url = this.win.URL.createObjectURL(blob);
        var anchor = this.doc.createElement('a');
        anchor.href = url; anchor.download = 'download'; anchor.click();
        this.win.URL.revokeObjectURL(url);
      }
    } catch (error) { this.toast(error.message || '操作失败'); }
    finally { this.busy = false; }
  }

  async upload() {
    var input = this.root.querySelector('#files-input');
    var file = input?.files?.[0];
    var category = this.root.querySelector('#files-category').value;
    var invalid = validateUpload(file, category);
    if (invalid) return this.toast(invalid);
    if (this.busy) return;
    this.busy = true;
    var submit = this.root.querySelector('#files-submit');
    submit.disabled = true;
    try {
      var form = new FormData();
      form.append('file', file);
      form.append('category', category);
      var response = await this.client.fetcher('/api/files', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: {Authorization: 'Bearer ' + this.client.token}, body: form});
      var raw = await response.text();
      var value = raw ? JSON.parse(raw) : {};
      if (!response.ok) throw new Error(value.detail || '上传失败');
      this.toast('上传成功'); input.value = ''; this.offset = 0; await this.load();
    } catch (error) { this.toast(error.message || '上传失败'); }
    finally { this.busy = false; submit.disabled = false; }
  }
}

export function startFilesApp(options = {}) {
  var app = new FilesApp(options);
  app.ready = app.start();
  return app;
}
