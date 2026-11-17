package cn.qinghe.campus.tools;

import cn.qinghe.campus.geo.PoiNetwork;
import cn.qinghe.campus.geo.Geo.Point;
import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import java.util.*;
import java.util.List;

public final class Charts {
    private Charts() {}
    private static final Color GREEN=new Color(25,134,106);
    private static Graphics2D graphics(BufferedImage image){var g=image.createGraphics();g.setColor(Color.WHITE);g.fillRect(0,0,image.getWidth(),image.getHeight());g.setRenderingHint(RenderingHints.KEY_ANTIALIASING,RenderingHints.VALUE_ANTIALIAS_ON);return g;}
    private static double number(Map<String,Object> row,String key){return ((Number)row.get(key)).doubleValue();}
    public static void comparison(List<Map<String,Object>> rows,Path file,String title) throws Exception {
        var image=new BufferedImage(1500,1000,BufferedImage.TYPE_INT_RGB);var g=graphics(image);g.setFont(new Font("SansSerif",Font.BOLD,21));g.setColor(Color.DARK_GRAY);g.drawString(title,45,36);g.setFont(new Font("SansSerif",Font.PLAIN,14));g.drawString("Computed in Java | bars: mean, whiskers: population SD across seeds | no optimality guarantee",45,64);
        var metrics=List.of("total_distance_m","average_delivery_s","maximum_delivery_s","load_cv");var labels=List.of("Walking distance (km)","Mean delivery time (min)","Mean of run maximum delivery times (min)","Distance load CV (lower is balanced)");double[] scales={1000,60,60,1};String[] strategies={"fcfs","nearest","dynamic"};Color[] colors={new Color(195,216,207),new Color(126,178,157),GREEN};
        for(int panel=0;panel<4;panel++){
            int x=60+(panel%2)*740,y=130+(panel/2)*440,width=640,height=310;String metric=metrics.get(panel);double scale=scales[panel];double[] means=new double[3],sd=new double[3];double max=0;
            for(int i=0;i<3;i++){String s=strategies[i];double[] values=rows.stream().filter(r->r.get("strategy").equals(s)).mapToDouble(r->number(r,metric)/scale).toArray();means[i]=Arrays.stream(values).average().orElse(0);double mean=means[i];sd[i]=Math.sqrt(Arrays.stream(values).map(v->(v-mean)*(v-mean)).average().orElse(0));max=Math.max(max,mean+sd[i]);}
            max=Math.max(max*1.25,.01);g.setColor(Color.DARK_GRAY);g.setFont(new Font("SansSerif",Font.BOLD,18));g.drawString(labels.get(panel),x,y-20);
            g.setFont(new Font("SansSerif",Font.PLAIN,13));for(int tick=0;tick<=4;tick++){int yy=y+height-height*tick/4;g.setColor(new Color(231,237,232));g.drawLine(x,yy,x+width,yy);g.setColor(Color.GRAY);g.drawString(String.format(Locale.ROOT,"%.1f",max*tick/4),x-43,yy+5);}
            for(int i=0;i<3;i++){int bx=x+55+i*205,barHeight=(int)(means[i]/max*height),top=y+height-barHeight;g.setColor(colors[i]);g.fillRect(bx,top,115,barHeight);int deviation=(int)(sd[i]/max*height),cx=bx+57;g.setColor(Color.DARK_GRAY);g.drawLine(cx,top-deviation,cx,top+deviation);g.drawLine(cx-8,top-deviation,cx+8,top-deviation);g.drawLine(cx-8,top+deviation,cx+8,top+deviation);g.drawString(String.format(Locale.ROOT,"%.2f",means[i]),bx+29,top-deviation-12);g.drawString(strategies[i],bx+29,y+height+28);}
        }
        g.dispose();Files.createDirectories(file.toAbsolutePath().getParent());ImageIO.write(image,"png",file.toFile());
    }
    public static void route(PoiNetwork network,List<Point> before,List<Point> after,double beforeM,double afterM,Path file) throws Exception {
        var image=new BufferedImage(1400,650,BufferedImage.TYPE_INT_RGB);var g=graphics(image);g.setColor(Color.DARK_GRAY);g.setFont(new Font("SansSerif",Font.BOLD,20));g.drawString("Java route insertion on SYNTHETIC roads (not the actual campus)",50,35);
        double minX=network.graph.nodes.values().stream().mapToDouble(Point::longitude).min().orElseThrow(),maxX=network.graph.nodes.values().stream().mapToDouble(Point::longitude).max().orElseThrow(),minY=network.graph.nodes.values().stream().mapToDouble(Point::latitude).min().orElseThrow(),maxY=network.graph.nodes.values().stream().mapToDouble(Point::latitude).max().orElseThrow();
        for(int panel=0;panel<2;panel++){
            int origin=55+panel*700;java.util.function.ToIntFunction<Point> px=p->origin+(int)((p.longitude()-minX)/(maxX-minX)*570),py=p->570-(int)((p.latitude()-minY)/(maxY-minY)*430);
            g.setFont(new Font("SansSerif",Font.PLAIN,18));g.setColor(Color.DARK_GRAY);g.drawString((panel==0?"Before: ":"After: ")+String.format(Locale.ROOT,"%.2f m",panel==0?beforeM:afterM),origin,90);
            g.setStroke(new BasicStroke(5));g.setColor(new Color(218,228,216));for(var edge:network.graph.edges)for(int i=1;i<edge.geometry().size();i++){var a=edge.geometry().get(i-1);var b=edge.geometry().get(i);g.drawLine(px.applyAsInt(a),py.applyAsInt(a),px.applyAsInt(b),py.applyAsInt(b));}
            g.setStroke(new BasicStroke(3));g.setColor(GREEN);var coords=panel==0?before:after;for(int i=1;i<coords.size();i++){var a=coords.get(i-1);var b=coords.get(i);g.drawLine(px.applyAsInt(a),py.applyAsInt(a),px.applyAsInt(b),py.applyAsInt(b));}
            g.setFont(new Font("SansSerif",Font.PLAIN,13));for(var poi:network.pois.values()){int x=px.applyAsInt(poi.point()),y=py.applyAsInt(poi.point());g.setColor(poi.type().equals("pickup")?new Color(207,161,70):GREEN);g.fillOval(x-5,y-5,10,10);g.drawString(poi.id(),x+9,y-8);}
            g.setColor(Color.GRAY);g.drawString("WGS84 coordinates; route follows every road geometry vertex",origin,620);
        }
        g.dispose();Files.createDirectories(file.toAbsolutePath().getParent());ImageIO.write(image,"png",file.toFile());
    }
}
