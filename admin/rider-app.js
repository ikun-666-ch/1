import {ApiClient,ApiError,queryString} from './api.js';
import {RiderLocation} from './rider-location.js';
import {mountLiveMap,routeSvg} from './live-map.js';
import {escapeText as esc} from './campus-map.js';
const labels={pending:'待分配',cancelled:'已取消',accepted:'待取件',picked:'已取件',delivering:'配送中',delivered:'待用户确认',completed:'已完成'};
const truth=v=>v===true||v===1;
const meters=v=>Number(v)>=1000?(Number(v)/1000).toFixed(2)+' km':Math.round(Number(v)||0)+' m';
const clock=v=>v==null?'尚未上报':new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(Number(v)*1000));
const amount=v=>'¥'+Number(v||0).toFixed(2);
const button=(text,action,cls='')=>`<button type="button" class="r-btn ${cls}" data-r-action="${action}">${text}</button>`;
const field=(label,name,value='',attrs='')=>`<label class="r-field"><span>${label}</span><input name="${name}" value="${esc(value??'')}" ${attrs}></label>`;
const blank=text=>`<div class="r-empty"><span aria-hidden="true">◇</span><p>${esc(text)}</p></div>`;
export function nextRiderAction(snapshot){
  const stop=snapshot?.route?.stops?.[0];if(!stop)return null;
  const task=snapshot.tasks.find(t=>t.id===stop.order_id);if(!task)return null;
  if(stop.kind==='pickup'&&task.status==='accepted')return {id:task.id,type:'pickup',label:'我已到站，确认取件',name:task.pickup_name};
  if(stop.kind==='delivery'&&task.status==='picked')return {id:task.id,type:'start-delivery',label:'开始配送，前往送达点',name:task.delivery_name};
  if(stop.kind==='delivery'&&task.status==='delivering')return {id:task.id,type:'deliver',label:'我已送到，确认送达',name:task.delivery_name};
  return null;
}
export class RiderApp {
  constructor({win=window,client,demo=null,location}={}){
    this.win=win;this.doc=win.document;this.root=this.doc.querySelector('#rider-app');this.overlay=this.doc.querySelector('#rider-overlay');
    this.api=client||new ApiClient({fetcher:win.fetch.bind(win),storage:win.sessionStorage,sessionKey:'qinghe-rider-session-v1',requiredRole:null});this.api.onExpired=()=>this.expire();
    this.demo=demo;this.user=null;this.snapshot=null;this.history={items:[],total:0};this.application=null;this.graph=null;
    this.page='tasks';this.filter='active';this.offset=0;this.sequence=0;this.modalSequence=0;this.lifecycle=0;this.busy=false;this.error='';this.loading=false;this.gpsError='';this.trackingWanted=false;
    this.geo=location||new RiderLocation({win,api:this.api,onError:message=>{this.gpsError=message;if(this.user&&!this.busy&&!this.overlay.firstChild)this.render();},canUpload:()=>!this.busy&&!this.overlay.firstChild&&!!this.user&&truth(this.snapshot?.profile.online)});
    this.bind();
  }
  $(selector){return this.doc.querySelector(selector);}
  toast(text){const node=this.$('#rider-toast');node.textContent=text;node.classList.add('show');this.win.clearTimeout(this.toastTimer);this.toastTimer=this.win.setTimeout(()=>node.classList.remove('show'),4000);}
  async start(){
    if(this.demo){this.health={status:'ok',data_mode:'example'};this.user=this.demo.user;this.snapshot=this.demo.snapshot;this.graph=this.demo.graph;this.render();return this;}
    this.root.innerHTML=blank('正在连接骑手工作台…');
    try{
      this.health=await this.api.request('/health',{auth:false});if(this.health.scope!=='identity-and-orders-api')throw new ApiError(0,'当前地址没有骑手业务服务');
      if(this.api.token){await this.load();this.schedule();}else this.login();
    }catch(error){this.health=null;this.login(error.status===404?'请在 Java 服务地址打开骑手端，静态预览可查看示例。':error.message);}
    return this;
  }
  login(message=''){
    this.map?.remove();this.map=null;this.closeModal();
    this.root.innerHTML=`<main class="r-login"><a class="r-brand" href="./"><span>青</span>青禾速递 <small>骑手端</small></a><div class="r-login-art" aria-hidden="true"><span>↗</span><i></i><b>每一程<br>都刚刚好</b></div><p class="r-eyebrow">CAMPUS RUNNER</p><h1>开启你的校园配送</h1><p class="r-muted">本校学生认证通过后，即可上线接受自动派单。</p><p id="r-login-error" class="r-alert ${message?'':'hidden'}" role="alert">${esc(message)}</p>${this.health?.mock_login_enabled?`<form id="r-login-form" class="r-form">${field('开发登录 code','code','','type="password" required minlength="8" maxlength="200" autocomplete="off"')}<p class="r-muted">当前为开发模拟登录，正式微信登录尚未接入。</p><button class="r-btn primary" type="submit">登录 / 创建开发账号</button></form>`:''}${this.health?`<details ${this.health.mock_login_enabled?'':'open'}><summary>使用已有用户会话</summary><form class="r-form" id="r-token-form">${field('访问令牌','token','','type="password" required autocomplete="off"')}<button class="r-btn primary" type="submit">验证并进入</button></form></details>`:'<p class="r-muted">暂未连接后台，未加载任何个人任务。</p>'}<a class="r-customer-link" href="./customer.html">我是下单用户 →</a><div class="r-login-links">${button('重新连接','retry')}<a href="?mode=demo">查看手机示例 →</a></div><p class="r-muted">定位需 HTTPS 与手机授权；网页后台不保证持续定位。</p></main>`;
  }
  async load(){
    if(this.demo)return;
    this.abort?.abort();this.abort=new AbortController();const seq=++this.sequence;this.loading=true;this.error='';
    const get=path=>this.api.request(path,{signal:this.abort.signal});
    try{
      const user=await this.api.me();let snapshot=null,application=null,history=this.history,graph=this.graph;
      if(user.campus_student_verified){
        snapshot=await get('/api/couriers/me/dashboard');
        const requests=[];
        if(this.page==='route'&&!graph)requests.push(get('/api/graph').then(value=>{graph=value;}));
        if(this.page==='tasks'&&this.filter!=='active')requests.push(get('/api/couriers/me/history?'+queryString({status:this.filter,limit:10,offset:this.offset})).then(value=>{history=value;}));
        await Promise.all(requests);
      }else{try{application=await get('/api/courier-applications/me');}catch(error){if(error.status!==404)throw error;}}
      if(seq!==this.sequence)return;
      const before=new Set(this.snapshot?.tasks.map(t=>t.id)||[]);
      if(this.snapshot&&snapshot?.tasks.some(t=>!before.has(t.id)))this.toast('收到新任务，请查看最新路线');
      this.user=user;this.snapshot=snapshot;this.application=application;this.history=history;this.graph=graph;this.updatedAt=Date.now()/1000;
      if(!truth(snapshot?.profile.online)){this.geo.stop();this.trackingWanted=false;}
    }catch(error){if(seq!==this.sequence)return;if(error.status===401||error.status===403){this.expire();return;}this.error=error.message;}
    if(seq===this.sequence){this.loading=false;if(this.user)this.render();else this.login(this.error);}
  }
  schedule(){
    this.win.clearTimeout(this.pollTimer);if(!this.user||this.demo||this.doc.visibilityState==='hidden')return;
    this.pollTimer=this.win.setTimeout(async()=>{if(!this.busy&&!this.overlay.firstChild)await this.load();this.schedule();},truth(this.snapshot?.profile.online)?15000:30000);
  }
  stop(){this.lifecycle++;this.win.clearTimeout(this.pollTimer);this.geo.stop();this.abort?.abort();this.sequence++;this.modalSequence++;}
  expire(){this.stop();this.api.setToken('');this.user=null;this.snapshot=null;this.history={items:[],total:0};this.application=null;this.draft=null;this.trackingWanted=false;this.busy=false;this.login('会话已失效或账号不可用，请重新登录');}
  captureDraft(){const form=this.$('#r-cert-form');if(form&&!this.busy)this.draft=Object.fromEntries(new this.win.FormData(form));}
  render(){
    if(!this.user)return;this.captureDraft();this.map?.remove();this.map=null;
    const online=truth(this.snapshot?.profile.online),verified=!!this.user.campus_student_verified;
    this.root.innerHTML=`<div class="r-shell"><header class="r-header"><a class="r-brand" href="./rider.html"><span>青</span>青禾骑手</a><span class="r-campus">${this.demo?'示例校园 · 手机预览':'西安欧亚学院'}</span></header>${this.demo?'<div class="r-demo">只读示例 · 虚构校园与任务 · 不连接业务、不上报定位</div>':this.health?.data_mode==='example'?'<div class="r-demo">已连接示例数据库 · 非真实校园配送</div>':''}<div class="r-subhead"><div><small>${this.page==='tasks'?'任务工作台':this.page==='route'?'规划路线':'骑手档案'}</small><h1>${this.page==='tasks'?'每一单，都心中有数':this.page==='route'?'沿着路线，顺路送达':'你好，'+esc(this.user.display_name)}</h1></div><span class="r-online ${online?'on':''}"><i></i>${verified?(online?'在线接单':'当前离线'):'待认证'}</span></div>${this.error?`<div class="r-alert" role="alert">${esc(this.error)}<br><small>显示上次记录，业务操作已暂停。</small>${button('重新刷新','refresh')}</div>`:''}${this.gpsError?`<div class="r-gps-warning" role="status">${esc(this.gpsError)}</div>`:''}<main class="r-content ${this.page==='route'?'route-page':''}">${!verified?this.certification():this.page==='tasks'?this.tasks():this.page==='route'?this.route():this.profile()}</main><nav class="r-bottom" aria-label="骑手导航">${[['tasks','▣','任务'],['route','⌁','路线'],['me','◎','我的']].map(([id,icon,name])=>`<button type="button" data-r-page="${id}" class="${this.page===id?'active':''}" ${this.page===id?'aria-current="page"':''}><span aria-hidden="true">${icon}</span>${name}</button>`).join('')}</nav></div>`;
    const map=this.$('[data-r-map]');if(map){const route=this.snapshot?.route,pois=this.mapPois();
      if(this.demo){map.innerHTML=routeSvg(this.graph,pois,[],route?[route]:[]);map.querySelector('svg')?.setAttribute('aria-label','合成示例计算路线，不对应真实校园');}
      else this.map=mountLiveMap(map,{graph:this.graph,pois,couriers:this.snapshot?.profile.longitude!=null?[{...this.snapshot.profile,display_name:'我的最近上报位置'}]:[],routes:route?[route]:[]});
    }
    if(this.busy)this.lockControls();
  }
  certification(){
    const a=this.application;
    if(a?.status==='pending')return `<section class="r-card r-cert-status"><span class="r-round-icon">✓</span><h2>认证申请已提交</h2><p>管理员正在核对你的本校在读信息。审核通过前不能上线或查看配送任务。</p><dl><dt>学号</dt><dd>${esc(a.student_id_masked)}</dd><dt>提交时间</dt><dd>${clock(a.submitted_at)}</dd></dl>${button('刷新审核结果','refresh','primary')}<p class="r-muted">等待期间无需开启定位。</p></section>`;
    const values=this.draft||a||{};
    return `<section class="r-card"><p class="r-eyebrow">STUDENT VERIFICATION</p><h2>先认证，再出发</h2><p class="r-muted">仅限西安欧亚学院在读学生。14位学号格式合格不代表学籍已验证。</p>${a?.status==='rejected'?`<div class="r-alert">申请被驳回：${esc(a.rejection_reason)}。请核对材料后重提。</div>`:''}<form id="r-cert-form" class="r-form">${field('本人学号（14位数字）','student_id',values.student_id,'required type="text" inputmode="numeric" pattern="[0-9]{14}" minlength="14" maxlength="14" autocomplete="off"')}${field('姓名','full_name',values.full_name,'required maxlength="50" autocomplete="name"')}${field('所属学院','college',values.college,'required maxlength="80"')}<label class="r-field"><span>证明类型</span><select name="evidence_type"><option value="student_card" ${values.evidence_type==='student_card'?'selected':''}>学生证</option><option value="enrollment_record" ${values.evidence_type==='enrollment_record'?'selected':''}>在读证明</option></select></label>${field('材料核验编号 / 说明','evidence_reference',values.evidence_reference,'required minlength="3" maxlength="200"')}<p class="r-muted">请按管理员指引另外提供证明材料。当前网页不上传证件，填写编号本身不等于验真。</p><div class="r-form-error" role="alert">${esc(this.certificateError||'')}</div><button class="r-btn primary" type="submit">${a?'重新提交认证':'提交本校学生认证'}</button></form></section>${button('退出当前账号','logout','quiet')}`;
  }
  tasks(){
    const s=this.snapshot,online=truth(s.profile.online),action=nextRiderAction(s);
    const list=this.filter==='active'?s.tasks:this.history.items;
    return `<section class="r-shift"><div><span class="r-eyebrow">${online?'READY TO DELIVER':'START YOUR SHIFT'}</span><h2>${online?'你的配送，从这里开始':'准备好了，就出发吧'}</h2><p>${online?'系统按路线增量自动派单，无需抢单。':'上线前先获取手机位置，认证与位置均由后台检查。'}</p></div>${button(online?'下线休息':'开始接单',online?'offline':'online',online?'outline':'primary')}</section>${online?`<div class="r-location-line"><i class="${this.geo.watch!==null?'r-dot':''}"></i>${this.geo.watch!==null?'前台定位中':'定位未开启'} · 最近上报 ${clock(s.profile.location_at)} ${button('更新定位','location','small')}</div><p class="r-location-note">请保持页面在前台；离开前先下线。网页后台不保证持续定位。</p>`:''}<div class="r-metrics"><div><b>${s.tasks.length}</b><span>当前任务</span></div><div><b>${s.carried_count}<small> / ${s.capacity}</small></b><span>手上包裹</span></div><div><b>${meters(s.route?.total_distance_m)}</b><span>剩余步行距离</span></div></div><div class="r-tabs" role="group" aria-label="任务状态">${[['active','进行中'],['delivered','待确认'],['completed','已完成']].map(([id,label])=>`<button type="button" data-r-filter="${id}" class="${this.filter===id?'active':''}">${label}</button>`).join('')}</div>${this.filter==='active'&&action?`<section class="r-next"><div><span class="r-chip">下一站 · ${action.type==='pickup'?'取件':'送达'}</span><h2>${esc(action.name)}</h2><p>${meters(s.route.stops[0].segment_distance_m)} · 预计 ${Math.ceil(s.route.stops[0].segment_duration_s/60)} 分钟步行</p></div><button class="r-round" data-r-page="route" aria-label="打开下一站路线">↗</button></section>`:''}<div class="r-task-list">${list.length?list.map(t=>this.taskCard(t)).join(''):blank(this.filter==='active'?(online?'暂时没有任务，保持前台定位等待派单':'当前没有配送任务，上线后可接受派单'):'暂无此类配送记录')}</div>${this.filter!=='active'?`<div class="r-pager"><span>共 ${this.history.total} 单</span><button class="r-btn small" data-r-action="previous" ${this.offset===0?'disabled':''}>上一页</button><button class="r-btn small" data-r-action="next" ${this.offset+10>=this.history.total?'disabled':''}>下一页</button></div><p class="r-muted">订单金额不等于骑手结算收入，当前未接入真实结算。</p>`:''}${this.filter==='active'&&action?this.actionDock(action):`<p class="r-refresh-note">${this.demo?'只读示例':this.updatedAt?'最近读取 '+clock(this.updatedAt):'等待连接'} · ${button('刷新','refresh','small')}</p>`}`;
  }
  taskCard(t){
    return `<article class="r-card r-task"><div class="r-card-top"><span class="r-status ${t.status}">${labels[t.status]}</span><span class="r-order-no">${esc(t.id.slice(0,10))}</span></div><div class="r-addresses"><div><i class="pickup">取</i><span><small>快递取件点</small><b>${esc(t.pickup_name)}</b></span></div><div><i class="delivery">送</i><span><small>送达入口</small><b>${esc(t.delivery_name)}</b></span></div></div>${t.status==='accepted'&&t.pickup_code?`<div class="r-pickup-code"><span>取件码</span><b>${esc(t.pickup_code)}</b></div>`:''}${t.note?`<p class="r-task-note">备注：${esc(t.note)}</p>`:''}<div class="r-task-foot"><span>订单金额 <b>${amount(t.amount)}</b></span><button class="r-btn small" data-r-order="${esc(t.id)}">查看详情</button></div>${t.status==='completed'?`<div class="r-review-line">${truth(t.reviewed)?'已评价':`<button class="r-btn outline" data-r-review="${esc(t.id)}">评价下单同学</button>`}</div>`:t.status==='delivered'?'<p class="r-muted">用户确认完成后即可互评。</p>':''}</article>`;
  }
  actionDock(action){return `<div class="r-action-dock"><span>按最新路线顺序操作 · ${this.snapshot?.location_stale?'请先更新位置':'到点后确认'}</span><button class="r-btn primary" data-r-action="prepare-stop" ${this.error||this.busy?'disabled':''}>${this.busy?'正在处理…':action.label}</button></div>`;}
  mapPois(){return (this.snapshot?.tasks||[]).flatMap(t=>[['pickup','取',t.pickup_name],['delivery','送',t.delivery_name]].map(([type,,name])=>({name,type,longitude:t[type+'_longitude'],latitude:t[type+'_latitude'],routing_enabled:true})));}
  route(){
    const route=this.snapshot?.route,action=nextRiderAction(this.snapshot);
    return `<div class="r-map-view"><div data-r-map class="r-map"></div><div class="r-map-label">${this.demo?'合成示例路线':'WGS84 · 本地步行规划'}</div><button class="r-map-refresh r-round" data-r-action="refresh" aria-label="刷新路线">↻</button></div><section class="r-card r-route-summary"><div class="r-card-top"><h2>当前规划</h2><span>${route?.stops.length||0} 个停靠点</span></div><p>${meters(route?.total_distance_m)} · 约 ${Math.ceil((route?.estimated_duration_s||0)/60)} 分钟步行</p>${route?.stops.length?`<ol class="r-stops">${route.stops.map((stop,i)=>{const task=this.snapshot.tasks.find(t=>t.id===stop.order_id);return `<li><i>${i+1}</i><div><b>${stop.kind==='pickup'?'取件':'送达'} · ${esc(task?.[stop.kind==='pickup'?'pickup_name':'delivery_name']||'任务停靠点')}</b><small>${meters(stop.segment_distance_m)} · 累计约 ${Math.ceil(stop.eta_s/60)} 分钟</small></div></li>`;}).join('')}</ol>`:blank('还没有规划路线，先上报位置并上线接单')}<p class="r-muted">路线会随新订单和位置变化；步行预计不含取件等待时间。请遵守真实校门与道路通行条件。</p></section>${action?this.actionDock(action):''}`;
  }
  profile(){
    return `<section class="r-card r-profile"><span class="r-avatar">${esc(this.user.display_name?.slice(0,1)||'骑')}</span><h2>${esc(this.user.display_name)}</h2><p>${this.demo?'示例校园 · 虚构认证状态':'西安欧亚学院 · 已通过本校学生认证'}</p><span class="r-chip">学号 ${esc(this.user.student_id_masked||'已核验')}</span></section><section class="r-card r-info-list"><div><span>接单状态</span><b>${truth(this.snapshot.profile.online)?'在线':'离线'}</b></div><div><span>最近位置</span><b>${clock(this.snapshot.profile.location_at)}</b></div><div><span>位置上报序号</span><b>${this.snapshot.profile.location_sequence}</b></div><div><span>定位状态</span><b>${this.geo.watch!==null?'前台定位中':'未开启 / 已暂停'}</b></div><div><span>号码保护</span><b>服务未开通</b></div></section><section class="r-card"><h2>配送前，请记住</h2><ul class="r-rules"><li>按最新路线先取后送，只有下一停靠点可以确认。</li><li>取送时需定位到入口80米内。GPS精度不足会提示重试。</li><li>持有包裹时不能下线；已取件订单不可取消、改派。</li><li>请保持网页在前台。切到后台不保证持续定位。</li><li>目前没有虚拟号码，页面不会生成可拨打的假号码。</li></ul>${button('更新我的位置','location','outline')}</section><button class="r-btn quiet" data-r-action="logout">退出当前手机</button>`;
  }
  modal(title,body){
    this.modalSequence++;if(!this.overlay.firstChild)this.returnFocus=this.doc.activeElement;
    this.overlay.innerHTML=`<div class="r-backdrop"><section class="r-dialog" role="dialog" aria-modal="true" aria-labelledby="r-dialog-title" tabindex="-1"><header><h2 id="r-dialog-title">${esc(title)}</h2><button type="button" class="r-close" data-r-action="close" aria-label="关闭">×</button></header><div class="r-dialog-body">${body}</div></section></div>`;this.$('.r-dialog').focus();
  }
  closeModal(){this.modalSequence++;this.modalIntent=null;this.overlay.innerHTML='';if(this.returnFocus?.isConnected)this.returnFocus.focus();}
  async detail(id){
    if(this.demo){const t=this.snapshot.tasks.find(t=>t.id===id);this.modal('示例任务',`<h3>${esc(t?.pickup_name)} → ${esc(t?.delivery_name)}</h3><p>这是只读手机示例。真实取送状态与取件码由业务后台提供。</p>`);return;}
    this.modal('任务详情',blank('正在读取任务…'));const seq=this.modalSequence;
    try{const o=await this.api.request('/api/orders/'+encodeURIComponent(id));if(seq!==this.modalSequence||!this.user)return;
      this.modal('任务详情',`<span class="r-status ${esc(o.status)}">${esc(labels[o.status])}</span><p class="r-muted">${esc(o.id)}</p><div class="r-addresses"><div><i class="pickup">取</i><b>${esc(o.pickup_name)}</b></div><div><i class="delivery">送</i><b>${esc(o.delivery_name)}</b></div></div>${o.status==='accepted'?`<div class="r-pickup-code"><span>取件码</span><b>${esc(o.pickup_code||'未提供')}</b></div>`:''}<p>备注：${esc(o.note||'无')}</p><p>订单金额 ${amount(o.amount)} · 计价距离 ${meters(o.distance_m)}</p><p class="r-muted">订单金额不是骑手结算收入。</p><ol class="r-events">${o.events.map(e=>`<li><b>${esc(labels[e.to_status]||e.to_status)}</b><small>${clock(e.occurred_at)}</small></li>`).join('')}</ol>${button('查看当前路线','route-from-detail','outline')}`);
    }catch(error){if(seq===this.modalSequence&&this.user)this.modal('任务详情',`<p class="r-form-error" role="alert">${esc(error.message)}</p>${button('关闭并刷新','refresh')}`);}
  }
  lockControls(){for(const el of this.doc.querySelectorAll('#rider-app button,#rider-app input,#rider-app select,#rider-app textarea,#rider-overlay button,#rider-overlay input,#rider-overlay select,#rider-overlay textarea')){if(el.dataset.rWasDisabled===undefined)el.dataset.rWasDisabled=String(el.disabled);el.disabled=true;}}
  unlockControls(){for(const el of this.doc.querySelectorAll('[data-r-was-disabled]')){el.disabled=el.dataset.rWasDisabled==='true';delete el.dataset.rWasDisabled;}}
  readOnly(){if(!this.demo)return false;this.toast('这是只读手机示例，连接 Java 服务后才可操作');return true;}
  async perform(path,body,{form,success='操作已保存',close=true}={}){
    if(this.readOnly()||this.busy)return false;if(this.error){this.toast('请先刷新成功，再继续操作');return false;}
    this.captureDraft();this.busy=true;this.lockControls();const life=this.lifecycle;
    const errorNode=form?.querySelector('.r-form-error');if(errorNode)errorNode.textContent='';if(form?.id==='r-cert-form')this.certificateError='';
    try{await this.api.request(path,{method:'POST',body});if(life!==this.lifecycle||!this.user)return false;
      if(close)this.closeModal();if(path==='/api/courier-applications')this.draft=null;
      await this.load();this.toast(success);return true;
    }catch(error){if(life!==this.lifecycle||!this.user)return false;
      if(error.status===0||error.status===409)await this.load();
      const message=error.message+(error.status===0?'；提交结果未确认，请核对刷新后的状态。':'');
      if(form?.id==='r-cert-form')this.certificateError=message;
      if(errorNode?.isConnected)errorNode.textContent=message;else this.toast(message);return false;
    }finally{if(life===this.lifecycle){this.busy=false;this.unlockControls();if(this.user)this.render();this.schedule();}}
  }
  async locate(online=false){
    if(this.readOnly()||this.busy)return;
    this.busy=true;this.gpsError='';this.render();const life=this.lifecycle;
    try{await this.geo.sample();if(life!==this.lifecycle||!this.user)return;
      if(online)await this.api.request('/api/couriers/me/availability',{method:'POST',body:{online:true}});
      if(life!==this.lifecycle||!this.user)return;
      await this.load();if(truth(this.snapshot?.profile.online)){this.trackingWanted=true;this.geo.start();}
      this.toast(online?'已上线，系统将自动派单':'位置已上报');
    }catch(error){if(life!==this.lifecycle||!this.user)return;this.gpsError=error.message;await this.load();}
    finally{if(life===this.lifecycle){this.busy=false;this.unlockControls();if(this.user)this.render();this.schedule();}}
  }
  async prepareStop(){
    if(this.readOnly()||this.busy||this.error)return;const intent=nextRiderAction(this.snapshot);if(!intent)return;
    if(intent.type==='start-delivery'){this.confirmStop(intent);return;}
    this.busy=true;this.gpsError='';this.render();const life=this.lifecycle;
    try{await this.geo.sample();if(life!==this.lifecycle||!this.user||this.doc.visibilityState==='hidden')return;
      await this.load();if(this.error)return;const current=nextRiderAction(this.snapshot);
      if(!current||current.id!==intent.id||current.type!==intent.type){this.toast('路线已更新，请按新的下一站操作');return;}
      this.confirmStop(current);
    }catch(error){if(life===this.lifecycle&&this.user){this.gpsError=error.message;this.toast(error.message);}}
    finally{if(life===this.lifecycle){this.busy=false;this.unlockControls();if(this.user)this.render();}}
  }
  confirmStop(intent){
    this.modal(intent.type==='pickup'?'确认已取到包裹':intent.type==='deliver'?'确认已送达入口':'开始配送',`<h3>${esc(intent.name)}</h3><p>${intent.type==='pickup'?'请核对取件码，确认已实际拿到该包裹。取件后不可取消或改派。':intent.type==='deliver'?'请确认包裹已按备注交付到指定入口，后续等待用户确认。':'确认进入配送状态，按规划路线前往送达点。'}</p>${intent.type!=='start-delivery'?'<p class="r-muted">位置已更新，后台仍会检查距离与下一停靠点。</p>':''}<div class="r-form-error" role="alert"></div>${button(intent.type==='pickup'?'确认取件':intent.type==='deliver'?'确认送达':'确认开始配送','confirm-stop','primary')}`);this.modalIntent=intent;
  }
  offline(){if(this.readOnly())return;if(this.snapshot.carried_count){this.toast('仍持有包裹，完成配送后才能下线');return;}this.modal('结束本次接单',`<p>未取件任务将释放给其他代取人；已取件任务不能通过下线解除。</p>${button('确认下线','confirm-offline','primary')}`);}
  requestLogout(){
    if(this.readOnly())return;
    const online=truth(this.snapshot?.profile.online),carried=this.snapshot?.carried_count||0;
    this.modal('退出当前手机',`<p>${online?(carried?'你仍持有包裹。退出只结束本次手机会话，不会下线或转移订单，请及时重新登录完成配送。':'退出前将先下线，释放未取件任务。'):'退出后本机停止定位，并清除当前标签页的骑手会话。'}</p>${button(online&&!carried?'下线并退出':'确认退出','confirm-logout','primary')}`);
  }
  async logout(){
    if(this.busy)return;this.busy=true;this.lockControls();
    try{if(truth(this.snapshot?.profile.online)&&!this.snapshot.carried_count)await this.api.request('/api/couriers/me/availability',{method:'POST',body:{online:false}});}
    catch(error){this.busy=false;this.unlockControls();this.toast('未确认下线，已保留当前会话：'+error.message);await this.load();return;}
    this.stop();const revoked=await this.api.logout();this.user=null;this.snapshot=null;this.history={items:[],total:0};this.application=null;this.graph=null;this.draft=null;this.busy=false;this.trackingWanted=false;this.login(revoked?'已退出当前手机':'已清除本机会话；未确认服务端注销，请留意会话到期时间');
  }
  bind(){
    this.doc.addEventListener('click',event=>{
      const el=event.target.closest('button,a');if(!el||!el.isConnected||this.busy)return;
      if(el.dataset.rPage){event.preventDefault();this.page=el.dataset.rPage;if(this.demo)this.render();else{this.load();this.schedule();}this.win.scrollTo(0,0);return;}
      if(el.dataset.rFilter){this.filter=el.dataset.rFilter;this.offset=0;if(this.demo){this.history={items:[],total:0};this.render();}else this.load();return;}
      if(el.dataset.rOrder){this.detail(el.dataset.rOrder);return;}
      if(el.dataset.rReview){if(this.readOnly())return;this.modal('评价下单同学',`<form id="r-review-form" class="r-form" data-id="${esc(el.dataset.rReview)}"><fieldset class="r-rating"><legend>本次配送体验</legend>${[1,2,3,4,5].map(n=>`<label><input type="radio" name="score" value="${n}" ${n===5?'checked':''}><span>${n} ★</span></label>`).join('')}</fieldset><label class="r-field"><span>留言（选填）</span><textarea name="comment" maxlength="500" rows="3"></textarea></label><div class="r-form-error" role="alert"></div><button class="r-btn primary" type="submit">提交评价</button></form>`);return;}
      switch(el.dataset.rAction){
        case 'retry':this.start();break;
        case 'refresh':this.closeModal();if(this.demo)this.toast('当前为只读示例');else this.load();break;
        case 'online':this.locate(true);break;
        case 'location':this.locate(false);break;
        case 'offline':this.offline();break;
        case 'confirm-offline':this.perform('/api/couriers/me/availability',{online:false},{success:'已下线，前台定位已停止'});break;
        case 'prepare-stop':this.prepareStop();break;
        case 'confirm-stop':{const intent=this.modalIntent;if(intent)this.perform('/api/orders/'+encodeURIComponent(intent.id)+'/'+intent.type,undefined,{form:this.$('.r-dialog-body'),success:intent.type==='pickup'?'已确认取件':intent.type==='deliver'?'已送达，等待用户确认':'已进入配送状态'});break;}
        case 'route-from-detail':this.closeModal();this.page='route';this.load();break;
        case 'close':this.closeModal();break;
        case 'previous':this.offset=Math.max(0,this.offset-10);this.load();break;
        case 'next':this.offset+=10;this.load();break;
        case 'logout':this.requestLogout();break;
        case 'confirm-logout':this.logout();break;
      }
    });
    this.doc.addEventListener('submit',event=>this.submit(event));
    this.overlay.addEventListener('click',event=>{if(event.target.classList.contains('r-backdrop')&&!this.busy)this.closeModal();});
    this.doc.addEventListener('visibilitychange',()=>{
      if(this.doc.visibilityState==='hidden'){this.win.clearTimeout(this.pollTimer);this.geo.stop();return;}
      if(!this.user||this.demo)return;if(!this.busy)this.load();
      if(this.trackingWanted&&truth(this.snapshot?.profile.online))try{this.geo.start();}catch(e){this.gpsError=e.message;}
      this.schedule();
    });
    this.win.addEventListener('pagehide',()=>this.stop());
    this.doc.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!this.busy)this.closeModal();const modal=this.$('.r-dialog');if(event.key!=='Tab'||!modal)return;
      const items=[...modal.querySelectorAll('button,input,select,textarea,a')].filter(n=>!n.disabled&&n.type!=='hidden'),first=items[0],last=items.at(-1);
      if(!first){event.preventDefault();return;}
      if(event.shiftKey&&(this.doc.activeElement===first||this.doc.activeElement===modal)){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&(this.doc.activeElement===last||this.doc.activeElement===modal)){event.preventDefault();first.focus();}
    });
  }
  async submit(event){
    const form=event.target;if(!form.id?.startsWith('r-'))return;event.preventDefault();if(this.readOnly()||this.busy||!form.reportValidity())return;
    const input=new this.win.FormData(form),get=name=>String(input.get(name)||'').trim();
    if(form.id==='r-login-form'||form.id==='r-token-form'){
      this.busy=true;this.lockControls();const name=form.id==='r-login-form'?'code':'token',credential=get(name);form.elements[name].value='';
      try{if(name==='code')this.user=await this.api.login(credential);else{this.api.setToken(credential,false);try{this.user=await this.api.me();this.api.setToken(credential);}catch(error){await this.api.logout();throw error;}}
        await this.load();this.schedule();
      }catch(error){const node=this.$('#r-login-error');if(node){node.textContent=error.message;node.classList.remove('hidden');}}
      finally{this.busy=false;this.unlockControls();if(this.user)this.render();}return;
    }
    if(form.id==='r-cert-form'){
      const body={student_id:get('student_id'),full_name:get('full_name'),college:get('college'),evidence_type:get('evidence_type'),evidence_reference:get('evidence_reference')};
      if(!/^[0-9]{14}$/.test(body.student_id)){form.querySelector('.r-form-error').textContent='学号须为14位数字，请保留前导零';return;}
      return this.perform('/api/courier-applications',body,{form,success:'认证申请已提交，请等待管理员核验'});
    }
    if(form.id==='r-review-form')return this.perform('/api/orders/'+encodeURIComponent(form.dataset.id)+'/reviews',{score:Number(get('score')),comment:get('comment')},{form,success:'评价已保存'});
  }
}
export function startRiderApp(options={}){const app=new RiderApp(options);app.ready=app.start();return app;}
