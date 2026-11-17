/** WGS84 Leaflet display. Pending stations are never placed at guessed coordinates. */
export function escapeText(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function effectiveStations(campus,overrides={}){return campus.stations.map(s=>{const point=overrides[s.id];return point&&Number.isFinite(point.longitude)&&Number.isFinite(point.latitude)&&Math.abs(point.longitude)<=180&&Math.abs(point.latitude)<=90?{...s,...point,source:s.source,coordinate_source:point.source||'administrator_map_confirmation',coordinate_status:'administrator_marked',routing_enabled:false}:s;});}
export function fallbackRoadSvg(campus){
  const coords=campus.roads.features.flatMap(f=>f.geometry.coordinates);
  const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]);const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const xy=([x,y])=>`${20+(x-minX)/(maxX-minX)*760},${450-(y-minY)/(maxY-minY)*430}`;
  return `<svg viewBox="0 0 800 470" role="img" aria-label="西安欧亚学院真实OSM步行路网"><rect width="800" height="470" fill="#edf2e8"/>${campus.roads.features.map(f=>`<polyline points="${f.geometry.coordinates.map(xy).join(' ')}" stroke="#509579" stroke-width="2" fill="none"/>`).join('')}<polygon points="${campus.boundary.features[0].geometry.coordinates[0].map(xy).join(' ')}" fill="#16876b15" stroke="#16876b" stroke-width="2" stroke-dasharray="6 4"/></svg>`;
}
export function mountCampusMap(container,campus,{overrides={},onPoint=()=>{},full=false}={}){
  const L=window.L;
  if(!L){container.innerHTML=fallbackRoadSvg(campus);return null;}
  const map=L.map(container,{zoomControl:true,scrollWheelZoom:full,attributionControl:true});
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
  const roads=L.geoJSON(campus.roads,{style:{color:'#318665',weight:2,opacity:.8}}).addTo(map);
  const border=L.geoJSON(campus.boundary,{style:{color:'#19866a',weight:2,dashArray:'6 4',fillColor:'#19866a',fillOpacity:.05}}).addTo(map);
  for(const p of campus.references||[]){L.circleMarker([p.latitude,p.longitude],{radius:5,color:'#7297b8',fillColor:'#fff',fillOpacity:1,weight:2}).bindPopup(`<b>${escapeText(p.name)}</b><br>OSM参考点 · 非驿站入口`).addTo(map);}
  for(const s of effectiveStations(campus,overrides)){
    if(!Number.isFinite(s.latitude)||!Number.isFinite(s.longitude))continue;
    L.circleMarker([s.latitude,s.longitude],{radius:8,color:'#b9904b',fillColor:'#e3b76b',fillOpacity:.9,weight:2}).bindPopup(`<b>${escapeText(s.name)}</b><br>管理员标点 · 待路网通达性核验`).addTo(map);
  }
  L.control.layers({'OSM底图':tiles},{'步行道路':roads,'校园边界':border},{collapsed:true}).addTo(map);
  map.fitBounds(border.getBounds().pad(full?.45:.15));
  map.on('click',e=>onPoint(e.latlng));
  requestAnimationFrame(()=>map.invalidateSize());
  return map;
}
