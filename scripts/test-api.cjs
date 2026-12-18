const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const load = require('../tests/helpers/load-service.cjs');
const { parseAnalysisProposal } = load('services/analysisContract.ts');
const { fetchBackendExchange, fetchBackendReference } = load('services/marketBackendClient.ts');
const origin = 'http://127.0.0.1:3101';
const account = () => ({email: randomUUID()+'@example.test',password:randomUUID()});
async function call(path, token, body, expected=200, method=body?'POST':'GET') {
  const response = await fetch(origin+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body==null?undefined:JSON.stringify(body)});
  assert.equal(response.status,expected,path+' returned '+response.status);
  if (response.ok && expected!==204) return response.json();
}
async function run(){
  const user=account(), other=account();
  await call('/v1/journal',null,null,401);
  const a=(await call('/auth/register',null,user)).token;
  const b=(await call('/auth/register',null,other)).token;
  await call('/auth/register',null,user,409);
  await call('/auth/login',null,{...user,password:randomUUID()},401);
  await call('/v1/journal',a.slice(0,-8)+'aaaaaaaa',null,401);
  const journal=token=>call('/v1/journal',token);
  assert.equal((await journal(a)).trades.length,30);
  const feeling={mood:'Nervous',stress:4,notes:'Check-in'};
  await call('/v1/sessions',a,{...feeling,stress:6},400);
  await call('/v1/sessions',a,feeling,204);
  await call('/v1/sessions',a,feeling,409);
  const initial=await journal(a), id=initial.sessions[0].id;
  assert.equal(initial.checkIns[0].stress,4);
  assert.equal(initial.checkIns[0].session_id,id);
  await call('/v1/sessions/'+id+'/end',b,{},404);
  await call('/v1/sessions/'+id+'/coach',a,{dismissed_key:'stress',break_until:new Date(Date.now()+300000)},204,'PUT');
  await call('/v1/preferences',a,{...initial.preferences,frequentTrades:7},204,'PUT');
  const trade={instrument:'EUR/USD',direction:'BUY',entryPrice:1.08,exitPrice:1.09,positionSize:1,pnl:100,session:'',strategy:'Breakout',emotion:'Calm',durationMinutes:1,tradeDate:new Date().toISOString().slice(0,10),notes:'Integration'};
  await call('/v1/trades',a,trade,204);
  const saved=(await journal(a)).trades.find(t=>!t.isDemo);
  assert.equal(saved.session_id,id);
  const path='/v1/trades/'+saved.id;
  await call(path,b,trade,404,'PUT');
  await call(path,b,undefined,404,'DELETE');
  await call(path,a,{...trade,pnl:42},204,'PUT');
  await call('/v1/sessions/'+id+'/end',a,{},204);
  await call('/v1/sessions/'+id+'/check-in',a,feeling,204);
  await call('/v1/trades',a,trade,400);
  const fresh=(await call('/auth/login',null,user)).token;
  await call('/v1/demo',fresh,{},204);
  const result=await journal(fresh), isolated=await journal(b);
  assert.equal(result.trades.length,31);
  assert.equal(result.trades.find(t=>!t.isDemo).pnl,42);
  assert.equal(result.sessions[0].status,'completed');
  assert.equal(result.checkIns.length,2);
  assert.equal(result.preferences.frequentTrades,7);
  assert.equal(result.states[0].dismissed_key,'stress');
  assert.deepEqual([isolated.trades.length,isolated.sessions.length,isolated.checkIns.length,isolated.states.length,isolated.preferences.frequentTrades],[30,0,0,0,5]);
  await call(path,a,undefined,204,'DELETE');
  assert.equal((await journal(a)).trades.length,30);
  await call('/v1/analysis',a,{source:'gold',pair:'XAU/USD'},400);
  console.log('PASS auth, JWT, isolation, sessions, check-ins, coach, demo, trade CRUD and re-login');
  if(!process.argv.includes('--live')) return;
  const get=(url,options)=>fetch(url,{...options,headers:{Authorization:'Bearer '+a}});
  for(const exchange of ['kraken','binance']){
    const rows=await fetchBackendExchange(origin,exchange,undefined,get);
    console.log(exchange,rows.filter(r=>r.value).length,'/ 4 live resources');
  }
  for(const pair of ['EUR/USD','XAU/USD']){
    try {const r=await fetchBackendReference(origin,pair,undefined,get); console.log(pair,'quote',!!r.quote,'history',!!r.history);}
    catch(e){ console.log(pair,e.message); }
  }
  const market={source:'frankfurter',pair:'EUR/USD'};
  const r=await call('/v1/analysis',a,market);
  parseAnalysisProposal(r.proposal,market);
  assert.equal((await call('/v1/analysis',a,market)).cached,true);
  console.log('PASS Groq contract and cache');
}
run().catch(e=>{ console.error(e.message); process.exitCode=1; });
