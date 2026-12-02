'use strict';

(() => {
  const stage = document.getElementById('hud-stage');
  const teamPreview = document.body.hasAttribute('data-team-scene-preview');
  const editor = document.body.classList.contains('layout-page');
  const viewport = editor ? document.getElementById('layout-canvas') : document.body;
  const components = new Map([...stage.querySelectorAll('[data-hud-component]')]
    .map(element => [element.dataset.hudComponent, element]));
  let fitScale = 1;
  let viewHeight = teamPreview ? 225 : 1080;
  let applied;

  function fit() {
    fitScale = Math.min(viewport.clientWidth / 1920, viewport.clientHeight / viewHeight);
    stage.style.left = (viewport.clientWidth - 1920 * fitScale) / 2 + 'px';
    stage.style.top = (viewport.clientHeight - viewHeight * fitScale) / 2 + 'px';
    stage.style.transform = 'scale(' + fitScale + ')';
  }

  function apply(settings) {
    if (!settings?.panels) return;
    const key = JSON.stringify(settings);
    if (key === applied) return;
    applied = key;
    stage.style.setProperty('--hud-opacity', settings.opacity);
    for (const [name, element] of components) {
      const panel = settings.panels[name];
      if (!panel) continue;
      element.style.left = panel.x + 'px';
      element.style.top = panel.y + 'px';
      element.style.transform = 'scale(' + panel.scale + ')';
    }
  }

  if (teamPreview) {
    let simulatePause = false;
    window.addEventListener('message', event => {
      if (event.source === parent && event.origin === location.origin && event.data?.type === 'team-scene-pause') {
        simulatePause = event.data.active === true;
        refresh();
      }
    });
    window.hudPreviewState = state => {
      const pause = { ...state.pause };
      if (!state.previewMatchActive && simulatePause && !pause.active) {
        pause.active = true;
        pause.elapsedMs = 12000;
        pause.countdownMs = Math.max(0, (state.observerSettings?.pauseSeconds ?? 900) * 1000 - pause.elapsedMs);
      }
      const panels = state.hudLayout?.panels;
      if (panels) {
        const depths = ['radiant', 'dire'].map(side => panels[side].y + (pause.active ? 124 : 100) * panels[side].scale);
        const height = Math.min(1080, Math.max(225, Math.ceil(Math.max(...depths) + 16)));
        if (height !== viewHeight) {
          viewHeight = height;
          fit();
        }
        stage.style.clipPath = 'inset(0 0 ' + (1080 - viewHeight) + 'px 0)';
        if (parent !== window) parent.postMessage({ type: 'team-scene-height', height }, location.origin);
      }
      const winProbability = state.previewMatchActive ? state.winProbability : { officialRaw: 57.8 };
      return { ...state, matchVisible: true, pause, winProbability };
    };
  }

  new ResizeObserver(fit).observe(viewport);
  fit();
  window.hudScene = { editor, apply, components, scale: () => fitScale };
})();

