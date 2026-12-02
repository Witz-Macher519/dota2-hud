'use strict';

(() => {
  async function request(patch) {
    const response = await fetch('/api/referee-settings', patch === undefined ? { cache: 'no-store' } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? '读取界面设置失败');
    return data.settings;
  }

  const initial = request();
  function bindSelect(id, key, savedMessage, readValue, apply = () => {}) {
    const select = document.getElementById(id);
    const message = document.getElementById(id + '-message');
    let saved;

    initial.then(settings => {
      saved = settings[key];
      apply(saved);
      select.value = String(saved);
      select.disabled = false;
    }).catch(error => { message.textContent = error.message; });

    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        const settings = await request({ [key]: readValue(select.value) });
        saved = settings[key];
        apply(saved);
        message.textContent = savedMessage;
      } catch (error) {
        message.textContent = error.message;
      } finally {
        select.value = String(saved);
        select.disabled = false;
      }
    });
  }

  bindSelect('ui-scale', 'uiScale', '界面缩放已保存', value => value === 'system' ? value : Number(value));
  bindSelect('ui-appearance', 'appearance', '配色已保存', value => value, value => {
    document.documentElement.dataset.appearance = value;
  });
})();
