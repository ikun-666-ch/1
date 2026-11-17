package cn.qinghe.campus.business;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.yaml.snakeyaml.Yaml;
import java.util.*;

@Component
public class BusinessBootstrap implements ApplicationRunner {
    private final JdbcTemplate db;private final BusinessDataset data;
    private volatile boolean ready;
    public boolean isReady(){return ready;}
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void markReady(){ready=true;}
    public BusinessBootstrap(JdbcTemplate db,BusinessDataset data){this.db=db;this.data=data;}
    @Override @Transactional public void run(ApplicationArguments args) throws Exception {
        var state=db.queryForMap("SELECT * FROM dispatch_state WHERE id=1 FOR UPDATE");
        var old=state.get("graph_fingerprint");
        if(old!=null&&!old.equals(data.fingerprint))throw new IllegalStateException("Road graph changed: migrate persisted POIs and routes before switching datasets");
        db.update("UPDATE dispatch_state SET graph_fingerprint=? WHERE id=1",data.fingerprint);
        try(var stream=new ClassPathResource("datasets/config/"+(data.example?"example.yaml":"campus.yaml")).getInputStream()){
            Map<String,Object> config=new Yaml().load(stream);
            var planner=(Map<?,?>)config.get("planner");var pricing=(Map<?,?>)config.get("pricing");
            db.update("INSERT IGNORE INTO business_settings(id,capacity,walking_speed_mps,base_price,included_distance_m,step_distance_m,step_price) VALUES(1,?,?,?,?,?,?)",
                planner.get("capacity"),planner.get("walking_speed_mps"),pricing.get("base_price"),pricing.get("included_distance_m"),pricing.get("step_distance_m"),pricing.get("step_price"));
        }
        for(var poi:data.initialPois){
            String type=String.valueOf(poi.getOrDefault("type","pickup"));
            if(!Set.of("pickup","delivery").contains(type))type="reference";
            boolean enabled=data.example&&!type.equals("reference");
            String node=null;Double snap=null;
            if(enabled){var point=data.snap(((Number)poi.get("longitude")).doubleValue(),((Number)poi.get("latitude")).doubleValue());node=point.node();snap=point.distanceM();}
            db.update("INSERT IGNORE INTO business_pois(id,name,type,longitude,latitude,node,snap_distance_m,routing_enabled,example,source) VALUES(?,?,?,?,?,?,?,?,?,?)",
                poi.get("id"),poi.get("name"),type,poi.get("longitude"),poi.get("latitude"),node,snap,enabled,data.example,
                data.example?"config/pois.example.json（虚构示例，不能用于真实下单）":poi.getOrDefault("source","待核实"));
        }
        var nodes=db.queryForList("SELECT node FROM business_pois WHERE routing_enabled=TRUE",String.class);
        for(var a:nodes)for(var b:nodes)if(!Double.isFinite(data.network.distance(a,b)))throw new IllegalStateException("Enabled POIs must be mutually reachable");
    }
}
