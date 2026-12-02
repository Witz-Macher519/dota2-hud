'use strict';

const COLUMNS = ['last-hits', 'level', 'net-worth', 'buyback', 'net-worth-change'];
const DEFAULT_OBSERVER_SETTINGS = {
  pauseSeconds: 900,
  pauseMode: 'countdown',
  bpColumns: [],
  stages: [
    { startSeconds: 15, columns: ['last-hits'] },
    { startSeconds: 345, columns: ['level', 'net-worth'] },
    { startSeconds: 1845, columns: ['level', 'net-worth', 'buyback'] }
  ]
};

function validateObserverSettings(input) {
  const bpColumns = input?.bpColumns ?? [];
  const pauseMode = input?.pauseMode ?? 'countdown';
  if (!['countup', 'countdown'].includes(pauseMode)) throw new Error('请选择正计时或倒计时');
  if (!Array.isArray(bpColumns) || bpColumns.length > 3 ||
      new Set(bpColumns).size !== bpColumns.length || bpColumns.some(column => !COLUMNS.includes(column))) {
    throw new Error('BP 段最多显示 3 项');
  }
  if (!Number.isInteger(input?.pauseSeconds) || input.pauseSeconds < 1 || input.pauseSeconds > 86400) {
    throw new Error('暂停倒计时须为 1 至 86400 秒');
  }
  if (!Array.isArray(input.stages) || input.stages.length < 1 || input.stages.length > 21) {
    throw new Error('请设置 1 至 21 个时间点');
  }
  const stages = input.stages.map(stage => {
    if (!Number.isInteger(stage?.startSeconds) || stage.startSeconds < -86400 || stage.startSeconds > 86400) {
      throw new Error('请输入有效的面板开始时间（-1440:00 至 1440:00）');
    }
    if (stage.hidden === true && Array.isArray(stage.columns) && stage.columns.length === 0) {
      return { startSeconds: stage.startSeconds, hidden: true, columns: [] };
    }
    if (stage.hidden === true || !Array.isArray(stage.columns) || stage.columns.length < 1 || stage.columns.length > 3 ||
        new Set(stage.columns).size !== stage.columns.length ||
        stage.columns.some(column => !COLUMNS.includes(column))) {
      throw new Error('每段请选择 1 至 3 项不同的内容，或选择不显示');
    }
    return { startSeconds: stage.startSeconds, columns: [...stage.columns] };
  }).sort((a, b) => a.startSeconds - b.startSeconds);
  if (new Set(stages.map(stage => stage.startSeconds)).size !== stages.length) {
    throw new Error('两个面板不能在同一时间开始');
  }
  return { pauseMode, pauseSeconds: input.pauseSeconds, bpColumns: [...bpColumns], stages };
}

module.exports = { DEFAULT_OBSERVER_SETTINGS, validateObserverSettings };

