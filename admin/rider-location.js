import {ApiError} from './api.js';
const errors={1:'定位权限被拒绝，请在手机设置中允许位置权限',2:'暂时无法获取位置，请到开阔处重试',3:'获取位置超时，请重试'};
/** No background-location promise and no offline GPS queue. Only fresh WGS84 observations. */
export class RiderLocation {
  constructor({win=window,api,onError=()=>{},canUpload=()=>true,now=()=>Date.now()}={}){
    this.win=win;this.api=api;this.onError=onError;this.canUpload=canUpload;this.now=now;
    this.generation=0;this.watch=null;this.heartbeat=null;this.flight=null;this.lastAttempt=0;
  }
  supported(){
    if(this.win.isSecureContext===false&&!['localhost','127.0.0.1','[::1]'].includes(this.win.location.hostname))throw new ApiError(0,'手机定位需要 HTTPS，请使用安全的服务地址');
    if(!this.win.navigator.geolocation)throw new ApiError(0,'当前浏览器不支持定位，请使用手机系统浏览器');
  }
  point(position){
    const {longitude,latitude,accuracy}=position.coords||{};
    if(!Number.isFinite(longitude)||!Number.isFinite(latitude)||Math.abs(longitude)>180||Math.abs(latitude)>90)throw new ApiError(0,'定位数据无效，请重试');
    if(!Number.isFinite(accuracy)||accuracy<0||accuracy>80)throw new ApiError(0,'当前定位精度不足，请到开阔处重试（需80米以内）');
    if(!Number.isFinite(position.timestamp)||this.now()-position.timestamp>30000||position.timestamp-this.now()>5000)throw new ApiError(0,'位置已过期，请重新定位');
    return {longitude,latitude,accuracy,timestamp:position.timestamp};
  }
  async sample(){
    this.supported();const generation=this.generation;
    if(this.flight)try{await this.flight;}catch{ /* An explicit new observation may recover from an earlier failed upload. */ }
    if(generation!==this.generation)throw new ApiError(0,'定位已停止');
    const point=await new Promise((resolve,reject)=>this.win.navigator.geolocation.getCurrentPosition(
      p=>{try{resolve(this.point(p));}catch(e){reject(e);}},e=>reject(new ApiError(0,errors[e.code]||'定位失败，请重试')),
      {enableHighAccuracy:true,timeout:15000,maximumAge:0}
    ));
    if(generation!==this.generation)throw new ApiError(0,'定位已停止');
    const result=await this.upload(point,generation);
    if(generation!==this.generation)throw new ApiError(0,'定位已停止');
    this.lastObservation=point;return result;
  }
  async upload(point,generation=this.generation){
    if(this.flight)return this.flight;
    this.lastAttempt=this.now();
    this.flight=(async()=>{
      const snapshot=await this.api.request('/api/couriers/me/dashboard');
      if(generation!==this.generation)throw new ApiError(0,'定位已停止');
      if(this.now()-point.timestamp>30000)throw new ApiError(0,'位置已过期，请重新定位');
      const previous=Number(snapshot.profile.location_sequence);
      if(!Number.isSafeInteger(previous)||previous>=Number.MAX_SAFE_INTEGER)throw new ApiError(409,'位置序号异常，请重新连接或联系管理员');
      const payload={longitude:point.longitude,latitude:point.latitude,sequence:previous+1};
      try {return await this.api.request('/api/couriers/me/location',{method:'POST',body:payload});}
      catch(error){
        if(generation!==this.generation)throw error;
        // A lost response is reconciled by reading, never by silently replaying an old observation.
        if(error.status===0||error.status===409){
          const latest=await this.api.request('/api/couriers/me/dashboard');
          if(Number(latest.profile.location_sequence)===payload.sequence&&latest.profile.longitude===payload.longitude&&latest.profile.latitude===payload.latitude)return latest.profile;
        }
        throw error;
      }
    })();
    try{return await this.flight;}finally{this.flight=null;}
  }
  start(){
    this.supported();if(this.watch!==null)return;
    const generation=this.generation;
    this.watch=this.win.navigator.geolocation.watchPosition(p=>{
      if(generation!==this.generation||this.win.document.visibilityState==='hidden'||!this.canUpload()||this.flight||this.now()-this.lastAttempt<20000)return;
      try{const point=this.point(p);this.upload(point,generation).catch(e=>{if(generation===this.generation)this.onError(e.message);});}
      catch(e){this.onError(e.message);}
    },e=>{if(generation===this.generation){if(e.code===1)this.stop();this.onError(errors[e.code]||'定位中断，请重新开启定位');}},{enableHighAccuracy:true,timeout:15000,maximumAge:0});
    // A stationary phone may not emit watch callbacks. Request a genuinely new observation.
    this.heartbeat=this.win.setInterval?.(()=>{
      if(generation!==this.generation||this.win.document.visibilityState==='hidden'||!this.canUpload()||this.flight||this.now()-this.lastAttempt<20000)return;
      this.sample().catch(error=>{if(generation===this.generation)this.onError(error.message);});
    },60000)??null;
  }
  stop(){this.generation++;if(this.watch!==null)this.win.navigator.geolocation?.clearWatch(this.watch);this.watch=null;if(this.heartbeat!==null)this.win.clearInterval?.(this.heartbeat);this.heartbeat=null;}
}
