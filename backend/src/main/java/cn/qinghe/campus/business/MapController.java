package cn.qinghe.campus.business;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.util.*;

/** Public-source map data still requires API authentication; internal coordinates stay WGS84. */
@RestController
public class MapController {
    private final BusinessDataset data;private final JdbcTemplate db;private final ObjectMapper mapper;
    public MapController(BusinessDataset data,JdbcTemplate db,ObjectMapper mapper){this.data=data;this.db=db;this.mapper=mapper;}
    @GetMapping("/api/graph") public Map<String,Object> graph(){
        var features=data.graph.edges.stream().map(edge->Map.of("type","Feature","properties",Map.of("from",edge.from(),"to",edge.to(),"length_m",edge.length()),"geometry",Map.of("type","LineString","coordinates",edge.geometry().stream().map(p->List.of(p.longitude(),p.latitude())).toList()))).toList();
        return Map.of("type","FeatureCollection","features",features,"coordinate_system","WGS84","example",data.example,"graph_fingerprint",data.fingerprint,"attribution",data.example?"合成示例路网":"© OpenStreetMap contributors / ODbL");
    }
    @GetMapping("/api/admin/pois/distance-matrix") @Transactional(readOnly=true)
    public Map<String,Object> matrix(){
        var pois=db.queryForList("SELECT id,node FROM business_pois WHERE routing_enabled=TRUE ORDER BY id");
        var distances=pois.stream().map(a->pois.stream().map(b->data.network.distance((String)a.get("node"),(String)b.get("node"))).toList()).toList();
        return Map.of("poi_ids",pois.stream().map(p->p.get("id")).toList(),"distance_m",distances,"example",data.example);
    }
    @GetMapping("/api/admin/simulation-results") public JsonNode simulation() throws Exception {
        try(var input=new ClassPathResource("static/generated/simulation.json").getInputStream()){return mapper.readTree(input);}
    }
}
