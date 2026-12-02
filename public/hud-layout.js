'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const scene = window.hudScene;
  const fields = $('layout-fields');
  const picker = $('layout-panel');
  const linkTeams = $('layout-link-teams');
  const detailKey = $('layout-detail-key');
  const detailKeyLabel = $('layout-detail-key-label');
  const detailKeyValue = $('layout-detail-key-value');
  const detailKeyStatus = $('layout-detail-key-status');
  const message = $('layout-message');
  const resolution = $('layout-resolution');
  const zoom = $('layout-zoom');
  const canvas = $('layout-canvas');
  const scroll = $('layout-scroll');
  const names = { economy: '战场数据', radiant: '天辉队标', dire: '夜魇队标', detail: '对局详情', roshan: '肉山 / 防御符文' };
  const inputs = { x: $('layout-x'), y: $('layout-y'), scale: $('layout-scale') };
  const axes = { x: [0, 1920], y: [0, 1080], scale: [.4, 2] };
  let supportedDetailKeys;
  let recordingKey = false;
  let draft, defaults, baseline, selected = 'economy', drag = null, saving = false;

  function clamp(value, [min, max]) { return Math.min(max, Math.max(min, value)); }

  const pixelRatio = () => draft.outputWidth / 1920;
  const displayNumber = (value, field) => field === 'scale'
    ? Math.round(value * 10000) / 100
    : Number((value * pixelRatio()).toFixed(4));
  const layoutKey = () => JSON.stringify([draft.outputWidth, draft.linkTeamScale, draft.panels, draft.detailKey]);

  function updateResolution() {
    resolution.value = draft.outputWidth;
    const height = draft.outputWidth * 9 / 16;
    $('layout-resolution-label').textContent = draft.outputWidth + ' × ' + height;
    $('layout-output-width').textContent = draft.outputWidth;
    $('layout-output-height').textContent = height;
    inputs.x.max = draft.outputWidth;
    inputs.y.max = height;
    updateZoom();
  }

  function updateZoom() {
    const fitted = zoom.value === 'fit';
    canvas.style.width = fitted ? '100%' : draft.outputWidth * Number(zoom.value) + 'px';
    scroll.classList.toggle('zoomed', !fitted);
    if (fitted) { scroll.scrollLeft = 0; scroll.scrollTop = 0; return; }
    const panel = draft.panels[selected];
    requestAnimationFrame(() => {
      const scale = canvas.clientWidth / 1920;
      scroll.scrollLeft = panel.x * scale - scroll.clientWidth / 4;
      scroll.scrollTop = panel.y * scale - scroll.clientHeight / 4;
    });
  }

  function draw() {
    scene.apply(draft);
    for (const [name, element] of scene.components) {
      element.dataset.selected = String(name === selected);
      if (name === 'detail' || name === 'roshan') element.hidden = name !== selected;
    }
    detailKeyLabel.hidden = selected !== 'detail';
    if (selected !== 'detail') stopKeyRecording();
    if (!recordingKey) detailKeyValue.textContent = keyLabel(draft.detailKey);
    for (const tab of picker.children) tab.setAttribute('aria-pressed', String(tab.dataset.panel === selected));
    linkTeams.checked = draft.linkTeamScale;
    const panel = draft.panels[selected];
    for (const [field, input] of Object.entries(inputs)) input.value = displayNumber(panel[field], field);
  }

  function changed() {
    draw();
    message.textContent = layoutKey() === baseline ? '布局已应用'
      : '有未保存的调整';
  }

  function beginMove(event, name, element) {
    if (!draft || saving || !event.isPrimary || event.button !== 0) return;
    const resize = event.target.closest('.layout-resize') !== null;
    selected = name;
    draw();
    const panel = { ...draft.panels[name] };
    drag = {
      id: event.pointerId, name, resize, panel,
      x: event.clientX, y: event.clientY, zoom: scene.scale(),
      width: element.offsetWidth, height: element.offsetHeight
    };
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function move(event) {
    if (drag?.id !== event.pointerId || drag.zoom <= 0) return;
    const x = (event.clientX - drag.x) / drag.zoom;
    const y = (event.clientY - drag.y) / drag.zoom;
    const panel = draft.panels[drag.name];
    if (drag.resize) {
      // Project pointer travel onto the bottom-right diagonal for uniform scaling.
      const factor = (x * drag.width + y * drag.height) / (drag.width ** 2 + drag.height ** 2);
      setPanelValue(drag.name, 'scale', clamp(Math.round((drag.panel.scale + factor) * 1000) / 1000, axes.scale));
    } else {
      const ratio = pixelRatio();
      panel.x = clamp(Math.round((drag.panel.x + x) * ratio) / ratio, [0, 1920 - 24]);
      panel.y = clamp(Math.round((drag.panel.y + y) * ratio) / ratio, [0, 1080 - 24]);
    }
    changed();
  }

  function endMove(event) {
    if (drag?.id === event.pointerId) drag = null;
  }

  for (const [name, element] of scene.components) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.dataset.panel = name;
    tab.textContent = names[name];
    tab.disabled = true;
    tab.addEventListener('click', () => { if (!draft || saving) return; selected = name; draw(); updateZoom(); });
    picker.append(tab);
    element.tabIndex = 0;
    element.setAttribute('aria-label', names[name] + '，方向键微调位置');
    element.addEventListener('focus', () => {
      if (!draft || saving) return;
      selected = name;
      draw();
    });
    element.addEventListener('keydown', event => {
      if (event.target !== element) return;
      nudge(event, name);
    });
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'layout-resize';
    handle.textContent = '↘';
    handle.setAttribute('aria-label', '等比缩放' + names[name]);
    handle.addEventListener('keydown', event => {
      const step = ({ ArrowLeft: -.001, ArrowDown: -.001, ArrowRight: .001, ArrowUp: .001 })[event.key];
      if (!step || !draft || saving) return;
      event.preventDefault();
      const panel = draft.panels[name];
      setPanelValue(name, 'scale', clamp(Math.round((panel.scale + step) * 1000) / 1000, axes.scale));
      changed();
    });
    element.append(handle);
    element.addEventListener('pointerdown', event => beginMove(event, name, element));
    element.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(type, endMove);
  }

  function nudge(event, name) {
    const direction = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] }[event.key];
    if (!direction || !draft || saving) return;
    event.preventDefault();
    const [field, sign] = direction;
    const panel = draft.panels[name];
    const pixel = Math.round(panel[field] * pixelRatio()) + sign * (event.shiftKey ? 10 : 1);
    panel[field] = clamp(pixel / pixelRatio(), axes[field]);
    changed();
  }

  resolution.addEventListener('change', () => {
    draft.outputWidth = Number(resolution.value);
    updateResolution();
    changed();
  });
  function keyLabel(code) {
    const names = { PageUp: 'Page Up', PageDown: 'Page Down', Space: '空格',
      ArrowLeft: '←', ArrowUp: '↑', ArrowRight: '→', ArrowDown: '↓' };
    return names[code] ?? code.replace(/^(Key|Digit)/, '');
  }

  function stopKeyRecording() {
    if (!recordingKey) return;
    recordingKey = false;
    detailKey.setAttribute('aria-pressed', 'false');
    detailKeyValue.textContent = keyLabel(draft.detailKey);
    detailKeyStatus.textContent = '';
  }

  detailKey.addEventListener('click', () => {
    if (!draft || saving) return;
    if (recordingKey) { stopKeyRecording(); return; }
    recordingKey = true;
    detailKey.focus();
    detailKey.setAttribute('aria-pressed', 'true');
    detailKeyValue.textContent = '等待按键…';
    detailKeyStatus.textContent = '按一个键，Esc 取消。';
  });
  detailKey.addEventListener('blur', stopKeyRecording);
  detailKey.addEventListener('keydown', event => {
    if (!recordingKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.code === 'Escape') { stopKeyRecording(); return; }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !supportedDetailKeys.has(event.code)) {
      detailKeyStatus.textContent = '请按一个支持的单键，Esc 取消。';
      return;
    }
    draft.detailKey = event.code;
    stopKeyRecording();
    changed();
  });
  zoom.addEventListener('change', () => { if (draft) updateZoom(); });
  function setPanelValue(name, field, value) {
    draft.panels[name][field] = value;
    if (field === 'scale' && draft.linkTeamScale && (name === 'radiant' || name === 'dire')) {
      draft.panels[name === 'radiant' ? 'dire' : 'radiant'].scale = value;
    }
  }

  linkTeams.addEventListener('change', () => {
    draft.linkTeamScale = linkTeams.checked;
    if (draft.linkTeamScale) {
      const team = selected === 'dire' ? 'dire' : 'radiant';
      setPanelValue(team, 'scale', draft.panels[team].scale);
    }
    changed();
  });
  for (const [field, input] of Object.entries(inputs)) {
    input.addEventListener('change', () => {
      if (!input.checkValidity()) return;
      setPanelValue(selected, field, input.valueAsNumber / (field === 'scale' ? 100 : pixelRatio()));
      changed();
    });
  }

  function applyNumbers() {
    for (const [field, input] of Object.entries(inputs)) {
      const panel = draft.panels[selected];
      if (input.valueAsNumber === displayNumber(panel[field], field)) continue;
      const value = input.valueAsNumber / (field === 'scale' ? 100 : pixelRatio());
      if (Number.isFinite(value)) setPanelValue(selected, field, clamp(value, axes[field]));
    }
  }

  async function request(settings) {
    const response = await fetch('/api/referee-settings', settings ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings)
    } : { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? '读取布局失败');
    return data;
  }

  $('layout-reset').addEventListener('click', () => {
    draft.panels = structuredClone(defaults.panels);
    changed();
  });
  $('layout-form').addEventListener('submit', async event => {
    event.preventDefault();
    stopKeyRecording();
    applyNumbers();
    saving = true;
    fields.disabled = true;
    try {
      ({ settings: draft } = await request({ panels: draft.panels, outputWidth: draft.outputWidth, linkTeamScale: draft.linkTeamScale, detailKey: draft.detailKey }));
      baseline = layoutKey();
      draw();
      message.textContent = '已保存，透明输出会自动更新';
    } catch (error) { message.textContent = error.message; }
    finally { saving = false; fields.disabled = false; }
  });

  const output = $('layout-output-url');
  output.value = new URL('/overlay', location.origin).href;
  $('layout-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(output.value);
      $('layout-copy-status').textContent = '已复制透明网页地址';
    } catch {
      output.focus();
      output.select();
      $('layout-copy-status').textContent = '已选中地址，按 Ctrl+C 复制';
    }
  });

  const heroSelect = $('layout-preview-hero');
  const previewStatus = $('layout-preview-status');
  heroSelect.addEventListener('change', refresh);
  globalThis.hudPreviewState = state => {
    const live = state.previewMatchActive;
    const columns = live ? null : ['level', 'net-worth', 'buyback'];
    const preview = hudBattlePreview.battle(state, heroSelect.value, columns);
    hudBattlePreview.heroOptions(heroSelect, preview.players);
    previewStatus.textContent = live ? '本场游戏数据' : '示例数据';
    if (!live) {
      preview.winProbability = { officialRaw: 57.8 };
      preview.pause = { ...state.pause, active: false };
    }
    return preview;
  };

  request().then(data => {
    defaults = data.defaults;
    supportedDetailKeys = new Set(data.detailKeys);
    draft = data.settings;
    updateResolution();
    baseline = layoutKey();
    draw();
    fields.disabled = false;
    for (const tab of picker.children) tab.disabled = false;
    message.textContent = '布局已载入';
  }).catch(error => { message.textContent = error.message; });
})();

