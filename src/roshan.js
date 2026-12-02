'use strict';

const AEGIS_DURATION = 300;
const MAX_CLOCK_JUMP = 8;
const MAX_SAMPLE_GAP_MS = 15000;
const REVIVED_DISPLAY_MS = 5500;
const number = value => Number.isFinite(value) ? value : null;

class RoshanTracker {
  constructor() {
    this.lastInventories = new Map();
    this.pickupEvents = new Map();
    this.reset();
  }

  reset() {
    this.lastTime = null;
    this.lastInventories.clear();
    this.pickupEvents.clear();
    this.pickupAt = null;
    this.sampleAt = null;
    this.countdown = null;
    this.wasDead = false;
    this.revivedAt = null;
  }

  snapshot(now) {
    if (this.revivedAt !== null && now - this.revivedAt < REVIVED_DISPLAY_MS) {
      return { kind: 'revived', elapsedMs: Math.max(0, now - this.revivedAt) };
    }
    if (!this.countdown) return null;
    const { status, measuredAt, paused } = this.countdown;
    const elapsed = paused ? 0 : Math.max(0, now - measuredAt) / 1000;
    return { ...status, remaining: status.remaining === null ? null : Math.max(0, status.remaining - elapsed) };
  }

  observe(payload, players, events, matchChanged, receivedAt, paused) {
    const map = payload.map ?? {};
    const now = number(map.game_time);
    const delta = now === null || this.lastTime === null ? null : now - this.lastTime;
    const gap = this.sampleAt === null ? 0 : receivedAt - this.sampleAt;
    const continuous = !matchChanged && gap >= 0 && gap <= MAX_SAMPLE_GAP_MS &&
      delta !== null && delta >= 0 && delta <= MAX_CLOCK_JUMP;
    if (!continuous) this.reset();
    this.sampleAt = receivedAt;

    const phaseName = String(map.roshan_state ?? '').toLowerCase();
    const alive = payload.roshan?.alive === true || phaseName === 'alive';
    const remaining = number(map.roshan_state_end_seconds) ?? number(payload.roshan?.phase_time_remaining);
    const phase = phaseName === 'respawn_base' ? 'base' : phaseName === 'respawn_variable' ? 'variable' : null;
    const dead = !alive && (phase !== null || payload.roshan?.alive === false);
    const holder = players.find(player => player.inventory?.includes('aegis'));
    if (alive && this.wasDead) this.revivedAt = receivedAt;
    if (dead) this.revivedAt = null;
    this.wasDead = dead;

    if (alive) this.pickupEvents.clear();
    if (alive || !holder) this.pickupAt = null;
    if (!alive && now !== null) {
      for (const event of events) {
        const type = String(event.event_type ?? event.type ?? event.name ?? '').toLowerCase();
        const id = event.player_id ?? event.playerid ?? event.playerid1;
        const time = event.game_time;
        if (!['aegis_picked_up', 'chat_message_aegis', '8'].includes(type) || id == null ||
            !Number.isFinite(time) || time > now + 1 || time <= now - AEGIS_DURATION) continue;
        // An observer may receive the pickup before receiving the holder's inventory.
        const playerId = Number(id);
        if (time >= (this.pickupEvents.get(playerId) ?? -Infinity)) this.pickupEvents.set(playerId, time);
      }
    }
    const eventTime = holder ? this.pickupEvents.get(holder.playerId) ?? this.pickupEvents.get(holder.slotIndex) : null;
    if (Number.isFinite(eventTime) && eventTime > now - AEGIS_DURATION) this.pickupAt = eventTime;
    if (holder && !alive && now !== null && this.pickupAt === null && this.lastInventories.get(holder.id) === false) {
      this.pickupAt = now;
    }
    this.lastInventories = new Map(players.filter(player => player.inventory)
      .map(player => [player.id, player.inventory.includes('aegis')]));
    this.lastTime = now;

    const expiry = !alive && holder && this.pickupAt !== null ? this.pickupAt + AEGIS_DURATION : null;
    const aegisLeft = now !== null && expiry !== null ? Math.min(AEGIS_DURATION, Math.max(0, expiry - now)) : null;
    let status = null;
    if (!alive && holder?.hero && aegisLeft !== 0) {
      status = { kind: 'aegis', side: holder.team.toLowerCase(),
        hero: holder.hero, name: holder.heroName ?? holder.name, remaining: aegisLeft };
    } else if (dead && remaining !== null && remaining >= 0) {
      status = { kind: 'respawn', phase, remaining };
    }

    const previous = this.snapshot(receivedAt);
    const sameCountdown = status && previous?.kind === status.kind && previous.phase === status.phase &&
      previous.hero === status.hero && previous.side === status.side;
    // Keep the same second boundaries through normal jitter in incoming data.
    if (sameCountdown && this.countdown.expiry === expiry && !paused && !this.countdown.paused && gap / 1000 - delta < 2 &&
        Number.isFinite(status.remaining) && Number.isFinite(previous.remaining) &&
        previous.remaining > 0 && Math.abs(status.remaining - previous.remaining) < 1) return;
    this.countdown = status ? { status, measuredAt: receivedAt, paused, expiry } : null;
  }
}

module.exports = { RoshanTracker };
