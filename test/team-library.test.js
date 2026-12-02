'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {TeamLibrary}=require('../src/team-library');
const {HudModel}=require('../src/model');
const {createServer}=require('../src/server');
const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH1sAAAAASUVORK5CYII=';
test('team library persists and its portable package contains all logos but no local assignments',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hud-library-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let library=new TeamLibrary(path.join(dir,'teams.json'));
  const team=library.upsert({name:'Dark Horse Prince',displayName:'DHP',logo});
  library.assign('radiant',team.id,null);
  library=new TeamLibrary(path.join(dir,'teams.json'));
  assert.equal(library.selected('radiant',null).name,'Dark Horse Prince');
  const exported=JSON.parse(JSON.stringify(library.export()));
  assert.equal(exported.teams[0].logo,logo);assert.equal(exported.assignments,undefined);
  const other=new TeamLibrary();other.import(exported);
  assert.equal(other.entries[0].id,team.id);assert.equal(other.entries[0].logo,logo);
  assert.equal(other.selected('radiant',null),null);
});
test('imports merge by stable IDs, update renamed teams and reject invalid packages atomically',()=>{
  const source=new TeamLibrary(),receiver=new TeamLibrary();
  const team=source.upsert({name:'白马',displayName:'白马',logo});
  receiver.import(source.export());receiver.upsert({name:'本地额外队',displayName:'额外'});
  source.upsert({...team,name:'白马俱乐部',displayName:'白马队',logo:null});
  receiver.import(source.export());receiver.import(source.export());
  assert.equal(receiver.entries.length,2);assert.equal(receiver.get(team.id).displayName,'白马队');assert.equal(receiver.get(team.id).logo,null);
  const before=JSON.stringify(receiver.export());
  assert.throws(()=>receiver.import({format:'wrong',version:1,teams:[]}),/有效/);
  assert.throws(()=>receiver.import({...source.export(),teams:[{...team,id:undefined}]}),/编号/);
  assert.throws(()=>receiver.import({...source.export(),teams:[{...team,logo:'data:image/svg+xml;base64,PHN2Zz4='}]}),/PNG/);
  assert.throws(()=>receiver.import({...source.export(),teams:[team,team]}),/重复/);
  assert.equal(JSON.stringify(receiver.export()),before);
});
test('selected library teams bind to the current match and cannot be deleted while in use',()=>{
  const library=new TeamLibrary();const team=library.upsert({name:'炯锋',displayName:'炯锋'});
  library.assign('radiant',team.id,null);library.bindMatch('100');
  assert.equal(library.selected('radiant','100').id,team.id);
  assert.throws(()=>library.delete(team.id),/正在使用/);
  library.bindMatch('101');assert.equal(library.selected('radiant','101'),null);
  library.delete(team.id);assert.equal(library.entries.length,0);
});
test('HTTP exports/imports a self-contained library, previews it in isolation and applies it to HUD',async t=>{
  const library=new TeamLibrary();const model=new HudModel();const server=createServer(model,{teamLibrary:library});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}`;
  const post=async(url,body)=>{const response=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200);return response.json();};
  const saved=await post('/api/team-library',{name:'今天你黏住了吗？',displayName:'黏住队',logo});
  const id=saved.team.id;
  const sample=await(await fetch(base+'/api/state?library='+id+'&preview=1&side=dire')).json();
  assert.equal(sample.winProbability.officialRaw,62.5);assert.equal(sample.pause.active,true);assert.equal(sample.pause.assignedSide,'dire');assert.equal(sample.pause.remainingMs.dire,681000);
  await post('/gsi',{map:{matchid:'123',game_state:'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS',clock_time:900,radiant_win_chance:64},league:{radiant:{name:'原天辉'},dire:{name:'原夜魇'}}});
  const preview=await (await fetch(base+'/api/state?library='+id)).json();
  assert.equal(preview.teams.radiant.displayName,'黏住队');assert.equal(preview.teams.dire.displayName,'黏住队');assert.equal(preview.winProbability.officialRaw,null);assert.equal(preview.pause.active,false);
  const live = await (await fetch(base+'/api/state?library='+id+'&preview=1&side=dire')).json();
  assert.equal(live.winProbability.officialRaw,64);assert.equal(live.pause.active,false);
  let state=await (await fetch(base+'/api/state')).json();assert.equal(state.teams.radiant.name,'原天辉');assert.equal(state.winProbability.officialRaw,64);
  await post('/api/team-library/assign/radiant',{id});
  state=await (await fetch(base+'/api/state')).json();assert.equal(state.teams.radiant.displayName,'黏住队');assert.equal(state.teams.radiant.libraryId,id);assert.equal(state.winProbability.officialRaw,64);
  const image=await fetch(base+state.teams.radiant.logoUrl);assert.equal(image.headers.get('content-type'),'image/png');assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'),logo.split(',')[1]);
  const exported=await fetch(base+'/api/team-library/export');assert.match(exported.headers.get('content-disposition'),/attachment/);
  const pkg=await exported.json();assert.equal(pkg.assignments,undefined);assert.equal(pkg.teams.length,1);assert.equal(pkg.teams[0].logo,logo);
  await post('/api/team-library/import',pkg);assert.equal(library.entries.length,1);
  await post('/api/teams/radiant',{name:'手动队'});state=await (await fetch(base+'/api/state')).json();assert.equal(state.teams.radiant.libraryId,null);assert.equal(state.teams.radiant.name,'手动队');
  await post('/api/team-library/assign/dire',{id});
  await post('/gsi',{map:{matchid:'124',game_state:'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS',clock_time:10},league:{radiant:{name:'新天辉'},dire:{name:'新夜魇'}}});
  state=await (await fetch(base+'/api/state')).json();assert.equal(state.teams.dire.libraryId,null);assert.equal(state.teams.dire.name,'新夜魇');
  const html=await(await fetch(base+'/team-library')).text();assert.match(html,/比赛记录/);assert.doesNotMatch(html,/赛事资料/);
  const plain=await post('/api/team-library',{name:'无队标战队',displayName:'无队标',logo:null});
  assert.equal(library.get(plain.team.id).logo,null);
  const other=new TeamLibrary();other.import(library.export());assert.equal(other.get(plain.team.id).logo,null);
});

test('saved logos attach to the detected team across matches and cannot be uploaded to a changed team', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-detected-logos-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const server = createServer(new HudModel(), { logoDir: directory });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const state = async () => (await (await fetch(base + '/api/state')).json()).teams;
  const feed = (matchid, radiant, dire) => fetch(base + '/gsi', {
    method: 'POST', body: JSON.stringify({ map: { matchid }, league: { radiant, dire } })
  });
  const image = Buffer.from(logo.split(',')[1], 'base64');
  const upload = key => fetch(base + '/api/detected-logos/radiant', {
    method: 'POST', headers: { 'X-HUD-Team-Key': key, 'Content-Type': 'image/png' }, body: image
  });
  const club = { name: '自动识别队伍', team_id: 123 };
  await feed('100', club, { name: '对手' });
  const key = (await state()).radiant.detectedLogoKey;
  assert.ok(key);
  assert.equal((await upload(key)).status, 200);
  const saved = (await state()).radiant.logoUrl;
  assert.match(saved, /^\/detected-logos\//);
  assert.deepEqual(Buffer.from(await (await fetch(base + saved)).arrayBuffer()), image);
  await feed('101', { name: '其他队伍', team_id: 456 }, { ...club, name: '战队新名' });
  const switched = await state();
  assert.equal(switched.radiant.logoUrl, null);
  assert.equal(switched.dire.logoUrl, saved);
  assert.equal(switched.dire.selectionSource, '自动读取');
  assert.equal((await upload(key)).status, 400);
});
