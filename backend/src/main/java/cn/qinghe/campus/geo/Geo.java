package cn.qinghe.campus.geo;

public final class Geo {
    private Geo() {}
    public record Point(double longitude,double latitude) {
        public Point { if(!Double.isFinite(longitude)||!Double.isFinite(latitude)||Math.abs(longitude)>180||Math.abs(latitude)>90)throw new IllegalArgumentException("Invalid WGS84 coordinate"); }
    }
    /** WGS84 inverse Vincenty; fallback only for antipodal non-convergence. */
    public static double meters(Point p,Point q) {
        double a=6378137,b=6356752.314245,f=1/298.257223563;
        double u1=Math.atan((1-f)*Math.tan(Math.toRadians(p.latitude))),u2=Math.atan((1-f)*Math.tan(Math.toRadians(q.latitude))),l=Math.toRadians(q.longitude-p.longitude),lambda=l;
        double sinSigma=0,cosSigma=0,sigma=0,sinAlpha=0,cosSqAlpha=0,cos2SigmaM=0;
        for(int i=0;i<200;i++){
            double sinL=Math.sin(lambda),cosL=Math.cos(lambda);
            sinSigma=Math.hypot(Math.cos(u2)*sinL,Math.cos(u1)*Math.sin(u2)-Math.sin(u1)*Math.cos(u2)*cosL);
            if(sinSigma==0)return 0;
            cosSigma=Math.sin(u1)*Math.sin(u2)+Math.cos(u1)*Math.cos(u2)*cosL;sigma=Math.atan2(sinSigma,cosSigma);
            sinAlpha=Math.cos(u1)*Math.cos(u2)*sinL/sinSigma;cosSqAlpha=1-sinAlpha*sinAlpha;
            cos2SigmaM=cosSqAlpha<1e-20?0:cosSigma-2*Math.sin(u1)*Math.sin(u2)/cosSqAlpha;
            double c=f/16*cosSqAlpha*(4+f*(4-3*cosSqAlpha));
            double previous=lambda;lambda=l+(1-c)*f*sinAlpha*(sigma+c*sinSigma*(cos2SigmaM+c*cosSigma*(-1+2*cos2SigmaM*cos2SigmaM)));
            if(Math.abs(previous-lambda)<1e-12){
                double us=cosSqAlpha*(a*a-b*b)/(b*b),aa=1+us/16384*(4096+us*(-768+us*(320-175*us))),bb=us/1024*(256+us*(-128+us*(74-47*us)));
                double delta=bb*sinSigma*(cos2SigmaM+bb/4*(cosSigma*(-1+2*cos2SigmaM*cos2SigmaM)-bb/6*cos2SigmaM*(-3+4*sinSigma*sinSigma)*(-3+4*cos2SigmaM*cos2SigmaM)));
                return b*aa*(sigma-delta);
            }
        }
        double dlat=Math.toRadians(q.latitude-p.latitude),dlon=Math.toRadians(q.longitude-p.longitude);
        double h=Math.pow(Math.sin(dlat/2),2)+Math.cos(Math.toRadians(p.latitude))*Math.cos(Math.toRadians(q.latitude))*Math.pow(Math.sin(dlon/2),2);
        return 6371008.8*2*Math.asin(Math.sqrt(Math.min(1,h)));
    }
    /** Numerical inverse of our GCJ-02 approximation, for offline POI preparation only.
     * A small numerical residual does not guarantee source data or surveying accuracy. */
    public static Point wgs84FromGcj02(Point source) {
        Point estimate=source;
        for(int i=0;i<30;i++){
            Point projected=gcj02(estimate);
            double dx=projected.longitude-source.longitude,dy=projected.latitude-source.latitude;
            if(Math.max(Math.abs(dx),Math.abs(dy))<1e-10)return estimate;
            estimate=new Point(estimate.longitude-dx,estimate.latitude-dy);
        }
        throw new IllegalArgumentException("GCJ-02 inverse did not converge; check source coordinates");
    }
    public static Point gcj02(Point p) {
        double lon=p.longitude,lat=p.latitude;
        if(lon<72.004||lon>137.8347||lat<.8293||lat>55.8271)return p;
        double x=lon-105,y=lat-35,pi=Math.PI;
        double dlat=-100+2*x+3*y+.2*y*y+.1*x*y+.2*Math.sqrt(Math.abs(x));
        dlat+=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
        dlat+=(20*Math.sin(y*pi)+40*Math.sin(y*pi/3))*2/3;
        dlat+=(160*Math.sin(y*pi/12)+320*Math.sin(y*pi/30))*2/3;
        double dlon=300+x+2*y+.1*x*x+.1*x*y+.1*Math.sqrt(Math.abs(x));
        dlon+=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
        dlon+=(20*Math.sin(x*pi)+40*Math.sin(x*pi/3))*2/3;
        dlon+=(150*Math.sin(x*pi/12)+300*Math.sin(x*pi/30))*2/3;
        double rad=Math.toRadians(lat),magic=1-.00669342162296594323*Math.pow(Math.sin(rad),2),sqrt=Math.sqrt(magic),a=6378245;
        return new Point(lon+dlon*180/((a/sqrt)*Math.cos(rad)*pi),lat+dlat*180/((a*(1-.00669342162296594323)/(magic*sqrt))*pi));
    }
}
