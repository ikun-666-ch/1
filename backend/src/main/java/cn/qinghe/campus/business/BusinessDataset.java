package cn.qinghe.campus.business;

import cn.qinghe.campus.geo.*;
import cn.qinghe.campus.geo.Geo.Point;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import java.nio.file.*;
import java.util.*;
import static cn.qinghe.campus.api.Security.hash;

/** Immutable local road graph, packaged with the JAR. No online routing service. */
@Component
public class BusinessDataset {
    public final WalkingGraph graph;
    public final PoiNetwork network;
    public final boolean example;
    public final String fingerprint;
    public final List<Map<String,Object>> initialPois;
    public BusinessDataset(ObjectMapper mapper,@Value("${app.dataset:real}") String mode,
                           @Value("${app.allow-example-data:false}") boolean allowExample) throws Exception {
        if(!Set.of("real","example").contains(mode))throw new IllegalArgumentException("APP_DATASET must be real or example");
        example=mode.equals("example");
        if(example&&!allowExample)throw new IllegalArgumentException("Example data requires ALLOW_EXAMPLE_DATA=true");
        String name=example?"example_graph.graphml":"campus_graph.graphml";
        byte[] bytes;try(var input=new ClassPathResource("datasets/data/"+name).getInputStream()){bytes=input.readAllBytes();}
        fingerprint=hash(mode+Base64.getEncoder().encodeToString(bytes));
        var temp=Files.createTempFile("campus-roads-",".graphml");
        try{Files.write(temp,bytes);graph=GraphFormats.readGraphml(temp);}finally{Files.deleteIfExists(temp);}
        network=new PoiNetwork(graph);
        try(var input=new ClassPathResource("datasets/config/"+(example?"pois.example.json":"pois.json")).getInputStream()){
            initialPois=new ArrayList<>(mapper.readValue(input,new TypeReference<List<Map<String,Object>>>(){}));
        }
        if(!example)try(var input=new ClassPathResource("datasets/config/stations.json").getInputStream()){
            initialPois.addAll(mapper.readValue(input,new TypeReference<List<Map<String,Object>>>(){}));
        }
    }
    public WalkingGraph.Snap snap(double longitude,double latitude){
        try{return graph.nearest(new Point(longitude,latitude),100);}
        catch(IllegalArgumentException e){throw new cn.qinghe.campus.api.ApiException(422,"位置必须为有效 WGS84 坐标且距路网不超过100米");}
    }
}
