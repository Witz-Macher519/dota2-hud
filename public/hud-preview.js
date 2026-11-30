'use strict';
(()=>{
 if(new URLSearchParams(location.search).get('directorPreview')!=='1')return;
 let selected='',stage='buyback';const heroes=['axe','viper','lina','pudge','invoker','abaddon','antimage','luna','sven','zuus'];
 const sample=()=>heroes.map((hero,i)=>({id:'sample:'+i,team:i<5?'Radiant':'Dire',hero,name:'示例选手'+(i+1),kills:i+1,deaths:i%3,assists:i+2,lastHits:130-i*7,denies:i+1,level:18-i,netWorth:18000-i*1000,xpProgress:.4,buyback:{available:i%2===0,deficit:i%2?800:0,cooldown:0}}));
 addEventListener('message',e=>{if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='hud-director-preview')return;selected=typeof e.data.heroId==='string'?e.data.heroId:'';stage=['auto','last-hits','wealth','buyback'].includes(e.data.stage)?e.data.stage:'buyback';if(typeof refresh==='function')refresh();});
 globalThis.hudPreviewState=state=>{
  const usingSample=!state.players?.length,players=usingSample?sample():state.players;
  parent.postMessage({type:'hud-preview-players',sample:usingSample,players:players.map(r=>({id:r.id,hero:r.hero,name:r.name}))},location.origin);
  const row=players.find(r=>r.id===selected)??players.find(r=>r.id===state.selectedHero?.id)??players[0];
  const selectedHero=row?state.selectedHero?.id===row.id?state.selectedHero:{...row,opponents:players.filter(p=>p.team!==row.team).slice(0,5).map(p=>({hero:p.hero,killsAgainst:usingSample?1:null}))}:null;
  return {...state,players,selectedHero,matchVisible:true,clockTime:stage==='auto'?(usingSample?2100:state.clockTime):{'last-hits':100,wealth:600,buyback:2100}[stage]};
 };
})();
