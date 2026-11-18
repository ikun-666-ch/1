package cn.qinghe.campus.tools;

import cn.qinghe.campus.geo.*;
import cn.qinghe.campus.planner.*;
import cn.qinghe.campus.planner.Models.*;
import com.fasterxml.jackson.databind.*;
import org.locationtech.jts.geom.*;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.constructor.SafeConstructor;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;

/** All data preparation, routing demos, charts and experiments run in this JVM. */
public final class CampusCli {
    private static final ObjectMapper JSON=new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);
    private final Path root;private final Map<String,List<String>> args;private final Map<String,Object> config;
    private CampusCli(String command,Map<String,List<String>> args) throws Exception {
        Path current=Path.of(System.getProperty("campus.root","")).toAbsolutePath().normalize();if(!Files.exists(current.resolve("config"))&&Files.exists(current.resolve("../config")))current=current.resolve("..").normalize();root=current;this.args=args;
        String defaultConfig=Set.of("simulate","demo-route").contains(command)?"config/example.yaml":"config/campus.yaml";
        config=new Yaml(new SafeConstructor(new LoaderOptions())).load(Files.readString(root.resolve(option("config",defaultConfig))));
    }
    String option(String key,String fallback){return args.getOrDefault(key,List.of(fallback)).getFirst();}
    @SuppressWarnings("unchecked") Map<String,Object> section(String key){return (Map<String,Object>)config.get(key);}
    int integer(String key,int fallback){return Integer.parseInt(option(key,Integer.toString(fallback)));}
    Path configured(String key){return root.resolve(config.get(key).toString());}
    PoiNetwork network() throws Exception {var graph=GraphFormats.readGraphml(configured("graph_path"));var network=new PoiNetwork(graph);network.loadPois(configured("pois_path"),((Number)config.getOrDefault("max_snap_distance_m",100)).doubleValue());network.precompute(configured("cache_path"),PoiNetwork.fingerprint(configured("graph_path"),configured("pois_path")));return network;}
    static void writeJson(Path path,Object value) throws Exception {Files.createDirectories(path.toAbsolutePath().getParent());JSON.writeValue(path.toFile(),value);}
    private static HttpResponse<String> request(String url,String body) throws Exception {
        var builder=HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(45)).header("User-Agent","QingheCampusRouting/Java-0.4 (OSM data import)");
        if(body==null)builder.GET();else builder.header("Content-Type","application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(body));
        var response=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build().send(builder.build(),HttpResponse.BodyHandlers.ofString());if(response.statusCode()!=200)throw new IllegalStateException("Road data endpoint returned HTTP "+response.statusCode()+"; existing graph retained");return response;
    }
    WalkingGraph download() throws Exception {
        var osm=section("osm");if(osm.get("bbox")!=null&&osm.get("center")!=null)throw new IllegalArgumentException("Set bbox OR center");double west,south,east,north;
        if(osm.get("bbox") instanceof List<?> box&&box.size()==4){west=((Number)box.get(0)).doubleValue();south=((Number)box.get(1)).doubleValue();east=((Number)box.get(2)).doubleValue();north=((Number)box.get(3)).doubleValue();}
        else if(osm.get("center") instanceof List<?> center&&center.size()==2){double lon=((Number)center.get(0)).doubleValue(),lat=((Number)center.get(1)).doubleValue(),radius=((Number)osm.getOrDefault("radius_m",1000)).doubleValue();if(radius<=0)throw new IllegalArgumentException("Positive radius required");double dy=radius/111320,dx=dy/Math.cos(Math.toRadians(lat));west=lon-dx;east=lon+dx;south=lat-dy;north=lat+dy;}
        else throw new IllegalArgumentException("Configure verified WGS84 campus bbox or center first");
        if(!(west>=-180&&west<east&&east<=180&&south>=-90&&south<north&&north<=90))throw new IllegalArgumentException("Invalid bbox");
        String query="[out:xml][timeout:35];way[\"highway\"]("+south+","+west+","+north+","+east+");(._;>;);out body;";
        String url=System.getenv().getOrDefault("OVERPASS_URL","https://overpass-api.de/api/interpreter");String xml=request(url,"data="+URLEncoder.encode(query,StandardCharsets.UTF_8)).body();
        Path tmp=Files.createTempFile("qinghe-osm-",".osm");try{Files.writeString(tmp,xml);return GraphFormats.osm(tmp);}finally{Files.deleteIfExists(tmp);}
    }
    void importAmapPois() throws Exception {
        if(args.containsKey("input")==args.containsKey("resolved-url-file"))
            throw new IllegalArgumentException("Provide exactly one of --input or --resolved-url-file");
        JsonNode input=args.containsKey("input")?JSON.readTree(root.resolve(option("input","")).toFile()):
                AmapPoiImporter.sharedLocation(URI.create(Files.readString(root.resolve(option("resolved-url-file",""))).trim()));
        var graph=GraphFormats.readGraphml(configured("graph_path"));
        var output=new LinkedHashMap<>(AmapPoiImporter.convert(input,graph,((Number)config.getOrDefault("max_snap_distance_m",100)).doubleValue()));
        output.put("graph_fingerprint",PoiNetwork.fingerprint(configured("graph_path"),configured("graph_path")));
        Path target=root.resolve(option("output","data/eurasia/amap_candidates.geojson")).toAbsolutePath().normalize();
        if(!target.toString().endsWith(".geojson"))throw new IllegalArgumentException("Candidate output must end in .geojson");
        if(Files.exists(target))throw new FileAlreadyExistsException("Candidate output exists; choose another --output");
        Files.createDirectories(target.getParent());Path temp=Files.createTempFile(target.getParent(),"amap-candidates-",".tmp");
        try{JSON.writeValue(temp.toFile(),output);Files.move(temp,target);}finally{Files.deleteIfExists(temp);}
        System.out.println("Saved "+input.path("pois").size()+" Amap POI candidates in WGS84; downstairs points remain unverified, dispatch disabled.");
    }
    void buildGraph() throws Exception {
        String source=option("source",config.get("data_source").toString());WalkingGraph graph=switch(source){case "osm"->download();case "geojson"->GraphFormats.geojson(configured("geojson_path"));default->throw new IllegalArgumentException("source must be osm or geojson");};
        Path target=configured("graph_path");Files.createDirectories(target.toAbsolutePath().getParent());Path tmp=Files.createTempFile(target.toAbsolutePath().getParent(),"graph-",".graphml");
        try{GraphFormats.writeGraphml(graph,tmp);var n=new PoiNetwork(graph);n.loadPois(configured("pois_path"),((Number)config.getOrDefault("max_snap_distance_m",100)).doubleValue());n.precompute(configured("cache_path"),PoiNetwork.fingerprint(tmp,configured("pois_path")));Files.move(tmp,target,StandardCopyOption.REPLACE_EXISTING);System.out.println(JSON.writeValueAsString(Map.of("source",source,"nodes",graph.nodes.size(),"directed_edges",graph.edges.size(),"components",graph.components(),"pois",n.pois.size(),"synthetic",Boolean.parseBoolean(graph.metadata.getOrDefault("synthetic","false")))));}finally{Files.deleteIfExists(tmp);}
    }
    void importCampus() throws Exception {
        var json=JSON.readTree(request("https://nominatim.openstreetmap.org/lookup?osm_ids=W246285594&format=jsonv2&polygon_geojson=1",null).body());if(json.size()!=1||json.get(0).path("osm_id").asLong()!=246285594||!json.get(0).path("geojson").path("type").asText().equals("Polygon"))throw new IllegalStateException("Unexpected campus boundary");
        buildGraph();writeJson(root.resolve("data/eurasia/campus_boundary.geojson"),Map.of("type","FeatureCollection","features",List.of(Map.of("type","Feature","properties",Map.of("name","西安欧亚学院","osm_id",246285594,"source","https://www.openstreetmap.org/way/246285594","coordinate_system","WGS84","license","ODbL-1.0"),"geometry",json.get(0).get("geojson")))));exportMap();
    }
    void exportMap() throws Exception {
        var graph=GraphFormats.readGraphml(configured("graph_path"));var boundary=JSON.readTree(root.resolve("data/eurasia/campus_boundary.geojson").toFile());var coordinates=boundary.path("features").get(0).path("geometry").path("coordinates").get(0);var points=new ArrayList<Coordinate>();for(var c:coordinates)points.add(new Coordinate(c.get(0).asDouble(),c.get(1).asDouble()));var factory=new GeometryFactory();var polygon=factory.createPolygon(points.toArray(Coordinate[]::new));
        int campusNodes=(int)graph.nodes.values().stream().filter(p->polygon.covers(factory.createPoint(new Coordinate(p.longitude(),p.latitude())))).count();var roads=new ArrayList<Map<String,Object>>();var seen=new HashSet<String>();
        for(var edge:graph.edges){var values=edge.geometry().stream().map(p->List.of(p.longitude(),p.latitude())).toList();var reverse=new ArrayList<>(values);Collections.reverse(reverse);String a=values.toString(),b=reverse.toString(),key=a.compareTo(b)<0?a:b;if(!seen.add(key))continue;roads.add(Map.of("type","Feature","properties",Map.of("length_m",edge.length(),"source","OpenStreetMap"),"geometry",Map.of("type","LineString","coordinates",values)));}
        var stations=JSON.readTree(root.resolve("config/stations.json").toFile());int verified=0;for(var s:stations)if(s.path("coordinate_status").asText().equals("verified"))verified++;
        var output=new LinkedHashMap<String,Object>();output.put("campus","西安欧亚学院");output.put("coordinate_system","WGS84");output.put("source","https://www.openstreetmap.org/way/246285594");output.put("license","ODbL-1.0");output.put("synthetic",false);output.put("discovery_radius_m",1000);output.put("center",List.of(34.1794866,108.9186537));output.put("boundary",boundary);output.put("roads",Map.of("type","FeatureCollection","features",roads));output.put("stations",stations);output.put("references",JSON.readTree(root.resolve("config/pois.json").toFile()));output.put("coverage",Map.of("nodes",graph.nodes.size(),"directed_edges",graph.edges.size(),"campus_nodes",campusNodes,"components",graph.components(),"station_coordinates_verified",verified));output.put("engine","java");writeJson(root.resolve(option("output","docs/results/campus_map.json")),output);
        System.out.println("Exported real OSM map; no coordinates invented for pending stations.");
    }
    @SuppressWarnings("unchecked") void demo() throws Exception {
        var network=network();var pickups=network.pois.values().stream().filter(p->p.type().equals("pickup")).toList();var deliveries=network.pois.values().stream().filter(p->p.type().equals("delivery")).toList();if(pickups.size()<2||deliveries.size()<2)throw new IllegalArgumentException("Demo requires two pickup/delivery POIs; use example config");var cfg=section("planner");int capacity=((Number)cfg.get("capacity")).intValue();double speed=((Number)cfg.get("walking_speed_mps")).doubleValue();var p=new Planner(network,List.of(new Courier("C001",pickups.get(1).node(),capacity)),speed,Planner.Strategy.DYNAMIC,((Number)cfg.get("max_local_search_passes")).intValue());p.submit(new Order("DEMO001",pickups.get(0).node(),deliveries.get(0).node(),0));var before=p.planRoute("C001");p.submit(new Order("DEMO002",pickups.get(0).node(),deliveries.get(1).node(),1));var after=p.planRoute("C001");double a=(double)before.get("total_distance_m"),b=(double)after.get("total_distance_m");writeJson(root.resolve("docs/results/route_demo.json"),Map.of("computed",true,"synthetic_network",Boolean.parseBoolean(network.graph.metadata.getOrDefault("synthetic","false")),"engine","java","before",before,"after",after,"incremental_distance_m",b-a));
        var beforePoints=((List<List<Double>>)before.get("coordinates")).stream().map(v->new Geo.Point(v.get(0),v.get(1))).toList();var afterPoints=((List<List<Double>>)after.get("coordinates")).stream().map(v->new Geo.Point(v.get(0),v.get(1))).toList();Charts.route(network,beforePoints,afterPoints,a,b,root.resolve("docs/figures/route_insertion.png"));System.out.printf(Locale.ROOT,"Java route: %.2f → %.2f m; increment %.2f m%n",a,b,b-a);
    }
    void simulate() throws Exception {
        var network=network();var sim=section("simulation");var planner=section("planner");int orders=integer("orders",((Number)sim.get("orders")).intValue()),couriers=integer("couriers",((Number)sim.get("couriers")).intValue()),capacity=((Number)planner.get("capacity")).intValue(),passes=((Number)planner.get("max_local_search_passes")).intValue();double rate=Double.parseDouble(option("rate",sim.get("arrival_rate_per_minute").toString())),speed=((Number)planner.get("walking_speed_mps")).doubleValue();var seeds=args.getOrDefault("seeds",List.of(sim.get("seed").toString())).stream().map(Long::parseLong).toList();if(new HashSet<>(seeds).size()!=seeds.size())throw new IllegalArgumentException("Duplicate seeds");
        var results=new ArrayList<Map<String,Object>>();var scenarios=new ArrayList<Map<String,Object>>();
        for(long seed:seeds){var scenario=Simulator.generate(network,orders,couriers,rate,seed);scenarios.add(Map.of("seed",seed,"courier_nodes",scenario.courierNodes(),"orders",scenario.orders().stream().map(o->List.of(o.id(),o.pickup(),o.delivery(),o.createdAt())).toList()));for(var strategy:Planner.Strategy.values()){var result=Simulator.run(network,scenario,strategy,capacity,speed,passes);results.add(result);System.out.printf(Locale.ROOT,"%-8s seed=%d distance=%.3f km mean=%.2f min max=%.2f min CV=%.3f%n",strategy,seed,((Number)result.get("total_distance_m")).doubleValue()/1000,((Number)result.get("average_delivery_s")).doubleValue()/60,((Number)result.get("maximum_delivery_s")).doubleValue()/60,result.get("load_cv"));}}
        var metadata=new LinkedHashMap<String,Object>();metadata.put("computed",true);metadata.put("engine","java");metadata.put("rng","SplittableRandom");metadata.put("synthetic_network",Boolean.parseBoolean(network.graph.metadata.getOrDefault("synthetic","false")));metadata.put("network_source",network.graph.metadata.get("source"));metadata.put("seeds",seeds);metadata.put("orders_per_seed",orders);metadata.put("couriers",couriers);metadata.put("arrival_rate_per_minute",rate);metadata.put("capacity",capacity);metadata.put("walking_speed_mps",speed);metadata.put("max_local_search_passes",passes);metadata.put("service_time_s",0);metadata.put("waiting_included",true);metadata.put("edge_locking",true);metadata.put("scenarios",scenarios);metadata.put("results",results);
        Path output=root.resolve(option("output","docs/results")),figures=root.resolve(option("figures","docs/figures"));writeJson(output.resolve("simulation.json"),metadata);
        var columns=List.of("strategy","seed","order_count","courier_count","total_distance_m","average_delivery_s","maximum_delivery_s","load_cv","completion_rate","finished_at_s");var csv=new StringBuilder(String.join(",",columns)+"\n");for(var r:results)csv.append(String.join(",",columns.stream().map(k->r.get(k).toString()).toList())).append('\n');Files.writeString(output.resolve("simulation.csv"),csv);
        Charts.comparison(results,figures.resolve("simulation_comparison.png"),"Synthetic example | "+orders+" orders, "+couriers+" couriers | seeds "+seeds);System.out.println("Saved Java CSV, JSON and Java2D PNG figures.");
    }
    public static void main(String[] argv) throws Exception {
        System.setProperty("java.awt.headless","true");if(argv.length==0){System.out.println("Commands: build-graph, import-campus, import-amap-pois, export-map, simulate, demo-route; --config <yaml>");return;}
        var arguments=new LinkedHashMap<String,List<String>>();for(int i=1;i<argv.length;i++){if(!argv[i].startsWith("--"))throw new IllegalArgumentException("Expected --option");String key=argv[i].substring(2);var values=new ArrayList<String>();while(i+1<argv.length&&!argv[i+1].startsWith("--"))values.add(argv[++i]);if(values.isEmpty())throw new IllegalArgumentException("Missing option value");arguments.put(key,values);}
        var cli=new CampusCli(argv[0],arguments);switch(argv[0]){case "build-graph"->cli.buildGraph();case "import-campus"->cli.importCampus();case "import-amap-pois"->cli.importAmapPois();case "export-map"->cli.exportMap();case "simulate"->cli.simulate();case "demo-route"->cli.demo();default->throw new IllegalArgumentException("Unknown command");}
    }
}
