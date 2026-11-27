import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {startRiderApp,nextRiderAction} from '../admin/rider-app.js';
const windows=[];after(async()=>{for(const win of windows){await win.happyDOM.abort();win.close();}});
const response=(body,status=200)=>new Response(body===null?null:JSON.stringify(body),{status});
const baseTask={id:'TASK-1',status:'accepted',pickup_name:'核准快递站',delivery_name:'核准宿舍入口',pickup_longitude:120.004,pickup_latitude:30.002,delivery_longitude:120.001,delivery_latitude:30.004,pickup_code:'3-2-100',note:'门口交付',amount:2.5};
const route={coordinate_system:'WGS84',total_distance_m:500,estimated_duration_s:416.67,coordinates:[[120.004,30.002],[120.001,30.004]],stops:[{order_id:'TASK-1',kind:'pickup',segment_distance_m:0,segment_duration_s:0,eta_s:0},{order_id:'TASK-1',kind:'delivery',segment_distance_m:500,segment_duration_s:416.67,eta_s:416.67}]};
async function setup({verified=true,authenticated=true,snapshot,overrides={},demo=null}={}){
  const win=new Window({url:'https://localhost/rider.html'});windows.push(win);win.document.body.innerHTML='<div id="rider-app"></div><div id="rider-overlay"></div><div id="rider-toast"></div>';
  const data={user:{id:'R1',display_name:'骑手同学',roles:verified?['user','courier']:['user'],campus_student_verified:verified,student_id_masked:verified?'0000******0001':null},snapshot:structuredClone(snapshot||{profile:{online:true,longitude:120.004,latitude:30.002,location_sequence:7,location_at:Date.now()/1000,route_version:1},tasks:[baseTask],route,carried_count:0,capacity:5,location_stale:false}),history:{items:[],total:0},application:null};
  const calls=[],gps={requested:0,stopped:[],watch:null};
  const navigatorGeo={getCurrentPosition:ok=>{gps.requested++;ok({coords:{longitude:120.004,latitude:30.002,accuracy:10},timestamp:Date.now()});},watchPosition:ok=>{gps.watch=ok;return 0;},clearWatch:id=>{gps.stopped.push(id);gps.watch=null;}};
  Object.defineProperty(win.navigator,'geolocation',{value:navigatorGeo,configurable:true});
  const fetcher=async(path,options={})=>{
    const method=options.method||'GET',body=options.body?JSON.parse(options.body):undefined;calls.push({path,method,body});if(overrides[path])return overrides[path](options,body,data);
    if(path==='/health')return response({scope:'identity-and-orders-api',status:'ok',mock_login_enabled:true,data_mode:'real'});
    if(path==='/api/me')return response(data.user);
    if(path==='/api/auth/mock-login')return response({access_token:'rider-fixture-session'});
    if(path==='/api/auth/logout')return response(null,204);
    if(path==='/api/couriers/me/dashboard')return response(data.snapshot);
    if(path.startsWith('/api/couriers/me/history'))return response(data.history);
    if(path==='/api/courier-applications/me')return data.application?response(data.application):response({detail:'尚无申请'},404);
    if(path==='/api/courier-applications'){data.application={...body,student_id_masked:'0000******0001',status:'pending',submitted_at:Date.now()/1000};return response(data.application,201);}
    if(path==='/api/couriers/me/location'){Object.assign(data.snapshot.profile,body,{location_at:Date.now()/1000});data.snapshot.location_stale=false;return response(data.snapshot.profile);}
    if(path==='/api/couriers/me/availability'){data.snapshot.profile.online=body.online;return response(data.snapshot.profile);}
    if(path==='/api/graph')return response({features:[{geometry:{type:'LineString',coordinates:route.coordinates}}]});
    if(path.endsWith('/check'))return response({distance_m:10,wait_seconds:0});
    if(path.endsWith('/reviews')){data.history.items[0].reviewed=true;return response({},201);}
    if(path.startsWith('/api/orders/'))return response({...baseTask,status:data.snapshot.tasks[0]?.status||'delivered',events:[],reviews:[]});
    return response({detail:'not found'},404);
  };
  const api=new ApiClient({fetcher,storage:win.sessionStorage,sessionKey:'qinghe-rider-session-v1',requiredRole:null});if(authenticated)api.setToken('rider-fixture-session');
  const app=startRiderApp({win,client:api,demo});await app.ready;
  return {app,win,api,data,calls,gps,navigatorGeo,$:selector=>win.document.querySelector(selector),text:()=>win.document.querySelector('#rider-app').textContent};
}
const settle=()=>new Promise(r=>setTimeout(r,10));
async function finish(c){for(let i=0;i<100;i++){await settle();if(!c.app.busy&&!c.app.loading)return;}assert.fail('UI still busy');}
function submit(c,id){c.$('#'+id).dispatchEvent(new c.win.SubmitEvent('submit',{bubbles:true,cancelable:true}));}

test('phone workspace uses two bottom tabs, own task cards and one next-stop action',async()=>{
  const c=await setup();assert.equal(c.win.document.querySelectorAll('.r-bottom button').length,2);assert.equal(c.win.document.querySelectorAll('.r-task').length,1);assert.ok(c.text().includes('3-2-100'));assert.equal(c.$('.r-action-dock .primary').textContent,'我已到站，确认取件');assert.equal(c.gps.requested,0);
});
test('unverified users apply with a 14-digit string and keep leading zeros',async()=>{
  const c=await setup({verified:false});assert.ok(c.$('#r-cert-form'));assert.ok(!c.calls.some(v=>v.path==='/api/couriers/me/dashboard'));
  for(const [name,value] of Object.entries({student_id:'00000000000001',full_name:'申请同学',college:'本校学院',evidence_reference:'外部核验编号'}))c.$('#r-cert-form').elements[name].value=value;
  submit(c,'r-cert-form');await finish(c);const call=c.calls.find(v=>v.path==='/api/courier-applications');assert.equal(call.body.student_id,'00000000000001');assert.ok(c.text().includes('认证申请已提交'));assert.equal(c.gps.requested,0);
});
test('pending certification can become approved on refresh without relogin',async()=>{
  const c=await setup({verified:false});c.data.application={status:'pending',student_id_masked:'0000******0001',submitted_at:Date.now()/1000};await c.app.load();assert.ok(c.text().includes('认证申请已提交'));
  c.data.user.campus_student_verified=true;c.data.user.roles.push('courier');await c.app.load();assert.ok(c.$('.r-task'));assert.equal(c.$('#r-cert-form'),null);
});
test('online first obtains and uploads GPS, then requests availability',async()=>{
  const empty={profile:{online:false,longitude:null,latitude:null,location_sequence:-1,location_at:null},tasks:[],route:null,carried_count:0,capacity:5,location_stale:true};const c=await setup({snapshot:empty});c.$('[data-r-action="online"]').click();await finish(c);
  const writes=c.calls.filter(v=>v.method==='POST');assert.deepEqual(writes.map(v=>v.path),['/api/couriers/me/location','/api/couriers/me/availability']);assert.equal(writes[0].body.sequence,0);assert.equal(c.gps.requested,1);assert.equal(c.app.geo.watch,0);assert.ok(c.text().includes('前台定位中'));
});
test('denied GPS cannot put the rider online',async()=>{
  const c=await setup({snapshot:{profile:{online:false,location_sequence:-1},tasks:[],route:null,carried_count:0,capacity:5,location_stale:true}});c.navigatorGeo.getCurrentPosition=(_,fail)=>fail({code:1});c.$('[data-r-action="online"]').click();await finish(c);assert.ok(c.text().includes('定位权限被拒绝'));assert.equal(c.calls.filter(v=>v.path==='/api/couriers/me/availability').length,0);
});
test('pickup preflights fresh GPS and still requires a deliberate confirmation',async()=>{
  const c=await setup();c.$('[data-r-action="prepare-stop"]').click();await finish(c);assert.ok(c.$('.r-dialog'));assert.equal(c.gps.requested,1);assert.ok(c.calls.some(v=>v.path==='/api/couriers/me/location'));assert.ok(!c.calls.some(v=>v.path.endsWith('/pickup')));
  c.$('[data-r-action="confirm-stop"]').click();await finish(c);assert.equal(c.calls.filter(v=>v.path.endsWith('/pickup')).length,1);
});
test('a far pickup requires the three-second countdown and explicit confirmation',async()=>{
  const c=await setup({overrides:{'/api/orders/TASK-1/pickup/check':()=>response({distance_m:120,wait_seconds:3})}});
  c.$('[data-r-action="prepare-stop"]').click();await finish(c);
  const confirm=c.$('[data-r-action="confirm-stop"]');
  assert.ok(c.$('.r-dialog-body').textContent.includes('120 米'));
  assert.ok(confirm.disabled);assert.match(confirm.textContent,/3 秒/);
  confirm.click();assert.equal(c.calls.filter(v=>v.path.endsWith('/pickup')).length,0);
  await new Promise(resolve=>setTimeout(resolve,3100));
  assert.equal(confirm.disabled,false);
  confirm.click();await finish(c);
  assert.deepEqual(c.calls.find(v=>v.path.endsWith('/pickup')).body,{confirm_outside_radius:true});
});
test('only a distant delivery asks whether to continue and shows the measured distance',async()=>{
  const c=await setup();
  const stop={type:'deliver',name:'南区2号公寓',id:'TASK-1'};
  c.app.confirmStop(stop,{distance_m:663,wait_seconds:3});
  assert.match(c.$('.r-gps-warning').textContent,/当前位置距离送达点约 663 米，是否继续送达？/);
  assert.equal(c.$('[data-r-action="confirm-stop"]').textContent,'继续送达（3 秒）');
  assert.ok(c.$('[data-r-action="confirm-stop"]').disabled);
  c.app.confirmStop(stop,{distance_m:80,wait_seconds:0});
  assert.equal(c.$('.r-gps-warning'),null);
  assert.equal(c.$('[data-r-action="confirm-stop"]').textContent,'确认送达');
});
test('a changed next stop after GPS prevents confirming an old task',async()=>{
  const c=await setup({overrides:{'/api/couriers/me/location':async(_,body,data)=>{Object.assign(data.snapshot.profile,body);data.snapshot.tasks.push({...baseTask,id:'TASK-2'});data.snapshot.route.stops.unshift({...route.stops[0],order_id:'TASK-2'});return response(data.snapshot.profile);}}});
  c.$('[data-r-action="prepare-stop"]').click();await finish(c);assert.equal(c.$('[data-r-action="confirm-stop"]'),null);assert.ok(c.$('#rider-toast').textContent.includes('任务已更新'));assert.equal(c.calls.filter(v=>v.path.endsWith('/pickup')).length,0);
});
test('a carried parcel blocks offline before any API call',async()=>{
  const c=await setup();c.data.snapshot.carried_count=1;c.data.snapshot.tasks[0].status='picked';await c.app.load();c.$('[data-r-action="offline"]').click();assert.ok(c.$('#rider-toast').textContent.includes('仍持有包裹'));assert.equal(c.calls.filter(v=>v.path==='/api/couriers/me/availability').length,0);
});
test('delivered history cannot be reviewed until completed, then rating is a real API request',async()=>{
  const c=await setup();c.data.history={items:[{...baseTask,status:'delivered'}],total:1};c.$('[data-r-filter="delivered"]').click();await finish(c);assert.equal(c.$('[data-r-review]'),null);assert.ok(c.text().includes('用户确认完成后'));
  c.data.history.items[0].status='completed';c.$('[data-r-filter="completed"]').click();await finish(c);c.$('[data-r-review]').click();c.$('#r-review-form textarea').value='沟通顺畅';submit(c,'r-review-form');await finish(c);assert.deepEqual(c.calls.find(v=>v.path.endsWith('/reviews')).body,{score:5,comment:'沟通顺畅'});assert.equal(c.$('[data-r-review]'),null);
});
test('expired sessions remove tasks and stop GPS without touching administrator sessions',async()=>{
  const c=await setup();c.win.sessionStorage.setItem('qinghe-admin-session-v1','separate-admin-session');c.app.geo.start();c.api.fetcher=async()=>response({detail:'登录已失效'},401);await c.app.load();assert.equal(c.$('.r-task'),null);assert.ok(c.text().includes('会话已失效'));assert.equal(c.app.geo.watch,null);assert.equal(c.win.sessionStorage.getItem('qinghe-admin-session-v1'),'separate-admin-session');
});
test('hidden pages stop watch and polling instead of claiming background tracking',async()=>{
  const c=await setup();c.app.geo.start();c.app.trackingWanted=true;Object.defineProperty(c.win.document,'visibilityState',{value:'hidden',configurable:true});c.win.document.dispatchEvent(new c.win.Event('visibilitychange'));assert.equal(c.app.geo.watch,null);assert.deepEqual(c.gps.stopped,[0]);
});
test('the rider has task actions and no navigation map, and task names are escaped',async()=>{
  const c=await setup();c.data.snapshot.tasks[0].pickup_name='<img src=x onerror=bad()>';await c.app.load();assert.equal(c.$('.r-task img'),null);assert.ok(c.text().includes('<img src=x onerror=bad()>'));assert.equal(c.$('[data-r-page="route"]'),null);assert.equal(c.$('[data-r-map]'),null);assert.ok(c.$('[data-r-action="prepare-stop"]'));
});
test('failed reads retain a marked snapshot and disable the next-stop action',async()=>{
  const c=await setup();c.api.fetcher=async()=>response({detail:'后台暂不可用'},503);await c.app.load();assert.ok(c.text().includes('显示上次记录'));assert.equal(c.$('.r-action-dock button').disabled,true);assert.ok(c.$('.r-task'));
});
test('the next-action model never permits skipping delivery state or acting on a later stop',()=>{
  const snapshot={tasks:[{...baseTask,status:'picked'}],route:{stops:[{order_id:'TASK-1',kind:'delivery'}]}};assert.equal(nextRiderAction(snapshot).type,'start-delivery');snapshot.tasks[0].status='delivering';assert.equal(nextRiderAction(snapshot).type,'deliver');snapshot.route.stops[0].order_id='other';assert.equal(nextRiderAction(snapshot),null);
});
test('a certification write error survives rendering with the entered values',async()=>{
  const c=await setup({verified:false,overrides:{'/api/courier-applications':async()=>response({detail:'材料引用需要核实'},422)}});
  for(const [name,value] of Object.entries({student_id:'00000000000001',full_name:'申请同学',college:'本校学院',evidence_reference:'材料引用'}))c.$('#r-cert-form').elements[name].value=value;
  submit(c,'r-cert-form');await finish(c);assert.ok(c.$('.r-form-error').textContent.includes('材料引用需要核实'));assert.equal(c.$('[name="student_id"]').value,'00000000000001');
});
test('a double tap on stop confirmation cannot produce duplicate requests',async()=>{
  const c=await setup();c.$('[data-r-action="prepare-stop"]').click();await finish(c);const confirm=c.$('[data-r-action="confirm-stop"]');confirm.click();confirm.click();await finish(c);assert.equal(c.calls.filter(v=>v.path.endsWith('/pickup')).length,1);
});
test('read-only phone demo never requests GPS or mutates business APIs',async()=>{
  const demo={user:{id:'DEMO',display_name:'示例同学',campus_student_verified:true},snapshot:{profile:{online:true,location_at:null,location_sequence:-1},tasks:[baseTask],route,capacity:5,carried_count:0,location_stale:true},graph:{features:[{geometry:{type:'LineString',coordinates:route.coordinates}}]}};
  const c=await setup({demo});c.$('[data-r-action="prepare-stop"]').click();assert.ok(c.$('#rider-toast').textContent.includes('只读手机示例'));assert.equal(c.calls.length,0);assert.equal(c.gps.requested,0);c.$('[data-r-page="me"]').click();assert.ok(c.text().includes('虚构认证状态'));
});
test('rider and administrator credentials are isolated in the same tab',async()=>{
  const c=await setup({verified:false,authenticated:false});c.win.sessionStorage.setItem('qinghe-admin-session-v1','admin-session-retained');
  c.$('#r-login-form [name="code"]').value='ordinary-user-code';submit(c,'r-login-form');await finish(c);assert.ok(c.$('#r-cert-form'));assert.equal(c.win.sessionStorage.getItem('qinghe-rider-session-v1'),'rider-fixture-session');assert.equal(c.win.sessionStorage.getItem('qinghe-admin-session-v1'),'admin-session-retained');
});
