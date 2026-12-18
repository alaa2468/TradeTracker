// Mac and Windows development launcher. Keep secrets out of Metro's environment.
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const net = require('node:net');
const root = path.resolve(__dirname, '..');
process.chdir(root);
process.umask(0o077);
const dir = path.join(root,'.tradetrack');
fs.mkdirSync(dir,{recursive:true});
const local = name => path.join(dir,name);
const read = file => fs.existsSync(file) ? parseEnv(fs.readFileSync(file,'utf8')) : {};
const run = (cmd,args,env=process.env) => execFileSync(cmd,args,{env,stdio:'inherit'});
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const mac = process.platform==='darwin';
const docker = (args,env) => run('docker',['compose','-f','compose.yaml',...args],env);
const stateFile = local('running.json');
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile,'utf8')) : {};
function remember(){fs.writeFileSync(stateFile,JSON.stringify(state));}
function start(name,command,args,env) {
  const log = fs.openSync(local(name+'.log'),'a');
  const child = spawn(command,args,{env,stdio:['ignore',log,log],detached:true,windowsHide:true});
  fs.closeSync(log);
  if(!child.pid) throw Error('Could not launch '+name);
  child.unref();
  state[name]=child.pid;
  remember();
}
async function ready(url,name) {
  console.log('Waiting for '+name+'…');
  for(let i=0;i<420;i++){
    if(i>0 && i%30===0) console.log('Still waiting for '+name+'. First launch can take several minutes.');
    try { process.kill(state[name],0); } catch { break; }
    try { const r=await fetch(url,{signal:AbortSignal.timeout(name==='expo'?90000:10000)}); if(r.ok){await r.text();return;} } catch {}
    await sleep(1000);
  }
  throw Error('Check '+local(name+'.log'));
}
async function available(port) {
  await new Promise((resolve,reject)=>{
    const server=net.createServer();
    server.once('error',()=>reject(Error('Port '+port+' is in use. Stop that service first.')));
    server.listen(port,'127.0.0.1',()=>server.close(resolve));
  });
}
function stop() {
  for(const name of ['expo','api']){
    const pid=state[name];
    if(!pid)continue;
    try {
      if(process.platform==='win32'){
        const line=execFileSync('powershell',['-NoProfile','-Command','(Get-CimInstance Win32_Process -Filter "ProcessId='+Number(pid)+'").CommandLine'],{encoding:'utf8'});
        if(line.includes(root))run('taskkill',['/PID',String(pid),'/T','/F']);
      }else{
        const line=execFileSync('ps',['-p',String(pid),'-o','command='],{encoding:'utf8'});
        if(line.includes(root) && (name==='expo'?line.includes('expo/bin/cli'):/TradeTrack|Integration/.test(line)))process.kill(-pid,'SIGTERM');
      }
    } catch { console.log(name+' already stopped or unavailable.'); }
    delete state[name];
  }
  if(state.sql){docker(['stop','sql'],{...process.env,...read(local('secrets.env'))});delete state.sql;}
  remember();
  console.log('Stopped managed services. Saved data retained.');
}
async function main(){
  const mode=process.argv[2];
  if(mode==='stop')return stop();
  if(!['start','rehearse'].includes(mode))throw Error('Use start, rehearse or stop.');
  if(state.api||state.expo)throw Error('Run STOP-TRADETRACK.command before starting again.');
  const rehearsal=mode==='rehearse';
  await available(3101);await available(8181);
  if(!fs.existsSync('node_modules/expo/bin/cli')) {
    if(process.platform==='win32')run('cmd.exe',['/c','npm','ci']);else run('npm',['ci']);
  }
  const settings={...read('backend/.env'),...read(local('api.env'))};
  const env={...process.env,ASPNETCORE_URLS:'http://127.0.0.1:3101',ASPNETCORE_ENVIRONMENT:'Development',Logging__LogLevel__Default:'Warning'};
  for(const key of ['AI_FREE_TIER_CONFIRMED','GROQ_API_KEY','GOLD_API_KEY','ConnectionStrings__Journal','JWT_KEY'])
    if(settings[key])env[key]=settings[key];
  if(rehearsal){
    console.log('REHEARSAL ONLY — SQLite test storage. SQL Server is not running through this launcher.');
    env.TT_TEST_FILE=local('rehearsal.db');
  } else {
    const secrets=local('secrets.env');
    if(!fs.existsSync(secrets))fs.writeFileSync(secrets,'MSSQL_SA_PASSWORD=Aa9!'+randomBytes(26).toString('hex')+'\nJWT_KEY='+randomBytes(48).toString('hex')+'\n',{flag:'wx',mode:0o600});
    const keys=read(secrets);
    env.JWT_KEY ||= keys.JWT_KEY;
    if(!env.ConnectionStrings__Journal){
      if(mac){
        const major=Number(execFileSync('sw_vers',['-productVersion'],{encoding:'utf8'}).split('.')[0]);
        if(major<14 && fs.existsSync('/Applications/Docker.app') && Number(execFileSync('defaults',['read','/Applications/Docker.app/Contents/Info','LSMinimumSystemVersion'],{encoding:'utf8'}).split('.')[0])>major)throw Error('This Docker Desktop needs macOS 14 or newer. Configure an existing SQL Server in .tradetrack/api.env or run REHEARSE-TRADETRACK.command for the test database.');
        run('open',['-a','Docker']);
      }
      for(let i=0;i<90;i++){
        try{execFileSync('docker',['info'],{stdio:'ignore'});break;}catch{if(i===89)throw Error('Docker is unavailable.');await sleep(1000);}
      }
      state.sql=true;remember();
      docker(['up','-d','--wait','sql'],{...process.env,MSSQL_SA_PASSWORD:keys.MSSQL_SA_PASSWORD});
      env.ConnectionStrings__Journal='Server=127.0.0.1,14333;Database=TradeTrack;User ID=sa;Password='+keys.MSSQL_SA_PASSWORD+';Encrypt=True;TrustServerCertificate=True';
    }
  }
  const project=rehearsal?'api.tests':'api', file=rehearsal?'Integration':'TradeTrack';
  const binary=local((rehearsal?'rehearsal/':'server/')+file);
  if(mac && process.arch==='x64' && fs.existsSync(binary))start('api',binary,[],env);
  else {
    run('dotnet',['build',project,'-c','Release']);
    start('api','dotnet',[path.resolve(project,'bin/Release/net10.0',file+'.dll')],env);
  }
  await ready('http://127.0.0.1:3101/health','api');
  const webEnv={...process.env,EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',EXPO_PUBLIC_API_URL:'http://127.0.0.1:3101',CI:'1'};
  for(const key of ['GROQ_API_KEY','GOLD_API_KEY','JWT_KEY','MSSQL_SA_PASSWORD','ConnectionStrings__Journal'])delete webEnv[key];
  start('expo',process.execPath,[path.resolve('node_modules/expo/bin/cli'),'start','--localhost','--port','8181'],webEnv);
  const url='http://localhost:8181';
  await ready(url,'expo');
  console.log(url,'   http://127.0.0.1:3101/swagger');
  if(mac && !process.env.TT_NO_BROWSER)run('open',['-a','Google Chrome',url]);
  if(process.platform==='win32')run('cmd.exe',['/c','start','',url]);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
