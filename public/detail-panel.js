'use strict';

(() => {
  const board = document.createElement('div');
  board.className = 'detail-panel';
  board.hidden = true;
  board.setAttribute('aria-label', '对局详情');
  const component = document.querySelector('[data-hud-component="detail"]');
  const editor = hudScene.editor;
  component.querySelector('.hud-content').append(board);
  if (editor) {
    new ResizeObserver(() => {
      if (board.offsetHeight) component.style.height = board.offsetHeight + 'px';
    }).observe(board);
  }
  let held = false;
  let state = null;

  function element(tag, className, parent, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  }

  function makeRow(body) {
    const row = element('tr', '', body);
    const player = element('th', 'detail-player', row);
    player.scope = 'row';
    const identity = element('div', 'detail-identity', player);
    const portrait = element('img', 'detail-portrait', identity);
    portrait.alt = '';
    const labels = element('div', 'detail-player-labels', identity);
    const name = element('span', 'detail-player-name', labels);
    const heroInfo = element('div', 'detail-hero-info', labels);
    const level = element('span', 'level-badge', heroInfo);
    const levelNumber = element('span', 'level-number', level);
    const heroName = element('span', 'detail-hero-name', heroInfo);
    const upgrades = element('div', 'detail-upgrades', identity);
    const scepter = element('img', 'detail-upgrade-icon scepter', upgrades);
    const shard = element('img', 'detail-upgrade-icon shard', upgrades);
    const kda = element('td', 'detail-kda', row);
    const gold = element('td', 'detail-gold', row);

    function items(count, className) {
      const cell = element('td', className, row);
      const slots = element('div', 'detail-items', cell);
      return Array.from({ length: count }, () => {
        const slot = element('span', 'detail-item', slots);
        const label = element('span', 'detail-item-label', slot);
        const icon = element('img', '', slot);
        icon.referrerPolicy = 'no-referrer';
        icon.addEventListener('load', () => { icon.hidden = false; label.hidden = true; });
        icon.addEventListener('error', () => { icon.hidden = true; label.hidden = false; });
        return { slot, icon, label };
      });
    }

    const equipped = items(6, '');
    const [neutral] = items(1, 'detail-neutral');
    const backpack = items(3, 'detail-backpack');
    const inventory = [...equipped, ...backpack];
    const buyback = element('td', 'detail-buyback', row);
    const buybackLabel = element('span', '', buyback);
    const buybackReason = element('span', 'buyback-reason', buyback);
    return { portrait, name, heroName, level, levelNumber, kda, gold, inventory, neutral,
      scepter, shard, buyback, buybackLabel, buybackReason };
  }

  const teams = [
    { side: 'radiant', team: 'Radiant', label: '天辉' },
    { side: 'dire', team: 'Dire', label: '夜魇' }
  ].map(info => {
    const section = element('section', 'detail-team ' + info.side, board);
    const header = element('header', 'detail-team-header', section);
    const title = element('h2', 'detail-team-name', header, info.label);
    const chance = element('span', 'detail-chance', header);
    const totals = element('dl', 'detail-team-totals', header);
    element('dt', '', totals, '财产总和');
    const netWorth = element('dd', 'detail-team-worth', totals);
    element('dt', '', totals, '经验总和');
    const xp = element('dd', 'detail-team-xp', totals);
    const table = element('table', '', section);
    table.setAttribute('aria-label', info.label + '选手详情');
    const head = element('tr', '', element('thead', '', table));
    for (const label of ['选手', 'K / D / A', '当前金钱', '装备', '中立物品', '背包', '买活']) {
      element('th', '', head, label).scope = 'col';
    }
    const body = element('tbody', '', table);
    return { ...info, title, chance, netWorth, xp, rows: Array.from({ length: 5 }, () => makeRow(body)) };
  });

  function showItem({ slot, icon, label }, item, known) {
    const name = item?.replaceAll('_', ' ') ?? (known ? '' : '—');
    if (label.textContent !== name) label.textContent = name;
    const imageKey = item?.startsWith('recipe_') ? 'recipe' : item;
    const url = imageKey ? '/items/' + imageKey + '.png' : '';
    icon.alt = item ? name : '';
    slot.title = name;
    if (url === (icon.getAttribute('src') ?? '')) return;
    icon.hidden = true;
    label.hidden = false;
    if (url) icon.src = url;
    else icon.removeAttribute('src');
  }

  function updateUpgrade(icon, value, kind, label) {
    icon.hidden = value !== true;
    if (icon.hidden) return;
    const source = '/upgrade-icons/' + kind + '-on.png';
    if (icon.getAttribute('src') !== source) icon.src = source;
    icon.alt = label + '已生效';
    icon.title = icon.alt;
  }

  function teamTotal(players, field) {
    if (players.length !== 5 || players.some(player => !Number.isFinite(player[field]))) return null;
    return players.reduce((total, player) => total + player[field], 0);
  }

  function updateRow(row, player) {
    const hero = player?.hero;
    const portrait = hero && /^[a-z0-9_ ]+$/.test(hero) ? portraitUrl(hero) : '';
    row.portrait.hidden = !portrait;
    if (portrait && row.portrait.getAttribute('src') !== portrait) row.portrait.src = portrait;
    row.name.textContent = player?.name || '—';
    row.level.hidden = !Number.isFinite(player?.level);
    if (!row.level.hidden) renderLevel(row.level, row.levelNumber, player);
    row.heroName.textContent = player?.heroName ?? hero ?? '';
    row.kda.textContent = player ? [player.kills, player.deaths, player.assists].map(fmt).join(' / ') : '—';
    row.gold.textContent = fmt(player?.gold);
    row.inventory.forEach((slot, index) => showItem(slot, player?.inventory?.[index], !!player?.inventory));
    showItem(row.neutral, player?.neutralItem, player?.neutralItem !== undefined);
    updateUpgrade(row.scepter, player?.scepter, 'scepter', 'A 杖');
    updateUpgrade(row.shard, player?.shard, 'shard', '魔晶');
    const buyback = player?.buyback;
    row.buyback.dataset.value = buyback?.available === true ? 'yes' : buyback?.available === false ? 'no' : '';
    renderBuyback(buyback, row.buybackLabel, row.buybackReason);
  }

  function paint() {
    board.hidden = !state || (!editor && (!held || state.matchVisible !== true));
    if (!editor) component.hidden = board.hidden;
    if (board.hidden) return;
    for (const { side, team, label, title, chance, netWorth, xp, rows } of teams) {
      const name = state.teams?.[side]?.name;
      title.textContent = name || label;
      const probability = teamWinPercent(state, side);
      chance.hidden = probability === null;
      chance.textContent = probability === null ? '' : '大数据胜率 ' + probabilityText(probability);
      const players = state.players.filter(player => player.team === team)
        .sort((a, b) => a.slotIndex - b.slotIndex).slice(0, 5);
      netWorth.textContent = fmt(teamTotal(players, 'netWorth'));
      xp.textContent = fmt(teamTotal(players, 'xp'));
      rows.forEach((row, index) => updateRow(row, players[index]));
    }
  }

  globalThis.hudDetailPanel = value => { state = value; paint(); };
  if (!editor) {
    const events = new EventSource('/api/detail-panel');
    events.onmessage = event => { held = event.data === '1'; paint(); };
    events.onerror = () => { held = false; paint(); };
  }
})();
