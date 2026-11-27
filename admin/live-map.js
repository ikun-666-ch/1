import {mountAmap} from './amap-map.js';
import {escapeText} from './campus-map.js';
import {campusLeafletBounds, campusViewport, constrainCampusZoom} from './campus-viewport.js';
export const routeColors = ['#19866a','#5e83bd','#c68d45','#a276b5','#ad6473','#438e9d'];
/** Draw only API coordinates. The fallback uses the same geometry, without tiles. */
export function routeSvg(graph, pois = [], couriers = [], routes = []) {
  const lines = graph?.features?.filter(f => f.geometry?.type === 'LineString').map(f => f.geometry.coordinates) || [];
  const points = lines.flat().filter(p => p.length >= 2 && p.every(Number.isFinite));
  if (!points.length) return '<div class="empty-state">暂无可显示的路网</div>';
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  if(graph.example === false){
    ({west:minX,south:minY,east:maxX,north:maxY}=campusViewport);
  } else {
    for(const [x,y] of points){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
  }
  const padding = graph.example === false ? 0 : 24;
  const xy=([x,y])=>[padding+(x-minX)/(maxX-minX||1)*(800-2*padding),470-padding-(y-minY)/(maxY-minY||1)*(470-2*padding)];
  const line=(coords,color,width)=>`<polyline points="${coords.map(p=>xy(p).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"/>`;
  const circle=(lon,lat,name,color,r)=>{const [x,y]=xy([lon,lat]);return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="white" stroke-width="2"><title>${escapeText(name)}</title></circle>`;};
  return `<svg viewBox="0 0 800 470" overflow="hidden" role="img" aria-label="校园地图"><rect width="800" height="470" fill="#edf2e8"/>${lines.map(p=>line(p,'#b4c9ba',1.5)).join('')}${routes.filter(r=>r.coordinate_system==='WGS84').map((r,i)=>line(r.coordinates,routeColors[i%routeColors.length],3.5)).join('')}${pois.filter(p=>p.routing_enabled&&(Number.isFinite(p.longitude)&&Number.isFinite(p.latitude))).map(p=>circle(p.longitude,p.latitude,p.name,p.type==='pickup'?'#d4a04b':'#19866a',5)).join('')}${couriers.filter(c=>Number.isFinite(c.longitude)&&Number.isFinite(c.latitude)).map(c=>circle(c.longitude,c.latitude,c.display_name,'#4469a1',7)).join('')}</svg>`;
}
export function mountLiveMap(container,options={}) {
  const {amapKey,graph}=options;
  if(amapKey&&graph?.example!==true){
    const {pois=[],couriers=[],routes=[]}=options;
    return mountAmap(container,{...options,pois,couriers,routes,colors:routeColors},()=>mountLeaflet(container,options));
  }
  return mountLeaflet(container,options);
}

function mountLeaflet(container, {graph, pois = [], couriers = [], routes = [], showRoads = true, onPick} = {}) {
  const L=container.ownerDocument.defaultView?.L;
  if (!L || !graph?.features?.length) { container.innerHTML=routeSvg(graph,pois,couriers,routes);return null; }
  let map;
  try {
    const bounds = graph.example === false ? campusLeafletBounds(L) : null;
    const limits = bounds ? {maxBounds:bounds,maxBoundsViscosity:1,bounceAtZoomLimits:false,zoomSnap:.25} : {};
    map=L.map(container,{scrollWheelZoom:false,maxZoom:20,...limits});
    if(bounds) constrainCampusZoom(map,bounds);
    const layer=L.geoJSON(graph,{style:{color:'#6e9d83',weight:2,opacity:.7}});
    const initialBounds=bounds || layer.getBounds();
    if(initialBounds.isValid()) map.fitBounds(initialBounds,{padding:[20,20]});
    if(showRoads)layer.addTo(map);
    const tiles=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{...(bounds?{bounds,noWrap:true,maxNativeZoom:19}:{}),maxZoom:20,attribution:'© OpenStreetMap contributors'}).addTo(map);
    tiles.on('tileerror',()=>{container.dataset.tiles='unavailable';});
    for(const p of pois) if(p.routing_enabled&&Number.isFinite(p.longitude)&&Number.isFinite(p.latitude)) L.circleMarker([p.latitude,p.longitude],{radius:6,color:p.type==='pickup'?'#bc8b35':'#19866a',fillOpacity:.9}).bindTooltip(container.ownerDocument.createTextNode(p.name)).addTo(map);
    routes.filter(r=>r.coordinate_system==='WGS84').forEach((r,i)=>L.polyline(r.coordinates.map(([lon,lat])=>[lat,lon]),{color:routeColors[i%routeColors.length],weight:4}).addTo(map));
    for(const c of couriers) if(Number.isFinite(c.longitude)&&Number.isFinite(c.latitude)) L.circleMarker([c.latitude,c.longitude],{radius:8,color:'#4469a1',fillOpacity:1}).bindTooltip(container.ownerDocument.createTextNode(c.display_name+' · 最近上报位置')).addTo(map);
    if(onPick)map.on('click',event=>onPick({longitude:event.latlng.lng,latitude:event.latlng.lat}));
    return map;
  } catch { map?.remove();container.innerHTML=routeSvg(graph,pois,couriers,routes);return null; }
}
