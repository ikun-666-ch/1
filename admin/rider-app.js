import {closeOrderDialogs,deliveryJpeg,openOrderChat,openOrderContact} from './order-contact.js';
import {bindPhoneCode,phoneLoginForm} from './phone-login.js';
import {closeVerificationDialogs,verificationGate} from './student-verification.js';
import {openProfile} from './profile.js';
import {openWallet} from './wallet.js';
import {pageLinks} from './page-links.js';
import {ApiClient,ApiError,queryString} from './api.js';
import {RiderLocation} from './rider-location.js';
import {escapeText as esc} from './campus-map.js';
const labels={pending:'待分配',cancelled:'已取消',accepted:'待取件',picked:'已取件',delivering:'配送中',delivered:'待用户确认',completed:'已完成'};
const truth=v=>v===true||v===1;
const canDeliver=user=>user.roles?.includes('courier')||truth(user.courier_student_verified??user.campus_student_verified);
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
    this.win=win;this.doc=win.document;this.links=pageLinks(this.doc);this.root=this.doc.querySelector('#rider-app');this.overlay=this.doc.querySelector('#rider-overlay');
    this.api=client||new ApiClient({fetcher:win.fetch.bind(win),storage:win.sessionStorage,sessionKey:'qinghe-rider-session-v1',requiredRole:null});this.api.onExpired=()=>this.expire();bindPhoneCode(this.root,this.api);
    this.demo=demo;this.user=null;this.snapshot=null;this.history={items:[],total:0};this.application=null;
    this.page='tasks';this.filter='active';this.offset=0;this.sequence=0;this.modalSequence=0;this.lifecycle=0;this.busy=false;this.error='';this.loading=false;this.gpsError='';this.trackingWanted=false;
    this.geo=location||new RiderLocation({win,api:this.api,onError:message=>{this.gpsError=message;if(this.user&&!this.busy&&!this.overlay.firstChild)this.render();},canUpload:()=>!this.busy&&!this.overlay.firstChild&&!!this.user&&truth(this.snapshot?.profile.online)});
    this.bind();
  }
  $(selector){return this.doc.querySelector(selector);}
  toast(text){const node=this.$('#rider-toast');node.textContent=text;node.classList.add('show');this.win.clearTimeout(this.toastTimer);this.toastTimer=this.win.setTimeout(()=>node.classList.remove('show'),4000);}
  async start(){
    if(this.demo){this.health={status:'ok',data_mode:'example'};this.user=this.demo.user;this.snapshot=this.demo.snapshot;this.render();return this;}
    this.root.innerHTML=blank('正在连接骑手工作台…');
    try{
      this.health=await this.api.request('/health',{auth:false});if(this.health.scope!=='identity-and-orders-api')throw new ApiError(0,'当前地址没有骑手业务服务');
      if(this.api.token){await this.load();this.schedule();}else this.login();
    }catch(error){this.health=null;this.login(error.status===404?'请在 Java 服务地址打开骑手端，静态预览可查看示例。':error.message);}
    return this;
  }
  login(message=''){
    closeVerificationDialogs(this.doc);
    closeOrderDialogs(this.doc);
    this.closeModal();
    this.root.innerHTML=`<main class="r-login"><a class="r-brand" href="${this.links.rider}"><span aria-hidden="true">🐗</span>野猪代取 <small>骑手端</small></a><div class="r-login-art" aria-hidden="true"><span>↗</span><i></i><b>每一程<br>都刚刚好</b></div><p class="r-eyebrow">CAMPUS RUNNER</p><h1>开启你的校园配送</h1><p class="r-muted">开通骑手权限后即可上线接单。</p><p id="r-login-error" class="r-alert ${message?'':'hidden'}" role="alert">${esc(message)}</p>${this.health?`<form id="r-password-form" class="r-form">${field('账号','username','','required maxlength="50" autocomplete="username" autocapitalize="none" spellcheck="false"')}${field('密码','password','','type="password" required maxlength="128" autocomplete="current-password"')}<button class="r-btn primary" type="submit">登录</button></form>`:''}${this.health?.phone_login_enabled?phoneLoginForm('r'):''}${this.health?.mock_login_enabled?`<form id="r-login-form" class="r-form">${field('开发登录 code','code','','type="password" required minlength="8" maxlength="200" autocomplete="off"')}<p class="r-muted">当前为开发模拟登录，正式微信登录尚未接入。</p><button class="r-btn primary" type="submit">登录 / 创建开发账号</button></form>`:''}${!this.health?'<p class="r-muted">暂未连接后台，未加载任何个人任务。</p>':''}<a class="r-customer-link" href="${this.links.customer}">我是下单用户 →</a><div class="r-login-links">${button('重新连接','retry')}<a href="?mode=demo">查看手机示例 →</a></div><p class="r-muted">定位需 HTTPS 与手机授权；网页后台不保证持续定位。</p></main>`;
  }
  async load(){
    if(this.demo)return;
    this.abort?.abort();this.abort=new AbortController();const seq=++this.sequence;this.loading=true;this.error='';
    const get=path=>this.api.request(path,{signal:this.abort.signal});
    try{
      const user=await this.api.me();
      if(this.verificationNeeded(user)){
        if(seq!==this.sequence)return;
        this.user=user;this.loading=false;this.root.removeAttribute('aria-busy');this.render();return;
      }
      let snapshot=null,application=null,history=this.history;
      if(canDeliver(user)){
        snapshot=await get('/api/couriers/me/dashboard');
        const requests=[];
        if(this.page==='tasks'&&this.filter!=='active')requests.push(get('/api/couriers/me/history?'+queryString({status:this.filter,limit:10,offset:this.offset})).then(value=>{history=value;}));
        await Promise.all(requests);
      }else{try{application=await get('/api/courier-applications/me');}catch(error){if(error.status!==404)throw error;}}
      if(seq!==this.sequence)return;
      const before=new Set(this.snapshot?.tasks.map(t=>t.id)||[]);
      if(this.snapshot&&snapshot?.tasks.some(t=>!before.has(t.id)))this.toast('收到新任务，请查看任务列表');
      this.user=user;this.snapshot=snapshot;this.application=application;this.history=history;this.updatedAt=Date.now()/1000;
      if(!truth(snapshot?.profile.online)){this.geo.stop();this.trackingWanted=false;}
    }catch(error){if(seq!==this.sequence)return;if(error.status===401||error.status===403){this.expire();return;}this.error=error.message;}
    if(seq===this.sequence){this.loading=false;if(this.user)this.render();else this.login(this.error);}
  }
  schedule(){
    this.win.clearTimeout(this.pollTimer);if(!this.user||this.demo||this.doc.visibilityState==='hidden')return;
    this.pollTimer=this.win.setTimeout(async()=>{if(!this.busy&&!this.overlay.firstChild)await this.load();this.schedule();},truth(this.snapshot?.profile.online)?15000:30000);
  }
  stop(){this.lifecycle++;this.win.clearTimeout(this.pollTimer);this.win.clearTimeout(this.confirmTimer);this.geo.stop();this.abort?.abort();this.sequence++;this.modalSequence++;}
  expire(message='会话已失效或账号不可用，请重新登录'){this.stop();this.api.setToken('');this.user=null;this.snapshot=null;this.history={items:[],total:0};this.application=null;this.draft=null;this.trackingWanted=false;this.busy=false;this.login(message);}
  captureDraft(){const form=this.$('#r-cert-form');if(form&&!this.busy)this.draft=Object.fromEntries(new this.win.FormData(form));}
  verificationNeeded(user){return this.health?.student_verification_required&&(!truth(user.student_number_set)||(truth(user.courier_account)&&!truth(user.courier_profile_complete)));}
  render(){
    if(!this.user)return;
    if(this.verificationNeeded(this.user)){
      this.root.textContent='请完善骑手资料';
      verificationGate({doc:this.doc,rider:true,onProfile:()=>this.profileDialog(),onLogout:()=>this.logout()});
      return;
    }
    this.doc.querySelector('.verification-gate[open]')?.close();this.captureDraft();
    const online=truth(this.snapshot?.profile.online),canTakeOrders=canDeliver(this.user);
    this.root.innerHTML=`<div class="r-shell"><header class="r-header"><a class="r-brand" href="${this.links.rider}"><span aria-hidden="true">🐗</span>野猪代取 · 骑手端</a><span class="r-campus">${this.demo?'示例校园 · 手机预览':'西安欧亚学院'}</span></header>${this.demo?'<div class="r-demo">只读示例 · 虚构校园与任务 · 不连接业务、不上报定位</div>':this.health?.data_mode==='example'?'<div class="r-demo">已连接示例数据库 · 非真实校园配送</div>':''}<div class="r-subhead"><div><small>${this.page==='tasks'?'任务工作台':'骑手档案'}</small><h1>${this.page==='tasks'?'每一单，都心中有数':'你好，'+esc(this.user.courier_name||this.user.display_name)}</h1></div><span class="r-online ${online?'on':''}"><i></i>${canTakeOrders?(online?'在线接单':'当前离线'):'待认证'}</span></div>${this.error?`<div class="r-alert" role="alert">${esc(this.error)}<br><small>显示上次记录，业务操作已暂停。</small>${button('重新刷新','refresh')}</div>`:''}${this.gpsError?`<div class="r-gps-warning" role="status">${esc(this.gpsError)}</div>`:''}<main class="r-content">${this.page==='me'&&!this.demo?button('个人中心','profile','outline'):''}${!canTakeOrders?this.certification():this.page==='tasks'?this.tasks():this.profile()}</main><nav class="r-bottom" aria-label="骑手导航">${[['tasks','▣','任务'],['me','◎','我的']].map(([id,icon,name])=>`<button type="button" data-r-page="${id}" class="${this.page===id?'active':''}" ${this.page===id?'aria-current="page"':''}><span aria-hidden="true">${icon}</span>${name}</button>`).join('')}</nav></div>`;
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
    return `<section class="r-shift"><div><span class="r-eyebrow">${online?'READY TO DELIVER':'START YOUR SHIFT'}</span><h2>${online?'你的配送，从这里开始':'准备好了，就出发吧'}</h2><p>${online?(s.manual_claim?'在可接订单中选择适合的任务。':'系统自动派单，无需抢单。'):'上线前先获取手机位置，认证与位置均由后台检查。'}</p></div>${button(online?'下线休息':'开始接单',online?'offline':'online',online?'outline':'primary')}</section>${online?`<div class="r-location-line"><i class="${this.geo.watch!==null?'r-dot':''}"></i>${this.geo.watch!==null?'前台定位中':'定位未开启'} · 最近上报 ${clock(s.profile.location_at)} ${button('更新定位','location','small')}</div><p class="r-location-note">请保持页面在前台；离开前先下线。网页后台不保证持续定位。</p>`:''}<div class="r-metrics"><div><b>${s.tasks.length}</b><span>当前任务</span></div><div><b>${s.carried_count}<small> / ${s.capacity}</small></b><span>手上包裹</span></div></div><div class="r-tabs" role="group" aria-label="任务状态">${[['active','进行中'],['delivered','待确认'],['completed','已完成']].map(([id,label])=>`<button type="button" data-r-filter="${id}" class="${this.filter===id?'active':''}">${label}</button>`).join('')}</div>${this.filter==='active'&&online&&s.manual_claim?this.availableOrders(s):''}${this.filter==='active'&&action?`<section class="r-next"><div><span class="r-chip">下一站 · ${action.type==='pickup'?'取件':'送达'}</span><h2>${esc(action.name)}</h2></div></section>`:''}<div class="r-task-list">${list.length?list.map(t=>this.taskCard(t)).join(''):blank(this.filter==='active'?(online?(s.manual_claim?'暂时没有进行中的任务':'暂时没有任务，保持前台定位等待派单'):'当前没有配送任务，上线后可查看订单'):'暂无此类配送记录')}</div>${this.filter!=='active'?`<div class="r-pager"><span>共 ${this.history.total} 单</span><button class="r-btn small" data-r-action="previous" ${this.offset===0?'disabled':''}>上一页</button><button class="r-btn small" data-r-action="next" ${this.offset+10>=this.history.total?'disabled':''}>下一页</button></div><p class="r-muted">订单金额不等于骑手结算收入，当前未接入真实结算。</p>`:''}${this.filter==='active'&&action?this.actionDock(action):`<p class="r-refresh-note">${this.demo?'只读示例':this.updatedAt?'最近读取 '+clock(this.updatedAt):'等待连接'} · ${button('刷新','refresh','small')}</p>`}`;
  }
  availableOrders(snapshot){
    const offers=snapshot.available_orders||[];
    const cards=offers.map(order=>`<article class="r-card r-task"><div class="r-card-top"><span class="r-chip">可接单</span><b>${amount(order.amount)}</b></div><div class="r-addresses"><div><i class="pickup">取</i><b>${esc(order.pickup_name)}</b></div><div><i class="delivery">送</i><b>${esc(order.delivery_name)}</b></div></div><div class="r-task-foot"><span>取送距离 ${Math.round(order.distance_m)} 米</span><button class="r-btn primary" data-r-claim="${esc(order.id)}">选择接单</button></div></article>`).join('');
    return `<section aria-label="可接订单"><h2>可接订单</h2>${snapshot.location_stale?blank('更新定位后可以接单'):cards||blank('暂时没有可接订单')}</section>`;
  }
  taskCard(t){
    return `<article class="r-card r-task"><div class="r-card-top"><span class="r-status ${t.status}">${labels[t.status]}</span><span class="r-order-no">${esc(t.id.slice(0,10))}</span></div><div class="r-addresses"><div><i class="pickup">取</i><span><small>快递取件点</small><b>${esc(t.pickup_name)}</b></span></div><div><i class="delivery">送</i><span><small>送达入口</small><b>${esc(t.delivery_name)}</b></span></div></div>${t.status==='accepted'&&t.pickup_code?`<div class="r-pickup-code"><span>取件码</span><b>${esc(t.pickup_code)}</b></div>`:''}${t.note?`<p class="r-task-note">备注：${esc(t.note)}</p>`:''}<div class="r-task-foot"><span>订单金额 <b>${amount(t.amount)}</b></span><button class="r-btn small" data-r-order="${esc(t.id)}">查看详情</button></div>${this.health?.order_communication_required?`<div class="r-task-foot">${['accepted','picked','delivering'].includes(t.status)?`<button class="r-btn outline" data-r-contact="${esc(t.id)}">呼叫用户</button>`:''}<button class="r-btn outline" data-r-chat="${esc(t.id)}">订单聊天</button></div>`:''}${t.status==='completed'?`<div class="r-review-line">${truth(t.reviewed)?'已提交 · 在详情查看评价状态':`<button class="r-btn outline" data-r-review="${esc(t.id)}">评价下单同学</button>`}</div>`:t.status==='delivered'?'<p class="r-muted">用户确认完成后即可互评。</p>':''}</article>`;
  }
  actionDock(action){return `<div class="r-action-dock"><span>按任务顺序操作 · ${this.snapshot?.location_stale?'请先更新位置':'到点后确认'}</span><button class="r-btn primary" data-r-action="prepare-stop" ${this.error||this.busy?'disabled':''}>${this.busy?'正在处理…':action.label}</button></div>`;}
  profile(){
    return `<section class="r-card r-profile"><span class="r-avatar">${esc((this.user.courier_name||this.user.display_name)?.slice(0,1)||'骑')}</span><h2>${esc(this.user.courier_name||this.user.display_name)}</h2><p>${this.demo?'示例校园 · 虚构认证状态':this.user.campus_student_verified?'西安欧亚学院 · 已通过本校学生认证':'已开通校园骑手权限'}</p>${this.user.student_id_masked?`<span class="r-chip">学号 ${esc(this.user.student_id_masked||'已核验')}</span>`:''}</section><section class="r-card r-info-list"><div><span>接单状态</span><b>${truth(this.snapshot.profile.online)?'在线':'离线'}</b></div><div><span>最近位置</span><b>${clock(this.snapshot.profile.location_at)}</b></div><div><span>位置上报序号</span><b>${this.snapshot.profile.location_sequence}</b></div><div><span>定位状态</span><b>${this.geo.watch!==null?'前台定位中':'未开启 / 已暂停'}</b></div><div><span>号码保护</span><b>服务未开通</b></div></section><section class="r-card"><h2>配送前，请记住</h2><ul class="r-rules"><li>按任务顺序先取后送，到达下一站后确认。</li><li>距离入口超过 80 米时，核对实际取送情况后可在倒计时结束时确认。</li><li>持有包裹时不能下线；已取件订单不可取消、改派。</li><li>请保持网页在前台。切到后台不保证持续定位。</li><li>配送期间可拨打本单用户已验证的手机号。</li></ul>${button('更新我的位置','location','outline')}</section>${this.health?.wallet_enabled?button('我的钱包 · 提现','wallet','primary'):''}<button class="r-btn quiet" data-r-action="logout">退出当前手机</button>`;
  }
  modal(title,body){
    this.win.clearTimeout(this.confirmTimer);this.modalIntent=null;
    this.modalSequence++;if(!this.overlay.firstChild)this.returnFocus=this.doc.activeElement;
    this.overlay.innerHTML=`<div class="r-backdrop"><section class="r-dialog" role="dialog" aria-modal="true" aria-labelledby="r-dialog-title" tabindex="-1"><header><h2 id="r-dialog-title">${esc(title)}</h2><button type="button" class="r-close" data-r-action="close" aria-label="关闭">×</button></header><div class="r-dialog-body">${body}</div></section></div>`;this.$('.r-dialog').focus();
  }
  closeModal(){this.modalSequence++;this.win.clearTimeout(this.confirmTimer);this.modalIntent=null;this.overlay.innerHTML='';if(this.returnFocus?.isConnected)this.returnFocus.focus();}
  async detail(id){
    if(this.demo){const t=this.snapshot.tasks.find(t=>t.id===id);this.modal('示例任务',`<h3>${esc(t?.pickup_name)} → ${esc(t?.delivery_name)}</h3><p>这是只读手机示例。真实取送状态与取件码由业务后台提供。</p>`);return;}
    this.modal('任务详情',blank('正在读取任务…'));const seq=this.modalSequence;
    try{const o=await this.api.request('/api/orders/'+encodeURIComponent(id));if(seq!==this.modalSequence||!this.user)return;
      const reviews=o.reviews?.length?`<section><h3>双方评价</h3>${o.reviews.map(r=>`<p><b>${r.reviewer_id===this.user.id?'我的评价':'用户评价'} · ${Number(r.score)} / 5</b><br>${esc(r.comment||'无文字评价')}</p>`).join('')}</section>`
        :o.reviewed?'<p>评价已提交，等用户提交后即可查看双方评价。</p>':'';
      this.modal('任务详情',`<span class="r-status ${esc(o.status)}">${esc(labels[o.status])}</span><p class="r-muted">${esc(o.id)}</p><div class="r-addresses"><div><i class="pickup">取</i><b>${esc(o.pickup_name)}</b></div><div><i class="delivery">送</i><b>${esc(o.delivery_name)}</b></div></div>${o.status==='accepted'?`<div class="r-pickup-code"><span>取件码</span><b>${esc(o.pickup_code||'未提供')}</b></div>`:''}<p>备注：${esc(o.note||'无')}</p><p>订单金额 ${amount(o.amount)} · 计价距离 ${meters(o.distance_m)}</p><p class="r-muted">订单金额不是骑手结算收入。</p><ol class="r-events">${o.events.map(e=>`<li><b>${esc(labels[e.to_status]||e.to_status)}</b><small>${clock(e.occurred_at)}</small></li>`).join('')}</ol>${reviews}`);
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
      this.toast(online?(this.snapshot?.manual_claim?'已上线，可手动选择订单':'已上线，系统将自动派单'):'位置已上报');
    }catch(error){if(life!==this.lifecycle||!this.user)return;this.gpsError=error.message;await this.load();}
    finally{if(life===this.lifecycle){this.busy=false;this.unlockControls();if(this.user)this.render();this.schedule();}}
  }
  async prepareStop(){
    if(this.readOnly()||this.busy||this.error)return;const intent=nextRiderAction(this.snapshot);if(!intent)return;
    if(intent.type==='start-delivery'){this.confirmStop(intent);return;}
    this.busy=true;this.gpsError='';this.render();const life=this.lifecycle;
    try{await this.geo.sample();if(life!==this.lifecycle||!this.user||this.doc.visibilityState==='hidden')return;
      await this.load();if(this.error)return;const current=nextRiderAction(this.snapshot);
      if(!current||current.id!==intent.id||current.type!==intent.type){this.toast('任务已更新，请核对新的下一站');return;}
      const check=await this.api.request('/api/orders/'+encodeURIComponent(current.id)+'/'+current.type+'/check',{method:'POST'});
      if(life!==this.lifecycle||!this.user||this.doc.visibilityState==='hidden')return;
      this.confirmStop(current,check);
    }catch(error){if(life===this.lifecycle&&this.user){this.gpsError=error.message;this.toast(error.message);}}
    finally{if(life===this.lifecycle){this.busy=false;this.unlockControls();if(this.user)this.render();}}
  }
  confirmStop(intent,check={}) {
    const wait=Math.max(0,Number(check.wait_seconds)||0);
    const readyAt=this.win.performance.now()+wait*1000;
    const outsideDelivery=intent.type==='deliver'&&wait>0;
    const label=outsideDelivery?'继续送达':intent.type==='pickup'?'确认取件':intent.type==='deliver'?'确认送达':'确认开始配送';
    const title=intent.type==='pickup'?'确认已取到包裹':intent.type==='deliver'?'确认已送达入口':'开始配送';
    const instruction=intent.type==='pickup'?'请核对取件码，确认已实际拿到该包裹。':intent.type==='deliver'?'请确认包裹已实际交付。':'确认开始配送，前往送达点。';
    const warning=outsideDelivery?`<p class="r-gps-warning">当前位置距离送达点约 ${Math.ceil(Number(check.distance_m))} 米，是否继续送达？</p>`:wait?`<p class="r-gps-warning">定位距入口约 ${Math.ceil(Number(check.distance_m))} 米，已超过 80 米。请先核对实际取送情况。</p>`:'';
    const photo=intent.type==='deliver'&&this.health?.order_communication_required;
    this.modal(title,`<h3>${esc(intent.name)}</h3>${outsideDelivery?'':'<p>'+instruction+'</p>'}${warning}${photo?'<label class="r-field"><span>拍摄送达照片</span><input type="file" accept="image/*" capture="environment" data-stop-photo></label>':''}<div class="r-form-error"  role="alert"></div>
      <button type="button" class="r-btn primary" data-r-action="confirm-stop" ${wait?'disabled':''}>${wait?label+'（'+wait+' 秒）':label}</button>`);
    this.modalIntent={...intent,outside:wait>0,readyAt,photo};
    if(!wait)return;
    const sequence=this.modalSequence;
    const tick=()=>{
      if(sequence!==this.modalSequence)return;
      const confirm=this.$('[data-r-action="confirm-stop"]');
      if(!confirm)return;
      const remaining=Math.ceil((readyAt-this.win.performance.now())/1000);
      confirm.textContent=remaining>0?label+'（'+remaining+' 秒）':label;
      confirm.disabled=remaining>0||this.busy;
      if(remaining>0)this.confirmTimer=this.win.setTimeout(tick,Math.min(1000,Math.max(1,readyAt-this.win.performance.now())));
    };
    this.confirmTimer=this.win.setTimeout(tick,1000);
  }
  async submitStop(button){
    const intent=this.modalIntent;
    if(!intent||this.encodingStop||this.win.performance.now()<intent.readyAt)return;
    const form=this.$('.r-dialog-body');
    const body=intent.outside?{confirm_outside_radius:true}:{};
    if(intent.photo){
      this.encodingStop=true;
      button.disabled=true;
      try{body.delivery_photo=await deliveryJpeg(form.querySelector('[data-stop-photo]').files[0],this.doc);}
      catch(error){form.querySelector('.r-form-error').textContent=error.message;return;}
      finally{this.encodingStop=false;button.disabled=false;}
    }
    if(this.modalIntent!==intent)return;
    this.perform('/api/orders/'+encodeURIComponent(intent.id)+'/'+intent.type,Object.keys(body).length?body:undefined,{form,
      success:intent.type==='pickup'?'已确认取件':intent.type==='deliver'?'已送达，等待用户确认':'已进入配送状态'});
  }
  offline(){if(this.readOnly())return;if(this.snapshot.carried_count){this.toast('仍持有包裹，完成配送后才能下线');return;}this.modal('结束本次接单',`<p>未取件任务将释放给其他代取人；已取件任务不能通过下线解除。</p>${button('确认下线','confirm-offline','primary')}`);}
  profileDialog(){
    openProfile({api:this.api,doc:this.doc,purpose:this.user?.courier_account?'courier':'student',
      onNameChanged:name=>{if(this.user){this.user.display_name=name;this.render();}},
      onPasswordChanged:()=>this.expire('密码已更新，请用新密码登录。'),
      onStudentSaved:()=>this.load(),
      onClose:()=>{if(this.api.token&&this.user&&this.verificationNeeded(this.user))this.render();},
    });
  }
  requestLogout(){
    if(this.readOnly())return;
    const online=truth(this.snapshot?.profile.online),carried=this.snapshot?.carried_count||0;
    this.modal('退出当前手机',`<p>${online?(carried?'你仍持有包裹。退出只结束本次手机会话，不会下线或转移订单，请及时重新登录完成配送。':'退出前将先下线，释放未取件任务。'):'退出后本机停止定位，并清除当前标签页的骑手会话。'}</p>${button(online&&!carried?'下线并退出':'确认退出','confirm-logout','primary')}`);
  }
  async logout(){
    if(this.busy)return;this.busy=true;this.lockControls();
    try{if(truth(this.snapshot?.profile.online)&&!this.snapshot.carried_count)await this.api.request('/api/couriers/me/availability',{method:'POST',body:{online:false}});}
    catch(error){this.busy=false;this.unlockControls();this.toast('未确认下线，已保留当前会话：'+error.message);await this.load();return;}
    this.stop();const revoked=await this.api.logout();this.user=null;this.snapshot=null;this.history={items:[],total:0};this.application=null;this.draft=null;this.busy=false;this.trackingWanted=false;this.login(revoked?'已退出当前手机':'已清除本机会话；未确认服务端注销，请留意会话到期时间');
  }
  bind(){
    this.doc.addEventListener('click',event=>{
      const el=event.target.closest('button,a');if(!el||!el.isConnected||this.busy)return;
      if(el.dataset.rPage){event.preventDefault();this.page=el.dataset.rPage;if(this.demo)this.render();else{this.load();this.schedule();}this.win.scrollTo(0,0);return;}
      if(el.dataset.rFilter){this.filter=el.dataset.rFilter;this.offset=0;if(this.demo){this.history={items:[],total:0};this.render();}else this.load();return;}
      if(el.dataset.rContact){openOrderContact({doc:this.doc,api:this.api,id:el.dataset.rContact,type:'contact'});return;}
      if(el.dataset.rClaim){if(!this.readOnly())this.perform('/api/couriers/me/offers/'+encodeURIComponent(el.dataset.rClaim)+'/claim',{}, {success:'接单成功'});return;}
      if(el.dataset.rChat){openOrderChat({doc:this.doc,api:this.api,id:el.dataset.rChat});return;}
      if(el.dataset.rOrder){this.detail(el.dataset.rOrder);return;}
      if(el.dataset.rReview){if(this.readOnly())return;this.modal('评价下单同学',`<form id="r-review-form" class="r-form" data-id="${esc(el.dataset.rReview)}"><p>双方都提交后，才会显示评分和留言。</p><fieldset class="r-rating"><legend>本次配送体验</legend>${[1,2,3,4,5].map(n=>`<label><input type="radio" name="score" value="${n}" ${n===5?'checked':''}><span>${n} ★</span></label>`).join('')}</fieldset><label class="r-field"><span>留言（选填）</span><textarea name="comment" maxlength="500" rows="3"></textarea></label><div class="r-form-error" role="alert"></div><button class="r-btn primary" type="submit">提交评价</button></form>`);return;}
      switch(el.dataset.rAction){
        case 'retry':this.start();break;
        case 'refresh':this.closeModal();if(this.demo)this.toast('当前为只读示例');else this.load();break;
        case 'profile':if(this.user&&!this.demo)this.profileDialog();break;
        case 'wallet':if(this.user&&this.health?.wallet_enabled)openWallet({api:this.api,doc:this.doc});break;
        case 'online':this.locate(true);break;
        case 'location':this.locate(false);break;
        case 'offline':this.offline();break;
        case 'confirm-offline':this.perform('/api/couriers/me/availability',{online:false},{success:'已下线，前台定位已停止'});break;
        case 'prepare-stop':this.prepareStop();break;
        case 'confirm-stop':this.submitStop(el);break;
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
    this.win.addEventListener('pagehide',()=>{this.closeModal();this.stop();});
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
    if(form.id==='r-phone-form'||form.id==='r-password-form'||form.id==='r-login-form'){
      this.busy=true;this.lockControls();const name=form.id==='r-phone-form'?'otp':form.id==='r-password-form'?'password':'code';
      const credential=name==='password'?String(input.get(name)||''):get(name);form.elements[name].value='';
      try{if(name==='otp')this.user=await this.api.loginWithPhone(get('phone'),credential);
        else if(name==='password')this.user=await this.api.loginWithPassword(get('username'),credential);
        else this.user=await this.api.login(credential);
        await this.load();this.schedule();
      }catch(error){const node=form.querySelector('[data-phone-feedback]')||this.$('#r-login-error');if(node){node.textContent=error.message;node.dataset.state='error';node.classList.remove('hidden');}}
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
