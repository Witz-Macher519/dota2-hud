'use strict';

(() => {
  const component = document.querySelector('[data-hud-component="roshan"]');
  const bar = component.querySelector('.roshan-bar');
  const icon = bar.querySelector('.roshan-icon');
  const label = bar.querySelector('.roshan-label');
  const time = bar.querySelector('.roshan-time');
  const editor = hudScene.editor;
  const glyphs = [...component.querySelectorAll('[data-glyph-side]')].map(element => ({
    element,
    side: element.dataset.glyphSide,
    charge: element.querySelector('.glyph-charges'),
    timer: element.querySelector('.glyph-time')
  }));
  const example = {
    radiant: { charges: 2, available: true, remaining: null },
    dire: { charges: 0, available: false, remaining: 82 }
  };

  function renderGlyphs(states) {
    for (const { element, side, charge, timer } of glyphs) {
      const state = states?.[side];
      const count = state?.charges ?? null;
      const remaining = state?.remaining;
      element.dataset.available = String(state?.available === true);
      charge.hidden = !(count > 0);
      charge.textContent = count ?? '';
      timer.hidden = count !== null && !Number.isFinite(remaining);
      timer.textContent = Number.isFinite(remaining) ? countdown(remaining) : '—';
      const name = side === 'radiant' ? '天辉' : '夜魇';
      element.setAttribute('aria-label', name + '防御符文，' + (count === null ? '状态未知' : count + '次充能'));
    }
  }

  globalThis.hudRoshanPanel = state => {
    const status = state?.roshan ?? (editor ? { kind: 'respawn', remaining: 168.4 } : null);
    if (!editor) component.hidden = state?.matchVisible !== true;
    renderGlyphs(state?.glyphs ?? (editor && !state?.previewMatchActive ? example : null));
    bar.hidden = !status;
    if (status?.kind !== 'revived') delete bar.dataset.revived;
    if (!status) return;
    const aegis = status.kind === 'aegis';
    const revived = status.kind === 'revived';
    if (revived && bar.dataset.revived !== 'true') {
      bar.style.setProperty('--roshan-notice-elapsed', `-${status.elapsedMs}ms`);
      bar.dataset.revived = 'true';
    }
    bar.dataset.side = status.side ?? '';
    if (aegis) label.textContent = '不朽盾 · ' + (status.name ?? '持有者');
    else if (revived) label.textContent = '肉山已复活';
    else label.textContent = status.phase === 'base' ? '肉山 · 刷新窗口开启' : '肉山复活';
    time.hidden = revived;
    time.textContent = Number.isFinite(status.remaining) ? countdown(status.remaining) : '—';
    const source = aegis ? iconUrl(status.hero) : '/hero-icons/roshan.png';
    icon.alt = '';
    if (icon.getAttribute('src') !== source) icon.src = source;
  };
})();
