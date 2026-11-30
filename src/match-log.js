'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const norm=s=>clean(s).toLowerCase();
const validId=s=>/^[1-9]\d{0,19}$/.test(String(s??''));
const unknown=s=>!clean(s)||['天辉','夜魇','radiant','dire'].includes(norm(s));
const key=team=>/^[1-9]\d*$/.test(String(team.teamId??''))?'game:'+team.teamId:team.libraryId?'library:'+team.libraryId:'name:'+norm(team.name);
const same=(a,b)=>a.key.startsWith('name:')||b.key.startsWith('name:')?norm(a.name)===norm(b.name):a.key===b.key;
class MatchLog {
 constructor(file=null,legacyFile=null){
  this.file=file;this.refereeId='';this.games=[];this.deletedIds=[];this.lastSeen=null;this.sequence=0;
  if(file&&fs.existsSync(file)){
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));if(saved.version!==1||!Array.isArray(saved.games)||!Array.isArray(saved.deletedIds))throw Error('单场比赛记录文件格式不正确，请备份后检查');
   this.refereeId=typeof saved.refereeId==='string'?saved.refereeId:'';this.games=saved.games;this.deletedIds=saved.deletedIds;this.lastSeen=saved.lastSeen??null;this.sequence=saved.sequence??this.games.length;
  }else if(legacyFile&&fs.existsSync(legacyFile)){
   const saved=JSON.parse(fs.readFileSync(legacyFile,'utf8'));if(!Array.isArray(saved.records))throw Error('旧比赛记录格式不正确');
   const rows=saved.records.flatMap(r=>r.games.map(g=>({r,g}))).sort((a,b)=>String(a.g.observedAt??a.r.createdAt).localeCompare(String(b.g.observedAt??b.r.createdAt)));
   for(const {r,g} of rows){if(!validId(g.matchId)||this.games.some(x=>x.matchId===g.matchId))continue;
    const radiant=g.radiant==='A'?r.teamA:r.teamB,dire=g.radiant==='A'?r.teamB:r.teamA;
    this.games.push({id:randomUUID(),matchId:String(g.matchId),radiant:{name:radiant,key:'name:'+norm(radiant)},dire:{name:dire,key:'name:'+norm(dire)},winner:g.winner?(g.winner===g.radiant?'radiant':'dire'):null,manualResult:g.resultSource==='manual',manualNames:true,observedAt:g.observedAt??r.createdAt,sequence:++this.sequence});
   }this.save();
  }
 }
 save(){if(!this.file)return;fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify({version:1,refereeId:this.refereeId,games:this.games,deletedIds:this.deletedIds,lastSeen:this.lastSeen,sequence:this.sequence},null,2));fs.renameSync(this.file+'.tmp',this.file);}
 change(fn){const previous=structuredClone({refereeId:this.refereeId,games:this.games,deletedIds:this.deletedIds,lastSeen:this.lastSeen,sequence:this.sequence});try{fn();this.save();}catch(e){Object.assign(this,previous);throw e;}}
 setRefereeId(value){if(typeof value!=='string'||value.trim().length>40||/[\x00-\x1f\x7f]/.test(value))throw Error('裁判ID最多40字，不能包含控制字符');this.change(()=>{this.refereeId=clean(value);});}
 observe(payload,state,now=Date.now()){
  const matchId=String(payload?.map?.matchid??'');
  if(!validId(matchId)||!['DOTA_GAMERULES_STATE_PRE_GAME','DOTA_GAMERULES_STATE_GAME_IN_PROGRESS','DOTA_GAMERULES_STATE_POST_GAME'].includes(state.gameState))return;
  const prior=this.games.find(g=>g.matchId===matchId);
  const radiant=state.teams?.radiant,dire=state.teams?.dire;
  const known=radiant&&dire&&!unknown(radiant.name)&&!unknown(dire.name)&&norm(radiant.name)!==norm(dire.name);
  const result=payload.map.win_team;
  const winner=['radiant',2,'2'].includes(result)?'radiant':['dire',3,'3'].includes(result)?'dire':null;
  if(this.lastSeen===matchId && (!known||this.deletedIds.includes(matchId)) && !prior)return;
  const before=JSON.stringify({games:this.games,lastSeen:this.lastSeen,sequence:this.sequence});
  const saved=structuredClone({games:this.games,lastSeen:this.lastSeen,sequence:this.sequence});
  try{
   if(this.lastSeen!==matchId){this.lastSeen=matchId;this.sequence++;}
   if(this.deletedIds.includes(matchId)) {if(this.lastSeen!==saved.lastSeen)this.save();return;}
   let game=prior;
   if(!game&&known){game={id:randomUUID(),matchId,refereeId:this.refereeId||null,radiant:{name:radiant.name,key:key(radiant)},dire:{name:dire.name,key:key(dire)},winner:null,manualResult:false,manualNames:false,observedAt:new Date(now).toISOString(),sequence:this.sequence};this.games.push(game);}
   if(game){if(known&&!game.manualNames){game.radiant={name:radiant.name,key:key(radiant)};game.dire={name:dire.name,key:key(dire)};}
    if(state.gameState==='DOTA_GAMERULES_STATE_POST_GAME'&&winner&&!game.manualResult)game.winner=winner;}
   if(before!==JSON.stringify({games:this.games,lastSeen:this.lastSeen,sequence:this.sequence}))this.save();
  }catch(e){Object.assign(this,saved);throw e;}
 }
 upsert({matchId,radiant,dire,winner}){
  matchId=String(matchId??'').trim();radiant=clean(radiant);dire=clean(dire);
  if(!validId(matchId))throw Error('请填写有效比赛编号');
  if(!radiant||!dire||radiant.length>40||dire.length>40||norm(radiant)===norm(dire))throw Error('请填写两个不同的队伍全名，最多40字');
  if(![null,'radiant','dire'].includes(winner))throw Error('请选择胜方或待确认');
  this.change(()=>{
   let game=this.games.find(g=>g.matchId===matchId);
   if(!game){game={id:randomUUID(),matchId,refereeId:this.refereeId||null,sequence:++this.sequence,observedAt:new Date().toISOString()};this.games.push(game);this.lastSeen=matchId;}
   game.radiant={name:radiant,key:game.radiant&&norm(game.radiant.name)===norm(radiant)?game.radiant.key:'name:'+norm(radiant)};
   game.dire={name:dire,key:game.dire&&norm(game.dire.name)===norm(dire)?game.dire.key:'name:'+norm(dire)};
   game.winner=winner;game.manualResult=winner!==null;game.manualNames=true;
   this.deletedIds=this.deletedIds.filter(id=>id!==matchId);
  });
 }
 delete(id){const game=this.games.find(g=>g.id===id);if(!game)throw Error('找不到这场比赛');this.change(()=>{this.games=this.games.filter(g=>g!==game);this.deletedIds.push(game.matchId);});}
 snapshot(){
  const groups=[];
  for(const game of this.games){let group=groups.at(-1);
   const direct=group&&same(group.a,game.radiant)&&same(group.b,game.dire),swapped=group&&same(group.a,game.dire)&&same(group.b,game.radiant);
   if(!group||(!direct&&!swapped)||game.sequence!==group.lastSequence+1||(group.refereeId??null)!==(game.refereeId??null)){group={id:game.id,refereeId:game.refereeId??null,a:game.radiant,b:game.dire,teamA:game.radiant.name,teamB:game.dire.name,score:[0,0],games:[],pending:0};groups.push(group);}
   const radiantIsA=same(group.a,game.radiant);
   const winner=game.winner?((game.winner==='radiant')===radiantIsA?'A':'B'):null;
   if(winner)group.score[winner==='A'?0:1]++;else group.pending++;
   group.games.push({...game,groupWinner:winner});group.lastSequence=game.sequence;
  }
  return {refereeId:this.refereeId,referees:[...new Set(this.games.map(g=>g.refereeId).filter(Boolean))],games:[...this.games].reverse(),groups:groups.reverse().map(g=>({...g,copyText:`${g.teamA}${g.score[0]}-${g.score[1]}${g.teamB}${g.pending?'（'+g.pending+'场待确认）':''}\n${g.games.map(x=>x.matchId).join('\n')}`}))};
 }
}
module.exports={MatchLog};
