/** Explicit read-only preview on a synthetic graph. No business API or geolocation calls. */
export async function riderDemo(win=window){
  let route=null;
  try{const response=await win.fetch('./generated/route_demo.json');if(response.ok){const artifact=await response.json();if(artifact.computed===true&&artifact.synthetic_network===true&&artifact.after?.coordinate_system==='WGS84')route=artifact.after;}}catch{}
  const tasks=[{id:'DEMO001',pickup_name:'示例·东门快递站',delivery_name:'示例·一号宿舍',pickup_longitude:120.004,pickup_latitude:30.002,delivery_longitude:120.001,delivery_latitude:30.004,status:'accepted',pickup_code:'示例 3-2-16',amount:2.5,note:'虚构示例任务，用于手机布局预览'}, {id:'DEMO002',pickup_name:'示例·东门快递站',delivery_name:'示例·二号宿舍',pickup_longitude:120.004,pickup_latitude:30.002,delivery_longitude:120.003,delivery_latitude:30.004,status:'accepted',pickup_code:'示例 1-5-08',amount:2,note:''}];
  return {user:{id:'DEMO-RIDER',display_name:'示例同学',campus_student_verified:true,student_id_masked:'0000******0001'},snapshot:{profile:{online:true,longitude:null,latitude:null,location_at:null,location_sequence:-1,route_version:0},tasks,route,carried_count:0,capacity:5,location_stale:true,example:true},graph:{type:'FeatureCollection',example:true,features:route?[{type:'Feature',geometry:{type:'LineString',coordinates:route.coordinates}}]:[]}};
}
