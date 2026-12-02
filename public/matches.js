'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const list = $('match-list');
  const replayRecords = $('replay-records');
  const replayList = $('replay-list');
  const message = text => { $('match-message').textContent = text; };
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const inputDateFormat = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const pageSize = 24;
  let games = [], groups = [], replays = [], currentRecordId = null, editingId;
  let visibleCount = pageSize, replayCount = pageSize, signature = null, busy = false, pending = false;

  function node(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined) el.textContent = value;
    return el;
  }

  function actionButton(label, action) {
    const button = node('button', 'match-card-action', label);
    button.type = 'button';
    button.addEventListener('click', action);
    return button;
  }

  function formatDuration(seconds) {
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  function inputTime(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return '';
    const p = Object.fromEntries(inputDateFormat.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second;
  }

  async function request(url, body) {
    const options = body === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? '读取观战记录失败');
    return data;
  }

  async function save(url, body, success) {
    if (busy) return;
    busy = true;
    try {
      ({ games, groups, replays, currentRecordId } = await request(url, body));
      render(true);
      message(success);
    } catch (error) { message(error.message); }
    finally { busy = false; }
  }

  function edit(game, focus = true) {
    editingId = game.id;
    $('match-id').value = game.matchId ?? '';
    $('match-source').value = game.source === 'replay' ? 'replay' : 'live';
    $('match-radiant').value = game.radiant?.name ?? '';
    $('match-dire').value = game.dire?.name ?? '';
    $('match-winner').value = game.winner ?? '';
    $('match-started').value = inputTime(game.startedAt);
    $('match-duration').value = Number.isFinite(game.durationSeconds) ? formatDuration(game.durationSeconds) : '';
    $('match-manual').open = true;
    if (focus) $('match-id').focus();
  }

  function heroIcon(pick) {
    const item = node('span', 'match-hero');
    const hero = pick?.hero;
    const fallback = node('span', 'match-hero-fallback', '?');
    fallback.setAttribute('aria-hidden', 'true');
    item.append(fallback);
    if (typeof hero === 'string' && /^[a-z][a-z0-9_ ]{0,59}$/.test(hero)) {
      const img = node('img');
      img.alt = hero;
      img.width = 32;
      img.height = 32;
      img.loading = 'lazy';
      img.addEventListener('error', () => { img.hidden = true; });
      img.src = '/hero-icons/' + hero.replaceAll(' ', '_') + '.png';
      item.title = hero;
      item.append(img);
    } else {
      item.title = '未读取到英雄';
    }
    item.setAttribute('aria-label', item.title);
    return item;
  }

  function playerRow(player) {
    const row = node('li', 'match-player');
    const name = node('span', 'match-player-name', player?.name || '—');
    if (player?.name) name.title = player.name;
    const steamId = node('small', 'match-player-steamid', player?.steamId || '—');
    if (player?.steamId) steamId.title = 'Steam ID ' + player.steamId;
    const stats = ['kills', 'deaths', 'assists'].map(key => Number.isSafeInteger(player?.[key]) ? player[key] : '—');
    const kda = node('span', 'match-player-kda', stats.every(value => value === '—') ? '—' : stats.join(' / '));
    kda.title = '击杀 / 死亡 / 助攻';
    row.append(heroIcon(player), name, steamId, kda);
    return row;
  }

  function teamBlock(game, side, sideLabel) {
    const team = game[side] ?? {};
    const block = node('section', 'match-side ' + side);
    const header = node('header', 'match-side-header');
    const name = node('h3', 'match-team-name', team.name || sideLabel);
    name.title = name.textContent;
    header.append(node('span', 'match-side-label', sideLabel), name);
    if (game.winner) {
      const won = game.winner === side;
      const result = node('span', 'match-outcome ' + (won ? 'won' : 'lost'), won ? 'WIN' : 'LOSE');
      result.lang = 'en';
      header.append(result);
    }
    const kills = node('span', 'match-kills', Number.isSafeInteger(team.kills) ? team.kills : '—');
    kills.title = '队伍击杀';
    header.append(kills);
    const lineup = node('ul', 'match-lineup');
    lineup.setAttribute('aria-label', sideLabel + '英雄阵容');
    for (let i = 0; i < 5; i++) lineup.append(playerRow(team.heroes?.[i]));
    block.append(header, lineup);
    return block;
  }

  function card(game) {
    const article = node('article', 'match-card');
    article.setAttribute('aria-label', '比赛 ' + game.matchId);
    const metadata = node('header', 'match-card-meta');
    const timestamp = game.startedAt ?? game.observedAt;
    const time = node('time', 'match-card-time',
      Number.isFinite(Date.parse(timestamp)) ? dateFormat.format(new Date(timestamp)) : '时间未知');
    if (Number.isFinite(Date.parse(timestamp))) time.dateTime = timestamp;
    metadata.append(time);
    metadata.append(node('span', 'match-duration',
      Number.isFinite(game.durationSeconds) ? '时长 ' + formatDuration(game.durationSeconds) : '时长待确认'));
    const sides = node('div', 'match-sides');
    sides.append(teamBlock(game, 'radiant', '天辉'), teamBlock(game, 'dire', '夜魇'));
    const footer = node('footer', 'match-card-footer');
    const copy = node('div', 'match-id-copy');
    const copyStatus = node('span', 'match-copy-status');
    copyStatus.setAttribute('role', 'status');
    const id = actionButton('比赛编号 ' + game.matchId, async () => {
      copyStatus.textContent = '';
      try {
        await navigator.clipboard.writeText(game.matchId);
        copyStatus.textContent = '比赛编号已复制。';
      } catch {
        copyStatus.textContent = '复制失败';
      }
    });
    copy.append(id, copyStatus);
    id.classList.add('match-id-button');
    id.title = '复制比赛编号';
    const controls = node('div', 'match-card-actions');
    controls.append(actionButton('更正', () => edit(game)), actionButton('删除', () => {
      if (confirm('删除比赛 ' + game.matchId + ' 的本地记录？')) {
        save('/api/matches/' + game.id + '/delete', {}, '已删除记录');
      }
    }));
    footer.append(copy, controls);
    article.append(metadata, sides, footer);
    return article;
  }

  function series(group, matches) {
    if (group.games.length === 1) return card(matches[0]);
    const section = node('section', 'match-series');
    const header = node('header', 'match-series-header');
    const teamsAndScore = node('h3', 'match-series-score');
    teamsAndScore.append(node('span', '', group.teamA),
      node('strong', '', group.score.join(' : ')), node('span', '', group.teamB));
    teamsAndScore.firstElementChild.title = group.teamA;
    teamsAndScore.lastElementChild.title = group.teamB;
    header.append(teamsAndScore);
    if (group.pending) header.append(node('small', '', group.pending + ' 场胜负待确认'));
    const cards = node('div', 'match-series-cards');
    cards.append(...matches.map(card));
    section.append(header, cards);
    return section;
  }

  function render(force = false) {
    const query = $('match-search').value.trim().toLowerCase();
    const matchesQuery = game => [game.matchId, game.radiant?.name, game.dire?.name]
      .some(value => String(value ?? '').toLowerCase().includes(query));
    const found = groups.map(group => ({
      group,
      matches: group.games.filter(matchesQuery)
    })).filter(entry => entry.matches.length);
    const count = found.reduce((total, entry) => total + entry.matches.length, 0);
    const visible = [];
    let shown = 0;
    for (const entry of found) {
      if (shown >= visibleCount) break;
      visible.push(entry);
      shown += entry.matches.length;
    }
    $('match-count').textContent = query ? count + ' 场匹配' : games.length + ' 场本地记录';
    $('match-more').hidden = shown >= count;
    const matchingReplays = replayRecords.open ? replays.filter(matchesQuery) : [];
    const visibleReplays = matchingReplays.slice(0, replayCount);
    $('replay-more').hidden = visibleReplays.length >= matchingReplays.length;
    const next = JSON.stringify([query, visible, replayRecords.open, visibleReplays]);
    if (!force && (signature === next || list.contains(document.activeElement) || replayList.contains(document.activeElement))) return;
    signature = next;
    list.replaceChildren(...visible.map(({ group, matches }) => series(group, matches)));
    if (!visible.length) list.append(node('p', 'match-empty', query ? '未找到匹配的比赛。' : '当前还没有比赛记录。'));
    replayList.replaceChildren(...visibleReplays.map(card));
    if (replayRecords.open && !visibleReplays.length) {
      replayList.append(node('p', 'match-empty', query ? '未找到匹配的录像。' : '当前还没有录像记录。'));
    }
  }

  $('match-search').addEventListener('input', () => { visibleCount = replayCount = pageSize; render(true); });
  $('match-more').addEventListener('click', () => { visibleCount += pageSize; render(true); });
  $('replay-more').addEventListener('click', () => { replayCount += pageSize; render(true); });
  replayRecords.addEventListener('toggle', () => render(true));
  $('match-use-current').addEventListener('click', async () => {
    try {
      const state = await request('/api/state');
      const existing = [...games, ...replays].find(game => game.id === currentRecordId && game.matchId === String(state.matchId));
      if (!/^[1-9]\d{0,19}$/.test(String(state.matchId ?? ''))) throw new Error('尚未读取到有效比赛编号');
      edit(existing ?? { matchId: state.matchId, ...state.teams }, false);
    } catch (error) { message(error.message); }
  });
  $('match-form').addEventListener('submit', event => {
    event.preventDefault();
    const started = $('match-started').value;
    const localTime = started ? new Date(started) : null;
    if (localTime && !Number.isFinite(localTime.getTime())) {
      message('请输入有效的比赛时间');
      return;
    }
    const rawDuration = $('match-duration').value;
    const [minutes, seconds] = rawDuration.split(':').map(Number);
    save('/api/matches', {
      id: editingId, source: $('match-source').value,
      matchId: $('match-id').value.trim(), radiant: $('match-radiant').value, dire: $('match-dire').value,
      winner: $('match-winner').value || null, startedAt: localTime?.toISOString() ?? null,
      durationSeconds: rawDuration ? minutes * 60 + seconds : null
    }, '记录已保存');
  });

  async function refresh() {
    if (pending || busy) return;
    pending = true;
    try {
      const snapshot = await request('/api/matches');
      if (!busy) { ({ games, groups, replays, currentRecordId } = snapshot); render(); }
    } catch (error) { message(error.message); }
    finally { pending = false; }
  }
  refresh();
  setInterval(refresh, 2000);
})();
