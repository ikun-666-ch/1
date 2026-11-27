import {closeOrderDialogs,openOrderChat,openOrderContact} from './order-contact.js';
import {bindPhoneCode,phoneLoginForm} from './phone-login.js';
import {closeVerificationDialogs,verificationGate} from './student-verification.js';
import {openProfile} from './profile.js';
import {openWallet} from './wallet.js';
import {pageLinks} from './page-links.js';
import {ApiClient,ApiError,queryString} from './api.js';
import {PendingOrder,orderPayload} from './customer-intent.js';
import {escapeText as esc} from './campus-map.js';
import {mountLiveMap} from './live-map.js';
const labels={pending:'等待接单',accepted:'骑手已接单',picked:'已取件',delivering:'配送中',delivered:'待确认收货',completed:'已完成',cancelled:'已取消'};
const money=v=>v==null?'—':'¥'+Number(v).toFixed(2);
const distance=v=>Number(v)>=1000?(Number(v)/1000).toFixed(2)+' km':Math.round(Number(v)||0)+' m';
const time=v=>v==null?'暂无记录':new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(Number(v)*1000));
const button=(text,action,cls='')=>`<button type="button" class="c-btn ${cls}" data-c-action="${action}">${text}</button>`;
const empty=text=>`<div class="c-empty"><span aria-hidden="true">◇</span><p>${esc(text)}</p></div>`;
const field=(label,name,value='',attrs='')=>`<label class="c-field"><span>${label}</span><input name="${name}" value="${esc(value??'')}" ${attrs}></label>`;
export function customerOrderLabel(order,wallet=false){return order?.status==='pending'&&order.payment_status==='unpaid'?(wallet?'待付款':'待模拟付款'):labels[order?.status]||'订单状态';}
export function usablePois(pois,type){return (pois||[]).filter(p=>p.type===type&&(p.routing_enabled===true||p.routing_enabled===1)&&Number.isFinite(p.longitude)&&Number.isFinite(p.latitude));}
export class CustomerApp {
  constructor({win=window,client,intent,demo=null}={}){
    this.win=win;this.doc=win.document;this.links=pageLinks(this.doc);this.root=this.doc.querySelector('#customer-app');this.overlay=this.doc.querySelector('#customer-overlay');
    let storage;try{storage=win.sessionStorage;}catch{storage=null;}
    this.api=client||new ApiClient({fetcher:win.fetch.bind(win),storage,sessionKey:'qinghe-customer-session-v1',requiredRole:null});this.api.onExpired=()=>this.expire();bindPhoneCode(this.root,this.api);
    this.intent=intent||new PendingOrder({storage,crypto:win.crypto});this.demo=demo;
    this.user=null;this.page='home';this.filter='all';this.offset=0;this.pois=[];this.orders={items:[],total:0};this.summary={counts:{}};this.order=null;this.tracking=null;this.graph=null;
    this.draft=orderPayload({});this.quote=null;this.quoteSequence=0;this.quoteLoading=false;this.quoteError='';this.formError='';this.quotePair='';this.showMap=true;
    this.busy=false;this.loading=false;this.error='';this.sequence=0;this.lifecycle=0;this.modalSequence=0;this.bind();
  }
  $(selector){return this.doc.querySelector(selector);}
  toast(message){const node=this.$('#customer-toast');node.textContent=message;node.classList.add('show');this.win.clearTimeout(this.toastTimer);this.toastTimer=this.win.setTimeout(()=>node.classList.remove('show'),4000);}
  readonly(){if(!this.demo)return false;this.toast('这是只读手机示例，连接 Java 服务后才可提交业务');return true;}
  async start(){
    if(this.demo){Object.assign(this,{user:this.demo.user,pois:this.demo.pois,orders:this.demo.orders,summary:this.demo.summary,graph:this.demo.graph});this.health={status:'ok',data_mode:'example'};this.render();return this;}
    this.root.innerHTML=empty('正在连接校园代取服务…');
    try{this.health=await this.api.request('/health',{auth:false});if(this.health.scope!=='identity-and-orders-api')throw new ApiError(0,'当前地址没有用户业务服务');if(this.api.token){await this.load();this.schedule();}else this.login();}
    catch(error){this.health=null;this.login(error.status===404?'请在 Java 服务地址打开用户端，静态预览可查看示例。':error.message);}return this;
  }
  login(message=''){
    closeVerificationDialogs(this.doc);
    closeOrderDialogs(this.doc);
    this.map?.remove();this.map=null;this.closeModal();
    this.root.innerHTML=`<main class="c-login"><a class="c-brand" href="${this.links.customer}"><span aria-hidden="true">🐗</span>野猪代取</a><div class="c-login-art" aria-hidden="true"><span>↗</span><b>快递到站<br>好事顺路到家</b><i></i></div><p class="c-eyebrow">CAMPUS DELIVERY</p><h1>校园快递，顺路送达</h1><p class="c-muted">选择核准的快递站和送达入口，查看订单的每一步。</p><p id="c-login-error" class="c-alert ${message?'':'hidden'}" role="alert">${esc(message)}</p>${this.health?`<form id="c-password-form" class="c-form">${field('账号','username','','required maxlength="50" autocomplete="username" autocapitalize="none" spellcheck="false"')}${field('密码','password','','type="password" required maxlength="128" autocomplete="current-password"')}<button class="c-btn primary" type="submit">登录</button></form>`:''}${this.health?.phone_login_enabled?phoneLoginForm('c'):''}${this.health?.wallet_enabled?`<details><summary>注册账号 · 送 ¥10</summary><form id="c-register-form" class="c-form">${field('账号','username','','required pattern="[a-z0-9_.\\-]{3,50}" maxlength="50" autocomplete="username" autocapitalize="none"')}${field('密码','password','','type="password" required minlength="6" maxlength="128" autocomplete="new-password"')}<button type="submit" class="c-btn primary">注册并领取 ¥10</button></form></details>`:''}${this.health?.mock_login_enabled?`<form id="c-login-form" class="c-form">${field('开发登录 code','code','','type="password" required minlength="8" maxlength="200" autocomplete="off"')}<p class="c-muted">当前是开发模拟登录，正式微信授权尚未接入。</p><button class="c-btn primary" type="submit">登录 / 创建开发账号</button></form>`:''}<div class="c-login-links">${button('重新连接','retry')}<a href="?mode=demo">查看手机示例 →</a></div><p class="c-muted">会话仅存当前标签页。不会把静态示例写入业务数据库。</p><a class="c-role-link" href="${this.links.rider}">我是代取人，前往骑手端 →</a></main>`;
  }
  stop(){this.win.clearTimeout(this.pollTimer);this.abort?.abort();this.quoteAbort?.abort();this.quoteLoading=false;this.sequence++;this.quoteSequence++;this.modalSequence++;this.lifecycle++;}
  expire(message='会话已失效，请重新登录。上次下单请求将在本人登录后核对。'){this.stop();this.api.setToken('');this.user=null;this.order=null;this.orders={items:[],total:0};this.tracking=null;this.summary={counts:{}};this.draft=orderPayload({});this.quote=null;this.busy=false;this.login(message);}
  async load(){
    if(this.demo)return;this.root.setAttribute('aria-busy','true');this.abort?.abort();this.abort=new AbortController();const seq=++this.sequence;this.loading=true;this.error='';
    const get=path=>this.api.request(path,{signal:this.abort.signal});
    try{
      const user=await this.api.me();
      if(this.verificationNeeded(user)||this.phoneNeeded(user)){
        if(seq!==this.sequence)return;
        this.user=user;this.loading=false;this.root.removeAttribute('aria-busy');this.render();return;
      }
      let summary=this.summary,orders=this.orders,pois=this.pois,order=this.order,tracking=this.tracking,graph=this.graph;
      if(this.page==='home'){const values=await Promise.all([get('/api/customer/summary'),get('/api/customer/orders?limit=3&offset=0'),get('/api/pois')]);[summary,orders]=values;pois=values[2].items;}
      if(this.page==='orders')orders=await get('/api/customer/orders?'+queryString({filter:this.filter,limit:10,offset:this.offset}));
      if(this.page==='me')summary=await get('/api/customer/summary');
      if(this.page==='create')pois=(await get('/api/pois')).items;
      if(this.page==='detail'&&this.orderId){const values=await Promise.all([get('/api/customer/orders/'+encodeURIComponent(this.orderId)),get('/api/customer/orders/'+encodeURIComponent(this.orderId)+'/tracking')]);[order,tracking]=values;if(tracking.courier?.location&&!graph)graph=await get('/api/graph');}
      if(seq!==this.sequence)return;
      this.user=user;this.intent.read(user.id);this.summary=summary;this.orders=orders;this.pois=pois;this.order=order;this.tracking=tracking;this.graph=graph;this.updatedAt=Date.now()/1000;
      if(this.page==='detail'&&this.order){const pending=this.intent.read(user.id);if(pending?.orderId===this.order.id)this.intent.clear();}
    }catch(error){if(seq!==this.sequence)return;if(error.status===401||error.status===403){this.expire();return;}this.error=error.message;}
    if(seq===this.sequence){this.loading=false;this.root.setAttribute('aria-busy','false');if(this.user)this.render();else this.login(this.error);}
  }
  schedule(){this.win.clearTimeout(this.pollTimer);if(!this.user||this.demo||this.doc.visibilityState==='hidden'||this.page==='create')return;this.pollTimer=this.win.setTimeout(async()=>{if(!this.busy&&!this.overlay.firstChild)await this.load();this.schedule();},this.page==='detail'?10000:30000);}
  captureDraft(){const form=this.$('#c-create-form');if(form&&!this.busy&&!this.intent.read(this.user?.id)){const data=new this.win.FormData(form);this.draft=orderPayload(Object.fromEntries(data));}}
  async navigate(page){if(this.busy)return;this.captureDraft();this.closeModal();this.page=page;this.error='';this.quoteAbort?.abort();this.quoteSequence++;this.quoteLoading=false;if(page==='orders')this.offset=0;if(this.demo)this.render();else await this.load();this.schedule();this.win.scrollTo(0,0);}
  verificationNeeded(user){return this.health?.student_verification_required&&!user.roles?.includes('admin')&&!Boolean(user.student_number_set);}
  phoneNeeded(user){return this.health?.order_communication_required&&!user.phone_verified;}
  render(){
    if(!this.user)return;
    if(this.verificationNeeded(this.user)){
      this.root.textContent='请填写学号';
      verificationGate({doc:this.doc,rider:false,onProfile:()=>this.profileDialog(),onLogout:()=>this.logout()});
      return;
    }
    this.doc.querySelector('.verification-gate[open]')?.close();
    if(this.phoneNeeded(this.user)){
      this.root.innerHTML=`<main class="c-login"><h1>验证手机号</h1><p>请通过短信验证手机号，配送期间本单骑手可拨打该号码。</p>${button('去验证','profile','primary')}${button('退出登录','logout','quiet')}</main>`;
      return;
    }
    this.captureDraft();this.map?.remove();this.map=null;
    this.root.innerHTML=`<div class="c-shell"><header class="c-header"><a class="c-brand" href="${this.links.customer}"><span aria-hidden="true">🐗</span>野猪代取</a><span>${this.demo?'示例校园 · 手机预览':'西安欧亚学院'}</span></header>${this.demo?'<div class="c-demo">只读示例 · 虚构校园与订单 · 不创建订单或扣款</div>':this.health?.data_mode==='example'?'<div class="c-demo">已连接示例数据库 · 非真实校园配送</div>':''}${this.error?`<div class="c-alert" role="alert">${esc(this.error)}<small>暂显示上次记录，业务操作已暂停。</small>${button('重新读取','refresh')}</div>`:''}<main class="c-content">${this.page==='home'?this.home():this.page==='orders'?this.orderList():this.page==='create'?this.createForm():this.page==='detail'?this.detail():this.profile()}</main><nav class="c-bottom" aria-label="用户导航">${[['home','⌂','首页'],['orders','▣','订单'],['me','◎','我的']].map(([id,icon,label])=>`<button type="button" data-c-page="${id}" class="${(this.page===id||id==='home'&&this.page==='create'||id==='orders'&&this.page==='detail')?'active':''}"><span aria-hidden="true">${icon}</span>${label}</button>`).join('')}</nav></div>`;
    const map=this.$('[data-c-map]'),courier=this.tracking?.courier;
    if(map&&courier?.location){
      this.map=mountLiveMap(map,{amapKey:this.health?.amap_js_key,graph:this.graph,
        couriers:[{...courier.location,display_name:courier.display_name}],showRoads:false});
    }
    if(this.busy)this.lock();
  }
  heading(title,sub=''){return `<div class="c-heading"><p class="c-eyebrow">CAMPUS DELIVERY</p><h1>${title}</h1>${sub?`<p>${sub}</p>`:''}</div>`;}
  resumeCard(){const pending=this.demo?null:this.intent.read(this.user.id);return pending?`<section class="c-resume"><b>上次下单${pending.orderId?'已创建，待查看':'结果待核对'}</b><p>继续处理同一个请求，不会另建重复订单。</p>${!this.intent.persistent?'<p>浏览器未保存恢复信息，核对结果前请勿刷新页面。</p>':''}${button('继续处理','resume','outline')}</section>`:'';}
  home(){const counts=this.summary.counts||{},pickup=usablePois(this.pois,'pickup'),delivery=usablePois(this.pois,'delivery');
    return `${this.heading('你好，校园同学','把取快递的路，交给顺路的人。')}<section class="c-hero"><span class="c-hero-label">CAMPUS PICKUP</span><h2>快递到站<br>好事顺路到家</h2><p>本校认证代取人 · 根据步行路网规划</p><button class="c-btn primary" data-c-page="create">我要代取 <span aria-hidden="true">↗</span></button><div class="c-hero-box" aria-hidden="true">□<i>↗</i></div></section>${this.resumeCard()}<div class="c-quick-status">${[['unpaid','待付款'],['active','进行中'],['delivered','待收货']].map(([id,label])=>`<button data-c-filter="${id}"><b>${counts[id]||0}</b><span>${label}</span></button>`).join('')}</div><section class="c-service"><div><span class="c-round-icon">取</span><h3>选择快递站</h3><p>${pickup.length} 个已启用取件点</p></div><span class="c-service-arrow">→</span><div><span class="c-round-icon delivery">送</span><h3>选择送达入口</h3><p>${delivery.length} 个已启用送达点</p></div></section>${!pickup.length||!delivery.length?'<div class="c-notice">真实入口尚未核准或未启用，暂不能发布有效取送订单。这里不会用示例点代替真实站点。</div>':''}<div class="c-section-title"><h2>最近订单</h2><button class="c-text" data-c-page="orders">全部订单 →</button></div>${this.cards(this.orders.items)}<section class="c-tip"><b>安心代取，先取后送</b><p>取件前可取消；送达后请及时核对并确认。目前支付为模拟记账，不会真实扣款。</p></section>`;
  }
  cards(items){return items.length?items.map(o=>`<article class="c-card c-order"><div class="c-card-top"><span class="c-status ${esc(o.status)}">${customerOrderLabel(o,this.health?.wallet_enabled)}</span><span class="c-order-id">${esc(o.id.slice(0,10))}</span></div><div class="c-addresses"><div><i>取</i><b>${esc(o.pickup_name)}</b></div><div><i class="delivery">送</i><b>${esc(o.delivery_name)}</b></div></div><div class="c-order-foot"><span><b>${money(o.amount)}</b><small>${time(o.created_at)}</small></span><button class="c-btn small" data-c-order="${esc(o.id)}">${o.status==='pending'&&o.payment_status==='unpaid'?'继续付款':o.status==='delivered'?'查看并确认':'查看进度'}</button></div></article>`).join(''):empty('暂无订单，快递到站后可以发起代取');}
  orderList(){return `${this.heading('我的订单','每一段进度，都有据可查。')}${this.resumeCard()}<div class="c-tabs" role="group" aria-label="订单筛选">${[['all','全部'],['unpaid','待付款'],['active','进行中'],['delivered','待收货'],['completed','已完成'],['cancelled','已取消']].map(([id,name])=>`<button type="button" class="${this.filter===id?'active':''}" data-c-filter="${id}">${name}</button>`).join('')}</div>${this.cards(this.orders.items)}<div class="c-pager"><span>共 ${this.orders.total} 单</span><button class="c-btn small" data-c-action="previous" ${this.offset===0?'disabled':''}>上一页</button><button class="c-btn small" data-c-action="next" ${this.offset+10>=this.orders.total?'disabled':''}>下一页</button></div><p class="c-update">${this.demo?'只读示例':this.updatedAt?'最近读取 '+time(this.updatedAt):''} · ${button('刷新','refresh','small')}</p>`;}
  pair(){return JSON.stringify([this.draft.pickup_poi_id,this.draft.delivery_poi_id]);}
  validPair(){return usablePois(this.pois,'pickup').some(p=>p.id===this.draft.pickup_poi_id)&&usablePois(this.pois,'delivery').some(p=>p.id===this.draft.delivery_poi_id);}
  createForm(){
    const pickup=usablePois(this.pois,'pickup'),delivery=usablePois(this.pois,'delivery'),pending=this.demo?null:this.intent.read(this.user.id),draft=pending?.payload||this.draft;
    const options=(points,chosen)=>points.map(p=>`<option value="${esc(p.id)}" ${p.id===chosen?'selected':''}>${esc(p.name)}</option>`).join('');
    const quote=this.quotePair===this.pair()?this.quote:null;
    return `${this.heading('发起快递代取','先选取送入口，再核对费用与取件信息。')}${this.resumeCard()}${!pickup.length||!delivery.length?'<div class="c-notice">当前没有完整的已启用取送点，请等待管理员核准后再下单。</div>':''}<form id="c-create-form" class="c-form"><fieldset ${pending?'disabled':''}><section class="c-card"><h2>这次从哪里取，送到哪里？</h2><label class="c-field"><span>取件快递站</span><select name="pickup_poi_id" required><option value="">请选择已核准快递站</option>${options(pickup,draft.pickup_poi_id)}</select></label><div class="c-form-route" aria-hidden="true">↓</div><label class="c-field"><span>送达入口</span><select name="delivery_poi_id" required><option value="">请选择已核准送达入口</option>${options(delivery,draft.delivery_poi_id)}</select></label></section><section class="c-card"><h2>取件信息</h2>${field('取件码（选填）','pickup_code',draft.pickup_code,'maxlength="80" autocomplete="off" placeholder="按驿站要求填写取件码"')}<label class="c-field"><span>配送备注（选填）</span><textarea name="note" maxlength="500" rows="3" placeholder="例如楼栋入口、交付说明，请勿填写不必要的敏感信息">${esc(draft.note)}</textarea></label><p class="c-muted">请核对取件信息；本页面不收集手机号。</p></section></fieldset><section class="c-card c-quote"><div><h2>${this.demo?'示例预估费用':'预估费用'}</h2><b>${this.quoteLoading?'计算中…':quote?money(quote.amount):'—'}</b></div>${quote?`<p>步行计价距离 ${distance(quote.distance_m)} · 规则版本 ${quote.pricing_version}</p>${quote.pricing?`<small>基础价 ${money(quote.pricing.base_price)} 含 ${quote.pricing.included_distance_m} 米，超出每 ${quote.pricing.step_distance_m} 米加 ${money(quote.pricing.step_price)}，不足一阶按一阶计。</small>`:''}<p class="c-muted">${this.health?.wallet_enabled?'创建订单后再次核对实际金额，再确认钱包付款。':'创建订单后再次核对实际金额，再单独确认模拟付款。'}</p>`:`<p class="c-muted">${this.quoteError?esc(this.quoteError):'选择完整取送点后，由后台计算预估费用。'}</p>`}${this.validPair()?button('重新计算费用','quote','small'):''}</section><div class="c-form-error" role="alert">${esc(this.formError)}</div><div class="c-create-submit"><button class="c-btn primary" type="submit" ${pending||!quote||!this.validPair()||this.error||this.busy||this.quoteLoading?'disabled':''}>${this.busy?'正在提交…':'创建订单，下一步核对付款'}</button><p>${this.health?.wallet_enabled?'创建订单时不会扣款。':'当前为模拟支付，不会直接扣款。'}</p></div></form>`;
  }
  detail(){
    const o=this.order;if(!o)return empty('正在读取订单…');
    const current=['pending','accepted','picked','delivering','delivered','completed'].indexOf(o.status),milestones=[['pending','创建订单'],['accepted','骑手接单'],['picked','取到包裹'],['delivered','送达入口'],['completed','确认完成']];
    const courier=this.tracking?.courier,reviewed=o.reviewed??o.reviews?.some(r=>r.reviewer_id===this.user.id);
    const action=o.status==='pending'&&o.payment_status==='unpaid'?[(this.health?.wallet_enabled?'钱包支付 ':'模拟支付 ')+money(o.amount),'pay']:o.status==='delivered'?['我已收到，确认完成','confirm']:(o.can_review??(o.status==='completed'&&!reviewed))?['评价本次代取','review']:null;
    return `<div class="c-detail-back">${button('‹ 我的订单','back-orders','small')}<span>${esc(o.id.slice(0,12))}</span></div><section class="c-order-hero ${esc(o.status)}"><span class="c-eyebrow">ORDER PROGRESS</span><h1>${customerOrderLabel(o,this.health?.wallet_enabled)}</h1><p>${o.status==='pending'&&o.payment_status==='unpaid'?(this.health?.wallet_enabled?'请核对金额并使用钱包付款。':'创建订单不会扣款，请核对实际金额后单独模拟付款。'):{pending:'已付款，正在等待骑手接单。',accepted:'代取人已接单，正在前往取件。',picked:'包裹已取到，准备送往指定地点。',delivering:'配送进行中，请留意交付信息。',delivered:'请先检查包裹，再确认完成。',completed:'本单已完成，谢谢你的信任。',cancelled:o.payment_status==='refunded'?(o.payment_provider==='wallet'?'订单已取消，款项已退回钱包。':'订单已取消，模拟退款已记账。'):'订单已取消，未扣款。'}[o.status]}</p></section>${o.status!=='cancelled'?`<ol class="c-progress">${milestones.map(([status,label])=>`<li class="${['pending','accepted','picked','delivering','delivered','completed'].indexOf(status)<=current?'done':''}"><i></i><span>${label}</span></li>`).join('')}</ol>`:''}${this.priceNotice?.id===o.id&&o.status==='pending'&&o.payment_status==='unpaid'?`<div class="c-notice">报价已更新：之前预估 ${money(this.priceNotice.before)}，本单实际 ${money(o.amount)}。请核对后再确认付款。</div>`:''}<section class="c-card"><div class="c-card-top"><h2>取送信息</h2><span class="c-status ${esc(o.status)}">${customerOrderLabel(o,this.health?.wallet_enabled)}</span></div><div class="c-addresses"><div><i>取</i><b>${esc(o.pickup_name)}</b></div><div><i class="delivery">送</i><b>${esc(o.delivery_name)}</b></div></div><dl class="c-detail-list"><dt>取件码</dt><dd>${esc(o.pickup_code||'未填写')}</dd><dt>备注</dt><dd>${esc(o.note||'无')}</dd><dt>订单金额</dt><dd><strong>${money(o.amount)}</strong> · ${{unpaid:'未付款',paid:o.payment_provider==='wallet'?'钱包已付款':'已模拟付款',refunded:o.payment_provider==='wallet'?'已退回钱包':'已模拟退款'}[o.payment_status]}</dd><dt>计价距离</dt><dd>${distance(o.distance_m)} · 规则 v${o.pricing_version}</dd><dt>创建时间</dt><dd>${time(o.created_at)}</dd></dl>${['pending','accepted'].includes(o.status)?button('取消本单','cancel','quiet'):''}</section><section class="c-card c-courier"><span class="c-courier-avatar">${courier?'骑':'⌁'}</span><div><h2>${courier?esc(courier.display_name):o.status==='cancelled'?'本单已取消':'等待骑手接单'}</h2><p>${courier?(courier.campus_student_verified?'已通过本校学生人工核验':'未展示认证信息'):'已付款的订单会开放给在线骑手接单。'}</p><small>${courier?.location_status==='available'?'最近位置 '+time(courier.location_at):courier?.location_status==='not_shared_after_delivery'?'本单送达后停止展示骑手位置':courier?'骑手位置暂未更新':''}</small></div></section>${this.health?.order_communication_required? `<div class="c-contact-note">${courier?button('联系骑手','order-chat','small'):''}${['delivered','completed'].includes(o.status)?button('查看送达照片','delivery-photo','small'):''}</div>`:''}${courier?.location?`<section class="c-card"><div class="c-card-top"><h2>骑手位置</h2>${button(this.showMap?'收起':'展开','toggle-map','small')}</div><p class="c-muted">最近上报 ${time(courier.location_at)}</p>${this.showMap?'<div class="c-map" data-c-map></div>':''}</section>`:''}<section class="c-card"><h2>订单记录</h2><ol class="c-events">${(o.events||[]).map(e=>`<li><span><b>${esc({created:'创建订单',mock_paid:'模拟付款成功',wallet_paid:'钱包付款成功',cancelled:'取消订单',confirmed:'用户确认完成',start_delivery:'开始配送',dispatch:'配送进度更新'}[e.kind]||'订单更新')}</b><small>${esc(labels[e.to_status]||e.to_status)}${e.reason?' · '+esc(e.reason):''}</small></span><time>${time(e.occurred_at)}</time></li>`).join('')}</ol></section>${reviewed&&!o.reviews?.length?`<section class="c-card"><h2>订单评价</h2><p>评价已提交，等骑手提交后即可查看双方评价。</p></section>`:''}${o.reviews?.length?`<section class="c-card"><h2>双方评价</h2>${o.reviews.map(r=>`<p class="c-review"><b>${r.reviewer_id===this.user.id?'我的评价':'代取人评价'} · ${Number(r.score)} / 5</b><span>${esc(r.comment||'无文字评价')}</span></p>`).join('')}</section>`:''}<p class="c-update">${this.demo?'只读示例':this.updatedAt?'最近读取 '+time(this.updatedAt):''} · ${button('刷新进度','refresh','small')}</p>${action?`<div class="c-action-dock"><span>${o.payment_status==='unpaid'?'仅模拟记账，不会实际扣款':'请以实际包裹交付情况为准'}</span><button class="c-btn primary" data-c-action="${action[1]}" ${this.busy||this.error?'disabled':''}>${action[0]}</button></div>`:''}`;
  }
  profile(){const counts=this.summary.counts||{};return `${this.heading('我的校园代取')}${this.demo?'':button('个人中心','profile','small')}${this.health?.wallet_enabled?button('我的钱包','wallet','primary'):''}<section class="c-card c-profile"><span class="c-avatar">${esc(this.user.display_name?.slice(0,1)||'同')}</span><h2>${esc(this.user.display_name)}</h2><p>${this.demo?'示例校园 · 虚构用户':'西安欧亚学院 · 用户工作台'}</p></section><div class="c-profile-counts">${[['total','累计订单'],['completed','已完成'],['delivered','待确认']].map(([id,name])=>`<div><b>${counts[id]||0}</b><span>${name}</span></div>`).join('')}</div>${this.resumeCard()}<section class="c-card"><h2>使用小提示</h2><ul class="c-rules"><li>只选择管理员核准并启用的取件点、送达入口。</li><li>创建后单独核对并付款，付款后才进入派单队列。</li><li>已取件前可取消；已取件后不能取消或改派。</li><li>收到包裹后确认完成，再对代取人评价一次。</li><li>配送期间，负责本单的骑手可拨打你已验证的手机号。</li></ul></section><a class="c-role-card" href="${this.links.rider}"><span>想成为校园代取人？<small>前往手机骑手端申请本校学生认证</small></span><b>↗</b></a>${button('退出当前账号','logout','quiet')}`;}
  async requestQuote(){
    if(this.busy)return;this.captureDraft();this.formError='';this.quoteAbort?.abort();const seq=++this.quoteSequence,pair=this.pair(),life=this.lifecycle;this.quote=null;this.quoteError='';this.quotePair=pair;
    if(!this.validPair()){this.quoteLoading=false;this.render();return;}
    if(this.demo){this.quote=this.draft.pickup_poi_id==='P1'&&this.draft.delivery_poi_id==='D1'?this.demo.quote:null;this.quoteError=this.quote?'':'只读预览未计算此组合费用';this.render();return;}
    this.quoteAbort=new AbortController();this.quoteLoading=true;this.render();
    try{const quote=await this.api.request('/api/customer/orders/quote',{method:'POST',body:{pickup_poi_id:this.draft.pickup_poi_id,delivery_poi_id:this.draft.delivery_poi_id},signal:this.quoteAbort.signal});if(seq!==this.quoteSequence||life!==this.lifecycle||pair!==this.pair()||this.page!=='create')return;this.quote=quote;}
    catch(error){if(seq===this.quoteSequence&&life===this.lifecycle)this.quoteError=error.message;}
    finally{if(seq===this.quoteSequence&&life===this.lifecycle){this.quoteLoading=false;if(this.user)this.render();}}
  }
  async openOrder(id){
    if(this.busy)return;this.closeModal();this.page='detail';this.orderId=id;this.showMap=true;this.order=null;this.tracking=null;
    if(this.demo){this.order=this.demo.details[id]||this.demo.details[this.demo.orders.items[0].id];this.tracking=this.order.status==='delivering'?this.demo.tracking:null;this.render();return;}
    await this.load();this.schedule();this.win.scrollTo(0,0);
  }
  modal(title,body){this.modalSequence++;if(!this.overlay.firstChild)this.returnFocus=this.doc.activeElement;this.overlay.innerHTML=`<div class="c-backdrop"><section class="c-dialog" role="dialog" aria-modal="true" aria-labelledby="c-dialog-title" tabindex="-1"><header><h2 id="c-dialog-title">${esc(title)}</h2><button type="button" class="c-close" data-c-action="close" aria-label="关闭弹窗">×</button></header><div class="c-dialog-body">${body}</div></section></div>`;this.$('.c-dialog').focus();}
  closeModal(){this.modalSequence++;this.action=null;this.overlay.innerHTML='';if(this.returnFocus?.isConnected)this.returnFocus.focus();}
  lock(){for(const el of this.doc.querySelectorAll('#customer-app button,#customer-app input,#customer-app select,#customer-app textarea,#customer-overlay button,#customer-overlay input,#customer-overlay select,#customer-overlay textarea')){if(el.dataset.cWasDisabled===undefined)el.dataset.cWasDisabled=String(el.disabled);el.disabled=true;}}
  unlock(){for(const el of this.doc.querySelectorAll('[data-c-was-disabled]')){el.disabled=el.dataset.cWasDisabled==='true';delete el.dataset.cWasDisabled;}}
  async recoveredOrder(order,record){
    this.intent.resolve(this.user.id,order.id);if(record.quotedAmount!=null&&Number(record.quotedAmount)!==Number(order.amount))this.priceNotice={id:order.id,before:record.quotedAmount};
    this.draft=orderPayload({});this.quote=null;this.quotePair='';this.closeModal();this.page='detail';this.orderId=order.id;this.order=order;this.showMap=true;await this.load();this.schedule();
  }
  async submitIntent(record){
    if(this.busy||this.readonly())return;const life=this.lifecycle;this.busy=true;this.formError='';this.lock();
    try{const order=await this.api.request('/api/customer/orders',{method:'POST',body:record.payload,idempotencyKey:record.key});if(life!==this.lifecycle||!this.user)return;await this.recoveredOrder(order,record);this.toast(this.health?.wallet_enabled?'订单已创建，请核对金额后使用钱包付款':'订单已创建，请核对实际金额再模拟付款');}
    catch(error){if(life!==this.lifecycle||!this.user)return;
      if(error.status===0||error.status>=500||error.status===409){
        try{const order=await this.api.request('/api/customer/order-requests/'+encodeURIComponent(record.key));if(life===this.lifecycle&&this.user){await this.recoveredOrder(order,record);this.toast('已从后台核对创建结果，未重复下单');return;}}catch{}
        if(life!==this.lifecycle||!this.user)return;this.formError='提交结果尚未确认，继续处理会使用原请求编号，不会另建重复订单。';this.toast(this.formError);
      }else{this.formError=error.message;if(error.status===422){this.intent.clear();this.quote=null;this.quotePair='';}}
    }finally{if(life===this.lifecycle){this.busy=false;this.unlock();if(this.user)this.render();this.schedule();}}
  }
  async resume(){
    if(this.busy||this.readonly())return;const record=this.intent.read(this.user.id);if(!record)return;
    if(record.orderId){await this.openOrder(record.orderId);return;}
    this.busy=true;this.lock();const life=this.lifecycle;
    try{const order=await this.api.request('/api/customer/order-requests/'+encodeURIComponent(record.key));if(life===this.lifecycle&&this.user)await this.recoveredOrder(order,record);}
    catch(error){if(life!==this.lifecycle||!this.user)return;if(error.status===404)this.modal('继续核对本次下单',`<p>尚未查到已提交订单。继续时将使用原请求编号和原取送信息，不会另建重复订单；金额仍由后台计算，付款需另行确认。</p><p class="c-muted">取件点 ${esc(record.payload.pickup_poi_id)} → 送达点 ${esc(record.payload.delivery_poi_id)}</p>${button('使用原请求继续提交','retry-create','primary')}`);else this.toast(error.message);}
    finally{if(life===this.lifecycle){this.busy=false;this.unlock();if(this.user)this.render();}}
  }
  payment(){
    if(this.readonly()||!this.order||this.error)return;
    const useWallet=this.health?.wallet_enabled;
    const title=useWallet?'确认钱包付款':'确认模拟付款';
    this.modal(title,`<div class="c-pay-amount">${money(this.order.amount)}</div><p>本单：${esc(this.order.pickup_name)} → ${esc(this.order.delivery_name)}</p>
      <p>${useWallet?'付款后订单进入派单流程。余额不足可先充值。':'模拟记账，不会真实扣款。'}</p>
      ${useWallet?button('查看钱包','wallet','small'):''}${button(title,'confirm-pay','primary')}`);
    this.action={kind:useWallet?'pay':'mock-pay',id:this.order.id};
  }
  confirmReceipt(){if(this.readonly()||!this.order||this.error)return;this.modal('确认已经收到包裹',`<p>请核对包裹与交付情况。确认后本单将完成，并开放互评。</p>${button('包裹无误，确认完成','confirm-receipt','primary')}`);this.action={kind:'confirm',id:this.order.id};}
  cancel(){if(this.readonly()||!this.order||this.error)return;const o=this.order;this.modal('取消本次代取',`<p>${o.payment_status==='paid'?(o.payment_provider==='wallet'?'取消后款项会退回原钱包余额。':'取消后将生成一次模拟退款记录，不涉及真实资金。'):'本单尚未付款，取消不会产生退款流水。'}只有取件前可以取消，后台会再次检查当前状态。</p><form class="c-form" id="c-cancel-form" data-id="${esc(o.id)}"><label class="c-field"><span>取消原因（选填）</span><textarea name="reason" maxlength="500" rows="3" placeholder="例如取件信息填写有误"></textarea></label><div class="c-form-error" role="alert"></div><button class="c-btn danger" type="submit">确认取消订单</button></form>`);}
  review(){if(this.readonly()||!this.order||this.error)return;this.modal('评价这次代取',`<form class="c-form" id="c-review-form" data-id="${esc(this.order.id)}"><p>双方都提交后，才会显示评分和留言。</p><fieldset class="c-rating"><legend>本次服务体验</legend>${[1,2,3,4,5].map(n=>`<label><input type="radio" name="score" value="${n}" ${n===5?'checked':''}><span>${n} ★</span></label>`).join('')}</fieldset><label class="c-field"><span>评价内容（选填）</span><textarea name="comment" maxlength="500" rows="3" placeholder="写下真实配送体验"></textarea></label><div class="c-form-error" role="alert"></div><button class="c-btn primary" type="submit">提交评价</button></form>`);}
  async mutate(id,kind,body,form){
    if(this.busy||this.readonly()||this.error)return;const life=this.lifecycle;this.busy=true;this.lock();const node=form?.querySelector('.c-form-error');if(node)node.textContent='';
    const done=()=>['pay','mock-pay'].includes(kind)?this.order?.payment_status==='paid':kind==='cancel'?this.order?.status==='cancelled':kind==='confirm'?this.order?.status==='completed':this.order?.reviews?.some(r=>r.reviewer_id===this.user?.id);
    try{await this.api.request('/api/customer/orders/'+encodeURIComponent(id)+'/'+kind,{method:'POST',body});if(life!==this.lifecycle||!this.user)return;this.closeModal();await this.load();this.toast({ pay:'钱包付款成功，订单进入派单流程','mock-pay':'模拟付款已记账，订单进入派单流程',cancel:'订单已取消，请查看退款记录',confirm:'订单已确认完成',reviews:'评价已保存'}[kind]);}
    catch(error){if(life!==this.lifecycle||!this.user)return;if(error.status===0||error.status>=500||error.status===409){await this.load();if(life!==this.lifecycle||!this.user)return;if(!this.error&&done()){this.closeModal();this.toast('已从后台核对操作结果');return;}this.closeModal();this.toast(error.message+'；请核对最新订单状态后再操作。');}else if(node?.isConnected)node.textContent=error.message;else this.toast(error.message);}
    finally{if(life===this.lifecycle){this.busy=false;this.unlock();if(this.user)this.render();this.schedule();}}
  }
  profileDialog(){
    openProfile({api:this.api,doc:this.doc,purpose:'student',
      onNameChanged:name=>{if(this.user){this.user.display_name=name;this.render();}},
      onPasswordChanged:()=>this.expire('密码已更新，请用新密码登录。'),
      onStudentSaved:()=>this.load(),
      onPhoneSaved:()=>this.load(),
      onClose:()=>{if(this.api.token&&this.user&&this.verificationNeeded(this.user))this.render();},
    });
  }
  requestLogout(){if(this.readonly())return;this.modal('退出当前账号',`<p>本标签页的用户会话与下单恢复信息将清除，服务器已有订单不会取消。${this.intent.read(this.user.id)?'上次下单仍待核对，建议先查看订单列表再退出。':''}</p>${button('确认退出','confirm-logout','primary')}`);}
  async logout(){if(this.busy)return;this.busy=true;this.lock();this.stop();const revoked=await this.api.logout();this.intent.clear();this.user=null;this.order=null;this.orders={items:[],total:0};this.summary={counts:{}};this.tracking=null;this.draft=orderPayload({});this.quote=null;this.busy=false;this.login(revoked?'已退出当前账号':'已清除本机信息；未确认服务端注销，请留意会话到期时间');}
  bind(){
    this.doc.addEventListener('click',event=>{
      const el=event.target.closest('button,a');if(!el||!el.isConnected||this.busy)return;
      if(el.dataset.cPage){event.preventDefault();this.navigate(el.dataset.cPage);return;}
      if(el.dataset.cOrder){this.openOrder(el.dataset.cOrder);return;}
      if(el.dataset.cFilter){this.filter=el.dataset.cFilter;this.page='orders';this.offset=0;if(this.demo){this.orders={items:this.demo.orders.items.filter(o=>this.filter==='all'||this.filter==='unpaid'&&o.status==='pending'&&o.payment_status==='unpaid'||this.filter==='active'&&['accepted','picked','delivering'].includes(o.status)||o.status===this.filter),total:0};this.orders.total=this.orders.items.length;this.render();}else this.load();this.schedule();return;}
      switch(el.dataset.cAction){
        case 'retry':this.start();break;
        case 'close':this.closeModal();break;
        case 'refresh':this.closeModal();if(this.demo)this.toast('当前为只读示例');else this.load();break;
        case 'quote':this.requestQuote();break;
        case 'previous':this.offset=Math.max(0,this.offset-10);this.load();break;
        case 'next':this.offset+=10;this.load();break;
        case 'back-orders':this.navigate('orders');break;
        case 'toggle-map':this.showMap=!this.showMap;this.render();break;
        case 'resume':this.resume();break;
        case 'retry-create':{const record=this.intent.read(this.user.id);if(record)this.submitIntent(record);break;}
        case 'profile':if(this.user&&!this.demo)this.profileDialog();break;
        case 'order-chat':if(this.order)openOrderChat({doc:this.doc,api:this.api,id:this.order.id});break;
        case 'delivery-photo':if(this.order)openOrderContact({doc:this.doc,api:this.api,id:this.order.id,type:'delivery-photo'});break;
        case 'wallet':if(this.user&&this.health?.wallet_enabled)openWallet({api:this.api,doc:this.doc});break;
        case 'pay':this.payment();break;
        case 'confirm-pay':if(['pay','mock-pay'].includes(this.action?.kind))this.mutate(this.action.id,this.action.kind);break;
        case 'cancel':this.cancel();break;
        case 'confirm':this.confirmReceipt();break;
        case 'confirm-receipt':if(this.action?.kind==='confirm')this.mutate(this.action.id,'confirm');break;
        case 'review':this.review();break;
        case 'logout':this.requestLogout();break;
        case 'confirm-logout':this.logout();break;
      }
    });
    this.doc.addEventListener('input',event=>{if(event.target.closest('#c-create-form')&&!this.busy)this.captureDraft();});
    this.doc.addEventListener('change',event=>{if(['pickup_poi_id','delivery_poi_id'].includes(event.target.name)&&event.target.closest('#c-create-form'))this.requestQuote();});
    this.doc.addEventListener('submit',event=>this.submit(event));
    this.overlay.addEventListener('click',event=>{if(event.target.classList.contains('c-backdrop')&&!this.busy)this.closeModal();});
    this.doc.addEventListener('visibilitychange',()=>{if(this.doc.visibilityState==='hidden'){this.win.clearTimeout(this.pollTimer);return;}if(this.user&&!this.demo&&!this.busy&&!this.overlay.firstChild&&this.page!=='create')this.load();this.schedule();});
    this.win.addEventListener('pagehide',()=>this.stop());
    this.win.addEventListener('pageshow',event=>{if(event.persisted&&this.user&&!this.demo){this.busy=false;this.loading=false;this.unlock();this.closeModal();this.load();this.schedule();}});
    this.doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&!this.busy)this.closeModal();const modal=this.$('.c-dialog');if(event.key!=='Tab'||!modal)return;const items=[...modal.querySelectorAll('button,input,textarea,select,a')].filter(n=>!n.disabled&&n.type!=='hidden'),first=items[0],last=items.at(-1);if(!first){event.preventDefault();return;}if(event.shiftKey&&(this.doc.activeElement===first||this.doc.activeElement===modal)){event.preventDefault();last.focus();}else if(!event.shiftKey&&(this.doc.activeElement===last||this.doc.activeElement===modal)){event.preventDefault();first.focus();}});
  }
  async submit(event){
    const form=event.target;if(!form.id?.startsWith('c-'))return;event.preventDefault();if(this.busy||this.readonly()||!form.reportValidity())return;const input=new this.win.FormData(form),value=name=>String(input.get(name)||'').trim();
    if(form.id==='c-phone-form'||form.id==='c-register-form'||form.id==='c-password-form'||form.id==='c-login-form'){
      const name=form.id==='c-phone-form'?'otp':['c-register-form','c-password-form'].includes(form.id)?'password':'code';
      const credential=name==='password'?String(input.get(name)||''):value(name);form.elements[name].value='';this.busy=true;this.lock();
      try{if(form.id==='c-register-form')this.user=await this.api.register(value('username'),credential);
        else if(name==='otp')this.user=await this.api.loginWithPhone(value('phone'),credential);
        else if(name==='password')this.user=await this.api.loginWithPassword(value('username'),credential);
        else this.user=await this.api.login(credential);await this.load();this.schedule();}
      catch(error){const node=form.querySelector('[data-phone-feedback]')||this.$('#c-login-error');if(node){node.textContent=error.message;node.dataset.state='error';node.classList.remove('hidden');}}
      finally{this.busy=false;this.unlock();if(this.user)this.render();}return;
    }
    if(form.id==='c-create-form'){
      this.captureDraft();if(!this.quote||this.quotePair!==this.pair()||!this.validPair()){this.formError='请先获取当前取送组合的预估费用';this.render();return;}
      try{const record=this.intent.begin(this.user.id,this.draft,this.quote);await this.submitIntent(record);}catch(error){this.formError=error.message;this.render();}return;
    }
    if(form.id==='c-cancel-form')return this.mutate(form.dataset.id,'cancel',{reason:value('reason')},form);
    if(form.id==='c-review-form')return this.mutate(form.dataset.id,'reviews',{score:Number(value('score')),comment:value('comment')},form);
  }
}
export function startCustomerApp(options={}){const app=new CustomerApp(options);app.ready=app.start();return app;}
