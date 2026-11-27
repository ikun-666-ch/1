import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {startLiveApp} from '../admin/live-app.js';
import {routeSvg} from '../admin/live-map.js';
const response=(body,status=200)=>new Response(body===null?null:JSON.stringify(body),{status});
const graph={type:'FeatureCollection',coordinate_system:'WGS84',example:false,features:[{type:'Feature',geometry:{type:'LineString',coordinates:[[108.91,34.17],[108.92,34.18]]}}]};
const order={id:'actual-order-001',owner_id:'owner-1',pickup_name:'已核准站点',delivery_name:'已核准宿舍',status:'accepted',payment_status:'paid',amount:2.5,created_at:1700000000,distance_m:700,events:[],reviews:[]};
const settings={id:1,version:1,capacity:5,walking_speed_mps:1.2,base_price:2,included_distance_m:500,step_distance_m:500,step_price:0.5};
async function setup(overrides={}){
  const win=new Window({url:'http://localhost:8000/?mode=live'});win.document.body.innerHTML='<div id="app"></div><div id="overlay"></div><div id="toast"></div>';
  const calls=[];const data={
    '/health':{scope:'identity-and-orders-api',status:'ok',mock_login_enabled:true,data_mode:'real'},
    '/api/me':{id:'admin-1',display_name:'校园管理员',roles:['user','admin']},
    '/api/admin/stats':{orders:{pending:0,accepted:1},applications:{pending:1},online_couriers:0,verified_couriers:1,mock_net_collected:2.5,daily_orders:[{date:'2026-11-01',count:1}]},
    '/api/graph':graph,'/api/admin/pois':{items:[]},'/api/admin/couriers':{items:[{user_id:'rider-1',display_name:'认证同学',online:false,longitude:null,latitude:null,load_count:0,task_count:0}]},
    '/api/admin/dispatch/routes':{items:[]},'/api/orders':{items:[order],total:1},'/api/orders/actual-order-001':order,
    '/api/admin/courier-applications':{total:1,items:[{id:'application-1',full_name:'待审同学',college:'测试学院',student_id_masked:'0000******0001',status:'pending',submitted_at:1700000000}]},
    '/api/admin/courier-applications/application-1':{id:'application-1',full_name:'待审同学',college:'测试学院',student_id:'00000000000001',status:'pending',evidence_reference:'材料引用',evidence_type:'student_card',version:3,campus:'西安欧亚学院',audit:[]},
    '/api/admin/users':{total:1,items:[{id:'user-1',display_name:'普通同学',role:'user',disabled:false,campus_student_verified:false}]},
    '/api/admin/users/user-1':{id:'user-1',display_name:'普通同学',role:'user',disabled:false,audits:[]},
    '/api/admin/settings':settings,'/api/admin/capabilities':{cache:{configured_backend:'memory',redis_available:false}},
    ...overrides
  };
  const fetcher=async(path,options={})=>{
    calls.push({path,method:options.method||'GET',body:options.body?JSON.parse(options.body):undefined});
    const key=Object.hasOwn(data,path)?path:path.split('?')[0];
    const value=data[key];
    if(typeof value==='function')return value(options,path);
    if(options.method&&options.method!=='GET')return response({});
    return value===undefined?response({detail:'not found'},404):response(value);
  };
  const api=new ApiClient({fetcher,storage:win.sessionStorage});api.setToken('fixture-admin-session');
  const app=startLiveApp({win,client:api});await app.ready;
  return {win,app,api,calls,data,$:s=>win.document.querySelector(s),text:()=>win.document.querySelector('#app').textContent};
}
const settle=()=>new Promise(resolve=>setTimeout(resolve,5));
async function nav(ctx,page){ctx.$(`[data-live-nav="${page}"]`).click();await settle();}
function submit(ctx,id,button){const form=ctx.$('#'+id);form.dispatchEvent(new ctx.win.SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:button}));}

test('connected dashboard displays actual totals and never reads demo localStorage',async()=>{
  const c=await setup();assert.equal(c.win.document.querySelectorAll('nav [data-live-nav]').length,8);
  assert.ok(c.text().includes('累计订单'));assert.ok(c.text().includes('¥2.50'));assert.ok(c.text().includes('实际业务记录'));assert.ok(!c.text().includes('本日示例订单'));
  c.win.localStorage.setItem('qinghe-admin-v1',JSON.stringify({orders:[{id:'demo-poison'}]}));await c.app.load();assert.ok(!c.text().includes('demo-poison'));
  assert.ok(c.$('[data-live-map] svg'));assert.equal(c.$('[data-live-map] svg circle'),null);
  assert.ok(c.calls.every(v=>v.path!=='/api/admin/dispatch/routes'));
  c.data['/api/admin/couriers'].items[0]={user_id:'rider-1',display_name:'在线骑手',online:true,longitude:108.91,latitude:34.17,location_at:1700000000,task_count:1};
  await nav(c,'locations');
  assert.equal(c.$('[data-live-map] circle title').textContent,'在线骑手');
  assert.equal(c.$('[data-live-action="replan"]'),null);
  assert.ok(c.text().includes('最近上报'));
  c.win.clearTimeout(c.app.locationTimer);
});
test('mobile navigation closes its drawer and order search is performed on the server',async()=>{
  const c=await setup();c.$('[data-live-action="menu"]').click();assert.ok(c.$('.sidebar.open'));await nav(c,'orders');assert.equal(c.$('.sidebar.open'),null);
  assert.ok(c.$('.live-desktop'));assert.ok(c.$('.live-mobile .mobile-order-card'));
  c.$('#order-query [name="query"]').value='站点 & ID';submit(c,'order-query');await settle();assert.ok(c.calls.some(v=>v.path.includes('q=%E7%AB%99%E7%82%B9+%26+ID')));
});
test('order details and cancellation call API only after a reason is provided',async()=>{
  const c=await setup();await nav(c,'orders');c.$('[data-live-order]').click();await settle();assert.ok(c.$('.live-dialog.drawer'));c.$('[data-live-cancel]').click();
  submit(c,'live-reason-form');await settle();assert.equal(c.calls.filter(v=>v.method==='POST').length,0);
  c.$('#live-reason-form textarea').value='用户申请取消';submit(c,'live-reason-form');await settle();
  const call=c.calls.find(v=>v.path==='/api/orders/actual-order-001/cancel');assert.deepEqual(call.body,{reason:'用户申请取消'});assert.equal(c.$('.live-dialog'),null);
});
test('certification approval requires explicit attestation and sends the original version',async()=>{
  const c=await setup();await nav(c,'couriers');assert.ok(!c.text().includes('00000000000001'));c.$('[data-live-application]').click();await settle();
  const approve=c.$('#live-review-form [value="approved"]');submit(c,'live-review-form',approve);await settle();assert.ok(c.$('.live-form-error').textContent.includes('本校在读'));assert.equal(c.calls.filter(v=>v.method==='POST').length,0);
  c.$('#live-review-form [name="verified"]').checked=true;submit(c,'live-review-form',approve);await settle();
  const call=c.calls.find(v=>v.path.endsWith('/review'));assert.equal(call.body.expected_version,3);assert.equal(call.body.campus_student_verified,true);assert.equal(call.body.decision,'approved');
});
test('rejection validates reason without granting enrollment',async()=>{
  const c=await setup();await nav(c,'couriers');c.$('[data-live-application]').click();await settle();const reject=c.$('#live-review-form [value="rejected"]');
  submit(c,'live-review-form',reject);await settle();assert.ok(c.$('.live-form-error').textContent.includes('驳回原因'));
  c.$('#live-review-form textarea').value='材料无法核实';submit(c,'live-review-form',reject);await settle();const call=c.calls.find(v=>v.path.endsWith('/review'));assert.equal(call.body.campus_student_verified,false);assert.equal(call.body.reason,'材料无法核实');
});
test('version conflict preserves edited rules and does not retry or save locally',async()=>{
  const c=await setup();await nav(c,'settings');c.data['/api/admin/settings']=options=>options.method==='PUT'?response({detail:'配置版本已变化'},409):response(settings);
  // Happy DOM applies a floating remainder to decimal steps; the browser-valid values below are supplied by the API.
  for(const name of ['walking_speed_mps','base_price','step_price'])c.$(`[name="${name}"]`).step='any';
  c.$('#live-settings-form [name="capacity"]').value='7';submit(c,'live-settings-form');await settle();
  assert.ok(c.$('.live-form-error').textContent.includes('配置版本已变化'),JSON.stringify({calls:c.calls.slice(-3),invalid:[...c.$('#live-settings-form').elements].filter(e=>e.checkValidity&&!e.checkValidity()).map(e=>({name:e.name,message:e.validationMessage,value:e.value}))}));assert.equal(c.$('[name="capacity"]').value,'7');assert.equal(c.calls.filter(v=>v.method==='PUT').length,1);assert.equal(c.win.localStorage.length,0);
});
test('pending POI has blank coordinates and map selection does not auto-verify or enable it',async()=>{
  const c=await setup();await nav(c,'pois');assert.equal(c.$('[name="longitude"]').value,'');assert.equal(c.$('[name="latitude"]').value,'');
  c.app.pickPoint({longitude:108.92,latitude:34.18});assert.equal(c.$('[name="longitude"]').value,'108.9200000');assert.equal(c.$('[name="coordinates_verified"]').checked,false);assert.equal(c.$('[name="routing_enabled"]').checked,false);
  c.$('[name="id"]').value='NEW';c.$('[name="name"]').value='待核实入口';c.$('[name="source"]').value='实地记录';c.$('[name="routing_enabled"]').checked=true;
  c.$('[name="longitude"]').value='';c.$('[name="latitude"]').value='';
  submit(c,'live-poi-form');await settle();assert.ok(c.$('.live-form-error').textContent.includes('经纬度'));
  assert.equal(c.calls.filter(v=>v.method==='PUT').length,0);
  c.app.pickPoint({longitude:108.92,latitude:34.18});
  submit(c,'live-poi-form');await settle();assert.ok(c.$('.live-form-error').textContent.includes('人工核实'));
  assert.equal(c.calls.filter(v=>v.method==='PUT').length,0);
  c.$('[name="coordinates_verified"]').checked=true;
  c.data['/api/admin/pois']=options=>response({...JSON.parse(options.body),version:1,routing_enabled:true});
  const form=c.$('#live-poi-form');
  const event=new c.win.SubmitEvent('submit',{bubbles:false,cancelable:true});
  assert.equal(form.dispatchEvent(event),false);
  await settle();
  assert.equal(c.app.page,'pois');
  assert.equal(c.$('[name="expected_version"]').value,'1');
  assert.equal(c.$('[name="longitude"]').value,'108.92');
  assert.ok(c.$('[data-live-poi="NEW"]').textContent.includes('已启用'));
  assert.ok(c.$('#toast').textContent.includes('点位已保存'));
  assert.equal(c.calls.filter(v=>v.path==='/api/graph').length,2);
});
test('user suspension requires reason and submits an actual boolean',async()=>{
  const c=await setup();await nav(c,'users');c.$('[data-live-user]').click();await settle();c.$('#live-account-form textarea').value='资料审核期间停用';submit(c,'live-account-form');await settle();
  const call=c.calls.find(v=>v.path==='/api/admin/users/user-1/state');assert.deepEqual(call.body,{disabled:true,reason:'资料审核期间停用'});
});
test('401 removes private views and returns to login without demo fallback',async()=>{
  const c=await setup();c.data['/api/orders']=()=>response({detail:'登录已失效'},401);c.app.navigate('orders');await settle();assert.ok(c.text().includes('登录已过期'));assert.ok(c.$('#live-login-form'));assert.equal(c.$('nav'),null);assert.equal(c.api.token,'');assert.ok(!c.text().includes('示例园区'));
});
test('an old response cannot replace a newly selected page',async()=>{
  const c=await setup();let release;c.data['/api/orders']=()=>new Promise(resolve=>{release=resolve;});c.app.navigate('orders');c.app.navigate('users');await settle();assert.ok(c.text().includes('普通同学'));
  release(response({items:[{...order,pickup_name:'不应出现的旧响应'}],total:1}));await settle();assert.ok(c.text().includes('普通同学'));assert.ok(!c.text().includes('不应出现的旧响应'));
});
test('an API failure is visible and never filled with sample orders',async()=>{
  const c=await setup();c.data['/api/orders']=()=>response({detail:'后台暂不可用'},503);await nav(c,'orders');assert.ok(c.text().includes('后台暂不可用'));assert.equal(c.$('.mobile-order-card'),null);assert.ok(c.$('[data-live-action="refresh"]'));
});
test('server-supplied names are escaped in tables and maps',async()=>{
  const c=await setup({'/api/orders':{items:[{...order,pickup_name:'<img src=x onerror=alert(1)>'}],total:1}});await nav(c,'orders');assert.equal(c.$('main img'),null);assert.ok(c.text().includes('<img src=x onerror=alert(1)>'));
  const svg=routeSvg(graph,[{routing_enabled:true,longitude:108.91,latitude:34.17,type:'pickup',name:'<script>bad</script>'}],[],[]);assert.ok(!svg.includes('<script>'));assert.ok(svg.includes('&lt;script&gt;'));
});
test('modal keyboard focus is trapped and Escape closes it',async()=>{
  const c=await setup();await nav(c,'orders');c.$('[data-live-order]').click();await settle();const modal=c.$('.live-dialog');modal.focus();c.win.document.dispatchEvent(new c.win.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));assert.equal(c.win.document.activeElement,c.$('[data-live-action="close-modal"]'));
  c.win.document.dispatchEvent(new c.win.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(c.$('.live-dialog'),null);
});
