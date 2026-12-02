'use strict';

(() => {
  const heroes = ['axe', 'viper', 'lina', 'pudge', 'invoker', 'abaddon', 'antimage', 'luna', 'sven', 'zuus'];
  const samplePlayers = heroes.map((hero, i) => ({
    id: 'sample:' + i, team: i < 5 ? 'Radiant' : 'Dire', hero, name: '示例选手' + (i + 1),
    kills: i + 1, deaths: i % 3, assists: i + 2, lastHits: 130 - i * 7, denies: i + 1,
    level: 18 - i, netWorth: 18000 - i * 1000, netWorthChange5m: 4200 - i * 570, xpProgress: .4,
    buyback: { available: i % 2 === 0, deficit: i % 2 ? 800 : 0, cooldown: 0 }
  }));

  function battle(state, heroId, columns) {
    const sample = !state.previewMatchActive;
    const players = sample ? samplePlayers : state.players;
    const selected = !sample && players.find(player => player.id === state.selectedHero?.id)
      ? state.selectedHero : null;
    const row = players.find(player => player.id === heroId && player.hero)
      ?? selected ?? players.find(player => player.hero);
    const selectedHero = !row ? null : row.id === selected?.id ? selected : {
      ...row,
      opponents: players.filter(player => player.team !== row.team && player.hero).slice(0, 5)
        .map(player => ({ hero: player.hero, killsAgainst: sample ? 1 : null }))
    };
    return {
      ...state, players, selectedHero, matchVisible: true, previewColumns: columns,
      clockTime: sample ? 2100 : state.clockTime
    };
  }

  function heroOptions(select, players) {
    const rows = players.filter(player => player.hero);
    const signature = JSON.stringify(rows.map(row => [row.id, row.hero, row.name]));
    if (select.dataset.signature === signature) return;
    const previous = select.value;
    select.replaceChildren(new Option('跟随游戏选择', ''), ...rows.map(row =>
      new Option((row.name ? row.name + ' · ' : '') + row.hero, row.id)));
    if (rows.some(row => row.id === previous)) select.value = previous;
    select.dataset.signature = signature;
  }

  globalThis.hudBattlePreview = { battle, heroOptions };
  if (new URLSearchParams(location.search).get('directorPreview') !== '1') return;

  let selected = '';
  let columns = null;
  addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'hud-director-preview') return;
    selected = typeof event.data.heroId === 'string' ? event.data.heroId : '';
    columns = Array.isArray(event.data.columns) ? event.data.columns : null;
    refresh();
  });

  globalThis.hudPreviewState = state => {
    const preview = battle(state, selected, columns);
    parent.postMessage({
      type: 'hud-preview-players', sample: !state.previewMatchActive,
      players: preview.players.map(({ id, hero, name }) => ({ id, hero, name }))
    }, location.origin);
    return preview;
  };
})();
