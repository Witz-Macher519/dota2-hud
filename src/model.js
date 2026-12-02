'use strict';

const fs = require('node:fs');
const path = require('node:path');
const heroNames = require('../config/hero-names-zh.json');
const { RoshanTracker } = require('./roshan');
const { GlyphTracker } = require('./glyph');
const { DEFAULT_OBSERVER_SETTINGS, validateObserverSettings } = require('./observer-settings');

const TEAMS = { team2: 'Radiant', team3: 'Dire' };
const PAUSE_LIMIT_MS = 15 * 60 * 1000;
const ECONOMY_WINDOW_SECONDS = 300;
const ECONOMY_BASELINE_TOLERANCE = 2;
const ECONOMY_MAX_CLOCK_GAP = 5;
const PAUSE_CHAT_TYPES = new Set([34, 38]);
const numberOrNull = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
// Cumulative XP to reach levels 1–30, derived from Valve's 7.42 per-level table.
const XP_LEVELS = [0, 250, 650, 1200, 2000, 2850, 3775, 4825, 5975, 7200,
  8500, 9875, 11325, 12850, 14450, 16125, 17875, 19700, 21600, 23600,
  25800, 28200, 30800, 33600, 36600, 40600, 45600, 51600, 58600, 66600];

function levelXpProgress(level, xp) {
  if (!Number.isInteger(level) || level < 1 || level > XP_LEVELS.length || xp === null) return null;
  if (level === XP_LEVELS.length) return 1;
  const start = XP_LEVELS[level - 1];
  return Math.max(0, Math.min(1, (xp - start) / (XP_LEVELS[level] - start)));
}

function buybackState(gold, cost, cooldownEnd, gameTime) {
  const deficit = gold === null || cost === null ? null : Math.max(0, Math.ceil(cost - gold));
  // Observer GSI reports the game-time timestamp at which buyback becomes ready.
  const cooldown = cooldownEnd === 0 ? 0 : cooldownEnd === null || gameTime === null
    ? null : Math.max(0, cooldownEnd - gameTime);
  if (cooldown !== null && cooldown > 0) return { available: false, cooldown, deficit };
  if (deficit !== null && deficit > 0) return { available: false, cooldown, deficit };
  if (cooldown !== null && deficit !== null) return { available: true, cooldown, deficit: 0 };
  return { available: null, cooldown, deficit };
}

function economyPlayerKey(player) {
  return JSON.stringify([player.id, player.steamId, player.accountId, player.hero]);
}

function itemName(item) {
  const name = item?.name;
  return typeof name === 'string' && /^item_[a-z0-9_]+$/.test(name) && name !== 'item_empty' ? name.slice(5) : null;
}

function inventorySlots(inventory) {
  if (!inventory || typeof inventory !== 'object') return null;
  return Array.from({ length: 9 }, (_, index) => itemName(inventory['slot' + index]));
}

function extractPlayers(payload) {
  const result = [];
  const gameTime = numberOrNull(payload.map?.game_time);
  for (const [teamKey, teamName] of Object.entries(TEAMS)) {
    const teamPlayers = payload.player?.[teamKey];
    const teamHeroes = payload.hero?.[teamKey];
    if (!teamPlayers || typeof teamPlayers !== 'object') continue;
    for (const [playerKey, player] of Object.entries(teamPlayers)) {
      if (!/^player\d+$/.test(playerKey) || !player || typeof player !== 'object') continue;
      const hero = teamHeroes?.[playerKey] ?? {};
      const heroKey = typeof hero.name === 'string' ? hero.name.replace(/^npc_dota_hero_/, '').replaceAll('_', ' ') : null;
      const items = payload.items?.[teamKey]?.[playerKey];
      const gold = numberOrNull(player.gold) ?? (
        numberOrNull(player.gold_reliable) !== null && numberOrNull(player.gold_unreliable) !== null
          ? player.gold_reliable + player.gold_unreliable : null);
      const buybackCost = numberOrNull(hero.buyback_cost);
      const buybackCooldown = numberOrNull(hero.buyback_cooldown);
      const level = numberOrNull(hero.level);
      const xp = numberOrNull(hero.xp);
      result.push({
        id: `${teamKey}:${playerKey}`,
        team: teamName,
        slotIndex: Number(playerKey.slice(6)),
        name: typeof player.name === 'string' ? player.name : null,
        playerId: numberOrNull(player.player_id) ?? numberOrNull(player.playerid),
        playerSlot: numberOrNull(player.player_slot),
        playerTeamSlot: numberOrNull(player.player_team_slot),
        userId: numberOrNull(player.userid) ?? numberOrNull(player.user_id),
        steamId: player.steamid === undefined || player.steamid === null ? null : String(player.steamid),
        accountId: player.accountid === undefined || player.accountid === null ? null : String(player.accountid),
        selectedUnit: hero.selected_unit === true,
        killList: player.kill_list ?? null,
        hero: heroKey,
        heroName: Object.hasOwn(heroNames, heroKey) ? heroNames[heroKey] : null,
        level,
        xp,
        xpProgress: levelXpProgress(level, xp),
        kills: numberOrNull(player.kills),
        deaths: numberOrNull(player.deaths),
        assists: numberOrNull(player.assists),
        lastHits: numberOrNull(player.last_hits),
        denies: numberOrNull(player.denies),
        netWorth: numberOrNull(player.net_worth),
        gold,
        inventory: inventorySlots(items),
        neutralItem: items?.neutral0 == null ? undefined : itemName(items.neutral0),
        scepter: typeof hero.aghanims_scepter === 'boolean' ? hero.aghanims_scepter : null,
        shard: typeof hero.aghanims_shard === 'boolean' ? hero.aghanims_shard : null,
        buybackCost,
        buybackCooldown,
        buyback: buybackState(gold, buybackCost, buybackCooldown, gameTime)
      });
    }
  }
  return result.sort((a, b) => (b.netWorth ?? -Infinity) - (a.netWorth ?? -Infinity) || a.id.localeCompare(b.id));
}

function killsAgainst(killList, opponent) {
  if (!killList || typeof killList !== 'object') return null;
  const slot = opponent.slotIndex;
  let entry;
  if (Array.isArray(killList)) {
    entry = killList.find(item => item && typeof item === 'object' &&
      slot === numberOrNull(item.victimid));
  } else {
    entry = killList[`victimid_${slot}`];
  }
  if (entry === undefined) return 0;
  const count = numberOrNull(entry) ?? numberOrNull(entry?.kills);
  return Number.isInteger(count) && count >= 0 ? count : null;
}

function selectedHeroView(selected, players) {
  return {
    id: selected.id,
    hero: selected.hero,
    team: selected.team,
    kills: selected.kills,
    deaths: selected.deaths,
    assists: selected.assists,
    lastHits: selected.lastHits,
    denies: selected.denies,
    opponents: players.filter(player => player.team !== selected.team)
      .sort((a, b) => a.slotIndex - b.slotIndex)
      .map(player => ({ id: player.id, hero: player.hero, killsAgainst: killsAgainst(selected.killList, player) }))
  };
}

function officialRadiantWinProbability(payload) {
  const raw = numberOrNull(payload?.map?.radiant_win_chance);
  // Verified against the current Windows client: GSI serializes this field as
  // a percentage in the 0–100 range (for example 57 means Radiant 57%).
  if (raw === null || raw < 0 || raw > 100) return null;
  return Math.round(raw * 10) / 10;
}

function observedFields(payload) {
  const fields = {};
  for (const [section, path] of [
    ['player', ['kills', 'deaths', 'assists', 'last_hits', 'denies', 'net_worth', 'gold', 'gold_reliable', 'gold_unreliable']],
    ['hero', ['name', 'level', 'xp', 'selected_unit', 'buyback_cost', 'buyback_cooldown']]
  ]) {
    const teams = payload[section];
    fields[section] = {};
    for (const key of path) {
      fields[section][key] = Object.values(teams ?? {}).reduce((count, team) =>
        count + Object.values(team ?? {}).filter(entry => entry && Object.hasOwn(entry, key)).length, 0);
    }
  }
  return fields;
}

const TEAM_SIDES = { radiant: 'team2', dire: 'team3' };
const DEFAULT_TEAM_NAMES = { radiant: '天辉', dire: '夜魇' };

function englishTeamInitials(name) {
  if (!/^[\x20-\x7e]+$/.test(name) || !/[a-z]/i.test(name)) return null;
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .match(/[A-Za-z0-9]+/g) ?? [];
  if (!words.length) return null;
  if (words.length >= 4 && words.every(word => word.length === 1)) return words[0].toUpperCase();
  if (words.length === 1 && /^[A-Z0-9]{2,12}$/.test(words[0])) return words[0];
  return words.map(word => word[0].toUpperCase()).join('').slice(0, 12);
}

function detectedTeamName(payload, side) {
  const mapTeam = payload?.map?.[side];
  const candidates = [payload?.league?.[side]?.name, mapTeam?.name, payload?.map?.[`${side}_team_name`],
    ...Object.values(payload?.player?.[TEAM_SIDES[side]] ?? {}).map(player => player?.team_name)];
  return candidates.find(name => typeof name === 'string' && name.trim() &&
    !['radiant', 'dire', '天辉', '夜魇'].includes(name.trim().toLowerCase()))?.trim() ?? null;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function rawEventRecords(payload) {
  const records = [];
  const visit = (value, source) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, `${source}[${index}]`));
      return;
    }
    const keys = Object.keys(value);
    if (keys.some(key => /^(event_type|type|name|message|chat_message|chat_message_type|userid|user_id|player_id|playerid|playerid_?1|sender_player_id)$/i.test(key))) {
      records.push({ source, event: value });
      // Observer/replay GSI wraps many combat-log events in generic_event.data.
      // The inner JSON contains the real CHAT_MESSAGE_* type and playerid1.
      if (typeof value.data === 'string') {
        try {
          const nested = JSON.parse(value.data);
          if (nested && typeof nested === 'object') visit(nested, `${source}.data`);
        } catch {
          // Some generic events use ordinary text in data; keep the outer event only.
        }
      } else if (value.data && typeof value.data === 'object') {
        visit(value.data, `${source}.data`);
      }
      return;
    }
    for (const [key, entry] of Object.entries(value)) visit(entry, `${source}.${key}`);
  };
  visit(payload?.events, 'events');
  visit(payload?.added?.events, 'added.events');
  return records;
}

function isPauseEvent(event, currentlyPaused) {
  const strings = ['event_type', 'type', 'name', 'message', 'chat_message']
    .map(key => event?.[key]).filter(value => typeof value === 'string').join(' ').toLowerCase();
  const numericTypes = ['type', 'message', 'chat_message_type'].map(key => numberOrNull(event?.[key])).filter(value => value !== null);
  if (numericTypes.some(value => PAUSE_CHAT_TYPES.has(value))) return true;
  if (numericTypes.some(value => [31, 32, 33, 35, 36, 37, 39, 94, 115].includes(value))) return false;
  if (/unpause|resume|cant.?pause|no.?pauses|countdown|恢复|取消暂停/u.test(strings)) return false;
  if (/chat_message_paused|chat_message_youpaused|\bpaused?\b|暂停了游戏/u.test(strings)) return true;
  if (/dota_pause_event/u.test(strings)) return currentlyPaused === true;
  return false;
}

function sideFromTeamValue(value) {
  if (typeof value === 'string') {
    const clean = value.toLowerCase();
    if (['radiant', 'team2', 'goodguys', 'good'].includes(clean)) return 'radiant';
    if (['dire', 'team3', 'badguys', 'bad'].includes(clean)) return 'dire';
  }
  if (value === 2) return 'radiant';
  if (value === 3) return 'dire';
  return null;
}

function resolvePauseEvent(event, payload) {
  for (const key of ['team', 'player_team', 'team_number', 'teamnumber']) {
    const side = sideFromTeamValue(event?.[key]);
    if (side) return { side, playerId: null, playerName: null, field: key };
  }
  const eventFields = ['sender_player_id', 'player_id', 'playerid', 'playerid1', 'playerid_1', 'userid', 'user_id', 'player', 'player_slot'];
  const playerRows = [];
  for (const [teamKey, side] of [['team2', 'radiant'], ['team3', 'dire']]) {
    for (const [playerKey, player] of Object.entries(payload?.player?.[teamKey] ?? {})) {
      if (!/^player\d+$/.test(playerKey) || !player || typeof player !== 'object') continue;
      playerRows.push({ side, keyIndex: Number(playerKey.slice(6)), player,
        name: typeof player.name === 'string' ? player.name : null });
    }
  }
  for (const field of eventFields) {
    const value = event?.[field];
    if (value === undefined || value === null || value === '') continue;
    const numeric = Number(value);
    const matches = playerRows.filter(row => {
      const candidates = field.includes('user')
        ? [row.player.userid, row.player.user_id]
        : field === 'player_slot'
          ? [row.player.player_slot, row.player.player_team_slot, row.keyIndex]
          : [row.player.player_id, row.player.playerid, row.player.player_slot, row.keyIndex];
      return candidates.some(candidate => candidate !== undefined && candidate !== null && Number(candidate) === numeric);
    });
    if (matches.length === 1) return { side: matches[0].side, playerId: value, playerName: matches[0].name, field };
    // Dota player ids are normally 0–9. Never apply this fallback to server userids.
    if (!field.includes('user') && Number.isInteger(numeric) && numeric >= 0 && numeric <= 9) {
      return { side: numeric < 5 ? 'radiant' : 'dire', playerId: value, playerName: null, field };
    }
  }
  return { side: null, playerId: null, playerName: null, field: null };
}

class HudModel {
  constructor({ settingsPath = null, pausePath = null, pauseEventLogPath = null } = {}) {
    this.payload = null;
    this.receivedAt = null;
    this.matchId = null;
    this.lastGameTime = null;
    this.lastSelectedHero = null;
    this.settingsPath = settingsPath;
    this.eventTitle = 'XX杯小组赛 天辉V夜魇';
    this.roshanTracker = new RoshanTracker();
    this.glyphTracker = new GlyphTracker();
    this.economySamples = new Map();
    this.economyClock = null;
    this.observerSettings = structuredClone(DEFAULT_OBSERVER_SETTINGS);
    this.teamNameOverrides = { radiant: '', dire: '' };
    this.teamNameOverrideMatches = { radiant: null, dire: null };
    this.teamAbbreviations = {};
    this.pausePath = pausePath;
    this.pauseEventLogPath = pauseEventLogPath;
    this.pauseRemainingMs = { radiant: PAUSE_LIMIT_MS, dire: PAUSE_LIMIT_MS };
    this.pauseActive = false;
    this.pauseStartedAt = null;
    this.pauseAssignedSide = null;
    this.pauseAssignmentSource = null;
    this.pauseEvidence = null;
    this.pauseHistory = [];
    this.pauseRawEvents = [];
    this.pauseEventFingerprints = new Set();
    this.lastPaused = null;
    this.pauseStateLoaded = false;
    this.savedPauseState = null;
    if (settingsPath) {
      try {
        const saved = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        if (saved.observerSettings) {
          try { this.observerSettings = validateObserverSettings(saved.observerSettings); }
          catch { /* Keep defaults if the saved observer settings are invalid. */ }
        }
        if (typeof saved.eventTitle === 'string' && saved.eventTitle.trim()) this.eventTitle = saved.eventTitle;
        for (const side of Object.keys(TEAM_SIDES)) {
          const override = saved.teamNameOverrides?.[side];
          const overrideMatch = saved.teamNameOverrideMatches?.[side];
          // Older versions saved manual names globally. Do not import those unscoped
          // values because they would incorrectly cover the next match's teams.
          if (typeof override === 'string' && typeof overrideMatch === 'string') {
            this.teamNameOverrides[side] = override;
            this.teamNameOverrideMatches[side] = override ? overrideMatch : null;
          }
        }
        if (saved.teamAbbreviations && typeof saved.teamAbbreviations === 'object' && !Array.isArray(saved.teamAbbreviations)) {
          for (const [name, abbreviation] of Object.entries(saved.teamAbbreviations)) {
            if (typeof abbreviation === 'string' && /^[\p{L}\p{N}]{1,12}$/u.test(abbreviation)) this.teamAbbreviations[name] = abbreviation;
          }
        }
      } catch { /* Default title is used until the director saves one. */ }
    }
    if (pausePath) {
      try {
        const saved = JSON.parse(fs.readFileSync(pausePath, 'utf8'));
        if (saved && typeof saved === 'object') this.savedPauseState = saved;
      } catch { /* No previous pause clock is normal on the first launch. */ }
    }
  }

  initializePauseState(matchId) {
    if (this.pauseStateLoaded || matchId === null) return;
    this.pauseStateLoaded = true;
    if (this.savedPauseState?.matchId === matchId) {
      for (const side of ['radiant', 'dire']) {
        const remaining = numberOrNull(this.savedPauseState.remainingMs?.[side]);
        if (remaining !== null) this.pauseRemainingMs[side] = remaining;
      }
      if (Array.isArray(this.savedPauseState.history)) this.pauseHistory = this.savedPauseState.history.slice(-50);
    }
  }

  resetPauseClock({ persist = true } = {}) {
    this.pauseRemainingMs = { radiant: PAUSE_LIMIT_MS, dire: PAUSE_LIMIT_MS };
    this.pauseActive = false;
    this.pauseStartedAt = null;
    this.pauseAssignedSide = null;
    this.pauseAssignmentSource = null;
    this.pauseEvidence = null;
    this.pauseHistory = [];
    this.pauseRawEvents = [];
    this.pauseEventFingerprints.clear();
    this.lastPaused = null;
    if (persist) this.savePauseState();
  }

  savePauseState() {
    if (!this.pausePath) return;
    try {
      fs.mkdirSync(path.dirname(this.pausePath), { recursive: true });
      const staging = `${this.pausePath}.tmp`;
      fs.writeFileSync(staging, JSON.stringify({ matchId: this.matchId,
        remainingMs: this.pauseRemainingMs, history: this.pauseHistory.slice(-50) }), 'utf8');
      fs.renameSync(staging, this.pausePath);
    } catch (error) {
      console.error(`Cannot save pause clock: ${error.message}`);
    }
  }

  appendPauseEventLog(entry) {
    if (!this.pauseEventLogPath) return;
    try {
      fs.mkdirSync(path.dirname(this.pauseEventLogPath), { recursive: true });
      fs.appendFileSync(this.pauseEventLogPath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (error) {
      console.error(`Cannot save pause event log: ${error.message}`);
    }
  }

  processRawEvents(payload, now, records) {
    for (const record of records) {
      const fingerprint = stableJson(record.event);
      if (this.pauseEventFingerprints.has(fingerprint)) continue;
      this.pauseEventFingerprints.add(fingerprint);
      if (this.pauseEventFingerprints.size > 500) this.pauseEventFingerprints.delete(this.pauseEventFingerprints.values().next().value);
      const pauseLike = isPauseEvent(record.event, payload?.map?.paused);
      const resolution = pauseLike ? resolvePauseEvent(record.event, payload) : { side: null, playerId: null, playerName: null, field: null };
      const entry = { receivedAt: now, matchId: this.matchId, source: record.source,
        pauseLike, resolution, event: record.event };
      this.pauseRawEvents.push(entry);
      if (this.pauseRawEvents.length > 30) this.pauseRawEvents.shift();
      this.appendPauseEventLog(entry);
      if (pauseLike && this.pauseActive && resolution.side) {
        this.pauseAssignedSide = resolution.side;
        this.pauseAssignmentSource = 'gsi-event';
        this.pauseEvidence = entry;
      }
    }
  }

  beginPause(now) {
    this.pauseActive = true;
    this.pauseStartedAt = now;
    this.pauseAssignedSide = null;
    this.pauseAssignmentSource = null;
    this.pauseEvidence = null;
  }

  finishPause(now) {
    if (!this.pauseActive || this.pauseStartedAt === null) return;
    const durationMs = Math.max(0, now - this.pauseStartedAt);
    if (this.pauseAssignedSide) this.pauseRemainingMs[this.pauseAssignedSide] -= durationMs;
    this.pauseHistory.push({ startedAt: this.pauseStartedAt, endedAt: now, durationMs,
      side: this.pauseAssignedSide, source: this.pauseAssignmentSource, evidence: this.pauseEvidence });
    if (this.pauseHistory.length > 50) this.pauseHistory.shift();
    this.pauseActive = false;
    this.pauseStartedAt = null;
    this.pauseAssignedSide = null;
    this.pauseAssignmentSource = null;
    this.pauseEvidence = null;
    this.savePauseState();
  }

  assignPause(side) {
    if (!['radiant', 'dire'].includes(side)) throw new Error('未知阵营');
    if (this.pauseActive) {
      this.pauseAssignedSide = side;
      this.pauseAssignmentSource = 'manual-confirmation';
      return;
    }
    const last = this.pauseHistory.at(-1);
    if (!last) throw new Error('当前没有可以确认的暂停');
    if (last.side) this.pauseRemainingMs[last.side] += last.durationMs;
    last.side = side;
    last.source = 'manual-correction';
    this.pauseRemainingMs[side] -= last.durationMs;
    this.savePauseState();
  }

  setEventTitle(title) {
    if (typeof title !== 'string') throw new Error('赛事名称必须是文字');
    const clean = title.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > 80) throw new Error('赛事名称请填写 1 至 80 个字符');
    this.eventTitle = clean;
    this.saveSettings();
  }

  setTeamName(side, name) {
    if (!Object.hasOwn(TEAM_SIDES, side)) throw new Error('未知阵营');
    if (typeof name !== 'string') throw new Error('战队名称必须是文字');
    const clean = name.replace(/\s+/g, ' ').trim();
    if (clean.length > 40) throw new Error('战队名称最多 40 个字符');
    this.teamNameOverrides[side] = clean;
    this.teamNameOverrideMatches[side] = clean ? (this.matchId ?? 'pending') : null;
    this.saveSettings();
  }

  setTeamAbbreviation(side, abbreviation) {
    if (!Object.hasOwn(TEAM_SIDES, side)) throw new Error('未知阵营');
    if (typeof abbreviation !== 'string') throw new Error('队名缩写必须是文字');
    const clean = abbreviation.trim().toUpperCase();
    if (!/^[\p{L}\p{N}]{0,12}$/u.test(clean)) throw new Error('队名缩写请填写最多 12 个中文、英文字母或数字');
    const name = this.teamNameOverrides[side] || detectedTeamName(this.payload, side) || DEFAULT_TEAM_NAMES[side];
    if (clean) this.teamAbbreviations[name] = clean;
    else delete this.teamAbbreviations[name];
    this.saveSettings();
  }

  setObserverSettings(input) {
    const previous = this.observerSettings;
    this.observerSettings = validateObserverSettings(input);
    try { this.saveSettings(); }
    catch (error) {
      this.observerSettings = previous;
      throw error;
    }
  }

  saveSettings() {
    if (!this.settingsPath) return;
    fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
    const staging = `${this.settingsPath}.tmp`;
    fs.writeFileSync(staging, JSON.stringify({ eventTitle: this.eventTitle,
      observerSettings: this.observerSettings,
      teamNameOverrides: this.teamNameOverrides,
      teamNameOverrideMatches: this.teamNameOverrideMatches,
      teamAbbreviations: this.teamAbbreviations }), 'utf8');
    fs.renameSync(staging, this.settingsPath);
  }

  sampleEconomy(clockTime, players, matchChanged) {
    if (clockTime === null || clockTime < 0 || matchChanged ||
        (this.economyClock !== null &&
          (clockTime < this.economyClock || clockTime - this.economyClock > ECONOMY_MAX_CLOCK_GAP))) {
      this.economySamples.clear();
    }
    this.economyClock = clockTime;
    if (clockTime === null || clockTime < 0) return;

    const second = Math.floor(clockTime);
    const oldest = second - ECONOMY_WINDOW_SECONDS - ECONOMY_BASELINE_TOLERANCE;
    for (const time of this.economySamples.keys()) {
      if (time >= oldest) break;
      this.economySamples.delete(time);
    }
    if (this.economySamples.has(second)) return;

    const sample = new Map();
    for (const player of players) {
      if (player.netWorth !== null) sample.set(economyPlayerKey(player), player.netWorth);
    }
    this.economySamples.set(second, sample);
  }

  economyChange(player, clockTime) {
    if (clockTime === null || clockTime < ECONOMY_WINDOW_SECONDS || player.netWorth === null) return null;
    const target = Math.floor(clockTime) - ECONOMY_WINDOW_SECONDS;
    const key = economyPlayerKey(player);
    for (let time = target; time >= target - ECONOMY_BASELINE_TOLERANCE; time--) {
      const baseline = this.economySamples.get(time)?.get(key);
      if (baseline !== undefined) return player.netWorth - baseline;
    }
    return null;
  }

  ingest(payload, now = Date.now()) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('GSI JSON must be an object');
    const gameTime = numberOrNull(payload.map?.game_time);
    const rawMatchId = payload.map?.matchid;
    const matchId = rawMatchId === null || rawMatchId === undefined ? null : String(rawMatchId);
    const matchChanged = this.matchId !== null && matchId !== null && this.matchId !== matchId;
    if (matchChanged) {
      this.lastSelectedHero = null;
      this.resetPauseClock({ persist: false });
      this.pauseStateLoaded = true;
      this.savedPauseState = null;
    } else {
      this.initializePauseState(matchId);
    }
    let teamSettingsChanged = false;
    if (matchId !== null) {
      for (const side of Object.keys(TEAM_SIDES)) {
        if (!this.teamNameOverrides[side]) continue;
        if (this.teamNameOverrideMatches[side] === 'pending') {
          this.teamNameOverrideMatches[side] = matchId;
          teamSettingsChanged = true;
        } else if (this.teamNameOverrideMatches[side] !== matchId) {
          this.teamNameOverrides[side] = '';
          this.teamNameOverrideMatches[side] = null;
          teamSettingsChanged = true;
        }
      }
    }
    if (teamSettingsChanged) this.saveSettings();
    this.payload = payload;
    this.receivedAt = now;
    const economyMatchChanged = this.matchId !== matchId;
    this.matchId = matchId;
    this.lastGameTime = gameTime;
    const paused = typeof payload.map?.paused === 'boolean' ? payload.map.paused : null;
    if (paused === true && this.lastPaused !== true) this.beginPause(now);
    const records = rawEventRecords(payload);
    this.processRawEvents(payload, now, records);
    if (paused === false && this.lastPaused === true) this.finishPause(now);
    if (paused !== null) this.lastPaused = paused;
    const currentPlayers = extractPlayers(payload);
    const map = payload.map;
    const events = records.map(record => record.event);
    this.sampleEconomy(numberOrNull(map?.clock_time), currentPlayers, economyMatchChanged);
    if (map?.game_state === 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS') {
      this.roshanTracker.observe(payload, currentPlayers, events,
        economyMatchChanged, now, this.lastPaused === true);
    } else {
      this.roshanTracker.reset();
    }
    if (['DOTA_GAMERULES_STATE_PRE_GAME', 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS'].includes(map?.game_state)) {
      this.glyphTracker.observe(map, events, now, this.lastPaused === true, economyMatchChanged);
    } else {
      this.glyphTracker.reset();
    }
    const selected = currentPlayers.find(player => player.selectedUnit && player.hero);
    if (selected) this.lastSelectedHero = selectedHeroView(selected, currentPlayers);
  }

  snapshot(now = Date.now()) {
    const clockTime = numberOrNull(this.payload?.map?.clock_time);
    const players = extractPlayers(this.payload ?? {}).map(player => ({
      ...player, netWorthChange5m: this.economyChange(player, clockTime)
    }));
    const officialRadiant = officialRadiantWinProbability(this.payload);
    const pauseElapsedMs = this.pauseActive && this.pauseStartedAt !== null ? Math.max(0, now - this.pauseStartedAt) : 0;
    const pauseRemainingMs = { ...this.pauseRemainingMs };
    if (this.pauseActive && this.pauseAssignedSide) pauseRemainingMs[this.pauseAssignedSide] -= pauseElapsedMs;
    const status = this.receivedAt === null ? 'waiting' : now - this.receivedAt > 15000 ? 'stale' : 'live';
    const gameState = this.payload?.map?.game_state ?? null;
    // Match IDs may be zero in local lobbies; use the current map and observer data instead.
    const matchVisible = status === 'live' && Number.isFinite(clockTime)
      && ['DOTA_GAMERULES_STATE_PRE_GAME', 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS'].includes(gameState)
      && players.some(player => player.team === 'Radiant')
      && players.some(player => player.team === 'Dire');
    const inDraft = ['DOTA_GAMERULES_STATE_HERO_SELECTION', 'DOTA_GAMERULES_STATE_STRATEGY_TIME',
      'DOTA_GAMERULES_STATE_TEAM_SHOWCASE', 'DOTA_GAMERULES_STATE_PRE_GAME'].includes(gameState);
    return {
      status,
      gameState,
      previewMatchActive: status === 'live' && (inDraft || gameState === 'DOTA_GAMERULES_STATE_GAME_IN_PROGRESS'),
      matchVisible,
      roshan: matchVisible ? this.roshanTracker.snapshot(now) : null,
      glyphs: matchVisible ? this.glyphTracker.snapshot(now) : null,
      battleDataVisible: status === 'live' && inDraft && players.length > 0 && this.observerSettings.bpColumns.length > 0,
      observerSettings: this.observerSettings,
      eventTitle: this.eventTitle,
      teams: Object.fromEntries(Object.keys(TEAM_SIDES).map(side => {
        const detected = detectedTeamName(this.payload, side);
        const name = this.teamNameOverrides[side] || detected || DEFAULT_TEAM_NAMES[side];
        const abbreviationOverride = this.teamAbbreviations[name] ?? '';
        return [side, { name, displayName: abbreviationOverride || englishTeamInitials(name) || name,
          override: this.teamNameOverrides[side], abbreviationOverride, detectedName: detected,
          teamId: this.payload?.league?.[side]?.team_id ?? null }];
      })),
      selectedHero: this.lastSelectedHero,
      receivedAt: this.receivedAt,
      gameTime: this.lastGameTime,
      clockTime,
      matchId: this.matchId,
      pause: {
        limitMs: PAUSE_LIMIT_MS,
        mode: this.observerSettings.pauseMode,
        countdownMs: Math.max(0, this.observerSettings.pauseSeconds * 1000 - pauseElapsedMs),
        active: this.pauseActive,
        startedAt: this.pauseStartedAt,
        elapsedMs: pauseElapsedMs,
        assignedSide: this.pauseAssignedSide,
        assignmentSource: this.pauseAssignmentSource,
        evidence: this.pauseEvidence,
        remainingMs: pauseRemainingMs,
        usedMs: { radiant: PAUSE_LIMIT_MS - pauseRemainingMs.radiant, dire: PAUSE_LIMIT_MS - pauseRemainingMs.dire },
        lastPause: this.pauseHistory.at(-1) ?? null,
        history: this.pauseHistory.slice(-10),
        rawEvents: this.pauseRawEvents.slice(-12),
        eventsProviderDetected: Object.hasOwn(this.payload ?? {}, 'events') || Object.hasOwn(this.payload?.added ?? {}, 'events')
      },
      winProbability: { officialRaw: officialRadiant, radiant: officialRadiant,
        dire: officialRadiant === null ? null : Math.round((100-officialRadiant)*10)/10,
        available: officialRadiant !== null, source: 'dota-gsi-radiant-win-chance' },
      players,
      diagnostics: this.payload ? {
        topLevel: Object.keys(this.payload),
        mapFields: Object.keys(this.payload.map ?? {}),
        teamNamesFromPlayers: Object.fromEntries(['team2', 'team3'].map(team => [team,
          [...new Set(Object.values(this.payload.player?.[team] ?? {}).map(player => player?.team_name).filter(Boolean))]])),
        mapTeamValues: Object.fromEntries(Object.entries(this.payload.map ?? {}).filter(([key]) => /team|radiant|dire|logo/i.test(key))),
        leagueFields: Object.keys(this.payload.league ?? {}),
        leagueTeams: Object.fromEntries(Object.keys(TEAM_SIDES).map(side => [side, this.payload.league?.[side] ?? null])),
        playerShape: Object.keys(this.payload.player ?? {}),
        playerFields: [...new Set(Object.values(this.payload.player ?? {}).flatMap(team => Object.values(team ?? {}).flatMap(player => Object.keys(player ?? {}))))].sort(),
        heroShape: Object.keys(this.payload.hero ?? {}),
        heroFields: [...new Set(Object.values(this.payload.hero ?? {}).flatMap(team => Object.values(team ?? {}).flatMap(hero => Object.keys(hero ?? {}))))].sort(),
        selectedUnits: players.filter(player => player.selectedUnit).map(player => player.id),
        killListExample: players.find(player => player.killList)?.killList ?? null,
        observedFields: observedFields(this.payload)
      } : null
    };
  }
}

module.exports = { HudModel, extractPlayers, killsAgainst, officialRadiantWinProbability };
