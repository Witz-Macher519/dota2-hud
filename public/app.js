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
function teamWinPercent(state, side) {
  const value = state.winProbability?.officialRaw;
  if (!Number.isFinite(value)) return null;
  const radiant = Math.round(value);
  return side === 'dire' ? 100 - radiant : radiant;
}

const probabilityText = value => value === null ? '—' : `${value}%`;
const pauseClock = milliseconds => {
  if (!Number.isFinite(milliseconds)) return '—';
  const total = Math.ceil(Math.abs(milliseconds) / 1000);
  const value = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  return milliseconds < 0 ? `超时 ${value}` : value;
};
const pauseTimerText = pause => pauseClock(pause.mode === 'countup'
  ? Math.floor(pause.elapsedMs / 1000) * 1000 : pause.countdownMs);
let teamPreviewPause=null;
if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('message',event=>{if(typeof parent!=='undefined'&&event.source===parent&&event.origin===location.origin&&document.body?.dataset?.preview==='true'&&event.data?.type==='team-preview-pause'&&typeof event.data.active==='boolean'){teamPreviewPause=event.data.active;refresh();}});
const rows = new Map();
const opponentSlots = [];
const displayColumns = state => state.previewColumns ?? (
  (Number.isFinite(state.clockTime)
    ? state.observerSettings?.stages?.findLast(stage => stage.startSeconds <= state.clockTime)?.columns
    : undefined) ?? state.observerSettings?.bpColumns ?? []);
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
  const netWorthChange = document.createElement('td');
  netWorthChange.className = 'net-worth-change';
  tr.append(hero, lastHits, level, netWorth, buyback, netWorthChange);
  return { tr, portrait, lastHits, badge, levelNumber, fill, amount, buyback, buybackLabel, buybackReason, netWorthChange };
}

function renderLevel(badge, number, player) {
  number.textContent = fmt(player.level);
  badge.title = Number.isFinite(player.xpProgress) ? `本级经验 ${Math.round(player.xpProgress * 100)}%` : '暂无经验进度';
  badge.style.setProperty('--xp-progress', `${Math.round((player.xpProgress ?? 0) * 1000) / 10}%`);
}

function renderBuyback(status, label, reason) {
  label.textContent = status?.available === null || status?.available === undefined ? '—' : status.available ? '是' : '否';
  if (status?.available === false && status.cooldown > 0) {
    reason.textContent = `（CD${countdown(status.cooldown)}）`;
    reason.className = 'buyback-reason';
  } else if (status?.available === false && status.deficit > 0) {
    reason.textContent = `（-${fmt(status.deficit)}）`;
    reason.className = 'buyback-reason deficit';
  } else {
    reason.textContent = '';
    reason.className = 'buyback-reason';
  }
}

function updateRow(row, player, maxWorth, stage) {
  const status = player.buyback;
  row.tr.className = `${player.team === 'Radiant' ? 'radiant' : 'dire'}${stage.includes('buyback') && status?.available === true ? ' buyback-ready' : ''}`;
  updatePortrait(row.portrait, player.hero);
  row.lastHits.textContent = [player.lastHits, player.denies].map(fmt).join(' / ');
  renderLevel(row.badge, row.levelNumber, player);
  row.fill.style.width = `${Math.max(0, (player.netWorth ?? 0) / maxWorth) * 100}%`;
  row.amount.textContent = fmt(player.netWorth);
  const change = player.netWorthChange5m;
  row.netWorthChange.textContent = Number.isFinite(change) ? (change > 0 ? '+' : '') + fmt(change) : '—';
  row.netWorthChange.title = Number.isFinite(change) ? '过去五分钟净资产变化' : '没有可用的五分钟前数据';
  row.buyback.className = `buyback${status?.available === true ? ' available' : ''}`;
  renderBuyback(status, row.buybackLabel, row.buybackReason);
}

function renderTeamBadge(root, side, state, previewPause) {
  const field = name => root.querySelector('[data-team-field="' + name + '"], #' + name);
  const badge = field('team-badge');
  if (!badge) return;
  badge.hidden = state.matchVisible !== true && document.body?.dataset?.preview !== 'true';
  if (field('team-name')) {
    const team = state.teams?.[side];
    const displayName = team?.displayName ?? (side === 'radiant' ? '天辉' : '夜魇');
    const layout = teamNameLayouts(state)[side];
    const visibleName = layout.lines.join('\n');
    if (field('team-name').textContent !== visibleName) field('team-name').textContent = visibleName;
    const fontSize = `${layout.fontSize}px`;
    if (field('team-name').style.fontSize !== fontSize) field('team-name').style.fontSize = fontSize;
    field('team-name').style.width = `${layout.width}px`;
    const copy = field('team-copy');
    if (copy) { copy.style.width = `${layout.width}px`; copy.style.flexBasis = `${layout.width}px`; }
    field('team-name').className = layout.lines.length === 2 ? 'team-name two-lines' : 'team-name';
    field('team-name').title = team?.name ?? '';
    const logo = field('team-logo');
    logo.hidden = !team?.logoUrl;
    if (team?.logoUrl && logo.getAttribute('src') !== team.logoUrl) logo.src = team.logoUrl;
    logo.alt = team?.name ? `${team.name} 队标` : '';
    const probability = teamWinPercent(state, side);
    const winRate = field('team-win-rate');
    if (winRate) {
      winRate.hidden = probability === null;
      if (probability !== null) winRate.textContent = probabilityText(probability);
    }
    const teamPause = field('team-pause');
    const teamPauseTime = field('team-pause-time');
    if (teamPause) {
      const pause = state.pause;
      const visible = pause?.active === true && (previewPause || !pause.assignedSide || pause.assignedSide === side);
      teamPause.hidden = !visible;
      teamPause.setAttribute('aria-hidden', visible ? 'false' : 'true');
      if (visible && teamPauseTime) {
        teamPause.firstElementChild.textContent = pause.mode === 'countup' ? '暂停计时' : '暂停剩余';
        teamPauseTime.textContent = pauseTimerText(pause);
      }
      const teamBadge = field('team-badge');
      if (teamBadge) {
        teamBadge.className = `team-badge ${side}${visible ? ' paused' : ''}${logo.hidden ? ' no-logo' : ''}`;
        teamBadge.style.width = `${94 + Math.max(layout.width, 44)}px`;
      }
    }
  }
}

function render(state) {
  if ($('league-status')) $('league-status').textContent = state.diagnostics?.topLevel?.includes('league')
    ? '已读取赛事队伍数据'
    : '未收到赛事队伍数据，可手动填写';
  const sampleWinRate = $('team-preview-sample');
  if (sampleWinRate) sampleWinRate.hidden = state.previewMatchActive;
  if ($('control-win-radiant')) $('control-win-radiant').textContent = probabilityText(teamWinPercent(state, 'radiant'));
  if ($('control-win-dire')) $('control-win-dire').textContent = probabilityText(teamWinPercent(state, 'dire'));
  const side = document.body?.dataset?.side;
  if (side) renderTeamBadge(document.body, side, state, teamPreviewPause === true);
  for (const root of document.querySelectorAll?.('[data-hud-component="radiant"],[data-hud-component="dire"]') ?? []) {
    renderTeamBadge(root, root.dataset.hudComponent, state, false);
  }
  if (typeof document.querySelectorAll === 'function') {
    for (const control of document.querySelectorAll('.team-control')) {
      const team = state.teams?.[control.dataset.side];
      if (!team) continue;
      const autoName = control.querySelector('.detected-live-name');
      if (autoName) {
        autoName.textContent = state.status === 'live' && team.detectedName ? team.detectedName : '等待识别';
        const upload = control.querySelector('.detected-logo-input');
        upload.dataset.teamKey = team.detectedLogoKey ?? '';
        upload.disabled = !team.detectedLogoKey;
        const detectedLogo = control.querySelector('.detected-logo-image');
        detectedLogo.hidden = !team.detectedLogoUrl;
        if (team.detectedLogoUrl && detectedLogo.getAttribute('src') !== team.detectedLogoUrl) {
          detectedLogo.src = team.detectedLogoUrl;
        }
      }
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
  if ($('event-title-preview')) $('event-title-preview').textContent = state.eventTitle ?? 'XX杯小组赛 天辉V夜魇';
  const eventInput = $('event-title-input');
  if (eventInput && !eventInput.dataset.dirty && document.activeElement !== eventInput) {
    eventInput.value = state.eventTitle ?? '';
  }
  const pause = state.pause;
  if (pause) {
    const timer = $('pause-countdown');
    if (timer) {
      if (timer.tagName !== 'OUTPUT') timer.hidden = state.matchVisible !== true || !pause.active;
      timer.textContent = pause.active ? pauseTimerText(pause) : '等待游戏暂停';
    }
  }
  const columns = displayColumns(state);
  if ($('scoreboard')) {
    $('scoreboard').hidden = (state.matchVisible !== true && state.battleDataVisible !== true) || !columns.length;
    $('scoreboard').dataset.columns = columns.join(' ');
  }
  renderSelected(state.selectedHero);
  if ($('status')) {
    const status = state.status === 'waiting' ? '等待 Dota 2 GSI 数据…' : state.status === 'stale' ? '数据已停止更新' : '实时数据';
    $('status').textContent = `${status} · 比赛时钟 ${matchClock(state.clockTime)} · 已识别 ${state.players.length}/10 名选手`;
  }
  if ($('players')) {
    const players = columns.includes('last-hits') && !columns.includes('net-worth') ? [...state.players].sort((a, b) =>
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
      updateRow(row, player, maxWorth, columns);
      // Keep the same image elements mounted; move a row only when its rank changes.
      if (tbody.children[index] !== row.tr) tbody.insertBefore(row.tr, tbody.children[index] ?? null);
    });
  }
  if ($('diagnostics')) {
    $('diagnostics').textContent = JSON.stringify({ receivedAt: state.receivedAt && new Date(state.receivedAt).toLocaleString(), gameTime: state.gameTime, clockTime: state.clockTime, matchId: state.matchId, ...state.diagnostics }, null, 2);
  }
}

const titleForm = $('event-title-form');
$('event-title-input')?.addEventListener('input', event => { event.target.dataset.dirty = '1'; });
if (titleForm) titleForm.addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('event-title-message');
  const input = $('event-title-input');
  const draft = input.value;
  try {
    const response = await fetch('/api/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventTitle: draft })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? '保存失败');
    if (input.value === draft) {
      input.value = result.eventTitle;
      delete input.dataset.dirty;
    }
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

function paintPreviewBackground(layout) {
  const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  if (query.get('layoutCrop') !== '1') return;
  const body = document.body;
  const panel = layout?.panels?.[body.dataset.side ?? 'economy'];
  if (!panel || !(panel.scale > 0)) return;
  body.dataset.layoutCrop = 'true';
  const width = body.dataset.side ? 380 : 460;
  const height = body.dataset.side ? 150 : 540;
  const scale = Math.min(panel.scale, 1920 / width, 1080 / height);
  const x = Math.min(panel.x, 1920 - width * scale);
  const y = Math.min(panel.y, 1080 - height * scale);
  body.style.backgroundSize = 1920 / scale + 'px ' + 1080 / scale + 'px';
  body.style.backgroundPosition = -x / scale + 'px ' + -y / scale + 'px';
}

async function refresh() {
  try {
    const library = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('library') : null;
      const response = await fetch('/api/state' + (library ? '?library=' + encodeURIComponent(library)
        + (document.body?.dataset?.preview === 'true' ? '&preview=1&side=' + document.body.dataset.side : '') : ''), { cache: 'no-store' });
    if (!response.ok) throw new Error('State request failed');
    let state = await response.json();
    if(typeof globalThis.hudPreviewState==='function')state=globalThis.hudPreviewState(state);
    if(!state.previewMatchActive&&document.body?.dataset?.page==='team'&&document.body?.dataset?.preview==='true'&&teamPreviewPause!==null)state={...state,pause:{...state.pause,active:teamPreviewPause,assignedSide:teamPreviewPause?document.body.dataset.side:null}};
    paintPreviewBackground(state.hudLayout);
    globalThis.hudState=state;
    if (!globalThis.hudScene?.editor) globalThis.hudScene?.apply(state.hudLayout);
    render(state);
    globalThis.hudDetailPanel?.(state);
    globalThis.hudRoshanPanel?.(state);
  }
  catch {
    globalThis.hudDetailPanel?.(null);
    globalThis.hudRoshanPanel?.(null);
    for (const id of ['team-badge', 'scoreboard', 'pause-countdown']) {
      if ($(id)?.tagName === 'OUTPUT') $(id).textContent = '连接失败';
      else if ($(id)) $(id).hidden = true;
    }
    for (const badge of document.querySelectorAll?.('[data-team-field="team-badge"]') ?? []) badge.hidden = true;
    if ($('status')) $('status').textContent = '本地服务连接失败';
  }
}

refresh();
setInterval(refresh, 500);
