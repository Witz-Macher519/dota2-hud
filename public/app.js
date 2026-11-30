'use strict';

const $ = id => document.getElementById(id);
if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('preview') === '1' && document.body?.dataset?.page === 'team') document.body.dataset.preview = 'true';
const fmt = value => value === null || value === undefined ? '—' : Number(value).toLocaleString('en-US');
const countdown = seconds => `${Math.floor(Math.ceil(seconds) / 60)}:${String(Math.ceil(seconds) % 60).padStart(2, '0')}`;
const matchClock = seconds => {
  if (!Number.isFinite(seconds)) return '—';
  const time = Math.floor(Math.abs(seconds));
  return `${seconds < 0 ? '-' : ''}${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
};
const probabilityText = value => Number.isFinite(value) ? `${Math.round(value * 10) / 10}%`.replace('.0%', '%') : '—';
const pauseClock = milliseconds => {
  if (!Number.isFinite(milliseconds)) return '—';
  const total = Math.ceil(Math.abs(milliseconds) / 1000);
  const value = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  return milliseconds < 0 ? `超时 ${value}` : value;
};
let teamPreviewPause=null;
if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('message',event=>{if(typeof parent!=='undefined'&&event.source===parent&&event.origin===location.origin&&document.body?.dataset?.preview==='true'&&event.data?.type==='team-preview-pause'&&typeof event.data.active==='boolean'){teamPreviewPause=event.data.active;refresh();}});
const rows = new Map();
const opponentSlots = [];
const displayStage = clockTime => !Number.isFinite(clockTime) || clockTime < 15 ? 'hidden'
  : clockTime < 345 ? 'last-hits' : clockTime < 1845 ? 'wealth' : 'buyback';
const TEAM_NAME_WIDTH = 160;
const TEAM_TEXT_WIDTH = TEAM_NAME_WIDTH - 4;
const TEAM_FONT_SIZE = 24;
let lastTeamPair = '';
let currentTeamLayouts = null;

function teamNameMetrics(name, canvasContext) {
  const characters = [...name];
  if (canvasContext) {
    canvasContext.font = '800 100px system-ui';
    const measured = canvasContext.measureText(name);
    const visualHeight = measured.actualBoundingBoxAscent + measured.actualBoundingBoxDescent;
    if (Number.isFinite(measured.width) && Number.isFinite(visualHeight) && visualHeight > 0) {
      return { width: measured.width + Math.max(0, characters.length - 1) * 4, height: visualHeight };
    }
  }
  const latin = /^[\x20-\x7e]+$/.test(name);
  return { width: characters.reduce((width, character) => width + (/^[\x00-\x7f]$/.test(character) ? 68 : 100), 0)
    + Math.max(0, characters.length - 1) * 4, height: latin ? 73 : 90 };
}

function teamNameLines(name, canvasContext) {
  if (teamNameMetrics(name, canvasContext).width * (TEAM_FONT_SIZE / 100) <= TEAM_TEXT_WIDTH) return [name];
  const wordBoundaries = new Set();
  if (typeof Intl.Segmenter === 'function') {
    let index = 0;
    for (const { segment } of new Intl.Segmenter('zh', { granularity: 'word' }).segment(name)) {
      index += [...segment].length;
      wordBoundaries.add(index);
    }
  }
  const chooseSplit = value => {
    const characters = [...value];
    let best = null;
    for (let index = 1; index < characters.length; index++) {
      const first = characters.slice(0, index).join('').trimEnd();
      const second = characters.slice(index).join('').trimStart();
      if (!first || !second || /^[，。！？、；：,.!?;:）》】」』…]/u.test(second) || /[（《【「『]/u.test(first.at(-1))) continue;
      const firstWidth = teamNameMetrics(first, canvasContext).width;
      const secondWidth = teamNameMetrics(second, canvasContext).width;
      const maxWidth = Math.max(firstWidth, secondWidth);
      const score = maxWidth + Math.abs(firstWidth - secondWidth) * .06
        + (wordBoundaries.has(index) ? 0 : maxWidth * .35) - index * .01;
      if (!best || score < best.score) best = { lines: [first, second], maxWidth, score };
    }
    return best;
  };
  let display = name;
  let split = chooseSplit(display);
  while (split && split.maxWidth * (TEAM_FONT_SIZE / 100) > TEAM_TEXT_WIDTH && [...display].length > 2) {
    display = `${[...display.replace(/…$/u, '')].slice(0, -1).join('').replace(/[，。！？、；：,.!?;:]$/u, '')}…`;
    split = chooseSplit(display);
  }
  return split?.lines ?? [name];
}

function teamNameLayouts(state) {
  const names = ['radiant', 'dire'].map(side => state.teams?.[side]?.displayName ?? (side === 'radiant' ? '天辉' : '夜魇'));
  const pair = JSON.stringify(names);
  if (pair === lastTeamPair && currentTeamLayouts) return currentTeamLayouts;
  const canvas = typeof document.createElement === 'function' ? document.createElement('canvas') : null;
  const canvasContext = canvas?.getContext?.('2d') ?? null;
  currentTeamLayouts = Object.fromEntries(['radiant', 'dire'].map((side, index) => {
    const lines = teamNameLines(names[index], canvasContext);
    const width = Math.min(TEAM_NAME_WIDTH, Math.ceil(Math.max(...lines.map(line =>
      teamNameMetrics(line, canvasContext).width * TEAM_FONT_SIZE / 100)) + 4));
    return [side, { lines, fontSize: TEAM_FONT_SIZE, width }];
  }));
  lastTeamPair = pair;
  return currentTeamLayouts;
}

function teamFontSizes(state) {
  const layouts = teamNameLayouts(state);
  return { radiant: layouts.radiant.fontSize, dire: layouts.dire.fontSize };
}

function portraitUrl(hero) { return `/heroes/${hero.replaceAll(' ', '_')}.png`; }
function iconUrl(hero) { return `/hero-icons/${hero.replaceAll(' ', '_')}.png`; }

function updatePortrait(image, hero, assetUrl = portraitUrl) {
  image.hidden = !hero;
  if (hero && image.getAttribute('src') !== assetUrl(hero)) image.src = assetUrl(hero);
  image.alt = hero ?? '';
}

function renderSelected(selected) {
  const panel = $('selected-hero-panel');
  if (!panel) return;
  panel.hidden = !selected;
  if (!selected) return;
  updatePortrait($('selected-portrait'), selected.hero);
  $('selected-kda').textContent = [selected.kills, selected.deaths, selected.assists].map(fmt).join(' / ');
  $('selected-lhdn').textContent = [selected.lastHits, selected.denies].map(fmt).join(' / ');
  const container = $('selected-opponents');
  while (opponentSlots.length < 5) {
    const slot = document.createElement('span');
    slot.className = 'opponent-slot';
    const image = document.createElement('img');
    const count = document.createElement('span');
    slot.append(image, count);
    container.append(slot);
    opponentSlots.push({ slot, image, count });
  }
  opponentSlots.forEach(({ slot, image, count }, index) => {
    const opponent = selected.opponents?.[index];
    slot.hidden = !opponent;
    if (!opponent) return;
    updatePortrait(image, opponent.hero, iconUrl);
    count.textContent = fmt(opponent.killsAgainst);
    slot.title = `${selected.hero ?? '当前英雄'} 击杀 ${opponent.hero ?? '对手'} ${fmt(opponent.killsAgainst)} 次`;
  });
}

function createRow() {
  const tr = document.createElement('tr');
  const hero = document.createElement('td');
  hero.className = 'hero';
  const portrait = document.createElement('img');
  portrait.className = 'portrait';
  hero.append(portrait);
  const lastHits = document.createElement('td');
  lastHits.className = 'last-hits';
  const level = document.createElement('td');
  level.className = 'level';
  const badge = document.createElement('span');
  badge.className = 'level-badge';
  const levelNumber = document.createElement('span');
  levelNumber.className = 'level-number';
  badge.append(levelNumber);
  level.append(badge);
  const netWorth = document.createElement('td');
  netWorth.className = 'net-worth';
  const track = document.createElement('span');
  track.className = 'worth-track';
  const fill = document.createElement('span');
  fill.className = 'worth-fill';
  const amount = document.createElement('span');
  amount.className = 'worth-amount';
  track.append(fill, amount);
  netWorth.append(track);
  const buyback = document.createElement('td');
  buyback.className = 'buyback';
  const buybackLabel = document.createElement('span');
  const buybackReason = document.createElement('span');
  buybackReason.className = 'buyback-reason';
  buyback.append(buybackLabel, buybackReason);
  tr.append(hero, lastHits, level, netWorth, buyback);
  return { tr, portrait, lastHits, badge, levelNumber, fill, amount, buyback, buybackLabel, buybackReason };
}

function updateRow(row, player, maxWorth, stage) {
  const status = player.buyback;
  row.tr.className = `${player.team === 'Radiant' ? 'radiant' : 'dire'}${stage === 'buyback' && status?.available === true ? ' buyback-ready' : ''}`;
  updatePortrait(row.portrait, player.hero);
  row.lastHits.textContent = [player.lastHits, player.denies].map(fmt).join(' / ');
  row.levelNumber.textContent = fmt(player.level);
  row.badge.style.setProperty('--xp-progress', `${Math.round((player.xpProgress ?? 0) * 1000) / 10}%`);
  row.fill.style.width = `${Math.max(0, (player.netWorth ?? 0) / maxWorth) * 100}%`;
  row.amount.textContent = fmt(player.netWorth);
  row.buyback.className = `buyback${status?.available === true ? ' available' : ''}`;
  row.buybackLabel.textContent = status?.available === null || status?.available === undefined ? '—' : status.available ? '是' : '否';
  if (status?.available === false && status.cooldown > 0) {
    row.buybackReason.textContent = `（CD${countdown(status.cooldown)}）`;
    row.buybackReason.className = 'buyback-reason';
  } else if (status?.available === false && status.deficit > 0) {
    row.buybackReason.textContent = `（-${fmt(status.deficit)}）`;
    row.buybackReason.className = 'buyback-reason deficit';
  } else {
    row.buybackReason.textContent = '';
    row.buybackReason.className = 'buyback-reason';
  }
}

function render(state) {
  if ($('league-status')) $('league-status').textContent = state.diagnostics?.topLevel?.includes('league')
    ? '已读取赛事队伍数据'
    : '未收到赛事队伍数据，可手动填写';
  const officialRadiantWin = state.winProbability?.officialRaw;
  if ($('control-win-radiant')) $('control-win-radiant').textContent = Number.isFinite(officialRadiantWin) ? probabilityText(officialRadiantWin) : '—';
  if ($('control-win-dire')) $('control-win-dire').textContent = Number.isFinite(officialRadiantWin) ? probabilityText(Math.round((100 - officialRadiantWin) * 10) / 10) : '—';
  const side = document.body?.dataset?.side;
  if ($('team-badge')) $('team-badge').hidden = state.matchVisible !== true && document.body?.dataset?.preview !== 'true';
  if (side && $('team-name')) {
    const team = state.teams?.[side];
    const displayName = team?.displayName ?? (side === 'radiant' ? '天辉' : '夜魇');
    const layout = teamNameLayouts(state)[side];
    const visibleName = layout.lines.join('\n');
    if ($('team-name').textContent !== visibleName) $('team-name').textContent = visibleName;
    const fontSize = `${layout.fontSize}px`;
    if ($('team-name').style.fontSize !== fontSize) $('team-name').style.fontSize = fontSize;
    $('team-name').style.width = `${layout.width}px`;
    const copy = $('team-copy');
    if (copy) { copy.style.width = `${layout.width}px`; copy.style.flexBasis = `${layout.width}px`; }
    $('team-name').className = layout.lines.length === 2 ? 'team-name two-lines' : 'team-name';
    $('team-name').title = team?.name ?? '';
    const logo = $('team-logo');
    logo.hidden = !team?.logoUrl;
    if (team?.logoUrl && logo.getAttribute('src') !== team.logoUrl) logo.src = team.logoUrl;
    logo.alt = team?.name ? `${team.name} 队标` : '';
    const officialRadiant = state.winProbability?.officialRaw;
    const probability = Number.isFinite(officialRadiant)
      ? side === 'radiant' ? officialRadiant : Math.round((100 - officialRadiant) * 10) / 10
      : null;
    const winRate = $('team-win-rate');
    if (winRate) {
      winRate.hidden = probability === null;
      if (probability !== null) winRate.textContent = probabilityText(probability);
    }
    const teamPause = $('team-pause');
    const teamPauseTime = $('team-pause-time');
    if (teamPause) {
      const remaining = state.pause?.remainingMs?.[side];
      const visible = state.pause?.active === true && state.pause?.assignedSide === side;
      teamPause.hidden = !visible;
      teamPause.className = `team-pause-inline ${side}${Number.isFinite(remaining) && remaining < 0 ? ' overtime' : ''}`;
      teamPause.setAttribute('aria-hidden', visible ? 'false' : 'true');
      if (teamPauseTime && Number.isFinite(remaining)) teamPauseTime.textContent = pauseClock(remaining);
      const teamBadge = $('team-badge');
      if (teamBadge) {
        teamBadge.className = `team-badge ${side}${visible ? ' paused' : ''}${logo.hidden ? ' no-logo' : ''}`;
        teamBadge.style.width = `${94 + Math.max(layout.width, 44)}px`;
      }
    }
  }
  if (typeof document.querySelectorAll === 'function') {
    for (const control of document.querySelectorAll('.team-control')) {
      const team = state.teams?.[control.dataset.side];
      if (!team) continue;
      const selectionStatus=control.querySelector('.team-selection-status');
      if(selectionStatus) selectionStatus.textContent=`${team.selectionSource ?? '自动读取'} · 识别：${team.detectedName ?? '未提供'} · 编号：${team.teamId ?? '未提供'}`;
      const input = control.querySelector('.team-name-input');
      if (document.activeElement !== input) input.value = team.override ?? '';
      const abbreviationInput = control.querySelector('.team-abbreviation-input');
      if (document.activeElement !== abbreviationInput) abbreviationInput.value = team.abbreviationOverride ?? '';
      control.querySelector('.detected-team-name').textContent = `识别：${team.detectedName ?? '未提供'} · 全名：${team.name}`;
      control.querySelector('.team-display-name').textContent = `画面显示：${team.displayName}`;
      control.querySelector('.team-logo-remove').disabled = !team.logoUrl;
      control.querySelector('.team-logo-status').textContent = team.logoUrl
        ? '队标已上传'
        : '尚未上传队标';
      const preview = control.querySelector('.team-logo-preview');
      preview.hidden = !team.logoUrl;
      if (team.logoUrl && preview.getAttribute('src') !== team.logoUrl) preview.src = team.logoUrl;
    }
  }
  if ($('event-title-preview')) $('event-title-preview').textContent = state.eventTitle ?? 'ZM电竞';
  if ($('event-title-input') && document.activeElement !== $('event-title-input')) $('event-title-input').value = state.eventTitle ?? '';
  const pause = state.pause;
  if (pause) {
    const names = { radiant: state.teams?.radiant?.displayName ?? '天辉', dire: state.teams?.dire?.displayName ?? '夜魇' };
    const sourceText = pause.assignmentSource === 'gsi-event' ? 'GSI 自动识别'
      : pause.assignmentSource?.startsWith('manual') ? '导播确认' : '待确认';
    for (const side of ['radiant', 'dire']) {
      const name = names[side];
      const remaining = pause.remainingMs?.[side];
      if ($(`pause-${side}-name`)) $(`pause-${side}-name`).textContent = name;
      if ($(`pause-${side}-time`)) $(`pause-${side}-time`).textContent = pauseClock(remaining);
      if ($(`pause-overlay-${side}-name`)) $(`pause-overlay-${side}-name`).textContent = name;
      if ($(`pause-overlay-${side}-time`)) $(`pause-overlay-${side}-time`).textContent = pauseClock(remaining);
      const overlayTeam = $(`pause-overlay-${side}`);
      if (overlayTeam) overlayTeam.className = `pause-overlay-team ${side}${pause.active && pause.assignedSide === side ? ' active' : ''}${remaining < 0 ? ' overtime' : ''}`;
      const controlTeam = document.querySelector?.(`.pause-team.${side}`);
      if (controlTeam) controlTeam.className = `pause-team ${side}${pause.active && pause.assignedSide === side ? ' active' : ''}${remaining < 0 ? ' overtime' : ''}`;
    }
    if ($('pause-status')) {
      const last = pause.lastPause;
      $('pause-status').textContent = pause.active
        ? pause.assignedSide
          ? `比赛已暂停 · ${sourceText}：${names[pause.assignedSide]} · 本次 ${pauseClock(pause.elapsedMs)}`
          : `比赛已暂停 · 暂停方待确认 · 本次 ${pauseClock(pause.elapsedMs)}（尚未扣除）`
        : last
          ? `比赛进行中 · 上次暂停 ${pauseClock(last.durationMs)} · ${last.side ? names[last.side] : '暂停方未识别，尚未扣除'}`
          : `比赛进行中 · 双方各有 15:00${pause.eventsProviderDetected ? ' · 已收到 events 数据' : ' · 尚未收到 events 数据'}`;
    }
    if ($('pause-diagnostics')) $('pause-diagnostics').textContent = JSON.stringify({
      eventsProviderDetected: pause.eventsProviderDetected,
      active: pause.active,
      assignedSide: pause.assignedSide,
      assignmentSource: pause.assignmentSource,
      evidence: pause.evidence,
      lastPause: pause.lastPause,
      rawEvents: pause.rawEvents
    }, null, 2);
    if ($('pause-overlay')) {
      $('pause-overlay').hidden = state.matchVisible !== true || !pause.active;
      $('pause-overlay-status').textContent = pause.assignedSide
        ? `${sourceText} · ${names[pause.assignedSide]}暂停 · 本次 ${pauseClock(pause.elapsedMs)}`
        : `正在识别暂停方 · 本次 ${pauseClock(pause.elapsedMs)}`;
    }
  }
  const stage = displayStage(state.clockTime);
  if ($('scoreboard')) {
    $('scoreboard').hidden = state.matchVisible !== true || stage === 'hidden';
    $('scoreboard').className = `scoreboard stage-${stage}`;
  }
  renderSelected(state.selectedHero);
  if ($('status')) {
    const status = state.status === 'waiting' ? '等待 Dota 2 GSI 数据…' : state.status === 'stale' ? '数据已停止更新' : '实时数据';
    $('status').textContent = `${status} · 比赛时钟 ${matchClock(state.clockTime)} · 已识别 ${state.players.length}/10 名选手`;
  }
  if ($('players')) {
    const players = stage === 'last-hits' ? [...state.players].sort((a, b) =>
      (b.lastHits ?? -Infinity) - (a.lastHits ?? -Infinity) ||
      (b.denies ?? -Infinity) - (a.denies ?? -Infinity) || a.id.localeCompare(b.id)) : state.players;
    const maxWorth = Math.max(1, ...players.map(p => p.netWorth ?? 0));
    const tbody = $('players');
    const currentIds = new Set(players.map(p => p.id));
    for (const [id, row] of rows) {
      if (!currentIds.has(id)) { row.tr.remove(); rows.delete(id); }
    }
    players.forEach((player, index) => {
      let row = rows.get(player.id);
      if (!row) { row = createRow(); rows.set(player.id, row); }
      updateRow(row, player, maxWorth, stage);
      // Keep the same image elements mounted; move a row only when its rank changes.
      if (tbody.children[index] !== row.tr) tbody.insertBefore(row.tr, tbody.children[index] ?? null);
    });
  }
  if ($('diagnostics')) {
    $('diagnostics').textContent = JSON.stringify({ receivedAt: state.receivedAt && new Date(state.receivedAt).toLocaleString(), gameTime: state.gameTime, clockTime: state.clockTime, matchId: state.matchId, ...state.diagnostics }, null, 2);
  }
}

const titleForm = $('event-title-form');
if (titleForm) titleForm.addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('event-title-message');
  try {
    const response = await fetch('/api/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventTitle: $('event-title-input').value })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? '保存失败');
    message.textContent = '已保存，直播画面会自动更新';
    refresh();
  } catch (error) { message.textContent = error.message; }
});

async function updatePause(path, body = {}) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? '暂停计时设置失败');
  await refresh();
}

if ($('pause-status')) {
  for (const button of document.querySelectorAll('[data-pause-side]')) {
    button.addEventListener('click', async () => {
      try { await updatePause('/api/pause/assign', { side: button.dataset.pauseSide }); }
      catch (error) { $('pause-status').textContent = error.message; }
    });
  }
  $('pause-reset').addEventListener('click', async () => {
    if (!window.confirm('确定把双方暂停时间都重置为 15:00，并清除本场暂停记录吗？')) return;
    try { await updatePause('/api/pause/reset'); }
    catch (error) { $('pause-status').textContent = error.message; }
  });
}

if (typeof document.querySelectorAll === 'function') {
  for (const control of document.querySelectorAll('.team-control')) {
    const side = control.dataset.side;
    const message = control.querySelector('.team-message');
    control.querySelector('.team-name-form').addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const response = await fetch(`/api/teams/${side}`, { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: control.querySelector('.team-name-input').value }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? '保存失败');
        message.textContent = '本场战队名称已保存；下一场会自动清空';
        refresh();
      } catch (error) { message.textContent = error.message; }
    });
    control.querySelector('.team-abbreviation-form').addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const response = await fetch(`/api/team-abbreviations/${side}`, { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ abbreviation: control.querySelector('.team-abbreviation-input').value }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? '保存失败');
        message.textContent = '队名缩写已保存';
        refresh();
      } catch (error) { message.textContent = error.message; }
    });
    control.querySelector('.team-logo-input').addEventListener('change', async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const response = await fetch(`/api/team-logos/${side}`, { method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? '上传失败');
        message.textContent = '队标已上传';
        refresh();
      } catch (error) { message.textContent = error.message; }
      event.target.value = '';
    });
    control.querySelector('.team-logo-remove').addEventListener('click', async () => {
      try {
        const response = await fetch(`/api/team-logos/${side}`, { method: 'DELETE' });
        if (!response.ok) throw new Error('删除失败');
        message.textContent = '队标已删除';
        refresh();
      } catch (error) { message.textContent = error.message; }
    });
  }
}

async function refresh() {
  try {
    const library = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('library') : null;
      const response = await fetch('/api/state' + (library ? '?library=' + encodeURIComponent(library)
        + (document.body?.dataset?.preview === 'true' ? '&preview=1&side=' + document.body.dataset.side : '') : ''), { cache: 'no-store' });
    if (!response.ok) throw new Error('State request failed');
    let state=await response.json();
    if(typeof globalThis.hudPreviewState==='function')state=globalThis.hudPreviewState(state);
    if(document.body?.dataset?.page==='team'&&document.body?.dataset?.preview==='true'&&teamPreviewPause!==null)state={...state,pause:{...state.pause,active:teamPreviewPause,assignedSide:teamPreviewPause?document.body.dataset.side:null}};
    globalThis.hudState=state;
    render(state);
  }
  catch {
    for (const id of ['team-badge', 'scoreboard', 'pause-overlay']) {
      if ($(id)) $(id).hidden = true;
    }
    if ($('status')) $('status').textContent = '本地服务连接失败';
  }
}

refresh();
setInterval(refresh, 500);
