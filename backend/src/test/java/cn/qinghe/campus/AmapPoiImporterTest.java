package cn.qinghe.campus;

import cn.qinghe.campus.geo.*;
import cn.qinghe.campus.tools.AmapPoiImporter;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class AmapPoiImporterTest {
    private final ObjectMapper json=new ObjectMapper();
    private ObjectNode input(){
        var p=Geo.gcj02(new Geo.Point(108.9186537,34.1794866));
        var root=json.createObjectNode();root.put("coordinate_system","GCJ-02");
        var poi=root.putArray("pois").addObject();poi.put("id","SYNTHETIC_TEST");poi.put("name","Synthetic importer test");
        poi.put("location",p.longitude()+","+p.latitude());poi.put("address","Synthetic indoor room");
        return root;
    }
    private WalkingGraph graph(){var g=new WalkingGraph();g.addNode("nearby",new Geo.Point(108.9186537,34.1794866));return g;}
    private JsonNode convert(JsonNode input,WalkingGraph graph){return json.valueToTree(AmapPoiImporter.convert(input,graph,100));}
    @Test void sharedUrlUsesLatitudeThenLongitudeAndPreservesUnicodeAddress(){
        var root=AmapPoiImporter.sharedLocation(URI.create("https://www.amap.com/?amap_migrate_retry=1&p=SYNTHETIC_TEST,34.17508695375311,108.92204046249388,%E6%B5%8B%E8%AF%95,%E5%8D%97%E5%AE%A2%E5%8E%852%E5%B1%82"));
        assertEquals("108.92204046249388,34.17508695375311",root.path("pois").get(0).path("location").asText());
        assertEquals("南客厅2层",root.path("pois").get(0).path("address").asText());
    }
    @Test void unsupportedOrAmbiguousShareLinksNeverGuessCoordinates(){
        for(String value:new String[]{"https://example.com/?p=X,34,108,N,A","http://www.amap.com/?p=X,34,108,N,A","https://www.amap.com/?q=test","https://www.amap.com/?p=X,34,108,N,A&p=Y,34,108,N,A"})
            assertThrows(IllegalArgumentException.class,()->AmapPoiImporter.sharedLocation(URI.create(value)));
    }
    @Test void originalAndConvertedCoordinatesAreRetainedWithoutEnablingDispatch(){
        var source=input();((ObjectNode)source.path("pois").get(0)).put("routing_enabled",true);
        var result=convert(source,graph());var feature=result.path("features").get(0);var p=feature.path("properties");
        assertEquals(108.9186537,feature.path("geometry").path("coordinates").get(0).asDouble(),1e-8);
        assertEquals(34.1794866,feature.path("geometry").path("coordinates").get(1).asDouble(),1e-8);
        assertNotEquals(p.path("source_coordinates"),feature.path("geometry").path("coordinates"));
        assertTrue(p.path("within_snap_limit").asBoolean());assertTrue(p.path("snap_distance_m").asDouble()<.03);
        assertFalse(p.path("routing_enabled").asBoolean());assertFalse(p.path("coordinates_verified").asBoolean());
        assertFalse(p.path("dropoff_verified").asBoolean());assertTrue(p.path("building_id").isNull());
    }
    @Test void explicitCrsAndSuccessfulResponseAreRequired(){
        for(String crs:new String[]{"","WGS84","BD-09"}){var root=input();root.put("coordinate_system",crs);assertThrows(IllegalArgumentException.class,()->convert(root,graph()));}
        var root=input();root.put("status","0");assertThrows(IllegalArgumentException.class,()->convert(root,graph()));
    }
    @Test void swappedEmptyNonfiniteAndDuplicateCoordinatesAreRejected(){
        for(String coord:new String[]{"34.175,108.922","NaN,34","108,Infinity","","108,34,0"}){
            var root=input();((ObjectNode)root.path("pois").get(0)).put("location",coord);
            assertThrows(IllegalArgumentException.class,()->convert(root,graph()));
        }
        var root=input();((com.fasterxml.jackson.databind.node.ArrayNode)root.path("pois")).add(root.path("pois").get(0).deepCopy());
        assertThrows(IllegalArgumentException.class,()->convert(root,graph()));
    }
    @Test void missingRoadCoverageRemainsAnExplicitUnverifiedCandidate(){
        var g=new WalkingGraph();g.addNode("faraway",new Geo.Point(110,34));
        var p=convert(input(),g).path("features").get(0).path("properties");
        assertFalse(p.path("within_snap_limit").asBoolean());assertTrue(p.path("nearest_node").isNull());assertFalse(p.path("routing_enabled").asBoolean());
    }
}
