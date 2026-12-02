'use strict';

// Dota 2 7.42: two charges, six minutes per replenishment, seven seconds between uses.
const MAX_CHARGES = 2;
const REPLENISH = 360;
const USE_COOLDOWN = 7;
const SIDES = { 2: 'radiant', 3: 'dire' };

function usage(event, map) {
  if (event.event_type !== 'generic_event' || !Number.isFinite(event.game_time)) return null;
  let data = event.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return null; }
  }
  if (!['CHAT_MESSAGE_GLYPH_USED', 12].includes(data?.type)) return null;
  const side = data.playerid1 === 2 || data.playerid1 === 3 ? SIDES[data.playerid1] : null;
  const age = map.game_time - event.game_time;
  if (!side || !Number.isFinite(age) || age < -1) return null;
  return { side, gameTime: event.game_time, at: map.clock_time - Math.max(0, age) };
}

function advance(team, at) {
  if (team.charges === null && at - team.lastUse >= MAX_CHARGES * REPLENISH) {
    return { ...team, charges: MAX_CHARGES };
  }
  if (team.replenishesAt === null || at < team.replenishesAt) return team;
  const restored = 1 + Math.floor((at - team.replenishesAt) / REPLENISH);
  const charges = Math.min(MAX_CHARGES, team.charges + restored);
  return { ...team, charges, replenishesAt: charges === MAX_CHARGES ? null : team.replenishesAt + restored * REPLENISH };
}

class GlyphTracker {
  reset() {
    this.sample = null;
    this.teams = null;
  }

  observe(map, events, receivedAt, paused, matchChanged) {
    const clock = map.clock_time;
    if (!Number.isFinite(clock) || !Number.isFinite(map.game_time)) {
      this.reset();
      return;
    }
    const previous = this.sample;
    const elapsed = previous ? (receivedAt - previous.receivedAt) / 1000 : 0;
    const delta = previous ? clock - previous.clock : 0;
    const restarted = !previous || matchChanged || elapsed < 0 || elapsed > 15 || delta < 0 || delta > elapsed + 3;
    if (restarted) {
      this.teams = Object.fromEntries(Object.values(SIDES).map(side => [side, {
        charges: clock <= 1 ? MAX_CHARGES : null,
        replenishesAt: null,
        lastUse: clock,
        lastUseGameTime: -Infinity
      }]));
      this.observationStart = clock;
    }
    const predicted = restarted ? clock : previous.displayClock + elapsed;
    const displayClock = !restarted && !paused && !previous.paused && elapsed - delta < 2 &&
      Math.abs(predicted - clock) < 1 ? predicted : clock;
    this.sample = { clock, displayClock, receivedAt, paused };
    const uses = events.map(event => usage(event, map)).filter(Boolean).sort((a, b) => a.gameTime - b.gameTime);
    for (const { side, gameTime, at } of uses) {
      const saved = this.teams[side];
      if (gameTime <= saved.lastUseGameTime || at < this.observationStart - 1) continue;
      const team = advance(saved, at);
      // A use with no tracked charge means the observed history is incomplete.
      const charges = team.charges > 0 ? team.charges - 1 : null;
      this.teams[side] = {
        charges,
        replenishesAt: charges === null ? null : team.replenishesAt ?? at + REPLENISH,
        lastUse: at,
        lastUseGameTime: gameTime
      };
    }
  }

  snapshot(now) {
    if (!this.sample || now - this.sample.receivedAt > 15000) return null;
    const { displayClock, receivedAt, paused } = this.sample;
    const at = displayClock + (paused ? 0 : Math.max(0, now - receivedAt) / 1000);
    return Object.fromEntries(Object.entries(this.teams).map(([side, saved]) => {
      const team = advance(saved, at);
      const lockout = team.lastUseGameTime === -Infinity ? 0 : Math.max(0, team.lastUse + USE_COOLDOWN - at);
      const recharge = team.replenishesAt === null ? null : Math.max(0, team.replenishesAt - at);
      return [side, {
        charges: team.charges,
        available: team.charges !== null && team.charges > 0 && lockout === 0,
        remaining: team.charges === MAX_CHARGES ? null : team.charges === 1 && lockout > 0 ? lockout : recharge
      }];
    }));
  }
}

module.exports = { GlyphTracker };
