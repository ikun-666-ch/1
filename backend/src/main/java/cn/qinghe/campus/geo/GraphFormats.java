package cn.qinghe.campus.geo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.locationtech.jts.geom.*;
import org.locationtech.jts.io.WKTReader;
import org.locationtech.jts.operation.union.UnaryUnionOp;
import org.w3c.dom.*;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.*;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import java.nio.file.*;
import java.util.*;
import static cn.qinghe.campus.geo.Geo.Point;

public final class GraphFormats {
    private GraphFormats() {}
    static Document xml(Path path) throws Exception {
        var factory=DocumentBuilderFactory.newInstance();factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities",false);factory.setFeature("http://xml.org/sax/features/external-parameter-entities",false);
        factory.setXIncludeAware(false);factory.setExpandEntityReferences(false);return factory.newDocumentBuilder().parse(path.toFile());
    }
    static List<Element> children(Element parent,String tag){var result=new ArrayList<Element>();for(var n=parent.getFirstChild();n!=null;n=n.getNextSibling())if(n instanceof Element e&&e.getTagName().equals(tag))result.add(e);return result;}
    static Map<String,String> data(Element e,Map<String,String> keys){var map=new LinkedHashMap<String,String>();for(var value:children(e,"data"))map.put(keys.getOrDefault(value.getAttribute("key"),value.getAttribute("key")),value.getTextContent());return map;}
    public static WalkingGraph readGraphml(Path path) throws Exception {
        var doc=xml(path);var keys=new HashMap<String,String>();for(var key:children(doc.getDocumentElement(),"key"))keys.put(key.getAttribute("id"),key.getAttribute("attr.name"));
        var graph=children(doc.getDocumentElement(),"graph").getFirst();var result=new WalkingGraph();result.metadata.putAll(data(graph,keys));
        for(var node:children(graph,"node")){var d=data(node,keys);result.addNode(node.getAttribute("id"),new Point(Double.parseDouble(d.get("x")),Double.parseDouble(d.get("y"))));}
        for(var edge:children(graph,"edge")){
            String from=edge.getAttribute("source"),to=edge.getAttribute("target");var d=data(edge,keys);List<Point> geometry;
            if(d.containsKey("geometry")){var geom=new WKTReader().read(d.get("geometry"));geometry=Arrays.stream(geom.getCoordinates()).map(c->new Point(c.x,c.y)).toList();}
            else geometry=List.of(result.nodes.get(from),result.nodes.get(to));
            result.addEdge(new WalkingGraph.Edge(from,to,Double.parseDouble(d.get("length")),geometry));
        }
        return result;
    }
    public static void writeGraphml(WalkingGraph graph,Path path) throws Exception {
        var doc=DocumentBuilderFactory.newInstance().newDocumentBuilder().newDocument();var root=doc.createElement("graphml");root.setAttribute("xmlns","http://graphml.graphdrawing.org/xmlns");doc.appendChild(root);
        var types=new LinkedHashMap<String,String>();types.put("x","node");types.put("y","node");types.put("length","edge");types.put("geometry","edge");graph.metadata.keySet().forEach(k->types.put(k,"graph"));
        for(var item:types.entrySet()){var e=doc.createElement("key");e.setAttribute("id",item.getKey());e.setAttribute("for",item.getValue());e.setAttribute("attr.name",item.getKey());e.setAttribute("attr.type","string");root.appendChild(e);}
        var g=doc.createElement("graph");g.setAttribute("edgedefault","directed");root.appendChild(g);
        java.util.function.BiConsumer<Element,Map<String,String>> put=(parent,values)->values.forEach((k,v)->{var d=doc.createElement("data");d.setAttribute("key",k);d.setTextContent(v);parent.appendChild(d);});
        put.accept(g,graph.metadata);
        graph.nodes.forEach((id,p)->{var n=doc.createElement("node");n.setAttribute("id",id);put.accept(n,Map.of("x",Double.toString(p.longitude()),"y",Double.toString(p.latitude())));g.appendChild(n);});
        int i=0;for(var edge:graph.edges){var e=doc.createElement("edge");e.setAttribute("source",edge.from());e.setAttribute("target",edge.to());e.setAttribute("id",Integer.toString(i++));String wkt="LINESTRING ("+String.join(", ",edge.geometry().stream().map(p->p.longitude()+" "+p.latitude()).toList())+")";put.accept(e,Map.of("length",Double.toString(edge.length()),"geometry",wkt));g.appendChild(e);}
        if(path.toAbsolutePath().getParent()!=null)Files.createDirectories(path.toAbsolutePath().getParent());var transformer=TransformerFactory.newInstance().newTransformer();transformer.setOutputProperty(OutputKeys.INDENT,"yes");transformer.transform(new DOMSource(doc),new StreamResult(path.toFile()));
    }
    public static WalkingGraph geojson(Path path) throws Exception {
        JsonNode json=new ObjectMapper().readTree(path.toFile());var lines=new ArrayList<List<Point>>();
        for(var f:json.path("features")){var geom=f.path("geometry");String type=geom.path("type").asText();if(type.equals("LineString"))lines.add(points(geom.path("coordinates")));else if(type.equals("MultiLineString"))for(var coordinates:geom.path("coordinates"))lines.add(points(coordinates));else throw new IllegalArgumentException("Roads must be LineString/MultiLineString");}
        if(lines.isEmpty())throw new IllegalArgumentException("No roads");
        double lon=lines.stream().flatMap(List::stream).mapToDouble(Point::longitude).average().orElseThrow(),lat=lines.stream().flatMap(List::stream).mapToDouble(Point::latitude).average().orElseThrow();
        double scaleX=6378137*Math.cos(Math.toRadians(lat))*Math.PI/180,scaleY=6378137*Math.PI/180;
        var factory=new GeometryFactory();var projected=new ArrayList<Geometry>();
        for(var line:lines)projected.add(factory.createLineString(line.stream().map(p->new Coordinate((p.longitude()-lon)*scaleX,(p.latitude()-lat)*scaleY)).toArray(Coordinate[]::new)));
        var union=UnaryUnionOp.union(projected);var graph=new WalkingGraph();graph.metadata.put("source","geojson");
        boolean synthetic=true;for(var f:json.path("features"))synthetic&=f.path("properties").path("synthetic").asBoolean(false);graph.metadata.put("synthetic",Boolean.toString(synthetic));graph.metadata.put("crs","EPSG:4326");
        var ids=new LinkedHashMap<String,String>();
        java.util.function.Function<Coordinate,String> node=c->{var key=Math.round(c.x*1000)+":"+Math.round(c.y*1000);if(!ids.containsKey(key)){var id=Integer.toString(ids.size());ids.put(key,id);graph.addNode(id,new Point(lon+c.x/scaleX,lat+c.y/scaleY));}return ids.get(key);};
        for(int n=0;n<union.getNumGeometries();n++){
            var part=union.getGeometryN(n);if(part.getLength()<.001)continue;var coords=part.getCoordinates();String from=node.apply(coords[0]),to=node.apply(coords[coords.length-1]);var points=Arrays.stream(coords).map(c->new Point(lon+c.x/scaleX,lat+c.y/scaleY)).toList();double length=0;for(int j=1;j<points.size();j++)length+=Geo.meters(points.get(j-1),points.get(j));
            graph.addEdge(new WalkingGraph.Edge(from,to,length,points));var reverse=new ArrayList<>(points);Collections.reverse(reverse);graph.addEdge(new WalkingGraph.Edge(to,from,length,reverse));
        }
        return graph;
    }
    private static List<Point> points(JsonNode values){var list=new ArrayList<Point>();for(var p:values)list.add(new Point(p.get(0).asDouble(),p.get(1).asDouble()));if(list.size()<2)throw new IllegalArgumentException("Road requires at least two points");return list;}
    public static WalkingGraph osm(Path path) throws Exception {
        var doc=xml(path);var positions=new HashMap<String,Point>();var all=doc.getElementsByTagName("node");
        for(int i=0;i<all.getLength();i++){var node=(Element)all.item(i);positions.put(node.getAttribute("id"),new Point(Double.parseDouble(node.getAttribute("lon")),Double.parseDouble(node.getAttribute("lat"))));}
        var result=new WalkingGraph();result.metadata.putAll(Map.of("source","osm","synthetic","false","crs","EPSG:4326","license","ODbL-1.0"));var ways=doc.getElementsByTagName("way");
        for(int i=0;i<ways.getLength();i++){
            var way=(Element)ways.item(i);var tags=new HashMap<String,String>();for(var tag:children(way,"tag"))tags.put(tag.getAttribute("k"),tag.getAttribute("v"));
            String highway=tags.get("highway");if(highway==null||Set.of("motorway","motorway_link","trunk","trunk_link","construction","proposed","raceway").contains(highway)||"no".equals(tags.get("foot"))||Set.of("private","no").contains(tags.getOrDefault("access","")))continue;
            var refs=children(way,"nd");for(int j=1;j<refs.size();j++){
                String a=refs.get(j-1).getAttribute("ref"),b=refs.get(j).getAttribute("ref");var p=positions.get(a);var q=positions.get(b);if(p==null||q==null||p.equals(q))continue;
                if(!result.nodes.containsKey(a))result.addNode(a,p);if(!result.nodes.containsKey(b))result.addNode(b,q);double length=Geo.meters(p,q);
                if(!"-1".equals(tags.get("oneway:foot")))result.addEdge(new WalkingGraph.Edge(a,b,length,List.of(p,q)));
                if(!Set.of("yes","1","true").contains(tags.getOrDefault("oneway:foot","")))result.addEdge(new WalkingGraph.Edge(b,a,length,List.of(q,p)));
            }
        }
        if(result.edges.isEmpty())throw new IllegalArgumentException("OSM returned no usable walking roads");return result;
    }
}
