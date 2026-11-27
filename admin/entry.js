/** A failing API never switches a previously connected administrator into demo data. */
export function selectMode({forced, knownBackend, status, health, html = false}) {
  if (forced === 'demo') return 'demo';
  if (forced === 'live' || knownBackend || health?.scope === 'identity-and-orders-api') return 'live';
  return status === 404 || (status === 200 && html) ? 'demo' : 'unavailable';
}
export async function boot({win = window, fetcher = fetch, demo = () => import('./app.js'), live = async health => (await import('./live-app.js')).startLiveApp({health})} = {}) {
  const requested = new URL(win.location.href).searchParams.get('mode');
  const forced = requested || (win.document.querySelector('meta[name="qinghe-mode"]')?.content === 'static-preview' ? 'demo' : undefined);
  let knownBackend = false;
  try { knownBackend = win.sessionStorage.getItem('qinghe-live-seen') === 'true' || !!win.sessionStorage.getItem('qinghe-admin-session-v1'); } catch {}
  let health = null, status = 0, html = false;
  if (forced !== 'demo') {
    win.document.querySelector('#app').textContent = '正在连接管理后台…';
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 3500);
    try {
      const response = await fetcher('/health', {cache:'no-store', signal:controller.signal});status = response.status;
      const body = await response.text();
      try { health = JSON.parse(body); } catch { html = body.includes('<title>野猪代取'); }
    } catch {} finally { clearTimeout(timer); }
  }
  const mode = selectMode({forced, knownBackend, status, health, html});
  if (health?.scope === 'identity-and-orders-api') try { win.sessionStorage.setItem('qinghe-live-seen', 'true'); } catch {}
  if (mode === 'demo') return demo();
  if (mode === 'live') return live(health);
  win.document.querySelector('#app').innerHTML = '<div class="connection-screen"><h1>暂时无法确认后台状态</h1><p>请检查 Java 服务是否已启动，再重新连接。</p><a class="btn primary" href="?mode=live">重试连接</a> <a class="btn" href="?mode=demo">查看独立示例</a></div>';
}
if (typeof window !== 'undefined' && !globalThis.__QINGHE_ENTRY_TEST__) boot();
