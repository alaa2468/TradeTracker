// Run with the presentation servers stopped. This uses a new, private test file.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(),'tt-restart-')),'test.db');
const base = 'http://127.0.0.1:3101';
const account = {email: randomUUID()+'@example.test', password:randomUUID()};
const binary = '.tradetrack/rehearsal/Integration';
let server;
async function start(){
  const local = process.platform==='darwin' && fs.existsSync(binary);
  server = spawn(local?binary:'dotnet',local?[]:['run','--project','api.tests','--no-launch-profile'], {
    env:{...process.env,TT_TEST_FILE:file,Logging__LogLevel__Default:'Warning',
      AI_FREE_TIER_CONFIRMED:'true',GROQ_API_KEY:'unused-for-quota-test'},stdio:'inherit'
  });
  for(let i=0;i<420;i++){
    if(server.exitCode!==null) throw Error('Test server exited');
    try{if((await fetch(base+'/health')).ok && fs.existsSync(file))return;}catch{}
    await wait(1000);
  }
  throw Error('Health check timed out');
}
async function stop(){
  if(!server || server.exitCode!==null || server.signalCode!==null)return;
  const exit=once(server,'exit');
  server.kill('SIGTERM');
  await exit;
}
async function request(path,token,body,status=200){
  const res=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  assert.equal(res.status,status,path+' '+res.status);
  if(status===200)return res.json();
}
async function run(){
  await start();
  const a=(await request('/auth/register',null,account)).token;
  await request('/v1/sessions',a,{mood:'Nervous',stress:4,notes:''},204);
  await request('/v1/trades',a,{instrument:'EUR/USD',direction:'BUY',entryPrice:1.08,exitPrice:1.09,positionSize:1,pnl:100,strategy:'Breakout',tradeDate:new Date().toISOString().slice(0,10)},204);
  await stop();
  const db=new DatabaseSync(file);
  assert.notEqual(db.prepare('SELECT PasswordHash FROM Users').get().PasswordHash,account.password);
  db.prepare('INSERT INTO AiUsage (UserId,Day,Calls) SELECT Id,?,10 FROM Users').run(new Date().toISOString().slice(0,10));
  db.close();
  await start();
  await request('/v1/journal',a,undefined,401);
  const b=(await request('/auth/login',null,account)).token;
  const data=await request('/v1/journal',b);
  assert.equal(data.trades.find(t=>!t.isDemo).instrument,'EUR/USD');
  assert.equal(data.sessions[0].status,'active');
  assert.equal(data.checkIns[0].stress,4);
  await request('/v1/analysis',b,{source:'frankfurter',pair:'EUR/USD'},429);
  console.log('PASS hash storage, API restart, invalid old test key, saved trade, active session, check-in and daily limit');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(stop);
