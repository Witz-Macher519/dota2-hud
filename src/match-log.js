'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const norm=s=>clean(s).toLowerCase();
const validId=s=>/^[1-9]\d{0,19}$/.test(String(s??''));
const unknown=s=>!clean(s)||['天辉','夜魇','radiant','dire'].includes(norm(s));
const key=team=>/^[1-9]\d*$/.test(String(team.teamId??''))?'game:'+team.teamId:team.libraryId?'library:'+team.libraryId:'name:'+norm(team.name);
const SIDES = ['radiant', 'dire'];
const trackedStates = new Set([
  'DOTA_GAMERULES_STATE_PRE_GAME',
  'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS',
  'DOTA_GAMERULES_STATE_POST_GAME'
]);
const validCount = value => Number.isSafeInteger(value) && value >= 0;
const archiveKey = (matchId, replay) => replay ? 'replay:' + matchId : matchId;

function observedLineups(players = []) {
  const sides = { radiant: [], dire: [] };
  for (const player of players) {
    const side = String(player.team).toLowerCase();
    if (!SIDES.includes(side) || !Number.isInteger(player.slotIndex) || sides[side].length >= 5) continue;
    const pick = { slot: player.slotIndex };
    if (/^[a-z][a-z0-9_ ]{0,59}$/.test(player.hero ?? '')) pick.hero = player.hero;
    if (clean(player.name)) pick.name = clean(player.name);
    if (validId(player.steamId)) pick.steamId = String(player.steamId);
    for (const stat of ['kills', 'deaths', 'assists']) {
      if (validCount(player[stat])) pick[stat] = player[stat];
    }
    if (Object.keys(pick).length > 1) sides[side].push(pick);
  }
  return sides;
}

function teamKills(map, players = [], side) {
  const score = map[side + '_score'];
  if (validCount(score)) return score;
  const team = players.filter(player => String(player.team).toLowerCase() === side);
  if (team.length !== 5 || team.some(player => !validCount(player.kills))) return null;
  return team.reduce((total, player) => total + player.kills, 0);
}

function mergeLineup(previous = [], incoming, keepSavedValues, complete) {
  const bySlot = new Map(previous.map(pick => [pick.slot, pick]));
  for (const pick of incoming) {
    const saved = bySlot.get(pick.slot);
    if ((keepSavedValues || complete) && saved?.hero && pick.hero && saved.hero !== pick.hero) continue;
    bySlot.set(pick.slot, keepSavedValues ? { ...pick, ...saved } : { ...saved, ...pick });
  }
  return [...bySlot.values()].sort((a, b) => a.slot - b.slot).slice(0, 5);
}
const same=(a,b)=>a.key.startsWith('name:')||b.key.startsWith('name:')?norm(a.name)===norm(b.name):a.key===b.key;
class MatchLog {
 constructor(file=null,legacyFile=null){
  this.file=file;this.refereeId='';this.games=[];this.deletedIds=[];this.skippedSequences=[];this.lastSeen=null;this.sequence=0;this.watch=null;
  if(file&&fs.existsSync(file)){
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));if(saved.version!==1||!Array.isArray(saved.games)||!Array.isArray(saved.deletedIds))throw Error('单场比赛记录文件格式不正确，请备份后检查');
   this.refereeId=typeof saved.refereeId==='string'?saved.refereeId:'';this.games=saved.games;this.deletedIds=saved.deletedIds;this.skippedSequences=saved.skippedSequences??[];this.lastSeen=saved.lastSeen??null;this.sequence=saved.sequence??this.games.length;
  }else if(legacyFile&&fs.existsSync(legacyFile)){
   const saved=JSON.parse(fs.readFileSync(legacyFile,'utf8'));if(!Array.isArray(saved.records))throw Error('旧比赛记录格式不正确');
   const rows=saved.records.flatMap(r=>r.games.map(g=>({r,g}))).sort((a,b)=>String(a.g.observedAt??a.r.createdAt).localeCompare(String(b.g.observedAt??b.r.createdAt)));
   for(const {r,g} of rows){if(!validId(g.matchId)||this.games.some(x=>x.matchId===g.matchId))continue;
    const radiant=g.radiant==='A'?r.teamA:r.teamB,dire=g.radiant==='A'?r.teamB:r.teamA;
    this.games.push({id:randomUUID(),matchId:String(g.matchId),radiant:{name:radiant,key:'name:'+norm(radiant)},dire:{name:dire,key:'name:'+norm(dire)},winner:g.winner?(g.winner===g.radiant?'radiant':'dire'):null,manualResult:g.resultSource==='manual',manualNames:true,observedAt:g.observedAt??r.createdAt,sequence:++this.sequence});
   }this.save();
  }
 }
 save(){if(!this.file)return;fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify({version:1,refereeId:this.refereeId,games:this.games,deletedIds:this.deletedIds,skippedSequences:this.skippedSequences,lastSeen:this.lastSeen,sequence:this.sequence},null,2));fs.renameSync(this.file+'.tmp',this.file);}
 change(fn){const previous=structuredClone({refereeId:this.refereeId,games:this.games,deletedIds:this.deletedIds,skippedSequences:this.skippedSequences,lastSeen:this.lastSeen,sequence:this.sequence});try{fn();this.save();}catch(e){Object.assign(this,previous);throw e;}}
 setRefereeId(value){if(typeof value!=='string'||value.trim().length>40||/[\x00-\x1f\x7f]/.test(value))throw Error('裁判ID最多40字，不能包含控制字符');this.change(()=>{this.refereeId=clean(value);});}
 observe(payload, state, now = Date.now()) {
  const matchId = String(payload?.map?.matchid ?? '');
  if (!validId(matchId) || !trackedStates.has(state.gameState)) {
    this.watch = null;
    return;
  }
  const ended = state.gameState === 'DOTA_GAMERULES_STATE_POST_GAME';
  const { clock_time: clock, game_time: gameTime } = payload.map;
  const previous = this.watch?.matchId === matchId ? this.watch : null;
  const liveRecord = this.games.find(game => game.matchId === matchId && game.source !== 'replay');
  const replayIndex = this.games.findIndex(game => game.matchId === matchId && game.source === 'replay');
  // A backward jump in both clocks distinguishes seeking from a single corrected clock sample.
  const rewound = previous && !previous.ended && !ended &&
    Number.isFinite(clock) && Number.isFinite(previous.clock) && previous.clock - clock >= 3 &&
    Number.isFinite(gameTime) && Number.isFinite(previous.gameTime) && previous.gameTime - gameTime >= 3;
  const resumedEarlier = Number.isFinite(clock) && Number.isFinite(previous?.clock) && previous.clock - clock >= 3;
  const knownReplay = (!ended && liveRecord?.completed && (!previous?.ended || resumedEarlier)) ||
    (!liveRecord && (replayIndex !== -1 || this.deletedIds.includes(archiveKey(matchId, true))));
  const manualSource = previous?.manualSource;
  const replay = manualSource ? manualSource === 'replay' : Boolean(previous?.replay || rewound || knownReplay);
  this.watch = {
    matchId, clock, gameTime, replay, manualSource,
    ended: ended || (!replay && liveRecord?.completed === true),
    createdId: previous?.createdId, rowId: null
  };

  const moving = replay && replayIndex === -1 && liveRecord && !liveRecord.completed &&
    previous?.createdId === liveRecord.id && !liveRecord.manualSource;
  const index = replay && !moving ? replayIndex : this.games.indexOf(liveRecord);
  const prior = this.games[index];
  this.watch.rowId = prior?.id ?? null;
  const names = state.teams ?? {};
  const known = SIDES.every(side => !unknown(names[side]?.name)) && norm(names.radiant.name) !== norm(names.dire.name);
  const lineups = observedLineups(state.players);
  if (prior?.completed && !ended) return;
  if (this.deletedIds.includes(archiveKey(matchId, replay)) || (!prior && !known && !SIDES.some(side => lineups[side].length))) {
    if (!replay && this.lastSeen !== matchId) this.change(() => {
      this.lastSeen = matchId;
      this.sequence++;
    });
    return;
  }
  const result = payload.map.win_team;
  const winner = ['radiant', 'team2', 2, '2'].includes(result) ? 'radiant'
    : ['dire', 'team3', 3, '3'].includes(result) ? 'dire' : null;
  const sequence = this.sequence + Number(!prior && this.lastSeen !== matchId);
  const game = prior ? { ...prior } : {
    id: randomUUID(), matchId, refereeId: this.refereeId || null, winner: null,
    manualResult: false, manualNames: false, observedAt: new Date(now).toISOString(),
    ...(replay ? {} : { sequence })
  };
  if (replay) game.source = 'replay';

  for (const side of SIDES) {
    const seen = names[side];
    const previous = game[side];
    // Retain the saved name when a later packet omits it or when viewing a replay.
    const display = !game.manualNames && (!game.completed || unknown(previous?.name)) && !unknown(seen?.name)
      ? { name: seen.name, key: key(seen) }
      : previous ?? { name: side === 'radiant' ? '天辉' : '夜魇', key: 'side:' + side };
    const lineupClock = game.lineupAt?.[side];
    const isLatestLineup = lineupClock == null || (Number.isFinite(clock) && clock >= lineupClock);
    const heroes = mergeLineup(previous?.heroes, lineups[side], !isLatestLineup && (!ended || game.completed), game.completed);
    game[side] = { ...display, heroes };
    if (Number.isFinite(clock) && (isLatestLineup || (ended && !game.completed)) &&
        JSON.stringify(previous?.heroes ?? []) !== JSON.stringify(heroes)) {
      game.lineupAt = { ...game.lineupAt, [side]: clock };
    }
    const kills = teamKills(payload.map, state.players, side);
    const recorded = previous?.kills;
    const latest = game.killsAt?.[side];
    const isLatest = latest == null || (Number.isFinite(clock) && clock >= latest);
    if (validCount(recorded)) game[side].kills = recorded;
    if (kills !== null && (ended || isLatest) && kills !== recorded) {
      game[side].kills = kills;
      if (Number.isFinite(clock)) game.killsAt = { ...game.killsAt, [side]: clock };
    }
  }
  if (ended) {
    game.completed = true;
    if (winner && !game.manualResult && !game.winner) game.winner = winner;
    const clock = payload.map.clock_time;
    if (game.durationSeconds == null && !game.manualDuration && Number.isFinite(clock) && clock >= 1) {
      game.durationSeconds = Math.floor(clock);
    }
  }

  if (prior && JSON.stringify(prior) === JSON.stringify(game)) return;
  const previousSequence = this.sequence, previousMatch = this.lastSeen;
  if (prior) this.games[index] = game;
  else {
    if (!replay) {
      this.sequence = sequence;
      this.lastSeen = matchId;
    }
    this.games.push(game);
  }
  try { this.save(); }
  catch (error) {
    this.sequence = previousSequence;
    this.lastSeen = previousMatch;
    if (prior) this.games[index] = prior;
    else this.games.pop();
    throw error;
  }
  this.watch.rowId = game.id;
  if (!prior) this.watch.createdId = game.id;
 }
 upsert({id,matchId,radiant,dire,winner,startedAt,durationSeconds,source}){
  matchId=String(matchId??'').trim();radiant=clean(radiant);dire=clean(dire);
  if(!validId(matchId))throw Error('请填写有效比赛编号');
  if(!radiant||!dire||radiant.length>40||dire.length>40||norm(radiant)===norm(dire))throw Error('请填写两个不同的队伍全名，最多40字');
  if(![null,'radiant','dire'].includes(winner))throw Error('请选择胜方或待确认');
  if (source !== undefined && source !== 'live' && source !== 'replay') throw Error('请选择有效的记录来源');
  if (startedAt !== undefined && startedAt !== null &&
      (typeof startedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{3})?)?(?:Z|\+08:00)$/.test(startedAt) ||
       !Number.isFinite(Date.parse(startedAt)))) throw Error('请输入有效的比赛时间');
  if (durationSeconds !== undefined && durationSeconds !== null &&
      (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 86400)) {
    throw Error('比赛时长需在 1 秒到 24 小时之间');
  }
  this.change(()=>{
   let game = id ? this.games.find(row => row.id === id)
     : this.games.find(row => row.matchId === matchId && (row.source === 'replay') === (source === 'replay'));
   if (id && !game) throw Error('找不到这场比赛');
   const replay = (source ?? game?.source) === 'replay';
   if (this.games.some(row => row !== game && row.matchId === matchId && (row.source === 'replay') === replay)) {
     throw Error('该来源已有同编号的记录');
   }
   if (!game) {
     game = { id: randomUUID(), matchId, refereeId: this.refereeId || null, observedAt: new Date().toISOString() };
     this.games.push(game);
   }
   if (!replay && !Number.isInteger(game.sequence)) {
     game.sequence = ++this.sequence;
     this.lastSeen = matchId;
   }
   game.matchId = matchId;
   if (source !== undefined) {
     game.source = source;
     game.manualSource = true;
   }
   game.radiant={...game.radiant,name:radiant,key:game.radiant&&norm(game.radiant.name)===norm(radiant)?game.radiant.key:'name:'+norm(radiant)};
   game.dire={...game.dire,name:dire,key:game.dire&&norm(game.dire.name)===norm(dire)?game.dire.key:'name:'+norm(dire)};
   if (startedAt !== undefined) game.startedAt = startedAt ? new Date(startedAt).toISOString() : null;
   if (durationSeconds !== undefined) {
     game.durationSeconds = durationSeconds;
     game.manualDuration = durationSeconds !== null;
   }
   game.winner=winner;game.manualResult=winner!==null;game.manualNames=true;
   this.deletedIds=this.deletedIds.filter(key=>key!==archiveKey(matchId,replay));
  });
  if (this.watch?.matchId === matchId && source !== undefined && (!id || this.watch.rowId === id)) {
    this.watch.manualSource = source;
  }
 }
 delete(id){const game=this.games.find(g=>g.id===id);if(!game)throw Error('找不到这场比赛');this.change(()=>{
   this.games=this.games.filter(g=>g!==game);
   const replay = game.source === 'replay';
   this.deletedIds.push(archiveKey(game.matchId,replay));
   if (replay && Number.isInteger(game.sequence)) this.skippedSequences.push(game.sequence);
 });}
 snapshot(){
  const groups=[];
  const games = this.games.filter(game => game.source !== 'replay').sort((a,b) => a.sequence - b.sequence);
  const replays = this.games.filter(game => game.source === 'replay');
  const skipped = new Set([...this.skippedSequences, ...replays.map(game => game.sequence)]);
  for(const game of games){let group=groups.at(-1);
   const identified = SIDES.every(side => !unknown(game[side].name));
   const direct=identified&&group&&same(group.a,game.radiant)&&same(group.b,game.dire),swapped=identified&&group&&same(group.a,game.dire)&&same(group.b,game.radiant);
   let nextSequence = group ? group.lastSequence + 1 : null;
   while (skipped.has(nextSequence)) nextSequence++;
   if(!group||(!direct&&!swapped)||game.sequence!==nextSequence||(group.refereeId??null)!==(game.refereeId??null)){group={id:game.id,refereeId:game.refereeId??null,a:game.radiant,b:game.dire,teamA:game.radiant.name,teamB:game.dire.name,score:[0,0],games:[],pending:0};groups.push(group);}
   const radiantIsA=same(group.a,game.radiant);
   const winner=game.winner?((game.winner==='radiant')===radiantIsA?'A':'B'):null;
   if(winner)group.score[winner==='A'?0:1]++;else group.pending++;
   group.games.push({...game,groupWinner:winner});group.lastSequence=game.sequence;
  }
  return {currentRecordId:this.watch?.rowId??null,refereeId:this.refereeId,referees:[...new Set(this.games.map(g=>g.refereeId).filter(Boolean))],games:games.reverse(),replays:replays.reverse(),groups:groups.reverse().map(g=>({...g,copyText:`${g.teamA}${g.score[0]}-${g.score[1]}${g.teamB}${g.pending?'（'+g.pending+'场待确认）':''}\n${g.games.map(x=>x.matchId).join('\n')}`}))};
 }
}
module.exports={MatchLog};
