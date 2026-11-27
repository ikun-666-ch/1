/** Actual packaged-JAR + administrator DOM contract check. Credentials arrive on stdin only. */
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {ApiClient} from '../admin/api.js';
import {startLiveApp} from '../admin/live-app.js';
import {boot} from '../admin/entry.js';
const {base,admin,owner}=JSON.parse(readFileSync(0,'utf8'));
const origin=new URL(base);assert.equal(origin.hostname,'127.0.0.1');
async function request(path,token,{method='GET',body,status=200,headers={}}={}){
  const result=await fetch(new URL(path,base),{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal(result.status,status,method+' '+path+' returned unexpected status');return result.json();
}
async function waitFor(check,message){
  for(let i=0;i<200;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,30));}
  throw Error('Administrator DOM timeout: '+message);
}
const win=new Window({url:base+'/admin'});win.document.body.innerHTML='<div id="app"></div><div id="overlay"></div><div id="toast"></div>';
const api=new ApiClient({storage:win.sessionStorage,fetcher:(path,options)=>fetch(new URL(path,base),options)});api.setToken(admin);
let app;const $=selector=>win.document.querySelector(selector);
function submit(id,submitter){$('#'+id).dispatchEvent(new win.SubmitEvent('submit',{bubbles:true,cancelable:true,submitter}));}
async function nav(page){app.navigate(page);await waitFor(()=>!app.loading,'load '+page);assert.equal(app.error,'',page+' error');}
async function saved(message){await waitFor(()=>!app.busy,message);assert.equal(app.error,'',message);}
try {
  for(const file of ['entry.js','api.js','live-app.js','live-map.js','live.css']){const served=await fetch(new URL('/'+file,base));assert.equal(await served.text(),readFileSync(new URL('../admin/'+file,import.meta.url),'utf8'),'JAR asset differs: '+file);}
  await boot({win,fetcher:(path,options)=>fetch(new URL(path,base),options),live:health=>{app=startLiveApp({win,client:api,health});return app.ready;},demo:()=>assert.fail('actual JAR entered demo mode')});
  assert.ok(app.user?.roles.includes('admin'));assert.equal(app.health.data_mode,'example');
  assert.ok($('#app').textContent.includes('已连接 · 示例库'));assert.ok($('[data-live-map] svg'));
  // Approval is performed through the real administrator form and versioned review API.
  const application=await request('/api/courier-applications',owner,{method:'POST',status:201,body:{student_id:'00000000000022',full_name:'示例联调同学',college:'示例学院',evidence_type:'enrollment_record',evidence_reference:'isolated-dom-test-reference'}});
  await nav('couriers');$('[data-live-application="'+application.id+'"]').click();await waitFor(()=>$('#live-review-form'),'application modal');
  const approve=$('#live-review-form [value="approved"]');submit('live-review-form',approve);await new Promise(resolve=>setTimeout(resolve,10));assert.ok($('.live-form-error').textContent.includes('本校在读'));
  $('#live-review-form [name="verified"]').checked=true;submit('live-review-form',approve);await saved('approve application');
  const own=await request('/api/courier-applications/me',owner);assert.equal(own.status,'approved');
  // Create and pay an actual mock order, then cancel from the admin form.
  const created=await request('/api/orders',owner,{method:'POST',status:201,headers:{'Idempotency-Key':'admin-ui-order-0001'},body:{pickup_poi_id:'P1',delivery_poi_id:'D1',pickup_code:'isolated-example'}});
  await request('/api/orders/'+created.id+'/mock-pay',owner,{method:'POST'});
  await nav('orders');$('[data-live-order="'+created.id+'"]').click();await waitFor(()=>$('[data-live-cancel]'),'cancel button');$('[data-live-cancel]').click();$('#live-reason-form textarea').value='示例联调取消';submit('live-reason-form');await saved('cancel order');
  const cancelled=await request('/api/orders/'+created.id,owner);assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.payment_status,'refunded');
  // Disable and restore a user; backend authentication must agree with the UI.
  const identity=await request('/api/me',owner);await nav('users');$('[data-live-user="'+identity.id+'"]').click();await waitFor(()=>$('#live-account-form'),'account modal');$('#live-account-form textarea').value='示例账号核查';submit('live-account-form');await saved('disable account');
  await request('/api/me',owner,{status:403});
  $('[data-live-user="'+identity.id+'"]').click();await waitFor(()=>$('#live-account-form'),'restore modal');$('#live-account-form textarea').value='示例账号恢复';submit('live-account-form');await saved('restore account');await request('/api/me',owner);
  // A point remains disabled unless the administrator explicitly verifies it.
  await nav('pois');const form=$('#live-poi-form');
  for(const [name,value] of Object.entries({id:'DOM-EXAMPLE',name:'示例·联调入口',longitude:'120.004',latitude:'30.002',source:'isolated example DOM verification'}))form.elements[name].value=value;
  form.elements.routing_enabled.checked=true;submit('live-poi-form');await new Promise(resolve=>setTimeout(resolve,10));assert.ok($('.live-form-error').textContent.includes('人工核实'));
  form.elements.coordinates_verified.checked=true;
  const poiSubmit=new win.SubmitEvent('submit',{cancelable:true});
  assert.equal(form.dispatchEvent(poiSubmit),false);
  await saved('save verified point');
  assert.equal(app.page,'pois');assert.ok($('#toast').textContent.includes('点位已保存'));
  const poi=(await request('/api/admin/pois',admin)).items.find(p=>p.id==='DOM-EXAMPLE');assert.equal(poi.routing_enabled,true);assert.equal(poi.version,1);assert.ok(poi.node);
  // Simulate another administrator changing settings while this form is open.
  await nav('settings');const original=app.payload.settings;
  await request('/api/admin/settings',admin,{method:'PUT',body:{expected_version:original.version,capacity:original.capacity,walking_speed_mps:original.walking_speed_mps,base_price:4,included_distance_m:500,step_distance_m:500,step_price:0.5}});
  // Happy DOM's decimal step implementation is imprecise; retain all server validation.
  for(const name of ['walking_speed_mps','base_price','step_price'])$('[name="'+name+'"]').step='any';
  $('[name="base_price"]').value='3';submit('live-settings-form');await saved('settings conflict');assert.ok($('.live-form-error').textContent.includes('版本'));assert.equal($('[name="base_price"]').value,'3');
  await app.load();for(const name of ['walking_speed_mps','base_price','step_price'])$('[name="'+name+'"]').step='any';$('[name="base_price"]').value='3';submit('live-settings-form');await saved('save settings');assert.equal(Number((await request('/api/admin/settings',admin)).base_price),3);
  await nav('locations');assert.ok($('[data-live-map] svg'));assert.ok($('#live-location-select'));
  await app.logout();assert.equal(api.token,'');assert.equal($('#app nav'),null);
  console.log('Administrator DOM verified against packaged Java/MySQL: authentication, approval, cancellation/refund, account state, POI verification, stale settings and the rider location view.');
} finally {await win.happyDOM.abort();win.close();}
