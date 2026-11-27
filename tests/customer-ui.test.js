import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {PendingOrder} from '../admin/customer-intent.js';
import {startCustomerApp,usablePois,customerOrderLabel} from '../admin/customer-app.js';
import {customerPreview} from '../admin/customer-entry.js';
const windows=[];after(async()=>{for(const win of windows){await win.happyDOM.abort();win.close();}});
const response=(body,status=200)=>new Response(body===null?null:JSON.stringify(body),{status});
const points=[{id:'P1',name:'核准快递站',type:'pickup',longitude:120.004,latitude:30.002,routing_enabled:true},{id:'P2',name:'另一取件站',type:'pickup',longitude:120,latitude:30.002,routing_enabled:true},{id:'D1',name:'核准宿舍',type:'delivery',longitude:120.001,latitude:30.004,routing_enabled:true},{id:'PENDING',name:'入口待核准',type:'pickup',longitude:null,latitude:null,routing_enabled:false}];
const base={id:'ORDER-0001',owner_id:'OWNER',pickup_name:'核准快递站',delivery_name:'核准宿舍',pickup_code:'000123',note:'入口交付',amount:2.5,distance_m:511,payment_status:'unpaid',status:'pending',pricing_version:1,created_at:1700000000,events:[],reviews:[]};
async function setup({authenticated=true,pois=points,overrides={},demo=null,storage}={}){
  const win=new Window({url:'https://localhost/customer.html'});windows.push(win);win.document.body.innerHTML='<div id="customer-app"></div><div id="customer-overlay"></div><div id="customer-toast"></div>';
  const data={user:{id:'OWNER',display_name:'校园同学',roles:['user']},pois:structuredClone(pois),orders:[],quote:{amount:2.5,distance_m:511,pricing_version:1,pricing:{base_price:2,included_distance_m:500,step_distance_m:500,step_price:0.5}},createdPrice:2.5};
  const calls=[],records=new Map();let gps=0;Object.defineProperty(win.navigator,'geolocation',{value:{getCurrentPosition:()=>{gps++;throw Error('customer must not use GPS');}},configurable:true});
  const fetcher=async(path,options={})=>{
    const method=options.method||'GET',body=options.body?JSON.parse(options.body):undefined,key=options.headers?.['Idempotency-Key'];calls.push({path,method,body,key});if(overrides[path])return overrides[path](options,body,data,records);
    if(path==='/health')return response({scope:'identity-and-orders-api',status:'ok',mock_login_enabled:true,data_mode:'real'});
    if(path==='/api/me')return response(data.user);
    if(path==='/api/auth/mock-login')return response({access_token:'customer-fixture-session'});
    if(path==='/api/auth/logout')return response(null,204);
    if(path==='/api/pois')return response({items:data.pois});
    if(path==='/api/customer/summary')return response({counts:{total:data.orders.length,unpaid:data.orders.filter(o=>o.payment_status==='unpaid'&&o.status==='pending').length,active:0,delivered:0,completed:0,cancelled:0}});
    if(path==='/api/customer/orders/quote')return response(data.quote);
    if(path==='/api/customer/orders'&&method==='POST'){let order=records.get(key);if(!order){order={...structuredClone(base),amount:data.createdPrice};records.set(key,order);data.orders.unshift(order);}return response(order,201);}
    if(path.startsWith('/api/customer/order-requests/')){const order=records.get(path.split('/').at(-1));return order?response(order):response({detail:'尚未找到订单'},404);}
    if(path.startsWith('/api/customer/orders?'))return response({items:data.orders,total:data.orders.length});
    if(path==='/api/graph')return response({features:[{geometry:{type:'LineString',coordinates:[[120.004,30.002],[120.001,30.004]]}}]});
    if(path.startsWith('/api/customer/orders/')){
      const id=path.split('/')[4],order=data.orders.find(o=>o.id===id);if(!order)return response({detail:'不存在'},404);
      if(path.endsWith('/tracking'))return response({pickup:points[0],delivery:points[2],coordinates:[[120.004,30.002],[120.001,30.004]],coordinate_system:'WGS84',path_kind:'own_order_shortest_reference',courier:order.status==='delivered'||order.status==='completed'?{display_name:'核验骑手',campus_student_verified:true,location:null,location_status:'not_shared_after_delivery'}:order.status==='delivering'?{display_name:'核验骑手',campus_student_verified:true,location:{longitude:120.004,latitude:30.002},location_at:1700000000,location_status:'available'}:null});
      if(path.endsWith('/mock-pay')){order.payment_status='paid';return response(order);}
      if(path.endsWith('/cancel')){if(['picked','delivering'].includes(order.status))return response({detail:'已取件不可取消'},409);order.status='cancelled';if(order.payment_status==='paid')order.payment_status='refunded';return response(order);}
      if(path.endsWith('/confirm')){order.status='completed';return response(order);}
      if(path.endsWith('/reviews')){order.reviewed=true;order.can_review=false;order.reviews_published=false;return response({},201);}
      return response(order);
    }
    return response({detail:'not found'},404);
  };
  const tab=storage||win.sessionStorage;const api=new ApiClient({fetcher,storage:tab,sessionKey:'qinghe-customer-session-v1',requiredRole:null});if(authenticated)api.setToken('customer-fixture-session');
  const intent=new PendingOrder({storage:tab,keyFactory:()=>'customer-key-0001'});const app=startCustomerApp({win,client:api,intent,demo});await app.ready;
  return {win,app,api,intent,data,records,calls,$:selector=>win.document.querySelector(selector),text:()=>win.document.querySelector('#customer-app').textContent,gps:()=>gps};
}
const settle=()=>new Promise(resolve=>setTimeout(resolve,10));
async function done(c){for(let i=0;i<100;i++){await settle();if(!c.app.busy&&!c.app.loading&&!c.app.quoteLoading)return;}assert.fail('customer UI remains busy');}
function submit(c,id){c.$('#'+id).dispatchEvent(new c.win.SubmitEvent('submit',{bubbles:true,cancelable:true}));}
async function createForm(c){await c.app.navigate('create');c.$('[name="pickup_poi_id"]').value='P1';c.$('[name="pickup_poi_id"]').dispatchEvent(new c.win.Event('change',{bubbles:true}));c.$('[name="delivery_poi_id"]').value='D1';c.$('[name="delivery_poi_id"]').dispatchEvent(new c.win.Event('change',{bubbles:true}));await done(c);}
async function created(c){await createForm(c);submit(c,'c-create-form');await done(c);}

test('phone home has three tabs, enabled-point counts and no location request',async()=>{const c=await setup();assert.equal(c.win.document.querySelectorAll('.c-bottom button').length,3);assert.ok(c.text().includes('2 个已启用取件点'));assert.ok(c.text().includes('1 个已启用送达点'));assert.equal(c.gps(),0);assert.equal(c.calls.filter(v=>v.method==='POST').length,0);});
test('unverified entry points never become order options',async()=>{const c=await setup();await c.app.navigate('create');assert.equal(c.$('option[value="PENDING"]'),null);assert.equal(c.$('#c-create-form [type="submit"]').disabled,true);});
test('no real points shows an unavailable state instead of substituting examples',async()=>{const c=await setup({pois:[points[3]]});await c.app.navigate('create');assert.ok(c.text().includes('当前没有完整'));assert.equal(c.$('option[value="P1"]'),null);assert.equal(c.$('#c-create-form [type="submit"]').disabled,true);});
test('quote comes from the server and creation cannot inject a price',async()=>{const c=await setup();await createForm(c);assert.ok(c.text().includes('¥2.50'));c.$('[name="pickup_code"]').value='000123';c.$('[name="note"]').value='入口交付';submit(c,'c-create-form');await done(c);const call=c.calls.find(v=>v.path==='/api/customer/orders'&&v.method==='POST');assert.equal(call.key,'customer-key-0001');assert.deepEqual(call.body,{pickup_poi_id:'P1',delivery_poi_id:'D1',pickup_code:'000123',note:'入口交付'});assert.equal(c.app.order.payment_status,'unpaid');assert.equal(c.calls.filter(v=>v.path.endsWith('/mock-pay')).length,0);});
test('a changed authoritative price is displayed before a separate payment confirmation',async()=>{const c=await setup();c.data.createdPrice=10;await created(c);assert.ok(c.text().includes('报价已更新'));c.$('[data-c-action="pay"]').click();assert.ok(c.$('.c-pay-amount').textContent.includes('¥10.00'));assert.equal(c.calls.filter(v=>v.path.endsWith('/mock-pay')).length,0);c.$('[data-c-action="confirm-pay"]').click();await done(c);assert.equal(c.app.order.payment_status,'paid');assert.ok(!c.text().includes('报价已更新'));});
test('double taps cannot duplicate an order or a payment',async()=>{const c=await setup();await createForm(c);submit(c,'c-create-form');submit(c,'c-create-form');await done(c);assert.equal(c.calls.filter(v=>v.path==='/api/customer/orders'&&v.method==='POST').length,1);c.$('[data-c-action="pay"]').click();const pay=c.$('[data-c-action="confirm-pay"]');pay.click();pay.click();await done(c);assert.equal(c.calls.filter(v=>v.path.endsWith('/mock-pay')).length,1);});
test('a lost creation response is recovered with a GET and the original key',async()=>{const c=await setup({overrides:{'/api/customer/orders':async(options,body,data,records)=>{const order={...structuredClone(base)};records.set(options.headers['Idempotency-Key'],order);data.orders=[order];throw Error('response lost');}}});await created(c);assert.equal(c.app.page,'detail');assert.equal(c.app.order.id,'ORDER-0001');assert.equal(c.calls.filter(v=>v.method==='POST'&&v.path==='/api/customer/orders').length,1);assert.ok(c.calls.some(v=>v.path==='/api/customer/order-requests/customer-key-0001'));assert.equal(c.intent.read('OWNER'),null);});
test('unknown creation keeps a frozen, owner-bound recovery request for explicit retry',async()=>{const c=await setup({overrides:{'/api/customer/orders':async()=>{throw Error('offline');}}});await created(c);assert.ok(c.intent.read('OWNER'));assert.ok(c.$('#c-create-form fieldset').disabled);assert.equal(c.calls.filter(v=>v.path==='/api/customer/orders').length,1);c.$('[data-c-action="resume"]').click();await done(c);assert.ok(c.$('[data-c-action="retry-create"]'));assert.equal(c.calls.filter(v=>v.path==='/api/customer/orders').length,1);});
test('old quote results cannot replace the latest selection',async()=>{
  const held=[];const c=await setup({overrides:{'/api/customer/orders/quote':(options,body)=>new Promise(resolve=>held.push({body,resolve}))}});
  await c.app.navigate('create');c.$('[name="pickup_poi_id"]').value='P1';c.$('[name="delivery_poi_id"]').value='D1';const first=c.app.requestQuote();
  c.$('[name="pickup_poi_id"]').value='P2';const second=c.app.requestQuote();assert.equal(held.length,2);
  // Happy DOM mis-parses a later selected option inside a fieldset. Supply the browser's selected value, leaving application markup and logic unchanged.
  assert.ok(c.$('option[value="P2"]').hasAttribute('selected'));c.$('[name="pickup_poi_id"]').value='P2';
  held[1].resolve(response({amount:8,distance_m:600,pricing_version:1}));await second;
  held[0].resolve(response({amount:2,distance_m:300,pricing_version:1}));await first;
  assert.equal(c.app.quote.amount,8);assert.equal(c.app.draft.pickup_poi_id,'P2');assert.equal(held[1].body.pickup_poi_id,'P2');
});
test('order filters and pagination are server requests',async()=>{const c=await setup();c.$('[data-c-filter="unpaid"]').click();await done(c);assert.ok(c.calls.some(v=>v.path.includes('filter=unpaid')));assert.ok(c.calls.every(v=>!v.path.startsWith('/api/admin/')));});
test('cancel records a simulated refund only after confirmation',async()=>{const c=await setup();await created(c);c.data.orders[0].payment_status='paid';await c.app.load();c.$('[data-c-action="cancel"]').click();assert.equal(c.calls.filter(v=>v.path.endsWith('/cancel')).length,0);c.$('#c-cancel-form textarea').value='取件信息有误';submit(c,'c-cancel-form');await done(c);assert.equal(c.app.order.status,'cancelled');assert.equal(c.app.order.payment_status,'refunded');assert.deepEqual(c.calls.find(v=>v.path.endsWith('/cancel')).body,{reason:'取件信息有误'});});
test('picked orders have no cancel action and delivered orders require receipt confirmation',async()=>{const c=await setup();await created(c);c.data.orders[0].status='picked';c.data.orders[0].payment_status='paid';await c.app.load();assert.equal(c.$('[data-c-action="cancel"]'),null);assert.equal(c.$('[data-c-action="confirm"]'),null);c.data.orders[0].status='delivered';await c.app.load();c.$('[data-c-action="confirm"]').click();assert.equal(c.calls.filter(v=>v.path.endsWith('/confirm')).length,0);c.$('[data-c-action="confirm-receipt"]').click();await done(c);assert.equal(c.app.order.status,'completed');});
test('completed orders can be rated once, and reviews appear only after both submit',async()=>{
  const c=await setup();await created(c);
  const order=c.data.orders[0];
  Object.assign(order,{status:'completed',payment_status:'paid',can_review:true,reviewed:false});
  await c.app.load();c.$('[data-c-action="review"]').click();
  c.$('#c-review-form textarea').value='送达及时';
  submit(c,'c-review-form');await done(c);
  assert.deepEqual(c.calls.find(v=>v.path.endsWith('/reviews')).body,{score:5,comment:'送达及时'});
  assert.equal(c.$('[data-c-action="review"]'),null);
  assert.match(c.text(),/评价已提交，等骑手提交/);
  assert.doesNotMatch(c.text(),/送达及时/);
  order.reviews=[{reviewer_id:'OWNER',score:5,comment:'送达及时'},{reviewer_id:'RIDER',score:4,comment:'沟通及时'}];
  order.reviews_published=true;
  await c.app.load();
  assert.match(c.text(),/双方评价/);
  assert.match(c.text(),/沟通及时/);
});
test('the order map shows only the assigned rider and removes the marker after delivery',async()=>{
  const c=await setup();await created(c);
  c.data.orders[0].status='delivering';await c.app.load();
  assert.equal(c.$('[data-c-map] circle title').textContent,'核验骑手');
  assert.equal(c.win.document.querySelectorAll('[data-c-map] polyline').length,1,'only the fallback basemap is present');
  c.$('[data-c-action="toggle-map"]').click();assert.equal(c.$('[data-c-map]'),null);
  c.$('[data-c-action="toggle-map"]').click();assert.ok(c.$('[data-c-map] circle'));
  c.data.orders[0].status='delivered';await c.app.load();
  assert.equal(c.app.tracking.courier.location,null);
  assert.equal(c.$('[data-c-map]'),null);
  assert.ok(c.text().includes('本单送达后停止展示骑手位置'));
});
test('expired customer sessions clear private views without erasing other roles',async()=>{const c=await setup();c.win.sessionStorage.setItem('qinghe-admin-session-v1','admin-separate');c.win.sessionStorage.setItem('qinghe-rider-session-v1','rider-separate');c.api.fetcher=async()=>response({detail:'登录已失效'},401);await c.app.load();assert.equal(c.$('.c-bottom'),null);assert.ok(c.text().includes('会话已失效'));assert.equal(c.win.sessionStorage.getItem('qinghe-admin-session-v1'),'admin-separate');assert.equal(c.win.sessionStorage.getItem('qinghe-rider-session-v1'),'rider-separate');});
test('server names and notes are escaped',async()=>{const c=await setup();await created(c);c.data.orders[0].pickup_name='<img src=x onerror=bad()>';c.data.orders[0].note='<script>bad()</script>';await c.app.load();assert.equal(c.$('.c-content img'),null);assert.equal(c.$('.c-content script'),null);assert.ok(c.text().includes('<script>bad()</script>'));});
test('back-forward cache recovery unfreezes controls and reads state without creating again',async()=>{const c=await setup();c.app.busy=true;c.app.quoteLoading=true;c.app.lock();c.win.dispatchEvent(new c.win.Event('pagehide'));const event=new c.win.Event('pageshow');Object.defineProperty(event,'persisted',{value:true});c.win.dispatchEvent(event);await done(c);assert.equal(c.app.busy,false);assert.equal(c.app.quoteLoading,false);assert.equal(c.calls.filter(v=>v.path==='/api/customer/orders'&&v.method==='POST').length,0);});
test('preview mode is explicit and source order labels distinguish unpaid orders',()=>{assert.equal(customerOrderLabel(base),'待模拟付款');assert.equal(customerOrderLabel({...base,payment_status:'paid'}),'等待接单');assert.equal(usablePois(points,'pickup').length,2);assert.equal(customerPreview({location:{href:'https://example/customer.html?mode=live'},document:{querySelector:()=>({content:'static-preview'})}}),false);});
test('customer login accepts an ordinary user while preserving administrator and rider sessions',async()=>{const c=await setup({authenticated:false});c.win.sessionStorage.setItem('qinghe-admin-session-v1','admin-kept');c.win.sessionStorage.setItem('qinghe-rider-session-v1','rider-kept');c.$('#c-login-form [name="code"]').value='ordinary-customer-code';submit(c,'c-login-form');await done(c);assert.ok(c.$('.c-bottom'));assert.equal(c.win.sessionStorage.getItem('qinghe-customer-session-v1'),'customer-fixture-session');assert.equal(c.win.sessionStorage.getItem('qinghe-admin-session-v1'),'admin-kept');assert.equal(c.win.sessionStorage.getItem('qinghe-rider-session-v1'),'rider-kept');});
test('read-only sample checkout never creates or pays an order',async()=>{const demo={user:{id:'DEMO',display_name:'示例同学'},pois:points,summary:{counts:{total:0}},orders:{items:[],total:0},details:{},tracking:null,graph:{features:[]},quote:{amount:2.5,distance_m:511,pricing_version:1}};const c=await setup({demo});await createForm(c);submit(c,'c-create-form');await done(c);assert.equal(c.calls.length,0);assert.equal(c.gps(),0);assert.ok(c.$('#customer-toast').textContent.includes('只读手机示例'));});
test('a definite validation error preserves input but releases the recovery request',async()=>{const c=await setup({overrides:{'/api/customer/orders':async()=>response({detail:'取送点未启用'},422)}});await created(c);assert.equal(c.intent.read('OWNER'),null);assert.ok(c.$('.c-form-error').textContent.includes('取送点未启用'));assert.equal(c.$('#c-create-form fieldset').disabled,false);assert.equal(c.$('[name="pickup_poi_id"]').value,'P1');assert.equal(c.app.quote,null);});
test('typed pickup notes survive an asynchronous quote',async()=>{let release;const c=await setup({overrides:{'/api/customer/orders/quote':()=>new Promise(resolve=>{release=resolve;})}});await c.app.navigate('create');c.$('[name="pickup_poi_id"]').value='P1';c.$('[name="delivery_poi_id"]').value='D1';const quote=c.app.requestQuote();c.$('[name="note"]').value='不要覆盖这条备注';c.$('[name="note"]').dispatchEvent(new c.win.Event('input',{bubbles:true}));release(response(c.data.quote));await quote;assert.equal(c.$('[name="note"]').value,'不要覆盖这条备注');});
