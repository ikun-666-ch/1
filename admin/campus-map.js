import {campusLeafletBounds, campusViewport, constrainCampusZoom} from './campus-viewport.js';

/** WGS84 Leaflet display. Pending stations are never placed at guessed coordinates. */
export function escapeText(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function effectiveStations(campus,overrides={}){return campus.stations.map(s=>{const point=overrides[s.id];return point&&Number.isFinite(point.longitude)&&Number.isFinite(point.latitude)&&Math.abs(point.longitude)<=180&&Math.abs(point.latitude)<=90?{...s,...point,source:s.source,coordinate_source:point.source||'administrator_map_confirmation',coordinate_status:'administrator_marked',routing_enabled:false}:s;});}
export function fallbackRoadSvg(campus){
  const {west, south, east, north} = campusViewport;
  const xy=([x,y])=>`${(x-west)/(east-west)*800},${(north-y)/(north-south)*470}`;
  return `<svg viewBox="0 0 800 470" overflow="hidden" role="img" aria-label="西安欧亚学院真实OSM步行路网"><rect width="800" height="470" fill="#edf2e8"/>${campus.roads.features.map(f=>`<polyline points="${f.geometry.coordinates.map(xy).join(' ')}" stroke="#509579" stroke-width="2" fill="none"/>`).join('')}<polygon points="${campus.boundary.features[0].geometry.coordinates[0].map(xy).join(' ')}" fill="#16876b15" stroke="#16876b" stroke-width="2" stroke-dasharray="6 4"/></svg>`;
}
export function mountCampusMap(container,campus,{overrides={},onPoint=()=>{},full=false}={}){
  const win=container.ownerDocument.defaultView;
  const L=win?.L;
  if(!L){container.innerHTML=fallbackRoadSvg(campus);return null;}
  const bounds = campusLeafletBounds(L);
  const map=L.map(container,{zoomControl:true,scrollWheelZoom:full,attributionControl:true,maxBounds:bounds,maxBoundsViscosity:1,bounceAtZoomLimits:false,zoomSnap:.25,maxZoom:20});
  const border=L.geoJSON(campus.boundary,{style:{color:'#19866a',weight:2,dashArray:'6 4',fillColor:'#19866a',fillOpacity:.05}});
  constrainCampusZoom(map, bounds);
  map.fitBounds(border.getBounds().pad(full?.45:.15));
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{bounds,noWrap:true,maxNativeZoom:19,maxZoom:20,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
  const roads=L.geoJSON(campus.roads,{style:{color:'#318665',weight:2,opacity:.8}}).addTo(map);
  border.addTo(map);
  for(const p of campus.references||[]){L.circleMarker([p.latitude,p.longitude],{radius:5,color:'#7297b8',fillColor:'#fff',fillOpacity:1,weight:2}).bindPopup(`<b>${escapeText(p.name)}</b><br>OSM参考点 · 非驿站入口`).addTo(map);}
  for(const s of effectiveStations(campus,overrides)){
    if(!Number.isFinite(s.latitude)||!Number.isFinite(s.longitude))continue;
    L.circleMarker([s.latitude,s.longitude],{radius:8,color:'#b9904b',fillColor:'#e3b76b',fillOpacity:.9,weight:2}).bindPopup(`<b>${escapeText(s.name)}</b><br>管理员标点 · 待路网通达性核验`).addTo(map);
  }
  L.control.layers({'OSM底图':tiles},{'步行道路':roads,'校园边界':border},{collapsed:true}).addTo(map);
  map.on('click',e=>onPoint(e.latlng));
  const frame=win.requestAnimationFrame(()=>map.invalidateSize());
  map.once('unload',()=>win.cancelAnimationFrame(frame));
  return map;
}
