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

test('observer lineups and final clock persist with the same match, retaining absent fields', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-lineups-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'matches.json');
  const log = new MatchLog(file);
  const server = createServer(new HudModel(), { matchLog: log });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (route, data) => {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(data) });
    assert.equal(response.status, 200);
  };
  const heroes = { team2: ['axe', 'lina', 'pudge', 'viper', 'sven'], team3: ['luna', 'abaddon', 'bane', 'chen', 'dazzle'] };
  const players = Object.fromEntries(Object.entries(heroes).map(([team, names]) => [
    team, Object.fromEntries(names.map((_, index) => ['player' + index, {}]))
  ]));
  const hero = Object.fromEntries(Object.entries(heroes).map(([team, names]) => [
    team, Object.fromEntries(names.map((name, index) => ['player' + index, { name: 'npc_dota_hero_' + name }]))
  ]));
  const map = { matchid: '9111849440', game_state: 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', clock_time: 72 };
  players.team2.player0 = { name: '测试选手', steamid: '76561198001234567', kills: 1, deaths: 0, assists: 2 };
  await post('/gsi', { map, player: players, hero });
  assert.equal(log.games[0].winner, null);
  assert.equal(log.games[0].durationSeconds, undefined);
  await post('/gsi', {
    map: { ...map, game_state: 'DOTA_GAMERULES_STATE_POST_GAME', clock_time: 2629, win_team: 'dire' },
    player: { team2: { player0: { kills: 9, deaths: 3, assists: 12 } } },
    league: { radiant: { name: '测试天辉' }, dire: { name: '测试夜魇' } }
  });
  const result = new MatchLog(file).games[0];
  assert.equal(result.matchId, '9111849440');
  assert.equal(result.winner, 'dire');
  assert.equal(result.durationSeconds, 2629);
  assert.equal(result.radiant.name, '测试天辉');
  assert.deepEqual(result.radiant.heroes.map(pick => pick.hero), heroes.team2);
  assert.deepEqual(result.radiant.heroes[0], {
    slot: 0, hero: 'axe', name: '测试选手', steamId: '76561198001234567', kills: 9, deaths: 3, assists: 12
  });
  assert.deepEqual(result.dire.heroes.map(pick => pick.hero), heroes.team3);
  await post('/api/matches', {
    matchId: result.matchId, radiant: result.radiant.name, dire: result.dire.name,
    winner: 'dire', startedAt: '2026-11-30T20:41+08:00', durationSeconds: 2630
  });
  await post('/gsi', { map, player: players, hero });
  const corrected = new MatchLog(file).games[0];
  assert.equal(corrected.startedAt, '2026-11-30T12:41:00.000Z');
  assert.equal(corrected.durationSeconds, 2630);
  assert.deepEqual(corrected.dire.heroes, result.dire.heroes);
});

test('records official team kills and preserves complete counts when the final packet omits them', () => {
  const log = new MatchLog();
  const live = 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS';
  const over = 'DOTA_GAMERULES_STATE_POST_GAME';
  const players = Array.from({ length: 5 }, () => ({ team: 'Dire', kills: 3 }));
  log.observe({ map: { matchid: '155', clock_time: 1200, radiant_score: 20 } },
    { ...state(), gameState: live, players });
  log.observe({ map: { matchid: '155', clock_time: 600, radiant_score: 5 } },
    { ...state(), gameState: live });
  log.observe({ map: { matchid: '155', clock_time: 1201, win_team: 'radiant', radiant_score: 21 } },
    { ...state(), gameState: over });
  const [game] = log.snapshot().games;
  assert.equal(game.radiant.kills, 21);
  assert.equal(game.dire.kills, 15);
  log.upsert({ matchId: '155', radiant: game.radiant.name, dire: game.dire.name, winner: 'dire' });
  assert.equal(log.snapshot().games[0].radiant.kills, 21);
});

test('revisiting a recorded game does not split consecutive opponents or group unknown teams', () => {
  const log = new MatchLog();
  log.observe(payload('11', 'radiant'), state('甲', '乙', true));
  log.observe(payload('12', 'radiant'), state('乙', '甲', true));
  log.observe(payload('11', 'radiant'), state('甲', '乙', true));
  log.observe(payload('13', 'dire'), state('乙', '甲', true));
  assert.deepEqual(log.snapshot().groups[0].score, [2, 1]);
  const player = { hero: 'axe', slotIndex: 0, team: 'Radiant' };
  for (const id of ['14', '15']) {
    log.observe(payload(id), { ...state('天辉', '夜魇'), players: [player] });
  }
  assert.deepEqual(log.snapshot().groups.map(group => group.games.length), [1, 1, 3]);
});

test('replay seeks move the current observation out of match groups while preserving the live archive', () => {
  const log = new MatchLog();
  const observe = (id, clock, ended = false) => log.observe(
    { map: { matchid: id, clock_time: clock, game_time: clock + 100, win_team: ended ? 'radiant' : null } },
    state('天辉队', '夜魇队', ended)
  );
  observe('20', 900, true);
  observe('21', 500);
  observe('21', 300);
  observe('21', 600);
  observe('22', 900, true);
  let view = log.snapshot();
  assert.deepEqual(view.games.map(game => game.matchId), ['22', '20']);
  assert.equal(view.groups.length, 1);
  assert.equal(view.replays[0].matchId, '21');

  observe('20', 120);
  view = log.snapshot();
  assert.equal(view.games.find(game => game.matchId === '20').durationSeconds, 900);
  assert.equal(view.replays[0].matchId, '20');
  const replay = view.replays.find(game => game.matchId === '21');
  log.delete(replay.id);
  assert.equal(log.snapshot().groups.length, 1);
  observe('21', 200);
  assert.ok(!log.snapshot().games.some(game => game.matchId === '21'));
  assert.ok(!log.snapshot().replays.some(game => game.matchId === '21'));
});

test('source corrections target a specific record and keep a same-ID replay separate', () => {
  const log = new MatchLog();
  const fields = { matchId: '66', radiant: '甲队', dire: '乙队', winner: null };
  log.upsert(fields);
  const match = log.snapshot().games[0];
  log.upsert({ ...fields, id: match.id, source: 'replay' });
  assert.equal(log.snapshot().games.length, 0);
  assert.equal(log.snapshot().replays[0].id, match.id);
  log.upsert({ ...fields, source: 'live', winner: 'dire' });
  assert.equal(log.snapshot().games[0].winner, 'dire');
  assert.equal(log.snapshot().replays[0].winner, null);
  assert.throws(() => log.upsert({ ...fields, id: match.id, source: 'live' }), /同编号/);
});
