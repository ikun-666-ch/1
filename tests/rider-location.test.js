import test from 'node:test';
import assert from 'node:assert/strict';
import {RiderLocation} from '../admin/rider-location.js';
import {ApiError} from '../admin/api.js';
function fixture(){
  let now=100000;const calls=[],cleared=[];let callback;
  const profile={location_sequence:7,longitude:120,latitude:30};
  const geo={getCurrentPosition:success=>success({coords:{longitude:120.004,latitude:30.002,accuracy:10},timestamp:now}),watchPosition:success=>{callback=success;return 0;},clearWatch:id=>cleared.push(id)};
  const timers=new Map();let timerId=0;
  const win={setInterval:fn=>{timers.set(++timerId,fn);return timerId;},clearInterval:id=>timers.delete(id),isSecureContext:true,location:{hostname:'example.test'},document:{visibilityState:'visible'},navigator:{geolocation:geo}};
  const api={request:async(path,options={})=>{calls.push({path,...options});if(options.method==='POST'){Object.assign(profile,options.body,{location_sequence:options.body.sequence});return {...profile};}return {profile:{...profile}};}};
  const tracker=new RiderLocation({win,api,now:()=>now});
  return {tracker,api,win,geo,calls,profile,cleared,timers,tick:ms=>now+=ms,position:()=>({coords:{longitude:120.004,latitude:30.002,accuracy:10},timestamp:now}),push:()=>callback({coords:{longitude:120.004,latitude:30.002,accuracy:10},timestamp:now})};
}
test('fresh GPS takes the current server sequence and preserves WGS84',async()=>{
  const c=fixture();await c.tracker.sample();assert.deepEqual(c.calls.find(v=>v.method==='POST').body,{longitude:120.004,latitude:30.002,sequence:8});
});
test('permission denial, inaccurate and stale GPS never produce a location write',async()=>{
  const c=fixture();c.geo.getCurrentPosition=(_,fail)=>fail({code:1});await assert.rejects(c.tracker.sample(),/权限被拒绝/);
  c.geo.getCurrentPosition=ok=>ok({...c.position(),coords:{longitude:120,latitude:30,accuracy:200}});await assert.rejects(c.tracker.sample(),/精度不足/);
  c.geo.getCurrentPosition=ok=>ok({...c.position(),timestamp:1000});await assert.rejects(c.tracker.sample(),/已过期/);assert.equal(c.calls.length,0);
});
test('ordinary HTTP on a phone is rejected with HTTPS guidance',async()=>{
  const c=fixture();c.win.isSecureContext=false;await assert.rejects(c.tracker.sample(),/HTTPS/);assert.equal(c.calls.length,0);
});
test('a lost accepted response is reconciled by readback without resending GPS',async()=>{
  const c=fixture(),original=c.api.request;c.api.request=async(path,options)=>{const result=await original(path,options);if(options?.method==='POST')throw new ApiError(0,'response lost');return result;};
  const result=await c.tracker.sample();assert.equal(result.location_sequence,8);assert.equal(c.calls.filter(v=>v.method==='POST').length,1);
});
test('sequence conflicts do not blindly retry or overwrite a different device',async()=>{
  const c=fixture(),original=c.api.request;c.api.request=async(path,options)=>{if(options?.method==='POST'){c.calls.push({path,...options});c.profile.location_sequence=20;throw new ApiError(409,'位置序号已过期');}return original(path,options);};
  await assert.rejects(c.tracker.sample(),/序号已过期/);assert.equal(c.calls.filter(v=>v.method==='POST').length,1);assert.equal(c.profile.location_sequence,20);
});
test('stopping tracking ignores a late permission callback and clears watch ID zero',async()=>{
  const c=fixture();let success;c.geo.getCurrentPosition=ok=>{success=ok;};const pending=c.tracker.sample();c.tracker.start();c.tracker.stop();success(c.position());await assert.rejects(pending,/定位已停止/);assert.deepEqual(c.cleared,[0]);assert.equal(c.calls.length,0);
});
test('foreground watch is throttled and does not enqueue observations while hidden',async()=>{
  const c=fixture();c.tracker.start();c.push();await new Promise(r=>setTimeout(r,0));assert.equal(c.calls.filter(v=>v.method==='POST').length,1);
  c.push();assert.equal(c.calls.filter(v=>v.method==='POST').length,1);c.tick(21000);c.win.document.visibilityState='hidden';c.push();assert.equal(c.calls.filter(v=>v.method==='POST').length,1);c.tracker.stop();
});

test('a stationary foreground phone refreshes through fresh GPS and clears its heartbeat on stop',async()=>{
  const c=fixture();c.tracker.start();assert.equal(c.timers.size,1);c.tick(60000);[...c.timers.values()][0]();await new Promise(r=>setTimeout(r,0));
  assert.equal(c.calls.filter(v=>v.method==='POST').length,1);assert.equal(c.profile.location_sequence,8);c.tracker.stop();assert.equal(c.timers.size,0);
});
