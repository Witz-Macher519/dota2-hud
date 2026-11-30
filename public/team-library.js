'use strict';
(() => {
  const $=id=>document.getElementById(id);

  let teams=[], selectedId='', logo=null, dirty=false, busy=false;
  const message=value=>{$('library-message').textContent=value;};
  async function request(url,options={}) {
    const response=await fetch(url,options); const data=await response.json();
    if(!response.ok) throw new Error(data.error||'操作失败'); return data;
  }
  const json=value=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
  function showList(data) {
    if(data) {teams=data.teams; $('library-info').textContent=`${teams.length} 支战队 · ${data.updatedAt?'更新于 '+new Date(data.updatedAt).toLocaleString('zh-CN'):'尚未保存资料'}`;}
    const search=$('library-search').value.trim().toLowerCase();
    $('library-list').replaceChildren();
    for(const team of teams.filter(team=>(team.name+' '+team.displayName).toLowerCase().includes(search))) {
      const button=document.createElement('button'); button.type='button'; button.className='library-list-item'+(team.id===selectedId?' selected':'');
      button.textContent=`${team.name} · ${team.displayName}`; button.addEventListener('click',()=>open(team.id)); $('library-list').append(button);
    }
    if(!teams.length) $('library-list').textContent='暂无战队，点击“新增战队”开始。';
  }
  function previews(id) {
    for(const side of ['radiant','dire']) {
      const frame=$('library-preview-'+side); frame.hidden=!id;
      if(id) frame.src=`/teams/${side}?preview=1&library=${encodeURIComponent(id)}`;
      else frame.removeAttribute('src');
    }
  }
  function showLogo() {
    $('library-logo-image').hidden=!logo;
    if(logo) $('library-logo-image').src=logo;
    else $('library-logo-image').removeAttribute('src');
    $('library-remove-logo').disabled=!logo;
  }
  async function open(id='') {
    if(dirty && !confirm('有未保存的战队修改，放弃这些修改吗？')) return;
    try {
      const team=id?await request('/api/team-library/team/'+id):null;
      selectedId=id; logo=team?.logo||null; dirty=false;
      $('library-name').value=team?.name||''; $('library-display').value=team?.displayName||''; $('library-logo').value='';
      $('library-game-id').value=team?.gameTeamId||'';
      $('library-delete').disabled=!id; showLogo(); previews(id); showList(); message(id?'正在编辑：'+team.name:'新建战队');
    } catch(error) {message(error.message);}
  }
  $('library-new').addEventListener('click',()=>open());
  $('library-search').addEventListener('input',()=>showList());
  $('library-editor').addEventListener('input',()=>{dirty=true;});
  $('library-logo').addEventListener('change',async event=>{
    const file=event.target.files?.[0]; if(!file) return;
    if(file.size>2*1024*1024) {message('队标不能超过 2 MB'); event.target.value=''; return;}
    try {
      logo=await new Promise((resolve,reject)=>{const reader=new FileReader(); reader.onload=()=>resolve(reader.result); reader.onerror=()=>reject(new Error('读取队标失败')); reader.readAsDataURL(file);});
      dirty=true; showLogo(); message('队标已选择，请保存战队');
    } catch(error) {message(error.message);}
  });
  $('library-remove-logo').addEventListener('click',()=>{logo=null; dirty=true; $('library-logo').value=''; showLogo();});
  $('library-editor').addEventListener('submit',async event=>{
    event.preventDefault(); if(busy) return; busy=true;
    try {
      const data=await request('/api/team-library',json({id:selectedId||undefined,name:$('library-name').value,displayName:$('library-display').value,gameTeamId:$('library-game-id').value,logo}));
      selectedId=data.team.id; dirty=false; showList(data); $('library-delete').disabled=false; previews(selectedId); message('战队已保存，可导出资料包分享');
    } catch(error) {message(error.message);} finally {busy=false;}
  });
  $('library-delete').addEventListener('click',async()=>{
    if(!selectedId || busy || !confirm(`永久删除“${$('library-name').value}”的战队资料？`)) return;
    busy=true;
    try {const data=await request('/api/team-library/team/'+selectedId,{method:'DELETE'}); dirty=false; await open(); showList(data); message('战队资料已删除');}
    catch(error) {message(error.message);} finally {busy=false;}
  });
  $('library-import').addEventListener('change',async event=>{
    const file=event.target.files?.[0]; if(!file) return;
    try {
      if(busy) throw new Error('请等待当前操作完成');
      if(file.size>32*1024*1024) throw new Error('资料包不能超过 32 MB');
      const input=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      if(!confirm('导入并合并战队资料？同编号战队会更新，本地其他战队保留。')) return;
      if(dirty && !confirm('导入将放弃未保存的编辑，继续吗？')) return;
      busy=true;
      const data=await request('/api/team-library/import',json(input)); dirty=false; await open(); showList(data); message(`已导入 ${data.count} 支战队`);
    } catch(error) {message(error.message);} finally {event.target.value=''; busy=false;}
  });
  $('library-export').addEventListener('click',event=>{
    if(dirty && !confirm('未保存的修改不会包含在资料包中，仍要导出吗？')) {event.preventDefault(); return;}
    message('正在导出已保存的资料包，保存后即可分享给裁判');
  });
  request('/api/team-library').then(data=>{showList(data); showLogo();}).catch(error=>message(error.message));
})();
