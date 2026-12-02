'use strict';
const UI_SCALES = Object.freeze(['system', 100, 125, 150, 175, 200]);
const APPEARANCES = Object.freeze(['dire', 'radiant', 'light', 'dark']);
const OUTPUT_WIDTHS = Object.freeze([1920, 2560, 3840]);
const DETAIL_KEYS = Object.freeze({
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, Space: 0x20,
  PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  Insert: 0x2d, Delete: 0x2e,
  ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => ['Digit' + index, 0x30 + index])),
  ...Object.fromEntries(Array.from({ length: 26 }, (_, index) => ['Key' + String.fromCharCode(0x41 + index), 0x41 + index])),
  ...Object.fromEntries(Array.from({ length: 24 }, (_, index) => ['F' + (index + 1), 0x70 + index]))
});
const isDetailKey = key => typeof key === 'string' && Object.hasOwn(DETAIL_KEYS, key);
const DEFAULTS = Object.freeze({ enabled: true, detailKey: 'F8', hotkey: 'Control+Shift+F11', opacity: 1, outputWidth: 2560, uiScale: 'system', appearance: 'dire', linkTeamScale: false,
  panels: { economy: { x: 0, y: 0, scale: 1.1 }, radiant: { x:275, y: 0, scale: .7 }, dire: { x:1380, y: 0, scale: .7 },
    detail: { x: 285, y: 218, scale: 1 }, roshan: { x: 1620, y: 740, scale: 1 } } });
function normalize(input = {}) {
  const number = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  return { enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULTS.enabled,
    hotkey: typeof input.hotkey === 'string' && /^(?:(?:Control|Alt|Shift)\+){1,3}F(?:[1-9]|1[0-2])$/.test(input.hotkey) ? input.hotkey : DEFAULTS.hotkey,
    detailKey: isDetailKey(input.detailKey) ? input.detailKey : DEFAULTS.detailKey,
    opacity: number(input.opacity, 1, .3, 1),
    linkTeamScale: input.linkTeamScale === true,
    uiScale: UI_SCALES.includes(input.uiScale) ? input.uiScale : DEFAULTS.uiScale,
    appearance: APPEARANCES.includes(input.appearance) ? input.appearance : DEFAULTS.appearance,
    outputWidth: OUTPUT_WIDTHS.includes(input.outputWidth) ? input.outputWidth : DEFAULTS.outputWidth,
    panels: Object.fromEntries(Object.entries(DEFAULTS.panels).map(([name, base]) => [name, {
      x: number(input.panels?.[name]?.x, base.x, 0, 1920), y: number(input.panels?.[name]?.y, base.y, 0, 1080),
      scale: number(input.panels?.[input.linkTeamScale === true && name === 'dire' ? 'radiant' : name]?.scale, base.scale, .4, 2) }])) };
}
function shouldShow({ enabled, foreground, monitorAge, matchVisible, stateAge, loaded }) {
  return enabled === true && foreground?.active === true && monitorAge < 600 && stateAge < 2000 && matchVisible === true && loaded === true;
}
function uiZoomFactor(scale, displayScale) {
  return scale === 'system' ? 1 : scale / (100 * displayScale);
}
module.exports = { DEFAULTS, DETAIL_KEYS, isDetailKey, UI_SCALES, APPEARANCES, OUTPUT_WIDTHS, normalize, shouldShow, uiZoomFactor };
