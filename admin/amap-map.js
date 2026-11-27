import {campusViewport} from './campus-viewport.js';

const sdkRequests=new WeakMap();
const PI=Math.PI;
const AXIS=6378245;
const ECCENTRICITY=.00669342162296594323;

// Same projection used by the backend for displaying campus data on GCJ-02 maps.
export function toGcj02([longitude,latitude]) {
  if(longitude<72.004||longitude>137.8347||latitude<.8293||latitude>55.8271)return [longitude,latitude];
  const x=longitude-105,y=latitude-35,sin=Math.sin;
  const wave=(20*sin(6*x*PI)+20*sin(2*x*PI))*2/3;
  let lat=-100+2*x+3*y+.2*y*y+.1*x*y+.2*Math.sqrt(Math.abs(x));
  lat+=wave+(20*sin(y*PI)+40*sin(y*PI/3))*2/3+(160*sin(y*PI/12)+320*sin(y*PI/30))*2/3;
  let lon=300+x+2*y+.1*x*x+.1*x*y+.1*Math.sqrt(Math.abs(x));
  lon+=wave+(20*sin(x*PI)+40*sin(x*PI/3))*2/3+(150*sin(x*PI/12)+300*sin(x*PI/30))*2/3;
  const radians=latitude*PI/180;
  const magic=1-ECCENTRICITY*sin(radians)**2,root=Math.sqrt(magic);
  return [longitude+lon*180/((AXIS/root)*Math.cos(radians)*PI),
    latitude+lat*180/((AXIS*(1-ECCENTRICITY)/(magic*root))*PI)];
}

export function toWgs84(point) {
  let [longitude,latitude]=point;
  for(let i=0;i<30;i++){
    const aligned=toGcj02([longitude,latitude]);
    const dx=aligned[0]-point[0],dy=aligned[1]-point[1];
    if(Math.max(Math.abs(dx),Math.abs(dy))<1e-10)break;
    longitude-=dx;
    latitude-=dy;
  }
  return [longitude,latitude];
}

function loadSdk(win,key) {
  if(win.AMap?.Map)return Promise.resolve(win.AMap);
  const existing=sdkRequests.get(win);
  if(existing)return existing;
  win._AMapSecurityConfig={serviceHost:win.location.origin+'/_AMapService'};
  const sdk=new Promise((resolve,reject)=>{
    const script=win.document.createElement('script');
    const url=new URL('https://webapi.amap.com/maps');
    url.search=new URLSearchParams({v:'2.0',key,plugin:'AMap.ToolBar,AMap.Scale'});
    script.src=url.href;
    script.async=true;
    const fail=()=>{
      win.clearTimeout(timer);
      script.remove();
      sdkRequests.delete(win);
      reject(new Error('高德地图加载失败'));
    };
    const timer=win.setTimeout(fail,8_000);
    script.onerror=fail;
    script.onload=()=>{
      if(!win.AMap?.Map){fail();return;}
      win.clearTimeout(timer);
      resolve(win.AMap);
    };
    win.document.head.append(script);
  });
  sdkRequests.set(win,sdk);
  return sdk;
}

const hasPoint=point=>Number.isFinite(point.longitude)&&Number.isFinite(point.latitude);
const linePoints=coordinates=>Array.isArray(coordinates)
  ? coordinates.filter(point=>Array.isArray(point)&&point.length>=2&&Number.isFinite(point[0])&&Number.isFinite(point[1]))
  : [];

function renderMap(AMap,node,options) {
  const {west,south,east,north}=campusViewport;
  const map=new AMap.Map(node,{
    center:toGcj02([(west+east)/2,(south+north)/2]),
    viewMode:'2D',zoom:16,zooms:[14,20],rotateEnable:false,pitchEnable:false,
    mapStyle:'amap://styles/whitesmoke',
  });
  try {
    map.setLimitBounds(new AMap.Bounds(toGcj02([west,south]),toGcj02([east,north])));
    if(AMap.ToolBar)map.addControl(new AMap.ToolBar({position:{right:'12px',bottom:'24px'}}));
    if(AMap.Scale)map.addControl(new AMap.Scale());
    const info=new AMap.InfoWindow({offset:new AMap.Pixel(0,-10)});
    const line=(coordinates,strokeColor,strokeWeight,strokeOpacity=1,system='WGS84')=>{
      const points=linePoints(coordinates);
      if(points.length<2)return;
      const path=system==='GCJ-02'?points:points.map(toGcj02);
      map.add(new AMap.Polyline({path,strokeColor,strokeWeight,strokeOpacity,lineJoin:'round',lineCap:'round'}));
    };
    if(options.showRoads)for(const feature of options.graph?.features||[]){
      if(feature.geometry?.type==='LineString')line(feature.geometry.coordinates,'#5b9278',2,.34);
    }
    options.routes.forEach((route,index)=>{
      if(['WGS84','GCJ-02'].includes(route.coordinate_system))
        line(route.coordinates,options.colors[index%options.colors.length],5,.92,route.coordinate_system);
    });
    const point=(item,label,color,radius)=>{
      const center=toGcj02([item.longitude,item.latitude]);
      const marker=new AMap.CircleMarker({center,radius,fillColor:color,fillOpacity:.95,strokeColor:'#fff',strokeWeight:2});
      marker.on('click',()=>{
        const message=node.ownerDocument.createElement('span');
        message.textContent=label;
        info.setContent(message);
        info.open(map,center);
      });
      map.add(marker);
    };
    for(const poi of options.pois){
      if(poi.routing_enabled&&hasPoint(poi))point(poi,poi.name,poi.type==='pickup'?'#ba8231':'#19866a',6);
    }
    for(const courier of options.couriers){
      if(hasPoint(courier))point(courier,courier.display_name+' · 最近上报位置','#4469a1',8);
    }
    if(options.onPick)map.on('click',event=>{
      const [longitude,latitude]=toWgs84([event.lnglat.getLng(),event.lnglat.getLat()]);
      options.onPick({longitude,latitude});
    });
    return map;
  }catch(error){
    map.destroy();
    throw error;
  }
}

export function mountAmap(container,options,fallback) {
  const win=container.ownerDocument.defaultView;
  const node=container.ownerDocument.createElement('div');
  node.className='amap-stage';
  node.style.width='100%';
  node.style.height='100%';
  container.replaceChildren(node);
  let disposed=false,map,backup,timeout;
  const useFallback=()=>{
    if(disposed)return;
    win.clearTimeout(timeout);
    map?.destroy();
    map=null;
    container.replaceChildren();
    backup=fallback();
  };

  loadSdk(win,options.amapKey).then(AMap=>{
    if(disposed||!container.isConnected)return;
    map=renderMap(AMap,node,options);
    timeout=win.setTimeout(useFallback,10_000);
    map.on('complete',()=>{
      win.clearTimeout(timeout);
      if(!disposed&&map){
        container.dataset.mapProvider='amap';
        options.onProviderChange?.('amap');
      }
    });
  }).catch(useFallback);

  return {
    remove(){
      disposed=true;
      win.clearTimeout(timeout);
      map?.destroy();
      backup?.remove();
    },
  };
}
