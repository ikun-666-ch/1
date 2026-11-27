const PI=Math.PI;
const AXIS=6378245;
const ECCENTRICITY=.00669342162296594323;

// Same projection used by the backend for displaying campus data on GCJ-02 maps.
function toGcj02([longitude,latitude]) {
  if(longitude<72.004||longitude>137.8347||latitude<.8293||latitude>55.8271)return [longitude,latitude];
  const x=longitude-105,y=latitude-35,sin=Math.sin;
  const wave=(20*sin(6*x*PI)+20*sin(2*x*PI))*2/3;
  let lat=-100+2*x+3*y+.2*y*y+.1*x*y+.2*Math.sqrt(Math.abs(x));
  lat+=wave+(20*sin(y*PI)+40*sin(y*PI/3))*2/3+(160*sin(y*PI/12)+320*sin(y*PI/30))*2/3;
  let lon=300+x+2*y+.1*x*x+.1*x*y+.1*Math.sqrt(Math.abs(x));
  lon+=wave+(20*sin(x*PI)+40*sin(x*PI/3))*2/3+(150*sin(x*PI/12)+300*sin(x*PI/30))*2/3;
  const radians=latitude*PI/180;
  const magic=1-ECCENTRICITY*sin(radians)**2,root=Math.sqrt(magic);
  return [longitude+lon*180/((AXIS/root)*Math.cos(radians)*PI),
    latitude+lat*180/((AXIS*(1-ECCENTRICITY)/(magic*root))*PI)];
}

module.exports = { toGcj02 };
