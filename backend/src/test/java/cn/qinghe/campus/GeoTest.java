package cn.qinghe.campus;

import cn.qinghe.campus.geo.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class GeoTest {
    @TempDir Path temp;
    @Test void inverseGcjMatchesKnownReferenceWithoutChangingLiveInputConvention(){
        var p=Geo.wgs84FromGcj02(new Geo.Point(116.403372494,39.917930749));
        assertEquals(116.397128,p.longitude(),1e-8);assertEquals(39.916527,p.latitude(),1e-8);
        var outside=new Geo.Point(-74.006,40.7128);assertEquals(outside,Geo.wgs84FromGcj02(outside));
    }
    @Test void offlineInverseRoundTripsCampusAndOtherChineseLocations(){
        for(var p:List.of(new Geo.Point(108.9186537,34.1794866),new Geo.Point(121.4737,31.2304),new Geo.Point(113.2644,23.1291))){
            var q=Geo.wgs84FromGcj02(Geo.gcj02(p));assertTrue(Geo.meters(p,q)<0.03);
        }
    }
    @Test void knownCoordinateReferenceAndBoundary(){var p=Geo.gcj02(new Geo.Point(116.397128,39.916527));assertEquals(116.403372494,p.longitude(),1e-8);assertEquals(39.917930749,p.latitude(),1e-8);var outside=new Geo.Point(-74.006,40.7128);assertEquals(outside,Geo.gcj02(outside));assertThrows(IllegalArgumentException.class,()->new Geo.Point(Double.NaN,30));assertThrows(IllegalArgumentException.class,()->new Geo.Point(181,30));}
    @Test void vincentyMeterReference(){assertEquals(111319.490793,Geo.meters(new Geo.Point(0,0),new Geo.Point(1,0)),.001);assertEquals(0.,Geo.meters(new Geo.Point(120,30),new Geo.Point(120,30)));}
    @Test void crossingLinesShareIntersection() throws Exception {var input=temp.resolve("roads.json");Files.writeString(input,"""
        {"type":"FeatureCollection","features":[{"type":"Feature","properties":{"synthetic":true},"geometry":{"type":"LineString","coordinates":[[120,30],[120.002,30.002]]}},{"type":"Feature","properties":{"synthetic":true},"geometry":{"type":"LineString","coordinates":[[120,30.002],[120.002,30]]}}]}
        """);var graph=GraphFormats.geojson(input);assertEquals(5,graph.nodes.size());assertEquals(8,graph.edges.size());String a=graph.nearest(new Geo.Point(120,30),1).node(),b=graph.nearest(new Geo.Point(120,30.002),1).node();assertEquals(3,graph.nodePath(a,b).size());assertTrue(graph.distance(a,b)>Geo.meters(new Geo.Point(120,30),new Geo.Point(120,30.002)));}
    @Test void curvedGeometryReverseAndGraphmlRoundtrip() throws Exception {var file=temp.resolve("roads.json");Files.writeString(file,"""
        {"type":"FeatureCollection","features":[{"type":"Feature","properties":{"synthetic":true},"geometry":{"type":"LineString","coordinates":[[120,30],[120.001,30.001],[120.002,30]]}}]}
        """);var graph=GraphFormats.geojson(file);String a=graph.nearest(new Geo.Point(120,30),1).node(),b=graph.nearest(new Geo.Point(120.002,30),1).node();var coords=graph.coordinates(a,b);assertEquals(3,coords.size());var reversed=new ArrayList<>(coords);Collections.reverse(reversed);assertEquals(reversed,graph.coordinates(b,a));assertTrue(graph.distance(a,b)>Geo.meters(graph.nodes.get(a),graph.nodes.get(b))*1.3);var target=temp.resolve("graph.graphml");GraphFormats.writeGraphml(graph,target);var loaded=GraphFormats.readGraphml(target);assertEquals(coords,loaded.coordinates(a,b));assertEquals(graph.distance(a,b),loaded.distance(a,b),1e-9);assertThrows(IllegalArgumentException.class,()->graph.nearest(new Geo.Point(121,31),100));}
    @Test void poiCacheHitInvalidationAndDisconnectedRejection() throws Exception {var n=PlannerTest.line();var pois=temp.resolve("pois.json");Files.writeString(pois,"""
        [{"id":"A","name":"Example A","type":"pickup","longitude":120,"latitude":30},{"id":"B","name":"Example B","type":"delivery","longitude":120.0004,"latitude":30}]
        """);n.loadPois(pois,1);var cache=temp.resolve("cache.json");n.precompute(cache,"one");assertFalse(n.cacheHit);assertEquals(40,n.matrix[0][1]);var next=new PoiNetwork(n.graph);next.loadPois(pois,1);next.precompute(cache,"one");assertTrue(next.cacheHit);next.precompute(cache,"changed");assertFalse(next.cacheHit);n.graph.addNode("isolated",new Geo.Point(121,31));Files.writeString(pois,"""
        [{"id":"A","longitude":120,"latitude":30},{"id":"B","longitude":121,"latitude":31}]
        """);var disconnected=new PoiNetwork(n.graph);disconnected.loadPois(pois,1);assertThrows(IllegalArgumentException.class,()->disconnected.precompute(null,"new"));}
    @Test void realOsmSnapshotLoadsUnchanged() throws Exception {var root=Path.of("..").toAbsolutePath().normalize();var graph=GraphFormats.readGraphml(root.resolve("data/campus_graph.graphml"));assertEquals(360,graph.nodes.size());assertEquals(1078,graph.edges.size());assertEquals(5,graph.components());assertEquals("osm",graph.metadata.get("source"));assertEquals("False",graph.metadata.get("synthetic"));var n=new PoiNetwork(graph);n.loadPois(root.resolve("config/pois.json"),100);n.precompute(temp.resolve("real.json"),"real");assertEquals(3,n.matrix.length);}
    @Test void osmRawParserRespectsWalkingRestrictionsAndSharedNodes() throws Exception {var file=temp.resolve("roads.osm");Files.writeString(file,"""
        <osm><node id="1" lon="120" lat="30"/><node id="2" lon="120.001" lat="30"/><node id="3" lon="120.002" lat="30"/><way id="1"><nd ref="1"/><nd ref="2"/><tag k="highway" v="footway"/></way><way id="2"><nd ref="2"/><nd ref="3"/><tag k="highway" v="motorway"/></way></osm>
        """);var graph=GraphFormats.osm(file);assertEquals(2,graph.nodes.size());assertEquals(2,graph.edges.size());}
    @Test void externalXmlEntitiesAreRejected() throws Exception {var file=temp.resolve("unsafe.graphml");Files.writeString(file,"<!DOCTYPE graphml [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><graphml>&x;</graphml>");assertThrows(Exception.class,()->GraphFormats.readGraphml(file));}
}
