'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const form = $('observer-form');
  const fields = $('observer-fields');
  const timeline = $('observer-stages');
  const editor = $('observer-stage-editor');
  const message = $('observer-message');
  const options = [
    ['level', '等级经验'],
    ['last-hits', '正反补'],
    ['net-worth', '经济'],
    ['buyback', '买活状态'],
    ['net-worth-change', '过去五分钟经济']
  ];
  const labels = new Map(options);
  let defaults, stages = [], selected, bp;

  function formatTime(seconds) {
    const abs = Math.abs(seconds);
    return (seconds < 0 ? '-' : '') + Math.floor(abs / 60) + ':' + String(abs % 60).padStart(2, '0');
  }

  function parseTime(value) {
    const parsed = /^(-?)(\d{1,4}):([0-5]\d)$/.exec(value.trim());
    if (!parsed) return null;
    const seconds = (parsed[1] ? -1 : 1) * (Number(parsed[2]) * 60 + Number(parsed[3]));
    return Math.abs(seconds) <= 86400 ? seconds : null;
  }

  function orderedStages() {
    return [...stages].sort((a, b) => (parseTime(a.time) ?? Infinity) - (parseTime(b.time) ?? Infinity));
  }

  function setPreview(columns) {
    window.observerPreviewColumns = columns;
    window.dispatchEvent(new Event('observer-preview-change'));
    $('observer-preview-mode').textContent = columns === null ? '跟随当前比赛时钟'
      : columns.length ? '预览：' + columns.map(key => labels.get(key)).join('、') : '预览：不显示英雄数据面板';
  }

  function renderTimeline(focusSelected = false) {
    const ordered = [bp, ...orderedStages()];
    const entries = ordered.map((stage, index) => {
      const start = stage.phase === 'bp' ? null : parseTime(stage.time);
      const active = stage === selected;
      const step = document.createElement('li');
      step.className = 'timeline-step';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'observer-segment';
      button.setAttribute('aria-pressed', String(active));
      button.dataset.hiddenSegment = String(stage.hidden);
      const time = document.createElement('strong');
      time.textContent = stage.phase === 'bp' ? 'BP 开始' : start === 0 ? '0:00 开赛' : start === null ? '待填写' : formatTime(start);
      const content = document.createElement('span');
      content.textContent = stage.hidden ? '不显示' : stage.columns.map(key => labels.get(key)).join(' · ') || '待选择内容';
      button.append(time, content);
      button.onclick = () => selectStage(stage, true);
      step.append(button);
      return step;
    });
    const finish = document.createElement('li');
    finish.className = 'timeline-end';
    finish.textContent = '比赛结束';
    timeline.replaceChildren(...entries, finish);
    if (focusSelected) timeline.querySelector('[aria-pressed="true"]')?.focus();
  }

  function updateRange() {
    const ordered = [bp, ...orderedStages()];
    const next = ordered[ordered.indexOf(selected) + 1];
    $('observer-range').textContent = (selected.phase === 'bp' ? 'BP 开始' : selected.time || '待填写') +
      ' → ' + (next ? next.time || '待填写' : '比赛结束');
  }

  function updateEditor() {
    updateRange();
    const fixed = selected.phase === 'bp' || selected.fixed;
    $('observer-start').value = selected.time ?? '';
    $('observer-start').disabled = fixed;
    $('observer-start-label').hidden = fixed;
    $('observer-hidden').checked = selected.hidden;
    for (const checkbox of editor.querySelectorAll('[data-observer-column]')) {
      checkbox.checked = selected.columns.includes(checkbox.value);
    }
    $('observer-columns').disabled = selected.hidden;
    $('remove-observer-stage').disabled = fixed;
  }

  function selectStage(stage, focusTimeline = false) {
    selected = stage;
    renderTimeline(focusTimeline);
    updateEditor();
    previewSelection();
  }

  function previewSelection() {
    setPreview(selected.hidden ? [] : selected.columns);
  }

  function showSettings(settings, previousKey) {
    bp = { phase: 'bp', hidden: !settings.bpColumns?.length, columns: [...(settings.bpColumns ?? [])] };
    stages = settings.stages.map(stage => ({
      time: formatTime(stage.startSeconds),
      fixed: stage.startSeconds === 0,
      hidden: stage.hidden === true,
      columns: [...stage.columns]
    }));
    if (!stages.some(stage => stage.fixed)) {
      const inherited = settings.stages.findLast(stage => stage.startSeconds < 0)?.columns ?? bp.columns;
      stages.push({ time: '0:00', fixed: true, hidden: !inherited.length, columns: [...inherited] });
    }
    selectStage(previousKey === 'bp' ? bp : stages.find(stage => stage.time === previousKey) ??
      orderedStages().find(stage => !stage.hidden) ?? bp);
  }

  for (const [value, label] of options) {
    const wrapper = document.createElement('label');
    wrapper.className = 'checkbox-label';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = value;
    input.dataset.observerColumn = '';
    input.onchange = () => {
      const checked = [...editor.querySelectorAll('[data-observer-column]:checked')].map(item => item.value);
      if (checked.length > 3) {
        input.checked = false;
        message.textContent = '每段最多显示 3 项';
        return;
      }
      selected.columns = checked;
      message.textContent = '';
      renderTimeline();
      previewSelection();
    };
    wrapper.append(input, label);
    $('observer-columns').append(wrapper);
  }

  $('observer-start').oninput = event => {
    selected.time = event.target.value;
    renderTimeline();
    updateRange();
  };
  $('observer-hidden').onchange = event => {
    selected.hidden = event.target.checked;
    $('observer-columns').disabled = selected.hidden;
    renderTimeline();
    previewSelection();
  };
  $('remove-observer-stage').onclick = () => {
    if (selected.phase === 'bp' || selected.fixed) return;
    const ordered = orderedStages();
    const index = ordered.indexOf(selected);
    stages = stages.filter(stage => stage !== selected);
    selectStage(ordered[index + 1] ?? ordered[index - 1], true);
  };

  async function request(settings) {
    const response = await fetch('/api/observer-settings', settings === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? '读取观战设置失败');
    return data;
  }

  const newTime = $('observer-new-time');
  const timeEntry = $('observer-time-entry');
  $('add-observer-stage').onclick = () => {
    if (stages.length >= 21) { message.textContent = '最多可设置 21 个时间点'; return; }
    timeEntry.hidden = false;
    newTime.focus();
  };
  $('cancel-observer-stage').onclick = () => {
    timeEntry.hidden = true;
    newTime.value = '';
    $('add-observer-stage').focus();
  };
  function insertStage() {
    if (stages.length >= 21) return;
    const start = parseTime(newTime.value);
    if (start === null || stages.some(stage => parseTime(stage.time) === start)) {
      message.textContent = '请输入尚未使用的时间，如 7:00 或 -1:30';
      newTime.focus();
      return;
    }
    const previous = orderedStages().findLast(stage => parseTime(stage.time) !== null && parseTime(stage.time) < start) ?? bp;
    const stage = { time: formatTime(start), hidden: previous.hidden, columns: [...previous.columns] };
    stages.push(stage);
    timeEntry.hidden = true;
    newTime.value = '';
    message.textContent = '';
    selectStage(stage, true);
  }
  $('confirm-observer-stage').onclick = insertStage;
  newTime.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); insertStage(); }
  };
  $('restore-observer').onclick = () => {
    showSettings(defaults);
    message.textContent = '已填入默认值，保存后生效';
  };
  $('live-observer-preview').onclick = () => setPreview(null);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    fields.disabled = true;
    try {
      if (!bp.hidden && !bp.columns.length) throw new Error('请为 BP 段选择内容，或设为不显示');
      const key = selected.phase === 'bp' ? 'bp' : selected.time;
      const settings = {
        bpColumns: bp.hidden ? [] : bp.columns,
        stages: orderedStages().map(stage => {
          const startSeconds = parseTime(stage.time);
          if (startSeconds === null) throw new Error('请检查时间点，格式如 -1:30、0:00 或 7:00');
          return stage.hidden ? { startSeconds, hidden: true, columns: [] }
            : { startSeconds, columns: stage.columns };
        })
      };
      showSettings((await request(settings)).settings, key);
      message.textContent = '时间轴已保存并应用';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      fields.disabled = false;
    }
  });

  request().then(data => {
    defaults = data.defaults;
    showSettings(data.settings);
    fields.disabled = false;
    message.textContent = '';
  }).catch(error => { message.textContent = error.message; });
})();

