/** Real MySQL/Redis integration checks, isolated temporary containers only. */
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const suffix=randomBytes(5).toString('hex');const mysql='qinghe-mysql-test-'+suffix,redis='qinghe-redis-test-'+suffix;
const password=randomBytes(24).toString('hex');
const env={...process.env,MYSQL_ROOT_PASSWORD:password,MYSQL_PASSWORD:password,MYSQL_PWD:password};
function run(args,{allow=false,...options}={}){const r=spawnSync(args[0],args.slice(1),{encoding:'utf8',env,...options});if(r.status!==0&&!allow)throw Error((r.stderr||r.error?.message||'Command failed').replaceAll(password,'[redacted]'));return r;}
try{
  run(['docker','run','-d','--name',mysql,'--env','MYSQL_ROOT_PASSWORD','--env','MYSQL_PASSWORD','--env','MYSQL_USER=qinghe','--env','MYSQL_DATABASE=qinghe','-p','127.0.0.1::3306','mysql:8.4','--innodb-buffer-pool-size=128M','--performance-schema=OFF','--max-connections=30']);
  run(['docker','run','-d','--name',redis,'-p','127.0.0.1::6379','redis:7-alpine','redis-server','--save','','--appendonly','no']);
  let ready=false;
  for(let i=0;i<90;i++){const r=run(['docker','exec','--env','MYSQL_PWD',mysql,'mysql','--protocol=TCP','-h127.0.0.1','-uroot','--batch','--skip-column-names','-e','SELECT 1'],{allow:true});if(r.status===0){ready=true;break;}await new Promise(r=>setTimeout(r,1000));}
  if(!ready)throw Error('Isolated MySQL readiness timeout');
  const mysqlPort=run(['docker','port',mysql,'3306']).stdout.trim().split(':').at(-1),redisPort=run(['docker','port',redis,'6379']).stdout.trim().split(':').at(-1);
  console.log('Isolated MySQL 8.4 and Redis ready; running Java tests.');
  const mvn=process.env.MVN_BIN||'mvn';
  const result=run([mvn,'-q','-f','backend/pom.xml',...(process.env.JAVA_TEST_PATTERN?['-Dtest='+process.env.JAVA_TEST_PATTERN]:[]),'test'],{allow:true,stdio:'inherit',env:{...env,MYSQL_TEST_URL:`jdbc:mysql://127.0.0.1:${mysqlPort}/qinghe?allowPublicKeyRetrieval=true&useSSL=false&serverTimezone=UTC`,MYSQL_TEST_USER:'qinghe',MYSQL_TEST_PASSWORD:password,CACHE_TEST_BACKEND:'redis',REDIS_TEST_URL:`redis://127.0.0.1:${redisPort}/0`}});
  if(result.status!==0)throw Error('Java tests failed');
}finally{for(const name of [mysql,redis])run(['docker','rm','-f','-v',name],{allow:true});}
