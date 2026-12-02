'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HudModel, officialRadiantWinProbability } = require('../src/model');
const { createServer } = require('../src/server');

function sample(gameTime, increase = 0) {
  const player = { team2: {}, team3: {} };
  const hero = { team2: {}, team3: {} };
  for (let i = 0; i < 10; i++) {
    const team = i < 5 ? 'team2' : 'team3';
    player[team][`player${i}`] = { kills: i, deaths: 1, assists: 2, last_hits: 40 + i, denies: 3, net_worth: 1000 + i * 100 + increase };
    hero[team][`player${i}`] = { name: `npc_dota_hero_test_${i}`, level: i + 1 };
  }
  return { provider: { name: 'Dota 2' }, map: { matchid: 'demo-match', game_time: gameTime, clock_time: gameTime }, player, hero };
}

test('observer-shaped payload maps ten players and sorts by net worth', () => {
  const model = new HudModel();
  model.ingest(sample(0));
  const state = model.snapshot();
  assert.equal(state.eventTitle, 'XX杯小组赛 天辉V夜魇');
  assert.equal(state.players.length, 10);
  assert.equal(state.players[0].id, 'team3:player9');
  assert.equal(state.players[0].level, 10);
  assert.equal(state.players[0].kills, 9);
  assert.equal(state.players[0].lastHits, 49);
  assert.equal(state.players[0].netWorth, 1900);
  assert.equal(state.diagnostics.observedFields.player.net_worth, 10);
});

test('audience switch uses the visible match clock, distinct from elapsed game time', () => {
  const payload = sample(23);
  payload.map.clock_time = -79;
  const model = new HudModel();
  model.ingest(payload);
  assert.equal(model.snapshot().gameTime, 23);
  assert.equal(model.snapshot().clockTime, -79);
});

test('pause clock automatically maps a GSI pause player id to the correct team', () => {
  const model = new HudModel();
  const playing = sample(100);
  playing.map.paused = false;
  model.ingest(playing, 1000);

  const paused = sample(100);
  paused.map.paused = true;
  paused.events = [{ event_type: 'dota_pause_event', player_id: 7 }];
  model.ingest(paused, 2000);
  let state = model.snapshot(7000).pause;
  assert.equal(state.active, true);
  assert.equal(state.assignedSide, 'dire');
  assert.equal(state.assignmentSource, 'gsi-event');
  assert.equal(state.remainingMs.dire, 895000);
  assert.equal(state.remainingMs.radiant, 900000);

  const resumed = sample(101);
  resumed.map.paused = false;
  model.ingest(resumed, 12000);
  state = model.snapshot(12000).pause;
  assert.equal(state.active, false);
  assert.equal(state.remainingMs.dire, 890000);
  assert.equal(state.lastPause.side, 'dire');

  model.assignPause('radiant');
  state = model.snapshot(12000).pause;
  assert.equal(state.remainingMs.dire, 900000);
  assert.equal(state.remainingMs.radiant, 890000);
  assert.equal(state.lastPause.source, 'manual-correction');
});

test('replay generic_event data identifies the player who paused', () => {
  const model = new HudModel();
  const playing = sample(1396);
  playing.map.paused = false;
  model.ingest(playing, 1000);

  const paused = sample(1396);
  paused.map.paused = true;
  paused.events = [{
    game_time: 1396,
    event_type: 'generic_event',
    data: JSON.stringify({
      type: 'CHAT_MESSAGE_PAUSED',
      value: 0,
      playerid1: 8,
      playerid2: -1,
      time: 534.899902
    })
  }];
  model.ingest(paused, 2000);

  const state = model.snapshot(7000).pause;
  assert.equal(state.active, true);
  assert.equal(state.assignedSide, 'dire');
  assert.equal(state.assignmentSource, 'gsi-event');
  assert.equal(state.evidence.source, 'events[0].data');
  assert.equal(state.evidence.resolution.field, 'playerid1');
  assert.equal(state.evidence.resolution.playerId, 8);
});

test('unknown pause player is recorded without charging either team', () => {
  const model = new HudModel();
  const playing = sample(100);
  playing.map.paused = false;
  model.ingest(playing, 1000);
  const paused = sample(100);
  paused.map.paused = true;
  paused.events = [{ event_type: 'generic_event', message: 34, userid: 4567 }];
  model.ingest(paused, 2000);
  assert.equal(model.snapshot(5000).pause.assignedSide, null);
  const resumed = sample(101);
  resumed.map.paused = false;
  model.ingest(resumed, 8000);
  let state = model.snapshot(8000).pause;
  assert.equal(state.lastPause.side, null);
  assert.deepEqual(state.remainingMs, { radiant: 900000, dire: 900000 });
  model.assignPause('dire');
  state = model.snapshot(8000).pause;
  assert.equal(state.remainingMs.dire, 894000);
});

test('pause balances persist for the same match and reset for a new match', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-pause-'));
  const pausePath = path.join(directory, 'pause.json');
  try {
    const first = new HudModel({ pausePath });
    const playing = sample(100);
    playing.map.paused = false;
    first.ingest(playing, 1000);
    const paused = sample(100);
    paused.map.paused = true;
    first.ingest(paused, 2000);
    first.assignPause('radiant');
    const resumed = sample(101);
    resumed.map.paused = false;
    first.ingest(resumed, 12000);

    const restored = new HudModel({ pausePath });
    restored.ingest(resumed, 13000);
    assert.equal(restored.snapshot(13000).pause.remainingMs.radiant, 890000);
    const next = sample(0);
    next.map.matchid = 'next-match';
    next.map.paused = false;
    restored.ingest(next, 14000);
    assert.deepEqual(restored.snapshot(14000).pause.remainingMs, { radiant: 900000, dire: 900000 });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('official Dota GSI win chance uses the observed 0 to 100 percentage scale', () => {
  const payload = sample(600);
  payload.map.radiant_win_chance = 1;
  assert.equal(officialRadiantWinProbability(payload), 1);
  payload.map.radiant_win_chance = 42.4;
  assert.equal(officialRadiantWinProbability(payload), 42.4);
  payload.map.radiant_win_chance = 101;
  assert.equal(officialRadiantWinProbability(payload), null);
  delete payload.map.radiant_win_chance;
  assert.equal(officialRadiantWinProbability(payload), null);
});

test('selected hero shows five opponents and per-opponent kill counts without guessing missing data', () => {
  const payload = sample(200);
  payload.hero.team2.player0.selected_unit = true;
  payload.player.team2.player0.kill_list = { victimid_5: 2, victimid_8: { kills: 1 } };
  payload.player.team3.player6.player_slot = 5; // Not the victim id in observed GSI.
  const model = new HudModel();
  model.ingest(payload);
  const selected = model.snapshot().selectedHero;
  assert.equal(selected.id, 'team2:player0');
  assert.equal(selected.opponents.length, 5);
  assert.deepEqual(selected.opponents.map(opponent => opponent.killsAgainst), [2, 0, 0, 1, 0]);
  assert.deepEqual(model.snapshot().diagnostics.selectedUnits, ['team2:player0']);
  delete payload.player.team2.player0.kill_list;
  model.ingest(payload);
  assert.deepEqual(model.snapshot().selectedHero.opponents.map(opponent => opponent.killsAgainst), [null, null, null, null, null]);
});

test('non-hero selection keeps the last hero panel until another hero is selected', () => {
  const model = new HudModel();
  const first = sample(200);
  first.hero.team2.player0.selected_unit = true;
  first.player.team2.player0.kill_list = { victimid_5: 2 };
  model.ingest(first);
  const retained = model.snapshot().selectedHero;
  assert.equal(retained.id, 'team2:player0');

  const tower = sample(201);
  tower.player.team2.player0.kills = 99;
  model.ingest(tower);
  assert.deepEqual(model.snapshot().selectedHero, retained);
  assert.deepEqual(model.snapshot().diagnostics.selectedUnits, []);

  const nextHero = sample(202);
  nextHero.hero.team3.player5.selected_unit = true;
  model.ingest(nextHero);
  assert.equal(model.snapshot().selectedHero.id, 'team3:player5');

  const nextMatch = sample(0);
  nextMatch.map.matchid = 'next-match';
  model.ingest(nextMatch);
  assert.equal(model.snapshot().selectedHero, null);
});

test('edited tournament title survives restart and rejects empty or oversized text', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-title-'));
  const settingsPath = path.join(directory, 'settings.json');
  try {
    const first = new HudModel({ settingsPath });
    first.setEventTitle('社区赛  第一轮');
    assert.equal(first.snapshot().eventTitle, '社区赛 第一轮');
    assert.equal(new HudModel({ settingsPath }).snapshot().eventTitle, '社区赛 第一轮');
    assert.throws(() => first.setEventTitle('  '));
    assert.throws(() => first.setEventTitle('A'.repeat(81)));
    assert.equal(first.snapshot().eventTitle, '社区赛 第一轮');
  } finally {
    fs.rmSync(settingsPath, { force: true });
    fs.rmdirSync(directory);
  }
});

test('team names use real GSI names and manual overrides survive restart only for the same match', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-teams-'));
  const settingsPath = path.join(directory, 'settings.json');
  try {
    const payload = sample(100);
    payload.player.team2.player0.team_name = 'radiant';
    payload.player.team3.player5.team_name = 'Dire';
    const model = new HudModel({ settingsPath });
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.name, '天辉');
    assert.equal(model.snapshot().teams.dire.name, '夜魇');
    payload.player.team2.player0.team_name = '青龙队';
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.name, '青龙队');
    payload.league = { radiant: { team_id: 123, name: '职业天辉' }, dire: { team_id: 456, name: '职业夜魇' } };
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.name, '职业天辉');
    assert.equal(model.snapshot().teams.dire.name, '职业夜魇');
    assert.equal(model.snapshot().teams.radiant.teamId, 123);
    model.setTeamName('radiant', '  ZM  青龙  ');
    assert.equal(model.snapshot().teams.radiant.name, 'ZM 青龙');
    model.setEventTitle('周末决赛');
    const restored = new HudModel({ settingsPath });
    restored.ingest(payload);
    assert.equal(restored.snapshot().teams.radiant.name, 'ZM 青龙');
    assert.equal(restored.snapshot().eventTitle, '周末决赛');
    const nextMatch = sample(0);
    nextMatch.map.matchid = 'next-match';
    nextMatch.league = { radiant: { name: '新天辉' }, dire: { name: '新夜魇' } };
    restored.ingest(nextMatch);
    assert.equal(restored.snapshot().teams.radiant.name, '新天辉');
    assert.equal(restored.snapshot().teams.radiant.override, '');
    const afterNextRestart = new HudModel({ settingsPath });
    afterNextRestart.ingest(nextMatch);
    assert.equal(afterNextRestart.snapshot().teams.radiant.name, '新天辉');
    assert.throws(() => restored.setTeamName('dire', 'A'.repeat(41)));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a manual team name saved before GSI arrives is bound to the first match', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-pending-team-'));
  const settingsPath = path.join(directory, 'settings.json');
  try {
    const model = new HudModel({ settingsPath });
    model.setTeamName('radiant', '临时天辉');
    const current = sample(100);
    model.ingest(current);
    assert.equal(model.snapshot().teams.radiant.name, '临时天辉');
    const restored = new HudModel({ settingsPath });
    restored.ingest(current);
    assert.equal(restored.snapshot().teams.radiant.name, '临时天辉');
    const next = sample(0);
    next.map.matchid = 'another-match';
    next.league = { radiant: { name: '下一场天辉' }, dire: { name: '下一场夜魇' } };
    restored.ingest(next);
    assert.equal(restored.snapshot().teams.radiant.name, '下一场天辉');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('legacy globally saved team names do not carry into a match after upgrade', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-legacy-team-'));
  const settingsPath = path.join(directory, 'settings.json');
  try {
    fs.writeFileSync(settingsPath, JSON.stringify({ teamNameOverrides: { radiant: '上一场队名', dire: '' } }));
    const model = new HudModel({ settingsPath });
    const payload = sample(0);
    payload.league = { radiant: { name: '本场天辉' }, dire: { name: '本场夜魇' } };
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.name, '本场天辉');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('English team names use initials and ambiguous names accept a saved abbreviation', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-initials-'));
  const settingsPath = path.join(directory, 'settings.json');
  try {
    const payload = sample(100);
    payload.league = { radiant: { name: 'FuckMe' }, dire: { name: 'Dark Horse Prince' } };
    const model = new HudModel({ settingsPath });
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.displayName, 'FM');
    assert.equal(model.snapshot().teams.dire.displayName, 'DHP');
    payload.league.radiant.name = 'Fuckme';
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.displayName, 'F');
    payload.league.radiant.name = 'F u c k m e';
    model.ingest(payload);
    assert.equal(model.snapshot().teams.radiant.displayName, 'F');
    model.setTeamAbbreviation('radiant', ' fm ');
    assert.equal(model.snapshot().teams.radiant.displayName, 'FM');
    const restored = new HudModel({ settingsPath });
    restored.ingest(payload);
    assert.equal(restored.snapshot().teams.radiant.displayName, 'FM');
    payload.league.radiant.name = 'New Radiant Team';
    restored.ingest(payload);
    assert.equal(restored.snapshot().teams.radiant.displayName, 'NRT');
    payload.league.radiant.name = 'F u c k m e';
    restored.ingest(payload);
    assert.equal(restored.snapshot().teams.radiant.displayName, 'FM');
    restored.setTeamAbbreviation('radiant', '');
    assert.equal(restored.snapshot().teams.radiant.displayName, 'F');
    payload.league.dire.name = '智力斗篷';
    restored.ingest(payload);
    assert.equal(restored.snapshot().teams.dire.displayName, '智力斗篷');
    restored.setTeamAbbreviation('dire', '智斗');
    assert.equal(restored.snapshot().teams.dire.displayName, '智斗');
    const restoredAgain = new HudModel({ settingsPath });
    restoredAgain.ingest(payload);
    assert.equal(restoredAgain.snapshot().teams.dire.displayName, '智斗');
    payload.league.dire.name = '大哥被抓边笑边耍';
    restoredAgain.ingest(payload);
    assert.equal(restoredAgain.snapshot().teams.dire.displayName, '大哥被抓边笑边耍');
    payload.league.dire.name = '智力斗篷';
    restoredAgain.ingest(payload);
    assert.equal(restoredAgain.snapshot().teams.dire.displayName, '智斗');
    restoredAgain.setTeamAbbreviation('dire', '');
    assert.equal(restoredAgain.snapshot().teams.dire.displayName, '智力斗篷');
    payload.league.dire.name = '1win';
    restored.ingest(payload);
    assert.equal(restored.snapshot().teams.dire.displayName, '1W');
    assert.throws(() => restored.setTeamAbbreviation('dire', 'TOO-LONG-FOR-BADGE'));
    assert.throws(() => restored.setTeamAbbreviation('dire', '甲'.repeat(13)));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('experience ring tracks XP within the current level and handles missing/max values', () => {
  const payload = sample(100);
  payload.hero.team2.player0.level = 2;
  payload.hero.team2.player0.xp = 450; // Level 2 is 250–650 XP.
  payload.hero.team2.player1.level = 30;
  payload.hero.team2.player1.xp = 66600;
  payload.hero.team2.player2.level = 2;
  payload.hero.team2.player3.level = 2;
  payload.hero.team2.player3.xp = 100;
  payload.hero.team2.player4.level = 10;
  payload.hero.team2.player4.xp = 7330; // Just 10% into level 10 under 7.42.
  payload.hero.team3.player5.level = 10;
  payload.hero.team3.player5.xp = 8435; // 95% of the way to level 11.
  payload.hero.team3.player6.level = 11;
  payload.hero.team3.player6.xp = 8500;
  const model = new HudModel();
  model.ingest(payload);
  const byId = Object.fromEntries(model.snapshot().players.map(player => [player.id, player]));
  assert.equal(byId['team2:player0'].xpProgress, .5);
  assert.equal(byId['team2:player1'].xpProgress, 1);
  assert.equal(byId['team2:player2'].xpProgress, null);
  assert.equal(byId['team2:player3'].xpProgress, 0);
  assert.equal(byId['team2:player4'].level, 10);
  assert.equal(byId['team2:player4'].xpProgress, .1);
  assert.equal(byId['team3:player5'].xpProgress, .95);
  assert.equal(byId['team3:player6'].xpProgress, 0);
  assert.equal(model.snapshot().diagnostics.observedFields.hero.xp, 6);
});

test('buyback uses current gold, hero cost and cooldown without guessing missing fields', () => {
  const payload = sample(100);
  payload.player.team2.player0.gold = 500;
  payload.hero.team2.player0.buyback_cost = 743;
  payload.hero.team2.player0.buyback_cooldown = 0;
  payload.player.team2.player1.gold = 1000;
  payload.hero.team2.player1.buyback_cost = 743;
  payload.hero.team2.player1.buyback_cooldown = 320;
  payload.player.team2.player2.gold_reliable = 700;
  payload.player.team2.player2.gold_unreliable = 300;
  payload.hero.team2.player2.buyback_cost = 743;
  payload.hero.team2.player2.buyback_cooldown = 0;
  const model = new HudModel();
  model.ingest(payload);
  const byId = Object.fromEntries(model.snapshot().players.map(player => [player.id, player]));
  assert.deepEqual(byId['team2:player0'].buyback, { available: false, cooldown: 0, deficit: 243 });
  assert.deepEqual(byId['team2:player1'].buyback, { available: false, cooldown: 220, deficit: 0 });
  assert.deepEqual(byId['team2:player2'].buyback, { available: true, cooldown: 0, deficit: 0 });
  assert.deepEqual(byId['team2:player3'].buyback, { available: null, cooldown: null, deficit: null });
  assert.equal(model.snapshot().diagnostics.observedFields.player.gold, 2);
  assert.equal(model.snapshot().diagnostics.observedFields.hero.buyback_cost, 3);
});

test('buyback cooldown counts down against match time', () => {
  const payload = sample(100);
  payload.player.team2.player0.gold = 1000;
  payload.hero.team2.player0.buyback_cost = 743;
  payload.hero.team2.player0.buyback_cooldown = 320;
  const model = new HudModel();
  model.ingest(payload);
  let buyback = model.snapshot().players.find(player => player.id === 'team2:player0').buyback;
  assert.deepEqual(buyback, { available: false, cooldown: 220, deficit: 0 });
  model.ingest(sample(320));
  const ready = sample(321);
  ready.player.team2.player0.gold = 1000;
  ready.hero.team2.player0.buyback_cost = 743;
  ready.hero.team2.player0.buyback_cooldown = 320;
  model.ingest(ready);
  buyback = model.snapshot().players.find(player => player.id === 'team2:player0').buyback;
  assert.deepEqual(buyback, { available: true, cooldown: 0, deficit: 0 });
});

test('HTTP accepts GSI JSON and serves HUD state', async () => {
  const model = new HudModel();
  const server = createServer(model);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = await fetch(`${base}/gsi`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sample(0)) });
    assert.equal(post.status, 200);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.players.length, 10);
    const saved = await fetch(`${base}/api/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventTitle: '周末社区赛' }) });
    assert.equal(saved.status, 200);
    assert.equal((await (await fetch(`${base}/api/state`)).json()).eventTitle, '周末社区赛');
    assert.equal((await fetch(`${base}/hud`)).status, 200);
    assert.equal((await fetch(`${base}/win-probability`)).status, 200);
    assert.equal((await fetch(`${base}/pause-timer`)).status, 200);
    assert.equal((await fetch(`${base}/control`)).status, 200);
    const winSetting = await fetch(`${base}/api/win-probability`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'manual', radiant: 68, visible: true }) });
    assert.equal(winSetting.status, 404);
    const pauseAssign = await fetch(`${base}/api/pause/assign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ side: 'radiant' }) });
    assert.equal(pauseAssign.status, 400);
    assert.equal((await fetch(`${base}/api/pause/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
    for (const asset of ['heroes/axe.png', 'hero-icons/axe.png']) {
      const exists = fs.existsSync(path.join(__dirname, '../public', asset));
      const response = await fetch(`${base}/${asset}`);
      assert.equal(response.status, exists ? 200 : 404);
      if (exists) assert.equal(response.headers.get('content-type'), 'image/png');
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('separate team pages serve uploaded logos and reject unsupported files', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dota-hud-logo-'));
  const server = createServer(new HudModel(), { logoDir: directory });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/teams/radiant`)).status, 200);
    assert.equal((await fetch(`${base}/teams/dire`)).status, 200);
    const abbreviation = await fetch(`${base}/api/team-abbreviations/radiant`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ abbreviation: 'FM' }) });
    assert.equal(abbreviation.status, 200);
    assert.equal((await (await fetch(`${base}/api/state`)).json()).teams.radiant.displayName, 'FM');
    const bad = await fetch(`${base}/api/team-logos/radiant`, { method: 'POST', body: '<svg></svg>' });
    assert.equal(bad.status, 400);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH1sAAAAASUVORK5CYII=', 'base64');
    const uploaded = await fetch(`${base}/api/team-logos/radiant`, { method: 'POST', body: png });
    assert.equal(uploaded.status, 200);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.match(state.teams.radiant.logoUrl, /^\/team-logos\/radiant\.png\?v=/);
    assert.equal(state.teams.dire.logoUrl, null);
    const image = await fetch(`${base}${state.teams.radiant.logoUrl}`);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    assert.equal((await fetch(`${base}/api/team-logos/radiant`, { method: 'DELETE' })).status, 200);
    assert.equal((await fetch(`${base}${state.teams.radiant.logoUrl}`)).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('five-minute net worth uses observed match time and discards history after a seek or new match', () => {
  const model = new HudModel();
  const value = () => model.snapshot().players.find(player => player.id === 'team2:player0')?.netWorthChange5m;
  for (let second = 120; second < 420; second += 5) model.ingest(sample(second, second));
  assert.equal(value(), null, 'joining a match does not invent earlier economy');
  model.ingest(sample(420, 620));
  assert.equal(value(), 500);
  model.ingest(sample(425, 20));
  assert.equal(value(), -105, 'net worth can decrease');
  model.ingest(sample(800, 900));
  assert.equal(value(), null, 'a forward seek discards old history');
  for (let second = 805; second <= 1100; second += 5) model.ingest(sample(second, second + 100));
  assert.equal(value(), 300);
  model.ingest(sample(1095, 1200));
  assert.equal(value(), null, 'a rewind also discards old history');
  for (let second = 1100; second <= 1395; second += 5) model.ingest(sample(second, second + 100));
  assert.equal(value(), 295);
  const next = sample(1400, 1500);
  next.map.matchid = 'another-match';
  model.ingest(next);
  assert.equal(value(), null, 'a new match cannot reuse the previous match baseline');
});

test('Glyph events track team charges, cooldowns, pauses, duplicate events and replay jumps', () => {
  const model = new HudModel();
  const event = (side, clock) => ({
    event_type: 'generic_event', game_time: clock + 600,
    data: JSON.stringify({ type: 'CHAT_MESSAGE_GLYPH_USED', playerid1: side })
  });
  function ingest(clock, receivedAt, events = [], paused = false) {
    const payload = sample(clock + 600);
    Object.assign(payload.map, { clock_time: clock, game_state: 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', paused });
    model.ingest({ ...payload, events }, receivedAt);
    return model.snapshot(receivedAt).glyphs;
  }
  const full = { charges: 2, available: true, remaining: null };
  assert.deepEqual(ingest(0, 0), { radiant: full, dire: full });
  const first = event(2, 2);
  assert.deepEqual(ingest(2, 2000, [first]).radiant, { charges: 1, available: false, remaining: 7 });
  assert.deepEqual(model.snapshot(4000).glyphs.radiant, { charges: 1, available: false, remaining: 5 });
  ingest(4, 4000, [first], true);
  assert.equal(model.snapshot(8000).glyphs.radiant.remaining, 5);
  assert.deepEqual(ingest(9, 13000).radiant, { charges: 1, available: true, remaining: 353 });
  assert.deepEqual(ingest(10, 14000, [first, event(2, 10)]), {
    radiant: { charges: 0, available: false, remaining: 352 }, dire: full
  });
  for (let clock = 11; clock <= 722; clock++) {
    ingest(clock, clock * 1000 + 4000);
    if (clock === 362) assert.deepEqual(model.snapshot(clock * 1000 + 4000).glyphs.radiant,
      { charges: 1, available: true, remaining: 360 });
  }
  assert.deepEqual(model.snapshot(726000).glyphs.radiant, full);
  assert.deepEqual(ingest(415, 727000).radiant, { charges: null, available: false, remaining: null });
  assert.equal(model.snapshot(743000).glyphs, null);
  assert.deepEqual(ingest(0, 744000), { radiant: full, dire: full });
});

test('Roshan hides while alive, uses the holder team even when the other team killed Roshan, then shows the recorded respawn phase', () => {
  const model = new HudModel();
  const base = {
    map: { matchid: '1', game_state: 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS', clock_time: 100, game_time: 100 },
    player: { team2: { player0: {} }, team3: { player5: {} } },
    hero: { team2: { player0: { name: 'npc_dota_hero_axe' } }, team3: { player5: { name: 'npc_dota_hero_lina' } } }
  };
  let receivedAt = 1000;
  function ingest(gameTime, phase, remaining, items, events, paused = false, intervalMs = 1000) {
    receivedAt += intervalMs;
    model.ingest({ ...base, map: { ...base.map, game_time: gameTime, roshan_state: phase,
      roshan_state_end_seconds: remaining, paused }, items, events }, receivedAt);
    return model.snapshot(receivedAt).roshan;
  }

  assert.equal(ingest(100, 'alive', 0), null);
  const hold = { team3: { player5: { slot0: { name: 'item_aegis' } } } };
  const kill = { event_type: 'roshan_killed', killed_by_team: 2, game_time: 103 };
  const pickup = { event_type: 'aegis_picked_up', player_id: 5, game_time: 106 };
  assert.deepEqual(ingest(108, 'respawn_base', 475, hold, [kill, pickup]),
    { kind: 'aegis', side: 'dire', hero: 'lina', name: '莉娜', remaining: 298 });
  assert.equal(model.snapshot(receivedAt + 1000).roshan.remaining, 297);
  assert.deepEqual(ingest(109, 'respawn_base', 474, hold),
    { kind: 'aegis', side: 'dire', hero: 'lina', name: '莉娜', remaining: 297 });
  assert.deepEqual(ingest(110, 'respawn_base', 473),
    { kind: 'respawn', phase: 'base', remaining: 473 });
  assert.deepEqual(ingest(590, 'respawn_variable', 173),
    { kind: 'respawn', phase: 'variable', remaining: 173 });
  assert.equal(model.snapshot(receivedAt + 1000).roshan.remaining, 172);
  assert.equal(model.snapshot(receivedAt + 2000).roshan.remaining, 171);
  assert.equal(ingest(592, 'respawn_variable', 171, null, null, false, 2200).remaining, 170.8);
  assert.equal(ingest(593, 'respawn_variable', 170, null, null, true).remaining, 170);
  assert.equal(model.snapshot(receivedAt + 3000).roshan.remaining, 170);
  assert.equal(ingest(593, 'respawn_variable', 170, null, null, false, 4000).remaining, 170);
  assert.equal(model.snapshot(receivedAt + 1000).roshan.remaining, 169);
  assert.equal(ingest(760, 'respawn_variable', 3).remaining, 3);
  assert.equal(model.snapshot(receivedAt + 3000).roshan.remaining, 0);
  assert.deepEqual(ingest(763, 'alive', 0, null, null, false, 3000), { kind: 'revived', elapsedMs: 0 });
  assert.deepEqual(ingest(764, 'alive', 0), { kind: 'revived', elapsedMs: 1000 });
  assert.deepEqual(model.snapshot(receivedAt + 4499).roshan, { kind: 'revived', elapsedMs: 5499 });
  assert.equal(model.snapshot(receivedAt + 4500).roshan, null);
  assert.deepEqual(ingest(120, 'respawn_base', 462, hold),
    { kind: 'aegis', side: 'dire', hero: 'lina', name: '莉娜', remaining: null });
  const radiantHold = { team2: { player0: { slot0: { name: 'item_aegis' } } } };
  assert.deepEqual(ingest(80, 'respawn_base', 472, radiantHold),
    { kind: 'aegis', side: 'radiant', hero: 'axe', name: '斧王', remaining: null });

  const empty = { team3: { player5: { slot0: { name: 'empty' } } } };
  ingest(200, 'respawn_base', 470, empty, [{ ...pickup, game_time: 200 }]);
  assert.equal(ingest(202, 'respawn_base', 468, hold).remaining, 298,
    'a pickup packet can precede its inventory update');
  ingest(300, 'respawn_base', 470, empty);
  assert.equal(ingest(302, 'respawn_base', 468, hold).remaining, 300);
  assert.equal(ingest(303, 'respawn_base', 467, hold, [{ ...pickup, game_time: 300 }]).remaining, 297,
    'a confirmed pickup replaces a later inventory estimate');
});
