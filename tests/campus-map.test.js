import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {Window} from 'happy-dom';
import {effectiveStations,fallbackRoadSvg,mountCampusMap} from '../admin/campus-map.js';
import {mountLiveMap} from '../admin/live-map.js';
const campus=JSON.parse(readFileSync(new URL('../docs/results/campus_map.json',import.meta.url)));
const leaflet=readFileSync(new URL('../admin/vendor/leaflet/leaflet.js',import.meta.url),'utf8');
test('pending station data never receives a guessed map coordinate',()=>{const stations=effectiveStations(campus);assert.equal(stations.length,5);assert.ok(stations.every(s=>s.longitude===null&&s.latitude===null&&s.routing_enabled===false));assert.equal(stations.filter(s=>s.scope==='campus').length,3);});
test('manual map points preserve official source and do not enable dispatch',()=>{const original=campus.stations[0];const records=effectiveStations(campus,{[original.id]:{longitude:108.918,latitude:34.179,source:'administrator_map_confirmation'}});const edited=records[0];assert.equal(edited.source,original.source);assert.equal(edited.coordinate_source,'administrator_map_confirmation');assert.equal(edited.coordinate_status,'administrator_marked');assert.equal(edited.routing_enabled,false);assert.equal(campus.stations[0].longitude,null);});
test('invalid overrides are ignored',()=>{assert.equal(effectiveStations(campus,{'EU-CN':{longitude:999,latitude:34.179}})[0].longitude,null);});
test('offline SVG renders actual OSM edges and boundary without synthetic courier locations',()=>{const svg=fallbackRoadSvg(campus);assert.ok(svg.includes('真实OSM'));assert.equal((svg.match(/<polyline /g)||[]).length,campus.roads.features.length);assert.ok(svg.includes('<polygon'));assert.ok(!svg.includes('示例园区'));assert.equal(campus.synthetic,false);assert.equal(campus.coordinate_system,'WGS84');});

test('real campus maps limit pan and zoom out on phones and wide screens, while allowing street detail',async()=>{
  const win=new Window();
  runInNewContext(leaflet,{window:win,document:win.document,navigator:win.navigator,setTimeout,clearTimeout});
  // Supply capabilities omitted by Happy DOM so the real Leaflet map can render.
  win.L.Browser.any3d=true;
  win.L.Browser.svg=true;
  const realGraph={...campus.roads,example:false};
  const assertVisibleArea=map=>{
    const area=map.options.maxBounds;
    const view=map.getBounds();
    // Leaflet can round the edge to the nearest screen pixel.
    const tolerance=(view.getEast()-view.getWest())/map.getSize().x*1.1;
    assert.ok(view.getWest()>=area.getWest()-tolerance);
    assert.ok(view.getEast()<=area.getEast()+tolerance);
    assert.ok(view.getSouth()>=area.getSouth()-tolerance);
    assert.ok(view.getNorth()<=area.getNorth()+tolerance);
  };
  try {
    for(const mount of [el=>mountCampusMap(el,campus,{full:true}),el=>mountLiveMap(el,{graph:realGraph})]){
      let size=[360,500];
      const el=win.document.body.appendChild(win.document.createElement('div'));
      Object.defineProperties(el,{clientWidth:{get:()=>size[0]},clientHeight:{get:()=>size[1]}});
      const map=mount(el);
      assert.ok(map);
      const campusBounds=win.L.geoJSON(campus.boundary).getBounds();
      const area=map.options.maxBounds;
      const lat=campusBounds.getCenter().lat;
      const lon=campusBounds.getCenter().lng;
      for(const [a,b] of [
        [[lat,area.getWest()],[lat,campusBounds.getWest()]],
        [[lat,area.getEast()],[lat,campusBounds.getEast()]],
        [[area.getSouth(),lon],[campusBounds.getSouth(),lon]],
        [[area.getNorth(),lon],[campusBounds.getNorth(),lon]]
      ]) assert.ok(Math.abs(map.distance(a,b)-1000)<5);
      map.setZoom(1,{animate:false});
      assertVisibleArea(map);
      map.setView([35,109],map.getZoom(),{animate:false});
      assertVisibleArea(map);
      const mobileMinZoom=map.getMinZoom();
      size=[1200,400];
      map.invalidateSize({animate:false});
      assert.ok(map.getMinZoom()>mobileMinZoom);
      assertVisibleArea(map);
      map.setView(campusBounds.getCenter(),20,{animate:false});
      assert.equal(map.getZoom(),20);
      assertVisibleArea(map);
      map.remove();
      el.remove();
    }
  } finally {
    await win.close();
  }
});
