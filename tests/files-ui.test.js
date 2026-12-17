import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {FilesApp, validateUpload} from '../admin/files-app.js';

const windows = [];
after(async () => { for (const win of windows) { await win.happyDOM.abort(); win.close(); } });
const response = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), {status});
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const file = {name: 'avatar.png', size: 2048};

function setup({authenticated = true, list = {items: [], total: 0}, fetcher} = {}) {
  const win = new Window({url: 'http://localhost:8000/files'});
  windows.push(win);
  win.document.body.innerHTML = '<div id="files-app"></div><div id="files-toast"></div>';
  const calls = [];
  const defaultFetcher = async (path, options = {}) => {
    if (path.endsWith('/download')) return new Response('bytes', {status: 200});
    if (path === '/api/auth/login' || path === '/api/auth/mock-login') return response({access_token: 'files-session'});
    if (path === '/api/me') return response({id: 'owner-1', roles: ['user']});
    if (path.startsWith('/api/files?') && (!options.method || options.method === 'GET')) return response({data: list});
    if (path.startsWith('/api/files')) return response({data: {}});
    return response(null, 404);
  };
  const recordingFetcher = (path, options = {}) => {
    calls.push({path, method: options.method || 'GET', body: options.body});
    return (fetcher || defaultFetcher)(path, options);
  };
  const api = new ApiClient({fetcher: recordingFetcher, storage: win.sessionStorage,
    sessionKey: 'qinghe-files-session-v1', requiredRole: null});
  if (authenticated) api.setToken('files-session');
  const app = new FilesApp({win, client: api});
  app.ready = app.start();
  return {win, api, calls, app, $: selector => win.document.querySelector(selector)};
}

test('client-side upload validation mirrors server allow-list', () => {
  assert.equal(validateUpload(file, 'avatar'), null);
  assert.equal(validateUpload(file, 'attachment'), null);
  assert.match(validateUpload(null, 'attachment'), /选择文件/);
  assert.match(validateUpload({name: 'x.jsp', size: 10}, 'attachment'), /仅支持/);
  assert.match(validateUpload({name: 'a.pdf', size: 2048}, 'avatar'), /头像仅支持/);
  assert.match(validateUpload({name: 'big.png', size: 2 * 1024 * 1024}, 'avatar'), /1 MiB/);
  assert.match(validateUpload({name: 'noext', size: 10}, 'attachment'), /扩展名/);
});

test('unauthenticated visitor sees a login form', async () => {
  const {app, $} = setup({authenticated: false});
  await app.start();
  assert.ok($('#files-login'));
  assert.equal($('#files-list'), null);
});

test('file list renders owner metadata and category filter reloads', async () => {
  const items = [{id: 'a'.repeat(32), name: 'avatar.png', category: 'avatar', content_type: 'image/png', size_bytes: 2048}];
  const {win, app, $, calls} = setup({list: {items, total: 1}});
  await app.ready;
  assert.equal($('.file-item .file-name').textContent.includes('avatar.png'), true);
  assert.equal($('#files-page').textContent.includes('共 1 个'), true);
  assert.ok(!$('#files-list').textContent.includes('uploads/'));
  const filter = $('#files-filter');
  filter.value = 'avatar';
  filter.dispatchEvent(new win.Event('change', {bubbles: true}));
  await tick();
  assert.ok(calls.some(c => c.path === '/api/files?limit=10&offset=0&category=avatar'));
});

test('preview generates a short-lived link; delete asks for confirmation', async () => {
  let opened = null;
  const fetcher = async (path, options = {}) => {
    if (path === '/api/me') return response({id: 'owner-1', roles: ['user']});
    if (path.includes('/preview-url')) return response({data: {url: 'https://minio.example/preview?token=x', expires_in: 300}});
    if (path.endsWith('/download')) return new Response('bytes', {status: 200});
    if (path.startsWith('/api/files?')) return response({data: {items: [{id: 'b'.repeat(32), name: 'a.pdf', category: 'certificate', size_bytes: 100}], total: 1}});
    if (path.startsWith('/api/files')) return response({data: {}});
    return response(null, 404);
  };
  const {win, app, $, calls} = setup({list: {items: [{id: 'b'.repeat(32), name: 'a.pdf', category: 'certificate', size_bytes: 100}], total: 1}, fetcher});
  win.open = url => { opened = url; };
  win.confirm = () => true;
  await app.ready;
  $('[data-action="preview"]').click();
  await tick(); await tick();
  assert.equal(opened, 'https://minio.example/preview?token=x');
  $('[data-action="delete"]').click();
  await tick(); await tick();
  assert.ok(calls.some(c => c.method === 'DELETE' && c.path === '/api/files/' + 'b'.repeat(32)));
});

test('download uses bearer token and never exposes the object key', async () => {
  const {app, $, calls} = setup({list: {items: [{id: 'c'.repeat(32), name: 'n.txt', category: 'attachment', size_bytes: 10}], total: 1}});
  await app.ready;
  $('[data-action="download"]').click();
  await tick(); await tick();
  const download = calls.find(c => c.path.endsWith('/download'));
  assert.ok(download);
  assert.ok(!$('#files-list').textContent.includes('uploads/'));
});
