package cn.qinghe.campus;

import cn.qinghe.campus.tools.CampusCli;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import javax.imageio.ImageIO;
import java.nio.file.*;
import static org.junit.jupiter.api.Assertions.*;

class CliTest {
    @TempDir Path root;
    String previous;
    final ObjectMapper json=new ObjectMapper();
    @BeforeEach void setup() throws Exception {
        previous=System.getProperty("campus.root");var repo=Path.of("..").toAbsolutePath().normalize();
        for(String dir:new String[]{"config","data","data/eurasia"})Files.createDirectories(root.resolve(dir));
        for(String file:new String[]{"config/example.yaml","config/campus.yaml","config/pois.example.json","config/pois.json","config/stations.json","data/roads.geojson","data/campus_graph.graphml","data/eurasia/campus_boundary.geojson"})Files.copy(repo.resolve(file),root.resolve(file));
        System.setProperty("campus.root",root.toString());
        CampusCli.main(new String[]{"build-graph","--config","config/example.yaml"});
    }
    @AfterEach void restore(){if(previous==null)System.clearProperty("campus.root");else System.setProperty("campus.root",previous);}
    @Test void standaloneJavaSimulationProducesRepeatableCsvJsonAndPng() throws Exception {
        String[] args={"simulate","--orders","10","--couriers","2","--seeds","42","43"};CampusCli.main(args);var first=json.readTree(root.resolve("docs/results/simulation.json").toFile());CampusCli.main(args);assertEquals(first,json.readTree(root.resolve("docs/results/simulation.json").toFile()));assertTrue(first.path("computed").asBoolean());assertEquals("java",first.path("engine").asText());assertEquals(6,first.path("results").size());assertEquals(7,Files.readAllLines(root.resolve("docs/results/simulation.csv")).size());var image=ImageIO.read(root.resolve("docs/figures/simulation_comparison.png").toFile());assertEquals(1500,image.getWidth());assertEquals(1000,image.getHeight());
    }
    @Test void standaloneJavaDemoProducesRoadCoordinatesAndImage() throws Exception {CampusCli.main(new String[]{"demo-route"});var result=json.readTree(root.resolve("docs/results/route_demo.json").toFile());assertEquals("java",result.path("engine").asText());assertTrue(result.path("after").path("coordinates").size()>2);assertEquals(4,result.path("after").path("stops").size());assertNotNull(ImageIO.read(root.resolve("docs/figures/route_insertion.png").toFile()));}
    @Test void exportRealMapPreservesBoundaryAndUnverifiedStations() throws Exception {CampusCli.main(new String[]{"export-map"});var result=json.readTree(root.resolve("docs/results/campus_map.json").toFile());assertFalse(result.path("synthetic").asBoolean());assertEquals(360,result.path("coverage").path("nodes").asInt());assertEquals(77,result.path("coverage").path("campus_nodes").asInt());assertEquals(5,result.path("coverage").path("components").asInt());for(var s:result.path("stations")){assertTrue(s.path("longitude").isNull());assertFalse(s.path("routing_enabled").asBoolean());}}
    @Test void realConfigCannotRunSyntheticDeliveries() {assertThrows(IllegalArgumentException.class,()->CampusCli.main(new String[]{"simulate","--config","config/campus.yaml","--orders","2"}));}
    @Test void amapOfflineImportDoesNotMutateLivePoisAndRefusesOverwrite() throws Exception {
        String pois=Files.readString(root.resolve("config/pois.json"));
        Files.writeString(root.resolve("shared-url.txt"),"https://www.amap.com/?p=SYNTHETIC_TEST,34.17508695375311,108.92204046249388,Synthetic%20test,Synthetic%20indoor%20room");
        String[] args={"import-amap-pois","--resolved-url-file","shared-url.txt"};CampusCli.main(args);
        Path file=root.resolve("data/eurasia/amap_candidates.geojson");var text=Files.readString(file);var candidate=json.readTree(text);
        assertEquals(1,candidate.path("features").size());assertFalse(candidate.path("features").get(0).path("properties").path("routing_enabled").asBoolean());
        assertEquals(pois,Files.readString(root.resolve("config/pois.json")));
        assertThrows(FileAlreadyExistsException.class,()->CampusCli.main(args));assertEquals(text,Files.readString(file));
        assertThrows(IllegalArgumentException.class,()->CampusCli.main(new String[]{"import-amap-pois"}));
    }
    @Test void invalidAmapInputCannotPublishOrReplaceBusinessConfig() throws Exception {
        var input=root.resolve("invalid.json");Files.writeString(input,"{\"coordinate_system\":\"BD-09\",\"pois\":[]}");
        assertThrows(IllegalArgumentException.class,()->CampusCli.main(new String[]{"import-amap-pois","--input","invalid.json"}));
        assertFalse(Files.exists(root.resolve("data/eurasia/amap_candidates.geojson")));
    }
}
