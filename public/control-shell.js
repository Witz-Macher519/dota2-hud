'use strict';

if (window.parent !== window) document.body.classList.add('embedded-control');
else {
  const sidebar = document.querySelector('[aria-label="社区版页面"]');
  if (sidebar) {
    const tabs = [
      ['/control', '战场数据', ['/', '/control', '/desktop/control'], 'control'],
      ['/teams', '场上队伍', ['/teams'], 'library'],
      ['/match-records', '比赛记录', ['/events', '/team-library', '/match-records', '/referee-records'], 'records'],
      ['/layout', 'HUD 布局', ['/layout'], 'layout'],
      ['/settings', '设置', ['/settings'], 'settings']
    ];
    if (document.documentElement.hasAttribute('data-sponsor')) {
      tabs.push(['/sponsor', '赞助作者', ['/sponsor'], 'sponsor']);
    }
    const brand = document.createElement('strong');
    brand.className = 'control-brand';
    brand.textContent = 'Dota 2 观战 HUD';
    sidebar.replaceChildren(brand, ...tabs.map(([href, name, paths, iconName]) => {
      const link = document.createElement('a');
      link.href = href;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
      const icon = document.createElementNS(svg.namespaceURI, 'use');
      icon.setAttribute('href', '/hud-nav-icons.svg#' + iconName);
      svg.append(icon);
      link.append(svg, name);
      if (paths.includes(location.pathname)) link.setAttribute('aria-current', 'page');
      return link;
    }));
    document.body.classList.add('standalone-control');
  }
}
window.addEventListener('message', event => {
  if (window.parent === window || event.source !== window.parent || event.data?.type !== 'control-appearance') return;
  const { appearance } = event.data;
  if (['dire', 'radiant', 'light', 'dark'].includes(appearance)) document.documentElement.dataset.appearance = appearance;
});
const gsiAddress = document.getElementById('settings-gsi');
if (gsiAddress) gsiAddress.textContent = new URL('/gsi', location.origin).href;
