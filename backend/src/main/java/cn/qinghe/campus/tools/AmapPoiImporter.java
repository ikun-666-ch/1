package cn.qinghe.campus.tools;

import cn.qinghe.campus.geo.Geo;
import cn.qinghe.campus.geo.WalkingGraph;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Converts explicitly identified domestic Amap POIs to review candidates; never enables dispatch. */
public final class AmapPoiImporter {
    private AmapPoiImporter() {}

    /** Parse the p=id,latitude,longitude,name,address redirect actually used by Amap share links.
     * Resolving a short link remains a separate step; no unofficial search endpoint is used. */
    public static JsonNode sharedLocation(URI resolvedUrl) {
        String host=resolvedUrl.getHost();
        if(!"https".equals(resolvedUrl.getScheme())||host==null||
                !Set.of("amap.com","www.amap.com","ditu.amap.com").contains(host.toLowerCase(Locale.ROOT)))
            throw new IllegalArgumentException("Expected a resolved HTTPS Amap share URL");
        String payload=null;
        for(String pair:Objects.requireNonNullElse(resolvedUrl.getRawQuery(),"").split("&")){
            String[] parts=pair.split("=",2);
            if(URLDecoder.decode(parts[0],StandardCharsets.UTF_8).equals("p")){
                if(payload!=null||parts.length!=2)throw new IllegalArgumentException("Ambiguous Amap share coordinates");
                payload=URLDecoder.decode(parts[1],StandardCharsets.UTF_8);
            }
        }
        if(payload==null)throw new IllegalArgumentException("Share URL has no supported p location; do not guess coordinates");
        String[] fields=payload.split(",",5);
        if(fields.length!=5)throw new IllegalArgumentException("Unsupported Amap share location format");
        var json=new ObjectMapper();var input=json.createObjectNode();input.put("coordinate_system","GCJ-02");
        var poi=input.putArray("pois").addObject();poi.put("id",fields[0]);poi.put("name",fields[3]);
        // Shared URLs are latitude first; official POI location strings are longitude first.
        poi.put("location",fields[2]+","+fields[1]);poi.put("address",fields[4]);return input;
    }

    public static Map<String,Object> convert(JsonNode input,WalkingGraph graph,double maxSnapM) {
        if(!Double.isFinite(maxSnapM)||maxSnapM<=0)throw new IllegalArgumentException("Positive snap limit required");
        if(!input.path("coordinate_system").asText().equals("GCJ-02"))
            throw new IllegalArgumentException("Explicit coordinate_system GCJ-02 required; WGS84/BD-09 are not accepted");
        if(input.has("status")&&!input.path("status").asText().equals("1"))
            throw new IllegalArgumentException("Amap response was not successful");
        var pois=input.path("pois");
        if(!pois.isArray()||pois.isEmpty())throw new IllegalArgumentException("Nonempty pois array required");
        Set<String> ids=new HashSet<>();var features=new ArrayList<Map<String,Object>>();
        for(var poi:pois){
            String id=text(poi,"id"),name=text(poi,"name"),location=text(poi,"location");
            if(!id.matches("[A-Za-z0-9_-]{1,80}")||!ids.add(id))throw new IllegalArgumentException("Invalid or duplicate POI id");
            String[] values=location.split(",",-1);
            if(values.length!=2)throw new IllegalArgumentException("location must be longitude,latitude");
            Geo.Point original;
            try{original=new Geo.Point(Double.parseDouble(values[0].trim()),Double.parseDouble(values[1].trim()));}
            catch(IllegalArgumentException e){throw new IllegalArgumentException("Invalid POI coordinate: "+id);}
            var converted=Geo.wgs84FromGcj02(original);
            var properties=new LinkedHashMap<String,Object>();
            properties.put("id","AMAP-"+id);properties.put("name",name);properties.put("source_poi_id",id);
            properties.put("source_url","https://www.amap.com/place/"+id);
            properties.put("source_address",poi.path("address").isTextual()?poi.path("address").asText():"");
            properties.put("source_coordinate_system","GCJ-02");
            properties.put("source_coordinates",List.of(original.longitude(),original.latitude()));
            properties.put("coordinate_system","WGS84");properties.put("conversion","local_numerical_approximation");
            properties.put("candidate_kind","source_poi_not_verified_building_dropoff");
            properties.put("coordinates_verified",false);properties.put("dropoff_verified",false);
            properties.put("routing_enabled",false);properties.put("building_id",null);
            var warnings=new ArrayList<String>();warnings.add("Source POI may be indoors or a building centroid; verify a downstairs delivery point.");
            try{
                var snap=graph.nearest(converted,maxSnapM);properties.put("nearest_node",snap.node());
                properties.put("snap_distance_m",snap.distanceM());properties.put("within_snap_limit",true);
                warnings.add("Proximity to a road node does not verify walkability or access.");
            }catch(IllegalArgumentException e){
                properties.put("nearest_node",null);properties.put("snap_distance_m",null);
                properties.put("within_snap_limit",false);warnings.add("No road node within the configured snap limit.");
            }
            properties.put("warnings",warnings);
            features.add(Map.of("type","Feature","properties",properties,"geometry",Map.of("type","Point","coordinates",List.of(converted.longitude(),converted.latitude()))));
        }
        return Map.of("type","FeatureCollection","coordinate_system","WGS84","source_coordinate_system","GCJ-02",
                "routing_enabled",false,"features",features);
    }
    private static String text(JsonNode value,String key){
        if(!value.path(key).isTextual()||value.path(key).asText().isBlank())throw new IllegalArgumentException("Missing POI "+key);
        return value.path(key).asText().trim();
    }
}
