'use strict';
const DEFAULTS = Object.freeze({ enabled: true, hotkey: 'Control+Shift+F11', opacity: 1,
  panels: { economy: { x: 0, y: 0, scale: 1.1 }, radiant: { x:275, y: 0, scale: .7 }, dire: { x:1380, y: 0, scale: .7 } } });
function normalize(input = {}) {
  const number = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  return { enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULTS.enabled,
    hotkey: typeof input.hotkey === 'string' && /^(?:(?:Control|Alt|Shift)\+){1,3}F(?:[1-9]|1[0-2])$/.test(input.hotkey) ? input.hotkey : DEFAULTS.hotkey,
    opacity: number(input.opacity, 1, .3, 1),
    panels: Object.fromEntries(Object.entries(DEFAULTS.panels).map(([name, base]) => [name, {
      x: number(input.panels?.[name]?.x, base.x, 0, 1920), y: number(input.panels?.[name]?.y, base.y, 0, 1080),
      scale: number(input.panels?.[name]?.scale, base.scale, .4, 2) }])) };
}
function shouldShow({ enabled, foreground, monitorAge, matchVisible, stateAge, loaded }) {
  return enabled === true && foreground?.active === true && monitorAge < 600 && stateAge < 2000 && matchVisible === true && loaded === true;
}
module.exports = { DEFAULTS, normalize, shouldShow };
