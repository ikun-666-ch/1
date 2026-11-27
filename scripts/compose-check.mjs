/** Validate the Java/MySQL/Redis deployment using isolated temporary resources. */
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const project='qinghe-smoke-'+randomBytes(5).toString('hex');
const passwords=[randomBytes(24).toString('hex'),randomBytes(24).toString('hex'),randomBytes(24).toString('hex'),randomBytes(24).toString('hex')];
const env={...process.env,MYSQL_ROOT_PASSWORD:passwords[0],MYSQL_PASSWORD:passwords[1],REDIS_PASSWORD:passwords[2],ADMIN_BOOTSTRAP_CODE:passwords[3],MOCK_LOGIN_ENABLED:'true',HTTP_PORT:'0'};
const redact=text=>passwords.reduce((s,v)=>s.replaceAll(v,'[redacted]'),String(text));
function compose(args,allow=false){const result=spawnSync('docker',['compose','-p',project,...args],{env,encoding:'utf8',maxBuffer:4*1024*1024});if(result.status!==0&&!allow)throw Error(redact(result.stderr||result.stdout||result.error?.message));return result;}
try{
  compose(['config','--quiet']);
  compose(['up','-d','--build','--wait','--wait-timeout','120']);
  const port=compose(['port','backend','8000']).stdout.trim().split(':').at(-1),base='http://127.0.0.1:'+port;
  let ready=false;
  for(let i=0;i<60;i++){try{const r=await fetch(base+'/health');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  if(!ready)throw Error('Compose Java readiness timeout');
  const health=await (await fetch(base+'/health')).json();if(health.database!=='MySQL 8.4')throw Error('Wrong database');
  const login=await fetch(base+'/api/auth/mock-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:passwords[3]})});const identity=await login.json();if(!login.ok||identity.role!=='admin')throw Error('Compose bootstrap/login failed');
  const headers={Authorization:'Bearer '+identity.access_token};
  await fetch(base+'/api/admin/stats',{headers});const stats=await (await fetch(base+'/api/admin/stats',{headers})).json();if(!stats.cache_hit)throw Error('Compose Redis did not cache aggregate');
  if(!(await (await fetch(base+'/admin')).text()).includes('野猪代取 · 校园管理工作台'))throw Error('Packaged admin page missing');
  console.log('Compose verified: Java JRE image, MySQL migrations, Redis cache, admin API and embedded frontend.');
}finally{compose(['down','--volumes','--rmi','local'],true);spawnSync('docker',['image','rm',project+'-backend:latest'],{encoding:'utf8'});}
