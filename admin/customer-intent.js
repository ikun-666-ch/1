import {ApiError} from './api.js';
const STORAGE_KEY='qinghe-customer-create-v1';
export function orderPayload(values){return {pickup_poi_id:String(values.pickup_poi_id||'').trim(),delivery_poi_id:String(values.delivery_poi_id||'').trim(),pickup_code:String(values.pickup_code||'').trim(),note:String(values.note||'').trim()};}
/** A same-tab, owner-bound recovery record. It never retries a write in the background. */
export class PendingOrder {
  constructor({storage=globalThis.sessionStorage,crypto=globalThis.crypto,keyFactory}={}){this.storage=storage;this.crypto=crypto;this.keyFactory=keyFactory;this.memory=null;this.persistent=!!storage;}
  read(ownerId){
    let record=this.memory;
    if(!record)try{record=JSON.parse(this.storage?.getItem(STORAGE_KEY)||'null');}catch{this.clear();return null;}
    if(!record)return null;
    if(record.ownerId!==ownerId||!/^[A-Za-z0-9_-]{8,64}$/.test(record.key)||!record.payload||['pickup_poi_id','delivery_poi_id','pickup_code','note'].some(k=>typeof record.payload[k]!=='string')){this.clear();return null;}
    this.memory=record;return record;
  }
  save(record){this.memory=record;try{this.storage?.setItem(STORAGE_KEY,JSON.stringify(record));}catch{this.persistent=false;}return record;}
  begin(ownerId,values,quote){
    const payload=orderPayload(values),existing=this.read(ownerId);
    if(existing){if(JSON.stringify(existing.payload)!==JSON.stringify(payload))throw new ApiError(409,'上次提交结果尚未核对，请先继续处理');return existing;}
    let key;if(this.keyFactory)key=this.keyFactory();else{if(!this.crypto?.getRandomValues)throw new ApiError(0,'浏览器不支持安全请求编号，请更新浏览器');const bytes=this.crypto.getRandomValues(new Uint8Array(16));key='customer-'+[...bytes].map(v=>v.toString(16).padStart(2,'0')).join('');}
    return this.save({ownerId,key,payload,quotedAmount:quote?.amount??null,pricingVersion:quote?.pricing_version??null,createdAt:Date.now()});
  }
  resolve(ownerId,orderId){const record=this.read(ownerId);if(record)return this.save({...record,orderId});return null;}
  clear(){this.memory=null;try{this.storage?.removeItem(STORAGE_KEY);}catch{}}
}
