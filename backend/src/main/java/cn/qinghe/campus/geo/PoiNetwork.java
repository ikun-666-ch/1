package cn.qinghe.campus.geo;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.util.*;
import cn.qinghe.campus.api.Security;

public class PoiNetwork {
    public record Poi(String id,String name,String type,Geo.Point point,String node,double snapDistanceM,boolean example) {}
    public final WalkingGraph graph;
    public final LinkedHashMap<String,Poi> pois=new LinkedHashMap<>();
    public boolean cacheHit;
    public double[][] matrix;
    private final Map<String,Integer> indices=new HashMap<>();
    public PoiNetwork(WalkingGraph graph){this.graph=graph;}
    public void loadPois(Path path,double limit) throws Exception {
        var json=new ObjectMapper().readTree(path.toFile());pois.clear();indices.clear();matrix=null;
        for(var item:json){String id=item.path("id").asText();if(id.isEmpty()||pois.containsKey(id))throw new IllegalArgumentException("Missing/duplicate POI id");var point=new Geo.Point(item.path("longitude").asDouble(Double.NaN),item.path("latitude").asDouble(Double.NaN));var snap=graph.nearest(point,limit);indices.put(snap.node(),pois.size());pois.put(id,new Poi(id,item.path("name").asText(),item.path("type").asText(),point,snap.node(),snap.distanceM(),item.path("example").asBoolean(false)));}
        if(pois.isEmpty())throw new IllegalArgumentException("No POIs");
    }
    public void precompute(Path cache,String fingerprint) throws Exception {
        var mapper=new ObjectMapper();cacheHit=false;int size=pois.size();if(size==0)throw new IllegalArgumentException("Load POIs first");
        if(cache!=null&&Files.exists(cache))try{
            var json=mapper.readTree(cache.toFile());var cached=mapper.treeToValue(json.path("matrix"),double[][].class);
            if(fingerprint.equals(json.path("fingerprint").asText())&&cached.length==size&&Arrays.stream(cached).allMatch(row->row.length==size&&Arrays.stream(row).allMatch(Double::isFinite))){matrix=cached;cacheHit=true;return;}
        }catch(Exception ignored){/* Rebuild corrupt or outdated cache. */}
        var points=new ArrayList<>(pois.values());matrix=new double[size][size];
        for(int i=0;i<size;i++)for(int j=0;j<size;j++){double d=graph.distance(points.get(i).node,points.get(j).node);if(!Double.isFinite(d))throw new IllegalArgumentException("Disconnected POIs: "+points.get(i).id+" → "+points.get(j).id);matrix[i][j]=d;}
        if(cache!=null){Files.createDirectories(cache.toAbsolutePath().getParent());var tmp=Files.createTempFile(cache.toAbsolutePath().getParent(),"poi-",".tmp");try{mapper.writeValue(tmp.toFile(),Map.of("fingerprint",fingerprint,"matrix",matrix));Files.move(tmp,cache,StandardCopyOption.REPLACE_EXISTING);}finally{Files.deleteIfExists(tmp);}}
    }
    public double distance(String from,String to){if(matrix!=null&&indices.containsKey(from)&&indices.containsKey(to))return matrix[indices.get(from)][indices.get(to)];return graph.distance(from,to);}
    public static String fingerprint(Path graph,Path pois) throws Exception {return Security.hash(HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(graph)))+HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(pois))));}
}
