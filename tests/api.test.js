import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiClient,ApiError,queryString} from '../admin/api.js';
import {boot,selectMode} from '../admin/entry.js';
const response=(body,status=200)=>new Response(body===null?null:JSON.stringify(body),{status});
function storage(){const values=new Map();return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k),values};}

test('API sends only same-origin JSON and current-tab bearer session',async()=>{
  const s=storage();let sent;const api=new ApiClient({storage:s,fetcher:async(path,options)=>{sent={path,...options};return response({ok:true});}});
  api.setToken('test-session');await api.request('/api/admin/settings',{method:'PUT',body:{capacity:5}});
  assert.equal(sent.credentials,'same-origin');assert.equal(sent.headers.Authorization,'Bearer test-session');assert.deepEqual(JSON.parse(sent.body),{capacity:5});
  assert.equal(new ApiClient({storage:s}).token,'test-session');
  for(const path of ['https://example.com/api/me','//example.com/api/me','/api/\\example.com'])await assert.rejects(api.request(path),/同源/);
});
test('mock login validates administrator role before saving a session',async()=>{
  const s=storage(),calls=[];const api=new ApiClient({storage:s,fetcher:async(path,options)=>{calls.push(path);if(path.endsWith('mock-login'))return response({access_token:'ordinary-session'});if(path==='/api/me')return response({id:'user',roles:['user']});return response(null,204);}});
  await assert.rejects(api.login('ordinary-code'),error=>error.status===403);
  assert.equal(api.token,'');assert.equal(s.values.size,0);assert.ok(calls.includes('/api/auth/logout'));
});
test('administrator login is retained only in session storage',async()=>{
  const s=storage();const api=new ApiClient({storage:s,fetcher:async path=>response(path.endsWith('mock-login')?{access_token:'admin-session'}:{id:'admin',roles:['user','admin']})});
  assert.equal((await api.login('test-admin-code')).id,'admin');assert.equal(s.values.size,1);assert.equal(api.token,'admin-session');
});
test('401 expires a session even if the gateway returns HTML',async()=>{
  const s=storage();let expired=0;const api=new ApiClient({storage:s,onExpired:()=>expired++,fetcher:async()=>new Response('<h1>unauthorized</h1>',{status:401})});api.setToken('test-session');
  await assert.rejects(api.request('/api/me'),error=>error.status===401);assert.equal(expired,1);assert.equal(api.token,'');assert.equal(s.values.size,0);
});
test('conflicts are not retried and preserve the server reason',async()=>{
  let calls=0;const api=new ApiClient({storage:storage(),fetcher:async()=>{calls++;return response({detail:'配置版本已变化'},409);}});
  await assert.rejects(api.request('/api/admin/settings',{method:'PUT',body:{expected_version:1}}),error=>error.status===409&&error.message==='配置版本已变化');assert.equal(calls,1);
});
test('logout clears local credentials even if the network is unavailable',async()=>{
  const s=storage();const api=new ApiClient({storage:s,fetcher:async()=>{throw Error('offline');}});api.setToken('test-session');assert.equal(await api.logout(),false);assert.equal(api.token,'');assert.equal(s.values.size,0);
});
test('HTML responses and transport failures never become business data',async()=>{
  const api=new ApiClient({storage:storage(),fetcher:async()=>new Response('<html>static index</html>')});await assert.rejects(api.request('/api/orders'),error=>error instanceof ApiError&&error.status===502);
  api.fetcher=async()=>{throw Error('fetch failed');};await assert.rejects(api.request('/api/orders'),/无法连接后台/);
});
test('query filters are encoded literally',()=>{assert.equal(queryString({q:'a&b/学校',status:'',offset:0}), 'q=a%26b%2F%E5%AD%A6%E6%A0%A1&offset=0');});
test('entry recognizes backend readiness and keeps a known backend out of demo fallback',()=>{
  assert.equal(selectMode({status:200,health:{scope:'identity-and-orders-api'}}),'live');
  assert.equal(selectMode({status:503,health:{scope:'identity-and-orders-api'}}),'live');
  for(const status of [0,404,500])assert.equal(selectMode({knownBackend:true,status}),'live');
  assert.equal(selectMode({status:404}),'demo');assert.equal(selectMode({status:200,html:true}),'demo');
  assert.equal(selectMode({status:0}),'unavailable');assert.equal(selectMode({forced:'live',status:404}),'live');assert.equal(selectMode({forced:'demo',knownBackend:true,status:200}),'demo');
});

test('static build marker explicitly selects demo without probing an absent backend',async()=>{
  let demos=0,requests=0;const win={location:{href:'https://preview.example/'},document:{querySelector:()=>({content:'static-preview'})},sessionStorage:storage()};
  await boot({win,fetcher:async()=>{requests++;throw Error('no backend');},demo:async()=>demos++,live:()=>assert.fail('unexpected live mode')});
  assert.equal(demos,1);assert.equal(requests,0);
});
test('a late 401 from an old session cannot erase a newly authenticated session',async()=>{
  let release,expired=0;const s=storage();const api=new ApiClient({storage:s,onExpired:()=>expired++,fetcher:()=>new Promise(resolve=>{release=resolve;})});
  api.setToken('old-session');const pending=api.request('/api/me');api.setToken('new-session');release(response({detail:'old expired'},401));await assert.rejects(pending,error=>error.status===401);assert.equal(api.token,'new-session');assert.equal(expired,0);
});
test('creation idempotency key is an explicit header, not a client price or URL credential',async()=>{
  let sent;const api=new ApiClient({storage:storage(),fetcher:async(path,options)=>{sent={path,...options};return response({id:'order'});}});api.setToken('customer-session');
  await api.request('/api/customer/orders',{method:'POST',body:{pickup_poi_id:'P1',delivery_poi_id:'D1'},idempotencyKey:'customer-key-0001'});assert.equal(sent.headers['Idempotency-Key'],'customer-key-0001');assert.equal(sent.path,'/api/customer/orders');assert.ok(!Object.hasOwn(JSON.parse(sent.body),'amount'));await assert.rejects(api.request('/api/customer/orders',{idempotencyKey:'bad'}),error=>error.status===422);
});
