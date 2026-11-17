/** Actual customer + rider phone DOMs against the packaged Java/MySQL service. */
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {bootCustomer} from '../admin/customer-entry.js';
import {startRiderApp} from '../admin/rider-app.js';
const {base,admin,existingRider}=JSON.parse(readFileSync(0,'utf8'));assert.equal(new URL(base).hostname,'127.0.0.1');
async function call(path,token,{method='GET',body,status=200}={}){
  const response=await fetch(new URL(path,base),{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal(response.status,status,method+' '+path+' status');return response.json();
}
async function until(check,message){for(let i=0;i<250;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Mobile customer timeout: '+message);}
const customerWin=new Window({url:base+'/customer.html'}),riderWin=new Window({url:base+'/rider.html'});
customerWin.document.body.innerHTML='<div id="customer-app"></div><div id="customer-overlay"></div><div id="customer-toast"></div>';
riderWin.document.body.innerHTML='<div id="rider-app"></div><div id="rider-overlay"></div><div id="rider-toast"></div>';
let gps={longitude:120.004,latitude:30.002},lost=true,customerGps=0;
Object.defineProperty(customerWin.navigator,'geolocation',{value:{getCurrentPosition:()=>{customerGps++;throw Error('Customer must not request GPS');}},configurable:true});
Object.defineProperty(riderWin.navigator,'geolocation',{value:{getCurrentPosition:success=>success({coords:{...gps,accuracy:5},timestamp:Date.now()}),watchPosition:()=>0,clearWatch:()=>{}},configurable:true});
const creations=[];
const customerApi=new ApiClient({storage:customerWin.sessionStorage,sessionKey:'qinghe-customer-session-v1',requiredRole:null,fetcher:async(path,options)=>{
  const result=await fetch(new URL(path,base),options);
  if(path==='/api/customer/orders'&&options.method==='POST'){
    creations.push({key:options.headers['Idempotency-Key'],body:JSON.parse(options.body)});
    if(lost){lost=false;await result.arrayBuffer();throw Error('injected lost creation response');}
  }
  return result;
}});
const riderApi=new ApiClient({storage:riderWin.sessionStorage,sessionKey:'qinghe-rider-session-v1',requiredRole:null,fetcher:(path,options)=>fetch(new URL(path,base),options)});riderApi.setToken(existingRider);
const $=s=>customerWin.document.querySelector(s),r=s=>riderWin.document.querySelector(s);
function submit(win,id){win.document.querySelector('#'+id).dispatchEvent(new win.SubmitEvent('submit',{bubbles:true,cancelable:true}));}
let customer,rider;
async function customerDone(message){await until(()=>!customer.busy&&!customer.loading&&!customer.quoteLoading,message);assert.equal(customer.error,'',message+' read error');}
async function riderDone(message){await until(()=>!rider.busy&&!rider.loading,message);assert.equal(rider.error,'',message+' read error');}
async function tapCustomer(action){assert.ok($('[data-c-action="'+action+'"]'),'Missing customer action '+action);$('[data-c-action="'+action+'"]')?.click();await customerDone(action);}
async function tapRider(action){assert.ok(r('[data-r-action="'+action+'"]'),'Missing rider action '+action);r('[data-r-action="'+action+'"]')?.click();await riderDone(action);}
async function fillOrder(){await customer.navigate('create');$('[name="pickup_poi_id"]').value='P1';$('[name="pickup_poi_id"]').dispatchEvent(new customerWin.Event('change',{bubbles:true}));$('[name="delivery_poi_id"]').value='D1';$('[name="delivery_poi_id"]').dispatchEvent(new customerWin.Event('change',{bubbles:true}));await customerDone('quote');$('[name="pickup_code"]').value='EXAMPLE-CUSTOMER';$('[name="note"]').value='明确的合成校园手机联调';}
try{
  for(const file of ['customer.html','customer-app.js','customer-intent.js','customer-entry.js','customer.css','api.js']){const response=await fetch(new URL('/'+file,base));assert.equal(await response.text(),readFileSync(new URL('../admin/'+file,import.meta.url),'utf8'),'JAR customer asset differs: '+file);}
  customer=await bootCustomer({win:customerWin,client:customerApi});await customer.ready;assert.ok($('#c-login-form'));
  $('#c-login-form [name="code"]').value='mobile-customer-workflow-0001';submit(customerWin,'c-login-form');await customerDone('customer login');const token=customerApi.token;assert.ok(token);assert.equal(Number(customer.summary.counts.total),0);
  rider=startRiderApp({win:riderWin,client:riderApi});await rider.ready;await tapRider('online');assert.equal(rider.snapshot.profile.online,true);
  await fillOrder();const preview=Number(customer.quote.amount),rules=await call('/api/admin/settings',admin);
  await call('/api/admin/settings',admin,{method:'PUT',body:{expected_version:rules.version,capacity:rules.capacity,walking_speed_mps:rules.walking_speed_mps,base_price:Number(rules.base_price)+1,included_distance_m:rules.included_distance_m,step_distance_m:rules.step_distance_m,step_price:rules.step_price}});
  submit(customerWin,'c-create-form');await customerDone('recover created order');assert.equal(creations.length,1);assert.equal(customer.order.payment_status,'unpaid');assert.ok(Number(customer.order.amount)>preview);assert.ok($('#customer-app').textContent.includes('报价已更新'));assert.ok($('#customer-toast').textContent.includes('核对'));
  const orderId=customer.order.id;await tapCustomer('pay');assert.equal((await call('/api/customer/orders/'+orderId,token)).payment_status,'unpaid');await tapCustomer('confirm-pay');assert.equal(customer.order.payment_status,'paid');assert.equal(customer.order.courier_id,rider.user.id);
  await rider.load();assert.equal(rider.snapshot.tasks.find(t=>t.id===orderId).status,'accepted');await tapRider('prepare-stop');await tapRider('confirm-stop');await customer.load();assert.equal(customer.order.status,'picked');assert.equal($('[data-c-action="cancel"]'),null);
  await tapRider('prepare-stop');await tapRider('confirm-stop');await customer.load();assert.equal(customer.order.status,'delivering');await tapCustomer('toggle-map');assert.ok($('[data-c-map] svg'));assert.equal(customer.tracking.path_kind,'own_order_shortest_reference');
  gps={longitude:120.001,latitude:30.004};await tapRider('prepare-stop');await tapRider('confirm-stop');await customer.load();assert.equal(customer.order.status,'delivered');assert.equal(customer.tracking.courier.location,null);
  await tapCustomer('confirm');assert.equal((await call('/api/customer/orders/'+orderId,token)).status,'delivered');await tapCustomer('confirm-receipt');assert.equal(customer.order.status,'completed');
  await tapCustomer('review');$('#c-review-form [value="4"]').checked=true;$('#c-review-form textarea').value='示例手机全流程评价';submit(customerWin,'c-review-form');await customerDone('customer review');assert.equal($('[data-c-action="review"]'),null);
  r('[data-r-page="tasks"]').click();await riderDone('rider tasks');r('[data-r-filter="completed"]').click();await riderDone('rider history');r('[data-r-review="'+orderId+'"]').click();r('#r-review-form textarea').value='示例双向评价';submit(riderWin,'r-review-form');await riderDone('rider review');assert.equal((await call('/api/customer/orders/'+orderId,token)).reviews.length,2);
  await fillOrder();submit(customerWin,'c-create-form');await customerDone('second unpaid order');await tapCustomer('cancel');$('#c-cancel-form textarea').value='示例未付款取消';submit(customerWin,'c-cancel-form');await customerDone('cancel unpaid');assert.equal(customer.order.status,'cancelled');assert.equal(customer.order.payment_status,'unpaid');
  await fillOrder();submit(customerWin,'c-create-form');await customerDone('third order');await tapCustomer('pay');await tapCustomer('confirm-pay');await tapCustomer('cancel');$('#c-cancel-form textarea').value='示例模拟退款';submit(customerWin,'c-cancel-form');await customerDone('cancel paid');assert.equal(customer.order.status,'cancelled');assert.equal(customer.order.payment_status,'refunded');
  assert.equal(creations.length,3);assert.equal(new Set(creations.map(v=>v.key)).size,3);assert.ok(creations.every(v=>!Object.hasOwn(v.body,'amount')));assert.equal(customerGps,0);
  // Exit is in the account tab, never an accidental order action.
  await customer.navigate('me');await tapCustomer('logout');
  await tapCustomer('confirm-logout');assert.equal(customerApi.token,'');await call('/api/me',token,{status:401});
  r('[data-r-page="me"]').click();await riderDone('rider profile');await tapRider('logout');await tapRider('confirm-logout');
  console.log('Customer and rider phone DOMs verified against Java/MySQL: scoped login, server quote changes, lost-create recovery, separate payment confirmation, ordered delivery, receipt, mutual reviews, unpaid cancellation and simulated refund. Customer never requested device GPS; rider GPS is synthetic test data.');
}finally{customer?.stop();rider?.stop();await customerWin.happyDOM.abort();await riderWin.happyDOM.abort();customerWin.close();riderWin.close();}
