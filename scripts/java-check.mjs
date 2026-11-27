/** Real MySQL/Redis integration checks, isolated temporary containers only. */
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
const suffix=randomBytes(5).toString('hex');const mysql='qinghe-mysql-test-'+suffix,redis='qinghe-redis-test-'+suffix;
const password=randomBytes(24).toString('hex');
const env={...process.env,MYSQL_ROOT_PASSWORD:password,MYSQL_PASSWORD:password,MYSQL_PWD:password};
function run(args,{allow=false,...options}={}){const r=spawnSync(args[0],args.slice(1),{encoding:'utf8',env,...options});if(r.status!==0&&!allow)throw Error((r.stderr||r.error?.message||'Command failed').replaceAll(password,'[redacted]'));return r;}
try{
  run(['docker','run','-d','--name',mysql,'--env','MYSQL_ROOT_PASSWORD','--env','MYSQL_PASSWORD','--env','MYSQL_USER=qinghe','--env','MYSQL_DATABASE=qinghe','--tmpfs','/var/lib/mysql:rw,size=512m','-p','127.0.0.1::3306','mysql:8.4','--innodb-buffer-pool-size=128M','--performance-schema=OFF','--max-connections=30','--skip-log-bin','--innodb-redo-log-capacity=64M']);
  run(['docker','run','-d','--name',redis,'-p','127.0.0.1::6379','redis:7-alpine','redis-server','--save','','--appendonly','no']);
  let ready=false;
  for(let i=0;i<90;i++){const r=run(['docker','exec','--env','MYSQL_PWD',mysql,'mysql','--protocol=TCP','-h127.0.0.1','-uroot','--batch','--skip-column-names','-e','SELECT 1'],{allow:true});if(r.status===0){ready=true;break;}await new Promise(r=>setTimeout(r,1000));}
  if(!ready)throw Error('Isolated MySQL readiness timeout');
  const mysqlPort=run(['docker','port',mysql,'3306']).stdout.trim().split(':').at(-1),redisPort=run(['docker','port',redis,'6379']).stdout.trim().split(':').at(-1);
  console.log('Isolated MySQL 8.4 and Redis ready; running Java tests.');
  const mvn=process.env.MVN_BIN||'mvn';
  const result=run([mvn,'-q','-f','backend/pom.xml',...(process.env.JAVA_TEST_PATTERN?['-Dtest='+process.env.JAVA_TEST_PATTERN]:[]),'test'],{allow:true,stdio:'inherit',env:{...env,MYSQL_TEST_URL:`jdbc:mysql://127.0.0.1:${mysqlPort}/qinghe?allowPublicKeyRetrieval=true&useSSL=false&serverTimezone=UTC`,MYSQL_TEST_USER:'qinghe',MYSQL_TEST_PASSWORD:password,CACHE_TEST_BACKEND:'redis',REDIS_TEST_URL:`redis://127.0.0.1:${redisPort}/0`}});
  if(result.status!==0)throw Error('Java tests failed');
  if(process.env.CHECK_PACKAGED_JAR==='1'){
    run([mvn,'-q','-f','backend/pom.xml','-DskipTests','package'],{stdio:'inherit'});
    async function launch(database,mode,mock=false,adminCode=''){
      const child=spawn(process.env.JAVA_BIN||'java',['-Xms128m','-Xmx384m','-XX:MaxMetaspaceSize=192m','-XX:ActiveProcessorCount=2','-jar','backend/target/campus-parcel-0.4.0.jar'],{env:{...env,PORT:'0',MYSQL_URL:`jdbc:mysql://127.0.0.1:${mysqlPort}/${database}?allowPublicKeyRetrieval=true&useSSL=false&serverTimezone=UTC`,MYSQL_USER:'qinghe',MYSQL_PASSWORD:password,CACHE_BACKEND:'redis',REDIS_URL:`redis://127.0.0.1:${redisPort}/0`,MOCK_LOGIN_ENABLED:String(mock),ADMIN_BOOTSTRAP_CODE:adminCode,APP_DATASET:mode,ALLOW_EXAMPLE_DATA:String(mode==='example')},stdio:['ignore','pipe','pipe']});
      let output='';child.stdout.on('data',b=>{output+=b;});child.stderr.on('data',b=>{output+=b;});
      async function stop(){if(child.exitCode!==null)return;child.kill();await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill('SIGKILL');resolve();},5000);child.once('close',()=>{clearTimeout(timer);resolve();});});}
      try{
        for(let i=0;i<60;i++){
          if(child.exitCode!==null)throw Error('Packaged Java process exited: '+output.slice(-2500).replaceAll(password,'[redacted]'));
          const port=output.match(/Tomcat started on port (\d+)/)?.[1];
          if(port){const base='http://127.0.0.1:'+port;try{const health=await fetch(base+'/health');if(health.ok)return {base,stop};}catch{}}
          await new Promise(r=>setTimeout(r,1000));
        }
        throw Error('Packaged Java readiness timeout');
      }catch(error){await stop();throw error;}
    }
    async function request(base,path,{token,body,method='GET',key,status=200}={}){
      const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});
      if(response.status!==status)throw Error(`Packaged API ${method} ${path}: expected ${status}, received ${response.status}`);
      return response.json();
    }
    for(const database of ['qinghe_runtime_check','qinghe_restart_check'])run(['docker','exec','--env','MYSQL_PWD',mysql,'mysql','-uroot','-e',`CREATE DATABASE ${database}; GRANT ALL ON ${database}.* TO 'qinghe'@'%';`]);
    let runtime=await launch('qinghe_runtime_check','real');
    try{
      const health=await request(runtime.base,'/health');if(health.database!=='MySQL 8.4'||health.language!=='Java 21'||health.data_mode!=='real'||health.graph_nodes<300)throw Error('Wrong packaged runtime or campus graph');
      if(!(await (await fetch(runtime.base+'/admin')).text()).includes('野猪代取 · 校园管理工作台'))throw Error('Packaged frontend unavailable');
      const spec=await request(runtime.base,'/v3/api-docs');if(!spec.components.securitySchemes.bearerAuth||!spec.paths['/api/orders/{id}/pickup'])throw Error('Order API schema absent');
      await request(runtime.base,'/api/me',{status:401});await request(runtime.base,'/api/auth/mock-login',{method:'POST',body:{code:'not-a-real-code'},status:503});
      console.log('Packaged JAR verified with default real map, disabled mock login, frontend and protected order APIs.');
    }finally{await runtime.stop();}
    const bootstrap='packaged-'+randomBytes(16).toString('hex');
    runtime=await launch('qinghe_restart_check','example',true,bootstrap);
    let owner,rider,orderId,routeBefore,admin;
    try{
      const call=(path,options)=>request(runtime.base,path,options);
      const login=async code=>(await call('/api/auth/mock-login',{method:'POST',body:{code}})).access_token;
      owner=await login('packaged-owner-0001');rider=await login('packaged-rider-0001');admin=await login(bootstrap);
      const application=await call('/api/courier-applications',{method:'POST',token:rider,status:201,body:{student_id:'00000000000009',full_name:'示例同学',college:'示例学院',evidence_type:'enrollment_record',evidence_reference:'packaged-test-evidence'}});
      await call('/api/admin/courier-applications/'+application.id+'/review',{method:'POST',token:admin,body:{decision:'approved',expected_version:application.version,campus_student_verified:true}});
      await call('/api/couriers/me/location',{method:'POST',token:rider,body:{longitude:120.004,latitude:30.002,sequence:1}});
      await call('/api/couriers/me/availability',{method:'POST',token:rider,body:{online:true}});
      const order=await call('/api/orders',{method:'POST',token:owner,key:'packaged-order-0001',status:201,body:{pickup_poi_id:'P1',delivery_poi_id:'D1'}});orderId=order.id;
      const paid=await call('/api/orders/'+orderId+'/mock-pay',{method:'POST',token:owner});if(paid.status!=='pending'||!paid.example)throw Error('Packaged payment queue or example labeling failed');
      await call('/api/couriers/me/offers/'+orderId+'/claim',{method:'POST',token:rider});
      routeBefore=await call('/api/couriers/me/route',{token:rider});
    }finally{await runtime.stop();}
    runtime=await launch('qinghe_restart_check','example',true,bootstrap);
    try{
      const call=(path,options)=>request(runtime.base,path,options);
      const after=await call('/api/couriers/me/route',{token:rider});
      for(const field of ['stops','coordinates','route_version','total_distance_m'])if(!isDeepStrictEqual(after[field],routeBefore[field]))throw Error('Restart changed persisted route field '+field);
      await call('/api/orders/'+orderId+'/mock-pay',{method:'POST',token:owner});
      for(const action of ['pickup','start-delivery'])await call('/api/orders/'+orderId+'/'+action,{method:'POST',token:rider});
      await call('/api/couriers/me/location',{method:'POST',token:rider,body:{longitude:120.001,latitude:30.004,sequence:2}});
      await call('/api/orders/'+orderId+'/deliver',{method:'POST',token:rider});
      const completed=await call('/api/orders/'+orderId+'/confirm',{method:'POST',token:owner});if(completed.status!=='completed')throw Error('Packaged lifecycle incomplete');
      console.log('Packaged JAR verified across process restart: persisted sessions, order, route, mock payment and complete delivery lifecycle.');
      const riderUI=run(['node','scripts/check-mobile-rider.mjs'],{allow:true,input:JSON.stringify({base:runtime.base,admin,owner,existingRider:rider})});
      if(riderUI.status!==0)throw Error('Mobile rider DOM check failed: '+riderUI.stdout+riderUI.stderr);
      console.log(riderUI.stdout.trim());
      const customerUI=run(['node','scripts/check-mobile-customer.mjs'],{allow:true,input:JSON.stringify({base:runtime.base,admin,existingRider:rider})});
      if(customerUI.status!==0)throw Error('Mobile customer DOM check failed: '+customerUI.stdout+customerUI.stderr);
      console.log(customerUI.stdout.trim());
      const ui=run(['node','scripts/check-live-admin.mjs'],{allow:true,input:JSON.stringify({base:runtime.base,admin,owner})});
      if(ui.status!==0)throw Error('Packaged administrator DOM check failed: '+ui.stdout+ui.stderr);
      console.log(ui.stdout.trim());
    }finally{await runtime.stop();}
  }
}finally{for(const name of [mysql,redis])run(['docker','rm','-f','-v',name],{allow:true});}
