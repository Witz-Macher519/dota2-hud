'use strict';
const query=new URLSearchParams(location.search),port='31985';
const tabs={control:{frame:'director',url:'/desktop/control'},records:{frame:'records-frame',url:'/match-records'},library:{frame:'library-frame',url:'/teams'},layout:{frame:'layout-frame',url:'/layout'},settings:{frame:'settings-frame',url:'/settings'},sponsor:{frame:'sponsor-frame',url:'/sponsor'}};
if (query.get('sponsor') !== '1') {
  document.getElementById('tab-sponsor').hidden = true;
  delete tabs.sponsor;
}
function selectTab(tab){if(!Object.hasOwn(tabs,tab))tab='control';for(const key of Object.keys(tabs)){document.getElementById(key+'-pane').hidden=key!==tab;document.getElementById('tab-'+key).setAttribute('aria-selected',String(key===tab));}const target=tabs[tab],frame=document.getElementById(target.frame);if(!frame.getAttribute('src'))frame.src='http://127.0.0.1:'+port+target.url;}
for(const key of Object.keys(tabs))document.getElementById('tab-'+key).addEventListener('click',()=>selectTab(key));
window.referee.onNavigate(selectTab);
const controlOrigin = 'http://127.0.0.1:' + port;
function applyAppearance({ appearance }) {
  if (document.documentElement.dataset.appearance === appearance) return;
  document.documentElement.dataset.appearance = appearance;
  for (const { frame } of Object.values(tabs)) {
    const pane = document.getElementById(frame);
    if (pane.hasAttribute('src')) pane.contentWindow.postMessage({ type: 'control-appearance', appearance }, controlOrigin);
  }
}
window.referee.onSettings(settings => {
  applyAppearance(settings);
  document.getElementById('settings-frame').contentWindow?.postMessage({ type: 'referee-settings-changed' }, controlOrigin);
});
window.referee.settings().then(applyAppearance).catch(console.error);
for (const button of document.querySelectorAll('[data-window-action]')) {
  button.addEventListener('click', () => window.referee.windowAction(button.dataset.windowAction));
}
window.referee.onWindowState(state => {
  const button = document.querySelector('.window-maximize');
  const label = state.maximized ? '还原窗口' : '最大化';
  button.dataset.maximized = String(state.maximized);
  button.setAttribute('aria-label', label);
  button.title = label;
});
selectTab(query.get('tab'));
