import {bindPhoneCode,phoneLoginForm} from './phone-login.js';
import {openProfile} from './profile.js';
import {openWallet} from './wallet.js';
import {pageLinks} from './page-links.js';
import {ApiClient, ApiError, queryString} from './api.js';
import {escapeText as esc} from './campus-map.js';
import {mountLiveMap} from './live-map.js';
import {csvCell} from './model.js';

const statuses = {pending:'待分配',accepted:'已接单',picked:'已取件',delivering:'配送中',delivered:'已送达',completed:'已确认完成',cancelled:'已取消'};
const nav = [['overview','总览','工作台总览'],['orders','订单','订单管理'],['couriers','骑手','代取人管理'],['users','用户','用户管理'],['locations','定位','骑手位置'],['pois','点位','校园点位'],['simulation','实验','仿真评估'],['settings','设置','系统设置']];
const truth = value => value === true || value === 1;
const money = value => '¥' + Number(value || 0).toFixed(2);
const distance = value => Number(value) >= 1000 ? (Number(value) / 1000).toFixed(2) + ' km' : Math.round(Number(value) || 0) + ' m';
const time = value => value == null ? '尚无记录' : new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(Number(value)*1000));
const short = id => String(id || '待分配').slice(0,10);
const button = (label,action,style='') => `<button type="button" class="btn ${style}" data-live-action="${action}">${label}</button>`;
const empty = text => `<div class="empty-state">${esc(text)}</div>`;
const badge = status => `<span class="status ${esc(status)}"><i></i>${esc(statuses[status] || {pending:'待审核',approved:'已认证',rejected:'已驳回'}[status] || status)}</span>`;
const field = (label,name,value='',attrs='') => `<label class="live-field"><span>${label}</span><input name="${name}" value="${esc(value ?? '')}" ${attrs}></label>`;

export class LiveApp {
  constructor({win = window, health = null, client} = {}) {
    this.win=win;this.doc=win.document;this.links=pageLinks(this.doc);this.root=this.doc.querySelector('#app');this.overlay=this.doc.querySelector('#overlay');
    this.api=client || new ApiClient({fetcher:win.fetch.bind(win),storage:win.sessionStorage});
    this.api.onExpired=()=>this.expire();bindPhoneCode(this.root,this.api);this.health=health;this.user=null;
    this.page='overview';this.filter='';this.query='';this.offset=0;this.limit=20;this.menu=false;
    this.payload={};this.busy=false;this.loading=false;this.error='';this.sequence=0;this.modalSequence=0;this.selectedCourier='all';this.editPoi=null;
    this.root.classList.add('live');this.bind();
  }
  $(selector) { return this.doc.querySelector(selector); }
  toast(message) {
    const node=this.$('#toast');node.textContent=message;node.classList.add('show');
    this.win.clearTimeout(this.toastTimer);this.toastTimer=this.win.setTimeout(()=>node.classList.remove('show'),4500);
  }
  async start() {
    this.root.innerHTML='<div class="connection-screen"><h1>野猪代取</h1><p>正在验证后台连接…</p></div>';
    try {
      this.health=await this.api.request('/health',{auth:false});
      if(this.health.scope!=='identity-and-orders-api')throw new ApiError(0,'当前地址没有可用的 Java 业务服务');
      if(this.health.status!=='ok'){this.loginScreen('服务正在准备校园数据，请稍后重新连接');return;}
      if(this.api.token){this.user=await this.api.me();await this.load();}else this.loginScreen();
    } catch(error) {
      if(error.status===401||error.status===403){this.api.setToken('');this.user=null;this.loginScreen('登录已失效或账号无管理权限，请重新登录');}
      else {this.health=null;this.loginScreen(error.status===404?'这是静态预览，请在 Java 服务地址打开业务后台。':error.status===503?'服务尚未就绪，请稍后重新连接。':error.message);}
    }
    return this;
  }
  loginScreen(message='') {
    this.win.clearTimeout(this.locationTimer);this.map?.remove();this.map=null;this.closeModal();
    const connected=this.health?.status==='ok';
    this.root.innerHTML=`<div class="live-login-layout"><section class="live-login-intro"><a class="brand" href="?mode=demo"><span class="brand-icon" aria-hidden="true">🐗</span><span>野猪代取<small>CAMPUS DELIVERY</small></span></a><span class="eyebrow">XI'AN EURASIA UNIVERSITY</span><h1>每一程，<br>都在有序发生。</h1><p>西安欧亚学院校园配送管理工作台</p><div class="login-road" aria-hidden="true"><span></span><span></span><span></span></div><small>订单 · 学生认证 · 骑手位置</small></section><section class="live-login-card"><span class="eyebrow">ADMINISTRATOR</span><h2>登录管理后台</h2><p class="muted">${connected?'请使用管理员账号登录。':'先连接业务服务，再进入工作台。'}</p><div class="live-notice ${message?'':'hidden'}" id="login-message" role="alert">${esc(message)}</div>${connected?`<form id="live-password-form" class="live-form">${field('账号','username','','required maxlength="50" autocomplete="username" autocapitalize="none" spellcheck="false"')}${field('密码','password','','type="password" required maxlength="128" autocomplete="current-password"')}<button class="btn primary" type="submit">进入工作台</button></form>`:''}${this.health?.phone_login_enabled?phoneLoginForm('live'):''}${connected&&this.health.mock_login_enabled?`<form id="live-login-form" class="live-form">${field('管理员开发登录 code','code','','type="password" required minlength="8" maxlength="200" autocomplete="off"')}<p class="muted">开发模拟登录，仅 bootstrap 管理员账号可进入。正式微信登录尚未接入。</p><button class="btn primary" type="submit">进入工作台</button></form>`:''}<div class="login-links"><a href="${this.links.customer}">进入手机用户端 →</a><a href="${this.links.rider}">进入手机骑手端 →</a>${button('重新连接','retry')}<a href="?mode=demo">查看独立示例 →</a></div><p class="muted">会话仅保存在当前标签页。此页面不会把示例数据写入后台。</p></section></div>`;
  }
  expire(message='登录已过期，请重新登录') {
    this.sequence++;this.modalSequence++;this.abort?.abort();this.user=null;this.payload={};this.loading=false;this.busy=false;
    this.loginScreen(message);
  }
  async load() {
    if(!this.user)return;
    this.win.clearTimeout(this.locationTimer);this.abort?.abort();this.abort=new AbortController();const seq=++this.sequence;
    this.loading=true;this.error='';this.payload={};this.render();
    const get=path=>this.api.request(path,{signal:this.abort.signal});
    const table=queryString({limit:this.limit,offset:this.offset,q:this.query,status:this.filter||undefined});
    try {
      let data;
      switch(this.page){
        case 'overview': {const [stats,orders,graph,couriers]=await Promise.all([get('/api/admin/stats'),get('/api/orders?limit=5&offset=0'),get('/api/graph'),get('/api/admin/couriers')]);data={stats,orders,graph,couriers};break;}
        case 'orders': data={orders:await get('/api/orders?'+table)};break;
        case 'users': data={users:await get('/api/admin/users?'+queryString({limit:this.limit,offset:this.offset,q:this.query}))};break;
        case 'couriers': data=this.filter==='approved'?{couriers:await get('/api/admin/couriers')}:{applications:await get('/api/admin/courier-applications?'+queryString({limit:this.limit,offset:this.offset,status:this.filter||'pending'}))};break;
        case 'locations': {const [graph,couriers]=await Promise.all([get('/api/graph'),get('/api/admin/couriers')]);data={graph,couriers};break;}
        case 'pois': {const [graph,pois]=await Promise.all([get('/api/graph'),get('/api/admin/pois')]);data={graph,pois};break;}
        case 'settings': {const [settings,capabilities]=await Promise.all([get('/api/admin/settings'),get('/api/admin/capabilities')]);data={settings,capabilities};break;}
        case 'simulation': data={simulation:await get('/api/admin/simulation-results')};break;
      }
      if(seq!==this.sequence||!this.user)return;
      this.payload=data;this.updatedAt=Date.now()/1000;
    } catch(error) {if(seq!==this.sequence||!this.user)return;this.error=error.message;}
    if(seq===this.sequence&&this.user){this.loading=false;this.render();}
  }
  navigate(page) {
    if(this.busy)return;
    this.page=page;this.filter=page==='couriers'?'pending':'';this.query='';this.offset=0;this.menu=false;this.closeModal();this.load();this.win.scrollTo(0,0);
  }
  render() {
    if(!this.user)return;
    this.map?.remove();this.map=null;
    const label=nav.find(n=>n[0]===this.page)?.[2] || '工作台';
    const content=this.loading?'<div class="panel" aria-busy="true">'+empty('正在读取后台数据…')+'</div>':this.error?`<div class="panel">${empty(this.error)}<div class="live-panel-actions">${button('重新加载','refresh','primary')}</div></div>`:this.content();
    this.root.innerHTML=`<div class="mobile-shade ${this.menu?'visible':''}" data-live-action="menu"></div><aside class="sidebar ${this.menu?'open':''}"><a href="${this.links.admin}" class="brand"><span class="brand-icon" aria-hidden="true">🐗</span><span>野猪代取<small>CAMPUS DELIVERY</small></span></a><div class="workspace"><span class="school-icon">欧</span><span>西安欧亚学院<small>系统管理员</small></span></div><div class="nav-label">校园运营</div><nav>${nav.map(([id,ic,name])=>`<button class="nav-item ${this.page===id?'active':''}" data-live-nav="${id}"><span class="live-nav-icon">${ic}</span><span>${name}</span>${this.page===id?'<b></b>':''}</button>`).join('')}</nav><div class="sidebar-bottom"><div class="help-card"><b>有据可查，有序配送</b><p>核准真实取送入口后<br>再开放校园派单。</p><a href="/docs" target="_blank" rel="noopener">查看接口文档 ↗</a></div><div class="sidebar-foot"><span class="live-dot"></span> 已连接 Java / MySQL</div></div></aside><div class="main-shell"><header class="topbar"><div class="breadcrumb"><button class="icon-btn mobile-menu" data-live-action="menu" aria-label="打开导航">☰</button><span>管理控制台</span><span>›</span><strong>${label}</strong></div><div class="top-actions">${button('个人中心','profile','small')}${this.health?.wallet_enabled?button('钱包','wallet','small'):''}<span class="live-connection"><i class="live-dot"></i>${this.error?'数据读取失败':this.health?.data_mode==='example'?'已连接 · 示例库':'已连接 · 业务后台'}</span><span class="top-divider"></span><span class="avatar admin-avatar">管</span><span class="live-profile">${esc(this.user.display_name)}</span><button class="btn small" data-live-action="logout">退出</button></div></header><main><div class="page-heading"><div><div class="eyebrow">CAMPUS OPERATIONS</div><h1 tabindex="-1">${label}</h1><p>${{overview:'从实际业务记录了解校园配送运行情况。',orders:'查看取送进度与订单处理记录。',couriers:'核验本校学生身份，管理校园配送运力。',users:'账号状态由服务端校验，管理操作保留原因。',locations:'查看在线骑手最近上报的位置。',pois:'先核实入口与来源，再启用取送点位。',settings:'维护配送容量、步行速度与计价规则。',simulation:'查看已运行的算法实验，不与运营数据混用。'}[this.page]}</p></div><div class="heading-actions">${button('刷新数据','refresh')}</div></div>${this.health?.data_mode==='example'?'<div class="live-notice">当前连接的是虚构示例路网数据库，操作会写入该开发数据库，不代表真实校园配送。</div>':''}${content}<footer><span>© 2026 野猪代取 · 西安欧亚学院</span><span>MySQL 业务数据 · ${this.updatedAt?'最近读取 '+time(this.updatedAt):'连接中'}</span></footer></main></div>`;
    const container=this.$('[data-live-map]');
    const editingPoi=this.page==='pois';
    this.$('#live-poi-form')?.addEventListener('submit',event=>this.savePoi(event));
    if(container)this.map=mountLiveMap(container,{
      amapKey:this.health?.amap_js_key,graph:this.payload.graph,pois:this.payload.pois?.items,
      couriers:editingPoi?[]:this.locatedCouriers(),showRoads:editingPoi,
      onProviderChange:()=>{const note=this.$('[data-map-credits]');if(note)note.textContent='高德底图';},
      onPick:editingPoi?point=>this.pickPoint(point):undefined
    });
    this.scheduleLocations();
  }
  locatedCouriers() {
    const couriers=this.payload.couriers?.items||[];
    return couriers.filter(c=>truth(c.online)&&!truth(c.disabled)&&Number.isFinite(c.longitude)&&Number.isFinite(c.latitude)
      &&(this.page!=='locations'||this.selectedCourier==='all'||c.user_id===this.selectedCourier));
  }
  scheduleLocations() {
    this.win.clearTimeout(this.locationTimer);
    if(!this.user||!this.payload.couriers||!['overview','locations'].includes(this.page))return;
    this.locationTimer=this.win.setTimeout(async()=>{
      const sequence=this.sequence;
      if(this.doc.visibilityState!=='hidden'&&!this.busy&&!this.overlay.firstChild){
        try {
          const couriers=await this.api.request('/api/admin/couriers',{signal:this.abort.signal});
          if(sequence!==this.sequence||!this.user)return;
          if(!this.busy&&!this.overlay.firstChild&&JSON.stringify(couriers.items)!==JSON.stringify(this.payload.couriers.items)){
            this.payload.couriers=couriers;
            this.render();
            return;
          }
        } catch(error) {
          if(sequence!==this.sequence||!this.user)return;
          if(error.status===401||error.status===403){this.expire();return;}
        }
      }
      this.scheduleLocations();
    },10000);
  }
  content() {
    switch(this.page){case 'overview':return this.overview();case 'orders':return this.orders();case 'users':return this.users();case 'couriers':return this.couriers();case 'locations':return this.locations();case 'pois':return this.pois();case 'settings':return this.settings();case 'simulation':return this.simulation();default:return '';}
  }
  panel(title,body,action='') {return `<section class="panel"><div class="panel-head"><h2>${title}</h2>${action}</div>${body}</section>`;}
  overview() {
    const s=this.payload.stats || {}, counts=s.orders || {};const total=Object.values(counts).reduce((a,b)=>a+Number(b),0);
    const cards=[['累计订单',total,'包括未付款和已取消订单'],['进行中',Number(counts.accepted||0)+Number(counts.picked||0)+Number(counts.delivering||0),'待分配 '+(counts.pending||0)+' 单'],['在线代取人',s.online_couriers||0,'已认证 '+(s.verified_couriers||0)+' 人'],this.health?.wallet_enabled?['钱包支付额',money(s.wallet_paid_total),'平台抽成 '+money(s.platform_commission_total)]:['模拟净收款',money(s.mock_net_collected),'模拟扣款减去模拟退款']];
    const days=s.daily_orders || [], max=Math.max(1,...days.map(d=>d.count));
    const xy=(d,i)=>`${40+i*85},${165-130*d.count/max}`;
    const trend=`<svg viewBox="0 0 600 210" class="trend-chart" role="img" aria-label="北京时间最近七天实际订单趋势"><path d="M35 165H580" stroke="#dbe5df"/><polyline points="${days.map(xy).join(' ')}" fill="none" stroke="#19866a" stroke-width="3"/>${days.map((d,i)=>`<circle cx="${40+i*85}" cy="${165-130*d.count/max}" r="4" fill="#19866a"/><text x="${40+i*85}" y="${153-130*d.count/max}" text-anchor="middle" font-size="12" fill="#38584b">${Number(d.count)}</text><text x="${40+i*85}" y="195" text-anchor="middle" font-size="11" fill="#85988e">${esc(d.date.slice(5))}</text>`).join('')}</svg>`;
    return `<div class="welcome-banner live-welcome"><div class="banner-content"><span class="banner-tag">CAMPUS DELIVERY</span><h2>把每一单，送到合适的位置。</h2><p>当前有 <b>${counts.pending||0}</b> 单待分配，<b>${s.applications?.pending||0}</b> 份学生认证待审核。</p><button class="btn primary" data-live-nav="couriers">处理认证申请 →</button></div><div class="live-banner-art" aria-hidden="true">⌁<span>EU</span></div></div><div class="stats-grid">${cards.map(([name,value,sub])=>`<article class="stat-card"><div class="stat-top"><span>${name}</span></div><div class="stat-number">${value}</div><div class="stat-bottom">${sub}</div></article>`).join('')}</div><div class="live-two-cols">${this.panel('近七天订单',trend,'<span class="muted">北京时间 · 创建订单数</span>')}${this.panel('订单状态',`<div class="live-status-list">${Object.entries(statuses).map(([id,name])=>`<div><span>${name}</span><b>${counts[id]||0}</b><meter min="0" max="${Math.max(1,total)}" value="${counts[id]||0}"></meter></div>`).join('')}</div>`)}</div>${this.panel('骑手位置',this.mapMarkup(),'<button class="btn small" data-live-nav="locations">查看位置 →</button>')}${this.panel('最近订单',this.orderRows(this.payload.orders?.items || []),'<button class="btn small" data-live-nav="orders">全部订单 →</button>')}<p class="muted">统计缓存最长15秒；在线状态不等于位置仍然新鲜，派单会再次检查位置。</p>`;
  }
  mapMarkup() {return `<div class="live-map" data-live-map></div><p class="live-map-note" data-map-credits>${this.payload.graph?.example?'合成示例路网':'© OpenStreetMap contributors / ODbL'}</p>`;}
  searchForm(id,placeholder) {return `<form class="live-search" id="${id}"><input name="query" aria-label="${placeholder}" placeholder="${placeholder}" maxlength="100" value="${esc(this.query)}"><button class="btn" type="submit">查询</button></form>`;}
  pager(total) {return `<div class="live-pagination"><span>共 ${Number(total)||0} 条 · 第 ${Math.floor(this.offset/this.limit)+1} 页</span><button class="btn small" data-live-action="previous" ${this.offset===0?'disabled':''}>上一页</button><button class="btn small" data-live-action="next" ${this.offset+this.limit>=Number(total)?'disabled':''}>下一页</button></div>`;}
  orders() {
    const data=this.payload.orders;
    return this.panel('全部订单',`<div class="live-toolbar">${this.searchForm('order-query','按订单号或取送点查询')}<select id="live-order-status" aria-label="订单状态"><option value="">全部状态</option>${Object.entries(statuses).map(([id,name])=>`<option value="${id}" ${this.filter===id?'selected':''}>${name}</option>`).join('')}</select>${button('导出当前页','export')}</div>${this.orderRows(data.items)}${this.pager(data.total)}`);
  }
  orderRows(items) {
    if(!items.length)return empty('暂无订单记录');
    return `<div class="table-scroll live-desktop"><table class="orders-table"><thead><tr><th>订单号 / 创建时间</th><th>取件 → 送达</th><th>金额 / 支付</th><th>状态</th><th>操作</th></tr></thead><tbody>${items.map(o=>`<tr><td><button class="live-text-button" data-live-order="${esc(o.id)}" title="${esc(o.id)}">${esc(short(o.id))}</button><small>${time(o.created_at)}</small></td><td>${esc(o.pickup_name)}<small>→ ${esc(o.delivery_name)}</small></td><td>${money(o.amount)}<small>${{unpaid:'未付款',paid:'已付款',refunded:'已退款'}[o.payment_status]||esc(o.payment_status)}</small></td><td>${badge(o.status)}</td><td><button class="btn small" data-live-order="${esc(o.id)}">查看</button></td></tr>`).join('')}</tbody></table></div><div class="live-mobile">${items.map(o=>`<article class="mobile-order-card"><div class="live-card-heading"><button class="live-text-button" data-live-order="${esc(o.id)}">${esc(short(o.id))}</button>${badge(o.status)}</div><p>${esc(o.pickup_name)} → ${esc(o.delivery_name)}</p><div class="live-card-heading"><span>${money(o.amount)} · ${time(o.created_at)}</span><button class="btn small" data-live-order="${esc(o.id)}">查看</button></div></article>`).join('')}</div>`;
  }
  couriers() {
    const approved=this.filter==='approved';
    const tabs=`<div class="tabs live-tabs">${[['pending','待审核'],['approved','已认证代取人'],['rejected','已驳回']].map(([id,label])=>`<button class="${(this.filter||'pending')===id?'active':''}" data-live-filter="${id}">${label}</button>`).join('')}</div>`;
    if(!approved){const data=this.payload.applications;return this.panel('学生认证申请',tabs+(!data.items.length?empty('暂无'+(this.filter==='rejected'?'已驳回':'待审核')+'申请'):`<div class="live-card-grid">${data.items.map(a=>`<article class="courier-card"><div class="live-card-heading"><h3>${esc(a.purpose==='student'?a.display_name:a.full_name)}</h3><span class="muted">${a.status==='pending'?'待审核':'已驳回'}</span></div><p>${a.purpose==='student'?'用户学号认证':'骑手认证 · '+esc(a.college)}</p><p>学号 ${esc(a.student_id_masked)}</p><p class="muted">${time(a.submitted_at)}</p><button class="btn primary" data-live-application="${esc(a.id)}">查看申请</button></article>`).join('')}</div>`)+this.pager(data.total));}
    const items=this.payload.couriers.items;
    return this.panel('已认证运力',tabs+(!items.length?empty('尚无通过认证的代取人'):`<div class="live-card-grid">${items.map(c=>`<article class="courier-card"><div class="live-card-heading"><h3>${esc(c.display_name)}</h3><span class="status ${truth(c.online)?'accepted':'cancelled'}">${truth(c.online)?'在线':'离线'}</span></div><p>持有 ${Number(c.load_count)} 单 · 未送达任务 ${Number(c.task_count)} 单</p><p class="muted">${c.location_at?'最近位置 '+time(c.location_at):'尚未上报位置'}</p><div class="live-card-heading"><button class="btn small" data-live-location="${esc(c.user_id)}">查看位置</button>${truth(c.online)?`<button class="btn small" data-live-offline="${esc(c.user_id)}">让其下线</button>`:''}</div></article>`).join('')}</div>`));
  }
  users() {
    const data=this.payload.users;
    return this.panel('用户账号',`<div class="live-toolbar">${this.searchForm('user-query','按用户ID或昵称查询')}</div>${!data.items.length?empty('暂无匹配用户'):`<div class="live-user-list">${data.items.map(u=>`<article class="live-user-row"><span class="avatar admin-avatar">${esc(u.display_name?.slice(0,1)||'用')}</span><div><b>${esc(u.display_name)}</b><small>${esc(short(u.id))} · ${u.role==='admin'?'管理员':u.role==='courier'?'骑手':truth(u.courier_student_verified)?'认证代取人':truth(u.campus_student_verified)?'已认证学生':'普通用户'}</small></div><span class="status ${truth(u.disabled)?'cancelled':'completed'}">${truth(u.disabled)?'已停用':'可用'}</span><button class="btn small" data-live-user="${esc(u.id)}">管理</button></article>`).join('')}</div>`}${this.pager(data.total)}`);
  }
  locations() {
    const couriers=this.payload.couriers.items;
    const selected=this.locatedCouriers();
    const toolbar=`<div class="live-toolbar"><label>骑手 <select id="live-location-select"><option value="all">全部在线骑手</option>${couriers.map(c=>`<option value="${esc(c.user_id)}" ${this.selectedCourier===c.user_id?'selected':''}>${esc(c.display_name)}</option>`).join('')}</select></label></div>`;
    const summaries=selected.map(c=>`<article class="live-route-card"><h3>${esc(c.display_name)}</h3><p>最近上报 ${time(c.location_at)}</p><small class="muted">进行中 ${Number(c.task_count)} 单</small></article>`).join('');
    return this.panel('骑手位置',toolbar+`<div class="live-route-layout"><div>${this.mapMarkup()}</div><aside class="live-route-list">${summaries||empty('暂无可显示的在线骑手位置')}</aside></div>`);
  }
  pois() {
    const items=this.payload.pois.items,p=this.editPoi || {};
    return `<div class="live-notice">未核实的驿站不会自动标点或启用。点击路网地图可填写 WGS84 坐标，启用前仍需人工核验入口。</div><div class="live-poi-layout">${this.panel('校园取送点',this.mapMarkup()+`<div class="live-poi-list">${items.map(p=>`<button data-live-poi="${esc(p.id)}"><span><b>${esc(p.name)}</b><small>${esc(p.id)} · ${p.type==='pickup'?'取件':p.type==='delivery'?'送达':'参考'}</small></span><span class="status ${truth(p.routing_enabled)?'completed':'pending'}">${truth(p.routing_enabled)?'已启用':'待核准 / 未启用'}</span></button>`).join('')}</div>`)}${this.panel(p.id?'编辑点位':'新增点位',`<form id="live-poi-form" class="live-form live-pad">${field('点位ID','id',p.id,'required pattern="[A-Za-z0-9_-]{1,64}" maxlength="64" '+(p.id?'readonly':''))}${field('名称','name',p.name,'required maxlength="100"')}<label class="live-field"><span>点位类型</span><select name="type">${[['pickup','快递取件点'],['delivery','送达入口'],['reference','校园参考点']].map(([id,name])=>`<option value="${id}" ${p.type===id?'selected':''}>${name}</option>`).join('')}</select></label><div class="live-form-two">${field('WGS84 经度','longitude',p.longitude,'type="number" step="any" min="-180" max="180"')}${field('WGS84 纬度','latitude',p.latitude,'type="number" step="any" min="-90" max="90"')}</div>${field('数据来源 / 实地核验记录','source',p.source,'required maxlength="1000"')}<label class="live-check"><input type="checkbox" name="routing_enabled" ${truth(p.routing_enabled)?'checked':''}>启用为业务取送点</label><label class="live-check"><input type="checkbox" name="coordinates_verified">我已核对真实入口、坐标系统和通行条件</label><p class="muted" id="poi-pick-message">吸附路网须在100米内；参考点不能用于下单。</p><input type="hidden" name="expected_version" value="${p.version||0}"><div class="live-form-error" role="alert"></div><div class="live-card-heading"><button class="btn primary" type="submit">保存点位</button>${button('新增另一点位','new-poi')}</div></form>`)}</div>`;
  }
  settings() {
    const s=this.payload.settings,c=this.payload.capabilities;
    return `<div class="live-two-cols">${this.panel('配送与计价规则',`<form class="live-form live-pad" id="live-settings-form"><div class="live-form-two">${field('同时持有包裹上限','capacity',s.capacity,'type="number" required min="1" max="20" step="1"')}${field('步行速度（m/s）','walking_speed_mps',s.walking_speed_mps,'type="number" required min="0.3" max="3" step="0.1"')}${field('基础价（元）','base_price',s.base_price,'type="number" required min="0" max="1000" step="0.01"')}${field('基础距离（米）','included_distance_m',s.included_distance_m,'type="number" required min="0" max="100000" step="any"')}${field('加价距离阶梯（米）','step_distance_m',s.step_distance_m,'type="number" required min="1" max="100000" step="any"')}${field('每阶梯加价（元）','step_price',s.step_price,'type="number" required min="0" max="1000" step="0.01"')}</div><input type="hidden" name="expected_version" value="${s.version}"><p class="muted">当前版本 ${s.version}。报价向上取整，既有订单不重定价。修改容量前需完成所有在途任务。</p><div class="live-form-error" role="alert"></div><button class="btn primary" type="submit">保存规则</button></form>`)}${this.panel('服务连接',`<dl class="live-detail-list"><dt>后端</dt><dd>Java 21 / Spring Boot</dd><dt>数据库</dt><dd>MySQL 8.4</dd><dt>统计缓存</dt><dd>${esc(c.cache.configured_backend)} · ${c.cache.redis_available?'Redis 可用':'按配置使用内存或数据库回退'}</dd><dt>学生认证</dt><dd>14位数字学号，管理员人工核验</dd><dt>支付</dt><dd>模拟记账</dd><dt>隐私号码</dt><dd>未开通，不提供虚拟可拨号码</dd><dt>数据模式</dt><dd>${this.health.data_mode==='example'?'显式示例数据库':'真实校园路网'}</dd></dl>`)}</div>`;
  }
  simulation() {
    const result=this.payload.simulation;
    if(!result.computed||!Array.isArray(result.results))return this.panel('仿真结果',empty('尚无已计算的实验结果'));
    const names={fcfs:'先来先服务',nearest:'贪心最近邻',dynamic:'动态插入与局部优化'};
    return `<div class="live-notice">已运行 Java 算法 · ${result.synthetic_network?'合成示例路网':'实际路网'}。以下为离线实验，不代表真实运营订单或性能承诺。</div>${this.panel('三策略实验',`<p class="live-pad muted">每种子 ${result.orders_per_seed} 单 · ${result.couriers} 名代取人 · 随机种子 ${esc(result.seeds?.join(' / '))}</p><div class="table-scroll"><table class="orders-table"><thead><tr><th>策略 / 种子</th><th>总距离</th><th>平均送达</th><th>最大送达</th><th>负载CV</th></tr></thead><tbody>${result.results.map(r=>`<tr><td>${esc(names[r.strategy]||r.strategy)}<small>${esc(r.seed)}</small></td><td>${distance(r.total_distance_m)}</td><td>${(r.average_delivery_s/60).toFixed(1)} min</td><td>${(r.maximum_delivery_s/60).toFixed(1)} min</td><td>${Number(r.load_cv).toFixed(3)}</td></tr>`).join('')}</tbody></table></div><div class="live-experiment-figures"><img src="./generated/simulation_comparison.png" alt="三种派单算法的离线实验对比"><img src="./generated/route_insertion.png" alt="多单插入前后的道路路线比较"></div><p class="live-map-note">启发式算法不保证全局最优，以距离为目标可能牺牲时效或均衡。</p>`)}`;
  }
  modal(title,body,drawer=false) {
    if(!this.$('.live-dialog'))this.returnFocus=this.doc.activeElement;this.overlay.innerHTML=`<div class="modal-backdrop live-backdrop"><section class="modal live-dialog ${drawer?'drawer':''}" role="dialog" aria-modal="true" aria-labelledby="live-dialog-title" tabindex="-1"><div class="live-dialog-head"><h2 id="live-dialog-title">${esc(title)}</h2><button class="icon-btn" data-live-action="close-modal" aria-label="关闭弹窗">×</button></div><div class="live-dialog-body">${body}</div></section></div>`;
    this.$('.live-dialog').focus();
  }
  closeModal() {this.modalSequence++;this.overlay.innerHTML='';if(this.returnFocus?.isConnected)this.returnFocus.focus();}
  async remoteModal(title,path,render,drawer=false) {
    this.modal(title,empty('正在读取…'),drawer);const seq=++this.modalSequence;
    try {const value=await this.api.request(path);if(seq===this.modalSequence&&this.user){this.modal(title,render(value),drawer);}}
    catch(error){if(seq===this.modalSequence&&this.user)this.modal(title,`<p role="alert">${esc(error.message)}</p>`,drawer);}
  }
  orderDetail(id) {
    return this.remoteModal('订单详情','/api/orders/'+encodeURIComponent(id),o=>`<div class="live-card-heading"><code>${esc(o.id)}</code>${badge(o.status)}</div><dl class="live-detail-list"><dt>取件点</dt><dd>${esc(o.pickup_name)}</dd><dt>送达点</dt><dd>${esc(o.delivery_name)}</dd><dt>用户ID</dt><dd>${esc(o.owner_id)}</dd><dt>骑手ID</dt><dd>${esc(o.courier_id||'待分配')}</dd><dt>金额</dt><dd>${money(o.amount)} · ${esc({unpaid:'未付款',paid:'已付款',refunded:'已退款'}[o.payment_status])}</dd><dt>计价距离</dt><dd>${distance(o.distance_m)} · 报价规则 v${o.pricing_version}</dd><dt>取件码</dt><dd>${esc(o.pickup_code||'未提供')}</dd><dt>备注</dt><dd>${esc(o.note||'无')}</dd></dl><h3>处理记录</h3><ol class="live-events">${(o.events||[]).map(e=>`<li><b>${esc({created:'创建订单',mock_paid:'模拟付款',wallet_paid:'钱包付款',dispatch:'调度更新',cancelled:'取消订单',start_delivery:'开始配送',confirmed:'用户确认'}[e.kind]||e.kind)}</b><span>${esc(statuses[e.to_status]||e.to_status)} ${e.reason?'· '+esc(e.reason):''}</span><small>${time(e.occurred_at)}</small></li>`).join('')}</ol>${o.reviews?.length?'<h3>订单评价</h3>'+o.reviews.map(r=>`<p>${r.score} / 5 · ${esc(r.comment||'无文字评价')}</p>`).join(''):''}${['pending','accepted'].includes(o.status)?`<button class="btn danger" data-live-cancel="${esc(o.id)}">取消订单</button>`:'<p class="muted">当前状态不允许管理员取消。</p>'}`,true);
  }
  applicationDetail(id) {
    return this.remoteModal('学生认证申请','/api/admin/courier-applications/'+encodeURIComponent(id),a=>`<dl class="live-detail-list"><dt>申请类型</dt><dd>${a.purpose==='student'?'用户学号认证':'骑手认证'}</dd>
      ${a.purpose==='student'?'<dt>账号昵称</dt><dd>'+esc(a.display_name)+'</dd>':'<dt>完整姓名</dt><dd>'+esc(a.full_name)+'</dd><dt>学院</dt><dd>'+esc(a.college)+'</dd>'}<dt>学号</dt><dd>${esc(a.student_id)}</dd><dt>学校</dt><dd>${esc(a.campus)}</dd><dt>证明类型</dt><dd>${a.evidence_type==='student_card'?'学生证':'在读证明'}</dd><dt>材料引用</dt><dd>${esc(a.evidence_reference)}</dd><dt>提交时间</dt><dd>${time(a.submitted_at)}</dd><dt>版本</dt><dd>${a.version}</dd></dl><p class="live-notice">14位学号格式不等于在读证明。当前没有证件上传或自动验真，请在外部核对实际材料后审核。</p>${a.status==='pending'?`<form id="live-review-form" class="live-form" data-id="${esc(a.id)}" data-version="${a.version}"><label class="live-check"><input type="checkbox" name="verified">我已人工核对为西安欧亚学院在读学生</label><label class="live-field"><span>审核备注（驳回必填）</span><textarea name="reason" maxlength="500" rows="3"></textarea></label><div class="live-form-error" role="alert"></div><div class="live-card-heading"><button class="btn" type="submit" name="decision" value="rejected">驳回申请</button><button class="btn primary" type="submit" name="decision" value="approved">通过认证</button></div></form>`:`<p>审核结果：${a.status==='approved'?'已通过':'已驳回 · '+esc(a.rejection_reason)}</p>`}${a.audit?.length?'<h3>历史审核</h3>'+a.audit.map(e=>`<p>${time(e.occurred_at)} · ${e.decision==='approved'?'通过':'驳回'} · ${esc(e.reason)}</p>`).join(''):''}`);
  }
  userDetail(id) {
    return this.remoteModal('用户账号','/api/admin/users/'+encodeURIComponent(id),u=>`<h3>${esc(u.display_name)}</h3><p class="muted">${esc(u.id)}</p><p>${u.role==='admin'?'管理员':u.role==='courier'?'骑手':truth(u.courier_student_verified)?'已认证代取人':truth(u.campus_student_verified)?'已认证学生':'普通用户'} · ${truth(u.disabled)?'已停用':'可用'}</p>${u.id===this.user.id?'<p class="live-notice">不能停用当前登录的管理员账号。</p>':`<form id="live-account-form" class="live-form" data-id="${esc(u.id)}" data-disabled="${!truth(u.disabled)}"><label class="live-field"><span>${truth(u.disabled)?'恢复':'停用'}原因</span><textarea name="reason" required maxlength="500" rows="3"></textarea></label><p class="muted">停用后无法使用业务接口，未取件任务会释放；持有包裹的骑手不能停用。恢复账号不会自动上线。</p><div class="live-form-error" role="alert"></div><button class="btn ${truth(u.disabled)?'primary':'danger'}" type="submit">确认${truth(u.disabled)?'恢复':'停用'}账号</button></form>`}<h3>管理记录</h3>${u.audits?.length?'<ol class="live-events">'+u.audits.map(a=>`<li><b>${a.action==='offline'?'管理员下线':truth(a.disabled)?'停用账号':'恢复账号'}</b><span>${esc(a.reason)}</span><small>${time(a.occurred_at)}</small></li>`).join('')+'</ol>':'<p class="muted">暂无操作记录</p>'}`);
  }
  reasonModal(title,id,kind) {
    this.modal(title,`<p>${kind==='cancel'?(this.health?.wallet_enabled?'只有取件前可以取消。钱包付款会退回用户原钱包余额。':'只有取件前可以取消。已模拟付款的订单将生成一次模拟退款记录，不涉及真实资金。'):'仅释放未取件任务；骑手仍持有包裹时不能让其下线。'}</p><form id="live-reason-form" class="live-form" data-id="${esc(id)}" data-kind="${kind}"><label class="live-field"><span>操作原因</span><textarea name="reason" required maxlength="500" rows="3"></textarea></label><div class="live-form-error" role="alert"></div><button class="btn danger" type="submit">确认${kind==='cancel'?'取消订单':'下线'}</button></form>`);
  }
  pickPoint(point) {
    const form=this.$('#live-poi-form');if(!form)return;
    form.elements.longitude.value=point.longitude.toFixed(7);form.elements.latitude.value=point.latitude.toFixed(7);
    form.elements.coordinates_verified.checked=false;this.$('#poi-pick-message').textContent='已填写地图坐标，请核对实际入口并重新确认人工核验。';
  }
  setBusy(value) {
    this.busy=value;this.root.setAttribute('aria-busy',String(value));
    for(const node of this.doc.querySelectorAll('.live button,.live input,.live select,.live textarea,.live-dialog button,.live-dialog input,.live-dialog select,.live-dialog textarea')){
      if(value){node.dataset.preBusyDisabled=String(node.disabled);node.disabled=true;}
      else if(node.dataset.preBusyDisabled!==undefined){node.disabled=node.dataset.preBusyDisabled==='true';delete node.dataset.preBusyDisabled;}
    }
  }
  async mutate(path,body,{method='POST',form,success='操作已保存',onSaved}={}) {
    if(this.busy)return;this.setBusy(true);
    const errorNode=form?.querySelector('.live-form-error');if(errorNode)errorNode.textContent='';
    try {
      const result=await this.api.request(path,{method,body});
      if(!this.user)return;
      this.closeModal();
      if(onSaved)onSaved(result);
      this.toast(success);
      if(!onSaved)await this.load();
      return true;
    }
    catch(error){if(errorNode?.isConnected)errorNode.textContent=error.message+(error.status===409?'；请刷新数据后重新核对。':'');else this.toast(error.message);return false;}
    finally {this.setBusy(false);}
  }
  exportOrders() {
    const rows=[['订单号','取件点','送达点','金额','支付状态','订单状态'],...this.payload.orders.items.map(o=>[o.id,o.pickup_name,o.delivery_name,o.amount,o.payment_status,statuses[o.status]])];
    const blob=new Blob(['\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=this.doc.createElement('a');a.href=url;a.download='当前页订单.csv';a.click();URL.revokeObjectURL(url);this.toast('已导出当前页订单');
  }
  bind() {
    this.doc.addEventListener('click',event=>{
      const el=event.target.closest('button,a,[data-live-action]');if(!el||!el.isConnected||this.busy)return;
      if(el.dataset.liveNav){event.preventDefault();this.navigate(el.dataset.liveNav);return;}
      if(el.dataset.liveOrder){this.orderDetail(el.dataset.liveOrder);return;}
      if(el.dataset.liveApplication){this.applicationDetail(el.dataset.liveApplication);return;}
      if(el.dataset.liveUser){this.userDetail(el.dataset.liveUser);return;}
      if(el.dataset.liveCancel){this.reasonModal('取消订单',el.dataset.liveCancel,'cancel');return;}
      if(el.dataset.liveOffline){this.reasonModal('让代取人下线',el.dataset.liveOffline,'offline');return;}
      if(el.dataset.liveFilter){this.filter=el.dataset.liveFilter;this.offset=0;this.load();return;}
      if(el.dataset.liveLocation){this.selectedCourier=el.dataset.liveLocation;this.page==='locations'?this.render():this.navigate('locations');return;}
      if(el.dataset.livePoi){this.editPoi=this.payload.pois.items.find(p=>p.id===el.dataset.livePoi);this.render();this.$('#live-poi-form input')?.focus();return;}
      switch(el.dataset.liveAction){
        case 'retry':this.start();break;
        case 'menu':this.menu=!this.menu;this.render();break;
        case 'close-modal':this.closeModal();break;
        case 'refresh':this.closeModal();this.load();break;
        case 'previous':this.offset=Math.max(0,this.offset-this.limit);this.load();break;
        case 'next':this.offset+=this.limit;this.load();break;
        case 'new-poi':this.editPoi=null;this.render();break;
        case 'export':this.exportOrders();break;
        case 'profile':if(this.user)this.profileDialog();break;
        case 'wallet':if(this.user&&this.health?.wallet_enabled)openWallet({api:this.api,doc:this.doc,adminId:this.user.id});break;
        case 'logout':this.logout();break;
      }
    });
    this.doc.addEventListener('change',event=>{
      if(this.busy)return;
      if(event.target.id==='live-order-status'){this.filter=event.target.value;this.offset=0;this.load();}
      if(event.target.id==='live-location-select'){this.selectedCourier=event.target.value;this.render();}
    });
    this.doc.addEventListener('submit',event=>this.submit(event));
    this.overlay.addEventListener('click',event=>{if(event.target.classList.contains('live-backdrop')&&!this.busy)this.closeModal();});
    this.doc.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!this.busy){this.closeModal();if(this.menu){this.menu=false;this.render();}}
      const dialog=this.$('.live-dialog');if(event.key!=='Tab'||!dialog)return;
      const nodes=[...dialog.querySelectorAll('button,input,textarea,select,a')].filter(el=>!el.disabled&&el.type!=='hidden');
      const first=nodes[0],last=nodes.at(-1);if(!first){event.preventDefault();dialog.focus();return;}
      if(event.shiftKey&&(this.doc.activeElement===first||this.doc.activeElement===dialog)){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&(this.doc.activeElement===last||this.doc.activeElement===dialog)){event.preventDefault();first.focus();}
    });
  }
  profileDialog(){openProfile({api:this.api,doc:this.doc,onNameChanged:name=>{if(this.user){this.user.display_name=name;this.render();}},onPasswordChanged:()=>this.expire('密码已更新，请用新密码登录。')});}
  async logout() {
    if(this.busy)return;this.setBusy(true);this.abort?.abort();this.sequence++;
    const revoked=await this.api.logout();this.user=null;this.payload={};this.busy=false;this.loginScreen(revoked?'已退出管理后台':'已退出当前页面；后台暂不可达，服务端会话将在到期后失效');
  }
  async savePoi(event) {
    event.preventDefault();
    event.stopPropagation();
    const form=event.currentTarget;
    if(this.busy||!form.reportValidity())return;
    const input=new this.win.FormData(form);
    const value=name=>String(input.get(name)||'').trim();
    const longitude=value('longitude'),latitude=value('latitude');
    const body={id:value('id'),name:value('name'),type:value('type'),source:value('source'),
      longitude:longitude===''?null:Number(longitude),latitude:latitude===''?null:Number(latitude),
      routing_enabled:form.elements.routing_enabled.checked,coordinates_verified:form.elements.coordinates_verified.checked,
      expected_version:Number(value('expected_version'))};
    const error=form.querySelector('.live-form-error');
    if((longitude==='')!==(latitude==='')||body.routing_enabled&&longitude===''){
      error.textContent='请在地图上选择入口，或填写完整的经纬度。';
      return;
    }
    if(body.routing_enabled&&!body.coordinates_verified){
      error.textContent='启用前请人工核实入口坐标并勾选确认';
      return;
    }
    await this.mutate('/api/admin/pois',body,{method:'PUT',form,success:'点位已保存',onSaved:point=>{
      const items=this.payload.pois.items;
      const index=items.findIndex(item=>item.id===point.id);
      if(index===-1){
        items.push(point);
        items.sort((a,b)=>a.id.localeCompare(b.id));
      }else items[index]=point;
      this.editPoi=point;
      this.updatedAt=Date.now()/1000;
      this.render();
    }});
  }
  async submit(event) {
    const form=event.target;if(!form.id?.startsWith('live-')&&!['order-query','user-query'].includes(form.id))return;
    event.preventDefault();if(this.busy||!form.reportValidity())return;
    const input=new this.win.FormData(form),value=name=>String(input.get(name)||'').trim();
    if(form.id==='order-query'||form.id==='user-query'){this.query=value('query');this.offset=0;this.load();return;}
    if(form.id==='live-phone-form'||form.id==='live-password-form'||form.id==='live-login-form'){
      this.setBusy(true);const key=form.id==='live-phone-form'?'otp':form.id==='live-password-form'?'password':'code';
      const credential=key==='password'?String(input.get(key)||''):value(key);form.elements[key].value='';
      try {
        if(key==='otp')this.user=await this.api.loginWithPhone(value('phone'),credential);
        else if(key==='password')this.user=await this.api.loginWithPassword(value('username'),credential);
        else this.user=await this.api.login(credential);
        await this.load();
      }catch(error){const node=form.querySelector('[data-phone-feedback]')||this.$('#login-message');if(node){node.textContent=error.message;node.dataset.state='error';node.classList.remove('hidden');}}
      finally {this.setBusy(false);}return;
    }
    if(form.id==='live-review-form'){
      const decision=event.submitter?.value;
      if(!['approved','rejected'].includes(decision))return;
      const verified=form.elements.verified.checked,reason=value('reason');
      if(decision==='approved'&&!verified){form.querySelector('.live-form-error').textContent='请先核对本校在读身份并勾选确认';return;}
      if(decision==='rejected'&&!reason){form.querySelector('.live-form-error').textContent='请填写驳回原因';return;}
      return this.mutate('/api/admin/courier-applications/'+encodeURIComponent(form.dataset.id)+'/review',{decision,expected_version:Number(form.dataset.version),campus_student_verified:verified,reason},{form,success:decision==='approved'?'认证申请已通过':'申请已驳回并记录原因'});
    }
    if(form.id==='live-account-form')return this.mutate('/api/admin/users/'+encodeURIComponent(form.dataset.id)+'/state',{disabled:form.dataset.disabled==='true',reason:value('reason')},{method:'PUT',form,success:'账号状态已保存'});
    if(form.id==='live-reason-form')return this.mutate(form.dataset.kind==='cancel'?'/api/orders/'+encodeURIComponent(form.dataset.id)+'/cancel':'/api/admin/couriers/'+encodeURIComponent(form.dataset.id)+'/offline',{reason:value('reason')},{form,success:form.dataset.kind==='cancel'?'订单已取消，请查看退款记录':'代取人已下线'});
    if(form.id==='live-settings-form'){
      const body={};for(const name of ['expected_version','capacity','walking_speed_mps','base_price','included_distance_m','step_distance_m','step_price'])body[name]=Number(value(name));
      return this.mutate('/api/admin/settings',body,{method:'PUT',form,success:'规则已保存，既有订单报价不变'});
    }
  }
}
export function startLiveApp(options = {}) {const app=new LiveApp(options);app.ready=app.start();return app;}
