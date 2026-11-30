'use strict';
(()=>{
 function recentMatchGroups(data,now=Date.now()){
  const since=now-3*24*60*60*1000;
  return (data.groups??[]).flatMap(group=>{
   const games=group.games.filter(game=>{const at=Date.parse(game.observedAt);return Number.isFinite(at)&&at>=since&&at<=now;});
   if(!games.length)return [];
   const score=[0,0];let pending=0;for(const game of games){if(game.groupWinner==='A')score[0]++;else if(game.groupWinner==='B')score[1]++;else pending++;}
   return [{...group,games,score,pending,copyText:`${group.teamA}${score[0]}-${score[1]}${group.teamB}${pending?'（'+pending+'场待确认）':''}\n${games.map(g=>g.matchId).join('\n')}`}];
  });
 }
 const api={recentMatchGroups};if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.controlLists=api;
})();
