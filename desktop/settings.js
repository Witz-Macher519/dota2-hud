'use strict';
const query=new URLSearchParams(location.search),port='31985';
const tabs={control:{frame:'director',url:'/desktop/control'},records:{frame:'records-frame',url:'/referee-records'},library:{frame:'library-frame',url:'/team-library'}};
function selectTab(tab){if(tab==='settings')tab='control';if(!Object.hasOwn(tabs,tab))tab='control';for(const key of Object.keys(tabs)){document.getElementById(key+'-pane').hidden=key!==tab;document.getElementById('tab-'+key).setAttribute('aria-selected',String(key===tab));}const target=tabs[tab],frame=document.getElementById(target.frame);if(!frame.getAttribute('src'))frame.src='http://127.0.0.1:'+port+target.url;}
for(const key of Object.keys(tabs))document.getElementById('tab-'+key).addEventListener('click',()=>selectTab(key));
window.referee.onNavigate(selectTab);
window.referee.onSettings(()=>{const frame=document.getElementById('director');frame.contentWindow?.postMessage({type:'referee-settings-changed'},'http://127.0.0.1:'+port);});
selectTab(query.get('tab'));
