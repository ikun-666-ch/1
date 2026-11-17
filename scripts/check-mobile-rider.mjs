/** Real Java/MySQL mobile-DOM workflow. GPS is an explicit synthetic-campus test observation. */
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {bootRider} from '../admin/rider-entry.js';
const {base,admin,owner,existingRider}=JSON.parse(readFileSync(0,'utf8'));assert.equal(new URL(base).hostname,'127.0.0.1');
async function call(path,token,{method='GET',body,status=200,headers={}}={}){
  const response=await fetch(new URL(path,base),{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal(response.status,status,method+' '+path+' status');return response.json();
}
async function until(check,message){for(let i=0;i<250;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Rider DOM timeout: '+message);}
const win=new Window({url:base+'/rider.html'});win.document.body.innerHTML='<div id="rider-app"></div><div id="rider-overlay"></div><div id="rider-toast"></div>';
let point={longitude:120.004,latitude:30.002};let cleared=0;
Object.defineProperty(win.navigator,'geolocation',{value:{getCurrentPosition:success=>success({coords:{...point,accuracy:5},timestamp:Date.now()}),watchPosition:()=>0,clearWatch:()=>cleared++},configurable:true});
const api=new ApiClient({storage:win.sessionStorage,sessionKey:'qinghe-rider-session-v1',requiredRole:null,fetcher:(path,options)=>fetch(new URL(path,base),options)});
const $=selector=>win.document.querySelector(selector);
function submit(id){$('#'+id).dispatchEvent(new win.SubmitEvent('submit',{bubbles:true,cancelable:true}));}
let app;
async function done(message){await until(()=>!app.busy&&!app.loading,message);assert.equal(app.error,'',message+' read error');}
async function tapAction(action){const el=$('[data-r-action="'+action+'"]');assert.ok(el,'Missing action '+action);el.click();await done(action);}
try{
  for(const file of ['rider.html','rider-app.js','rider-location.js','rider-entry.js','rider.css','api.js']){const response=await fetch(new URL('/'+file,base));assert.equal(await response.text(),readFileSync(new URL('../admin/'+file,import.meta.url),'utf8'),'JAR asset mismatch '+file);}
  app=await bootRider({win,client:api});await app.ready;assert.ok($('#r-login-form'));
  $('#r-login-form [name="code"]').value='mobile-rider-workflow-0001';submit('r-login-form');await done('login');const token=api.token;assert.ok(token);assert.ok($('#r-cert-form'));
  const cert=$('#r-cert-form');for(const [name,value] of Object.entries({student_id:'00000000000033',full_name:'示例骑手联调',college:'示例学院',evidence_reference:'isolated-mobile-test'}))cert.elements[name].value=value;
  submit('r-cert-form');await done('apply');assert.ok($('#rider-app').textContent.includes('认证申请已提交'));
  const application=await call('/api/courier-applications/me',token);
  await call('/api/admin/courier-applications/'+application.id+'/review',admin,{method:'POST',body:{decision:'approved',expected_version:application.version,campus_student_verified:true}});
  await app.load();assert.equal(app.user.campus_student_verified,true);assert.equal(app.snapshot.route,null);assert.equal(app.snapshot.profile.longitude,null);
  const prior=await call('/api/me',existingRider);await call('/api/admin/couriers/'+prior.id+'/offline',admin,{method:'POST',body:{reason:'isolated mobile workflow'}});
  await tapAction('online');assert.equal(app.snapshot.profile.online,true);assert.equal(app.geo.watch,0);
  const customerOrder=await call('/api/orders',owner,{method:'POST',status:201,headers:{'Idempotency-Key':'mobile-rider-order-0001'},body:{pickup_poi_id:'P1',delivery_poi_id:'D1',pickup_code:'EXAMPLE-33',note:'明确的合成校园测试'}});
  const assigned=await call('/api/orders/'+customerOrder.id+'/mock-pay',owner,{method:'POST'});assert.equal(assigned.courier_id,app.user.id);
  await app.load();assert.ok($('.r-task'));assert.ok($('#rider-app').textContent.includes('EXAMPLE-33'));
  await tapAction('prepare-stop');assert.ok($('[data-r-action="confirm-stop"]'));await tapAction('confirm-stop');assert.equal((await call('/api/orders/'+customerOrder.id,token)).status,'picked');assert.equal(app.snapshot.carried_count,1);
  await tapAction('offline');assert.ok($('#rider-toast').textContent.includes('仍持有包裹'));assert.equal(app.snapshot.profile.online,true);
  await tapAction('prepare-stop');await tapAction('confirm-stop');assert.equal((await call('/api/orders/'+customerOrder.id,token)).status,'delivering');
  point={longitude:120.001,latitude:30.004};await tapAction('prepare-stop');await tapAction('confirm-stop');assert.equal((await call('/api/orders/'+customerOrder.id,token)).status,'delivered');assert.equal(app.snapshot.tasks.length,0);
  $('[data-r-filter="delivered"]').click();await done('delivered history');assert.ok($('#rider-app').textContent.includes('用户确认完成后'));assert.equal($('[data-r-review]'),null);
  await call('/api/orders/'+customerOrder.id+'/confirm',owner,{method:'POST'});
  $('[data-r-filter="completed"]').click();await done('completed history');$('[data-r-review]').click();$('#r-review-form textarea').value='示例端到端配送';submit('r-review-form');await done('review');assert.equal($('[data-r-review]'),null);
  const history=await call('/api/couriers/me/history?status=completed',token);assert.equal(history.items.find(o=>o.id===customerOrder.id).reviewed,true);
  $('[data-r-page="route"]').click();await done('route page');assert.ok($('[data-r-map] svg'));
  $('[data-r-page="me"]').click();await done('my profile');
  await tapAction('logout');await tapAction('confirm-logout');assert.equal(api.token,'');assert.ok(cleared>0);await call('/api/me',token,{status:401});
  console.log('Mobile rider DOM verified against Java/MySQL: login, student application/approval, fresh GPS, online dispatch, ordered pickup/delivery, customer-confirmed history, rating and offline logout. GPS observations are synthetic test data, not real device validation.');
}finally{app?.stop();await win.happyDOM.abort();win.close();}
