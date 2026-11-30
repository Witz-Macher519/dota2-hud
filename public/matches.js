'use strict';
(()=>{
 const $=id=>document.getElementById(id);if(!$('match-form'))return;
 let data={games:[],groups:[]},signature='',busy=false,copiedGroup=null;
 const text=(tag,value)=>{const e=document.createElement(tag);e.textContent=value;return e;};
 let filter='all';
 const message=s=>{$('match-message').textContent=s;};
 async function request(url,body){const r=await fetch(url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'保存失败');return d;}
 async function action(url,body){if(busy)return;busy=true;try{data=await request(url,body);signature='';document.activeElement?.blur();render();message('已保存');}catch(e){message(e.message);}finally{busy=false;}}
 function edit(game){$('match-id').value=game.matchId;$('match-radiant').value=game.radiant.name;$('match-dire').value=game.dire.name;$('match-winner').value=game.winner||'';$('match-manual').open=true;$('match-id').focus();}
 function render(){const all=controlLists.recentMatchGroups(data),groups=all.filter(g=>filter==='all'||(filter==='unassigned'?!g.refereeId:g.refereeId===filter.slice(3))),s=JSON.stringify(groups);if(s===signature||$('match-list').contains(document.activeElement))return;signature=s;
  if(copiedGroup){const group=groups.find(g=>g.id===copiedGroup);$('match-copy-text').value=group?.copyText??'';if(!group)copiedGroup=null;}
  const cards=groups.map(group=>{const card=text('section','');card.className='series-card';card.append(text('p','裁判：'+(group.refereeId||'未署名')));card.append(text('h3',`${group.teamA} ${group.score[0]}-${group.score[1]} ${group.teamB}${group.pending?' · '+group.pending+'场待确认':''}`));
   for(const game of group.games){const row=text('div','');row.className='series-game';row.append(text('span',`${game.radiant.name} vs ${game.dire.name} · ${game.matchId}`));
    const winner=text('select','');winner.setAttribute('aria-label',`比赛 ${game.matchId} 胜方`);for(const [v,label] of [['','待确认'],['radiant',game.radiant.name+' 获胜'],['dire',game.dire.name+' 获胜']]){const o=text('option',label);o.value=v;winner.append(o);}winner.value=game.winner||'';
    winner.addEventListener('change',()=>action('/api/matches',{matchId:game.matchId,radiant:game.radiant.name,dire:game.dire.name,winner:winner.value||null}));
    row.append(winner,text('time',new Date(game.observedAt).toLocaleString('zh-CN')));
    const change=text('button','修改');change.type='button';change.addEventListener('click',()=>edit(game));
    const remove=text('button','删除');remove.type='button';remove.addEventListener('click',()=>{if(confirm(`永久删除比赛 ${game.matchId} 的记录？`)){ $('match-copy-text').value='';action('/api/matches/'+game.id+'/delete',{}); }});row.append(change,remove);card.append(row);
   }
   const copy=text('button','复制比分与编号');copy.type='button';copy.addEventListener('click',async()=>{copiedGroup=group.id;const box=$('match-copy-text');box.value=group.copyText;try{await navigator.clipboard.writeText(group.copyText);message('比分和编号已复制');}catch{box.focus();box.select();message('请按 Ctrl+C 复制');}});card.append(copy);return card;
  });$('match-list').replaceChildren(...cards);if(!cards.length)$('match-list').textContent='最近三天暂无观战记录。';
 }
 $('match-use-current').addEventListener('click',()=>{const s=globalThis.hudState;const old=data.games.find(g=>g.matchId===String(s?.matchId));if(old){edit(old);return;}$('match-id').value=s?.matchId||'';$('match-radiant').value=s?.teams?.radiant?.name||'';$('match-dire').value=s?.teams?.dire?.name||'';$('match-winner').value='';});
 $('match-form').addEventListener('submit',e=>{e.preventDefault();action('/api/matches',{matchId:$('match-id').value.trim(),radiant:$('match-radiant').value,dire:$('match-dire').value,winner:$('match-winner').value||null});});
 function profile(){const input=$('referee-id-input');if(input&&document.activeElement!==input&&!input.dataset.dirty)input.value=data.refereeId??'';const select=$('referee-filter');if(select){const prior=select.value,choices=[['all','全部裁判'],['unassigned','未署名'],...(data.referees??[]).map(id=>['id:'+id,id])];if(select.dataset.signature!==JSON.stringify(choices)){select.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));select.value=choices.some(c=>c[0]===prior)?prior:'all';select.dataset.signature=JSON.stringify(choices);filter=select.value;}}}
 if($('referee-id-input'))$('referee-id-input').addEventListener('input',()=>{$('referee-id-input').dataset.dirty='1';});
 if($('referee-profile-form'))$('referee-profile-form').addEventListener('submit',async e=>{e.preventDefault();try{data=await request('/api/referee-profile',{refereeId:$('referee-id-input').value.trim()});delete $('referee-id-input').dataset.dirty;profile();signature='';render();$('referee-profile-message').textContent='裁判ID已保存';}catch(error){$('referee-profile-message').textContent=error.message;}});
 if($('referee-filter'))$('referee-filter').addEventListener('change',()=>{filter=$('referee-filter').value;signature='';render();});
 let pending=false;async function refresh(){if(pending)return;pending=true;try{data=await request('/api/matches');profile();render();}catch(e){message(e.message);}finally{pending=false;}}
 refresh();setInterval(refresh,2000);
})();
