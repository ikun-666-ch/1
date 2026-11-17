/** Real MySQL/Redis integration checks, isolated temporary containers only. */
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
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
    const child=spawn(process.env.JAVA_BIN||'java',['-Xms128m','-Xmx384m','-XX:MaxMetaspaceSize=192m','-XX:ActiveProcessorCount=2','-jar','backend/target/campus-parcel-0.4.0.jar'],{env:{...env,PORT:'0',MYSQL_URL:`jdbc:mysql://127.0.0.1:${mysqlPort}/qinghe?allowPublicKeyRetrieval=true&useSSL=false&serverTimezone=UTC`,MYSQL_USER:'qinghe',MYSQL_PASSWORD:password,CACHE_BACKEND:'redis',REDIS_URL:`redis://127.0.0.1:${redisPort}/0`,MOCK_LOGIN_ENABLED:'false',ADMIN_BOOTSTRAP_CODE:''},stdio:['ignore','pipe','pipe']});
    let output='';child.stdout.on('data',b=>{output+=b;});child.stderr.on('data',b=>{output+=b;});
    try{
      let port;
      for(let i=0;i<60;i++){port=output.match(/Tomcat started on port (\d+)/)?.[1];if(port)break;if(child.exitCode!==null)throw Error('Packaged Java process exited: '+output.slice(-3000).replaceAll(password,'[redacted]'));await new Promise(r=>setTimeout(r,1000));}
      if(!port)throw Error('Packaged Java readiness timeout');
      const base='http://127.0.0.1:'+port;
      const health=await (await fetch(base+'/health')).json();if(health.database!=='MySQL 8.4'||health.language!=='Java 21')throw Error('Wrong runtime stack');
      if(!(await (await fetch(base+'/')).text()).includes('青禾速递'))throw Error('Packaged frontend unavailable');
      const spec=await (await fetch(base+'/v3/api-docs')).json();if(!spec.components.securitySchemes.bearerAuth)throw Error('OpenAPI bearer scheme absent');
      if((await fetch(base+'/api/me')).status!==401)throw Error('Private API accepted anonymous request');
      if((await fetch(base+'/api/auth/mock-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:'not-a-real-code'})})).status!==503)throw Error('Mock login unexpectedly enabled');
      console.log('Packaged JAR verified: MySQL health, frontend, OpenAPI, permissions and disabled mock login.');
    }finally{child.kill();await new Promise(r=>{const timer=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.once('close',()=>{clearTimeout(timer);r();});});}
  }
}finally{for(const name of [mysql,redis])run(['docker','rm','-f','-v',name],{allow:true});}
