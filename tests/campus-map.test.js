import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {effectiveStations,fallbackRoadSvg} from '../admin/campus-map.js';
const campus=JSON.parse(readFileSync(new URL('../docs/results/campus_map.json',import.meta.url)));
test('pending station data never receives a guessed map coordinate',()=>{const stations=effectiveStations(campus);assert.equal(stations.length,5);assert.ok(stations.every(s=>s.longitude===null&&s.latitude===null&&s.routing_enabled===false));assert.equal(stations.filter(s=>s.scope==='campus').length,3);});
test('manual map points preserve official source and do not enable dispatch',()=>{const original=campus.stations[0];const records=effectiveStations(campus,{[original.id]:{longitude:108.918,latitude:34.179,source:'administrator_map_confirmation'}});const edited=records[0];assert.equal(edited.source,original.source);assert.equal(edited.coordinate_source,'administrator_map_confirmation');assert.equal(edited.coordinate_status,'administrator_marked');assert.equal(edited.routing_enabled,false);assert.equal(campus.stations[0].longitude,null);});
test('invalid overrides are ignored',()=>{assert.equal(effectiveStations(campus,{'EU-CN':{longitude:999,latitude:34.179}})[0].longitude,null);});
test('offline SVG renders actual OSM edges and boundary without synthetic courier locations',()=>{const svg=fallbackRoadSvg(campus);assert.ok(svg.includes('真实OSM'));assert.equal((svg.match(/<polyline /g)||[]).length,campus.roads.features.length);assert.ok(svg.includes('<polygon'));assert.ok(!svg.includes('示例园区'));assert.equal(campus.synthetic,false);assert.equal(campus.coordinate_system,'WGS84');});
