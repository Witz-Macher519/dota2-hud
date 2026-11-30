'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MatchLog}=require('../src/match-log'),{HudModel}=require('../src/model'),{createServer}=require('../src/server');
const state=(a='炯锋',b='白马',ended=false)=>({gameState:'DOTA_GAMERULES_STATE_'+(ended?'POST_GAME':'GAME_IN_PROGRESS'),teams:{radiant:{name:a},dire:{name:b}}});
const payload=(id,win)=>({map:{matchid:id,win_team:win}});
test('each match records once, swaps count correctly and nonconsecutive opponents form separate groups',()=>{
 const log=new MatchLog();log.observe(payload('11'),state());log.observe(payload('11','radiant'),state('炯锋','白马',true));log.observe(payload('11','radiant'),state('炯锋','白马',true));
 log.observe(payload('12','radiant'),state('白马','炯锋',true));let s=log.snapshot();assert.equal(s.games.length,2);assert.deepEqual(s.groups[0].score,[1,1]);assert.equal(s.groups[0].copyText,'炯锋1-1白马\n11\n12');
 log.observe(payload('13','radiant'),state('炯锋','其他',true));log.observe(payload('14'),state());s=log.snapshot();assert.equal(s.groups.length,3);assert.equal(s.groups[0].pending,1);assert.match(s.groups[0].copyText,/待确认/);
 const idState=state('炯锋','白马',true);idState.teams.radiant.teamId=88;idState.teams.dire.teamId=99;const keyed=new MatchLog();keyed.observe(payload('1','radiant'),idState);idState.teams.radiant.name='炯锋改名';keyed.observe(payload('2','radiant'),idState);assert.deepEqual(keyed.snapshot().groups[0].score,[2,0]);
});
test('pending results fill later, manual corrections persist and deletion stays deleted on repeat GSI',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hud-matches-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'matches.json');let log=new MatchLog(file);
 log.observe(payload('101'),state());assert.equal(log.snapshot().games[0].winner,null);log.observe(payload('101','dire'),state('炯锋','白马',true));assert.equal(log.snapshot().games[0].winner,'dire');
 log.upsert({matchId:'101',radiant:'炯锋',dire:'白马',winner:'radiant'});log.observe(payload('101','dire'),state('炯锋','白马',true));assert.equal(log.snapshot().games[0].winner,'radiant');
 log=new MatchLog(file);assert.equal(log.snapshot().games[0].winner,'radiant');log.delete(log.snapshot().games[0].id);log.observe(payload('101','dire'),state('炯锋','白马',true));assert.equal(log.snapshot().games.length,0);
 log=new MatchLog(file);log.observe(payload('101'),state());assert.equal(log.snapshot().games.length,0);log.upsert({matchId:'101',radiant:'炯锋',dire:'白马',winner:null});log.observe(payload('101','dire'),state('炯锋','白马',true));assert.equal(log.snapshot().games[0].winner,'dire');
 log.observe(payload('0'),state());assert.equal(log.games.length,1);log.observe(payload('102'),state('天辉','夜魇'));log.observe(payload('103'),state());assert.equal(log.snapshot().groups.length,2);
});
test('legacy BO records migrate once without modifying the old file',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hud-migration-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const old=path.join(dir,'series.json'),file=path.join(dir,'matches.json');
 const content=JSON.stringify({records:[{teamA:'炯锋',teamB:'白马',format:'BO3',createdAt:'2026-01-01',games:[{matchId:'11',radiant:'A',winner:'A',observedAt:'2026-01-01T00:00:00Z'},{matchId:'12',radiant:'B',winner:'A',observedAt:'2026-01-01T00:01:00Z'}]}]});fs.writeFileSync(old,content);
 let log=new MatchLog(file,old);assert.deepEqual(log.snapshot().groups[0].score,[2,0]);assert.equal(fs.readFileSync(old,'utf8'),content);log=new MatchLog(file,old);assert.equal(log.games.length,2);
});
test('HTTP automatic logs and single-match correction work without starting a series',async t=>{
 const model=new HudModel(),log=new MatchLog(),server=createServer(model,{matchLog:log});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
 const post=async(url,data)=>{const r=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});assert.equal(r.status,200);return r.json();};
 await post('/gsi',{map:{matchid:'151',game_state:'DOTA_GAMERULES_STATE_POST_GAME',win_team:'radiant'},league:{radiant:{name:'炯锋'},dire:{name:'白马'}}});const d=await(await fetch(base+'/api/matches')).json();assert.equal(d.games.length,1);assert.deepEqual(d.groups[0].score,[1,0]);
 await post('/api/matches',{matchId:'151',radiant:'炯锋',dire:'白马',winner:'dire'});assert.deepEqual(log.snapshot().groups[0].score,[0,1]);await post('/api/matches/'+d.games[0].id+'/delete',{});assert.equal(log.games.length,0);
});
