'use strict';
(() => {
  const controls=[...document.querySelectorAll('.team-library-picker')];
  if(!controls.length) return;
  let revision='',pending=false;
  for(const control of controls) {
    control.querySelector('select').addEventListener('change',()=>{control.querySelector('select').dataset.dirty='true';});
    control.querySelector('button').addEventListener('click',async()=>{
    const message=control.closest('.team-control').querySelector('.team-message');
    try {
      const response=await fetch('/api/team-library/assign/'+control.dataset.side,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:control.querySelector('select').value||null})});
      const data=await response.json(); if(!response.ok) throw new Error(data.error||'应用失败');
      const choice=control.querySelector('select').value;
      const editor=control.closest('.team-control').querySelector('.team-manual');
      if(editor) editor.open=choice==='manual';
      message.textContent=choice==='manual'?'已进入本场手动修正':choice?'已应用战队库资料，本场有效':'已恢复自动读取并匹配战队库';
      delete control.querySelector('select').dataset.dirty; revision='';
      if(typeof refresh==='function') refresh();
    } catch(error) {message.textContent=error.message;}
  }); }
  async function update() {
    if(pending) return; pending=true;
    try {
      const responses=await Promise.all([fetch('/api/team-library'),globalThis.hudState?null:fetch('/api/state')]);
      if(responses.some(response=>response && !response.ok)) throw new Error();
      const [library,state]=await Promise.all([responses[0].json(),responses[1]?responses[1].json():globalThis.hudState]);
      const key=JSON.stringify([library.pack,library.revision]);
      const changed=revision!==key;
      for(const control of controls) {
        const select=control.querySelector('select');
        if(document.activeElement===select || select.dataset.dirty) continue;
        if(changed || !select.options.length) {
          const options=[['','自动读取'],['manual','手动修正'],...library.teams.map(team=>[team.id,team.name+' · '+team.displayName])];
          select.replaceChildren(...options.map(([value,text])=>{const option=document.createElement('option');option.value=value;option.textContent=text;return option;}));
        }
        select.value=state.teams?.[control.dataset.side]?.selectionId||'';
      }
      if(!controls.some(control=>document.activeElement===control.querySelector('select') || control.querySelector('select').dataset.dirty)) revision=key;
    } catch {} finally {pending=false;}
  }
  update();setInterval(update,2000);
})();
