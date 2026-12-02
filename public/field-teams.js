'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const mode = $('pause-mode');
  const duration = $('pause-duration');
  const status = $('field-pause-status');
  const save = $('save-pause');
  const frame = $('combined-team-preview');
  const previewPause = $('combined-pause-preview');
  const format = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const preview = () => frame.contentWindow.postMessage({ type: 'team-scene-pause', active: previewPause.checked }, location.origin);
  frame.addEventListener('load', preview);
  previewPause.addEventListener('change', preview);
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.type !== 'team-scene-height') return;
    const height = event.data.height;
    if (Number.isInteger(height) && height >= 225 && height <= 1080) frame.style.aspectRatio = '1920 / ' + height;
  });

  function updateVisibility() {
    const isCountdown = mode.value === 'countdown';
    $('pause-duration-label').hidden = !isCountdown;
    duration.disabled = !isCountdown;
  }

  mode.addEventListener('change', updateVisibility);

  async function updatePause(patch) {
    const options = patch === undefined ? { cache: 'no-store' } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch)
    };
    const response = await fetch('/api/observer-settings', options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '读取失败');
    return data.settings;
  }

  function showSettings(settings) {
    mode.value = settings.pauseMode;
    duration.value = format(settings.pauseSeconds);
    updateVisibility();
    preview();
  }

  updatePause().then(settings => {
    showSettings(settings);
    mode.disabled = false;
    save.disabled = false;
  }).catch(error => { status.textContent = error.message; });

  $('field-pause-form').addEventListener('submit', async event => {
    event.preventDefault();
    const patch = { pauseMode: mode.value };
    if (patch.pauseMode === 'countdown') {
      const time = /^(\d{1,4}):([0-5]\d)$/.exec(duration.value.trim());
      if (!time) { status.textContent = '请输入分:秒，例如 15:00'; return; }
      patch.pauseSeconds = Number(time[1]) * 60 + Number(time[2]);
    }
    save.disabled = true;
    mode.disabled = true;
    try {
      showSettings(await updatePause(patch));
      status.textContent = '暂停计时设置已保存';
      refresh();
    } catch (error) { status.textContent = error.message; }
    finally { save.disabled = false; mode.disabled = false; }
  });

  for (const card of document.querySelectorAll('.team-control')) {
    const input = card.querySelector('.detected-logo-input');
    input.addEventListener('change', async () => {
      const image = input.files?.[0];
      if (!image) return;
      const key = input.dataset.teamKey;
      const name = card.querySelector('.detected-live-name').textContent;
      const message = card.querySelector('.team-message');
      try {
        const response = await fetch('/api/detected-logos/' + card.dataset.side, {
          method: 'POST', headers: { 'X-HUD-Team-Key': key, 'Content-Type': image.type }, body: image
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '保存队标失败');
        message.textContent = '队标已保存到本地：' + name;
        refresh();
      } catch (error) { message.textContent = error.message; }
      finally { input.value = ''; }
    });
  }
})();
