'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { HudModel } = require('../src/model');
const { createServer } = require('../src/server');

test('observer settings save, reload and enforce one to three distinct columns per panel', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'observer-hud-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  const model = new HudModel({ settingsPath });
  const server = createServer(model);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const save = settings => fetch(base + '/api/observer-settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings)
  });
  const stages = [
    { startSeconds: 60, columns: ['level', 'net-worth-change', 'buyback'] },
    { startSeconds: 0, columns: ['last-hits'] },
    { startSeconds: -90, hidden: true, columns: [] }
  ];
  assert.equal((await save({ pauseSeconds: 90, stages })).status, 200);
  for (const columns of [[], ['level', 'level'], ['level', 'net-worth', 'buyback', 'last-hits']]) {
    assert.equal((await save({ pauseSeconds: 8, stages: [{ startSeconds: 10, columns }] })).status, 400);
  }
  assert.equal((await save({ pauseSeconds: 8, stages: [stages[0], stages[0]] })).status, 400);
  const actual = (await (await fetch(base + '/api/state')).json()).observerSettings;
  assert.deepEqual(actual, { pauseMode: 'countdown', pauseSeconds: 90, bpColumns: [], stages: [...stages].reverse() });
  assert.deepEqual(new HudModel({ settingsPath }).snapshot().observerSettings, actual);
  assert.equal((await save({ pauseMode: 'countup' })).status, 200);
  const counted = new HudModel({ settingsPath }).snapshot();
  assert.equal(counted.pause.mode, 'countup');
  assert.equal(counted.observerSettings.pauseSeconds, 90);
  assert.deepEqual(counted.observerSettings.stages, actual.stages);
  assert.equal((await save({ pauseMode: 'other' })).status, 400);
});

test('the same HUD selects columns at the boundary and after rewinding, with local preview overrides', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const context = vm.createContext({
    document: { getElementById: () => null, querySelectorAll: () => [] },
    fetch: () => new Promise(() => {}),
    setInterval() {}
  });
  const displayColumns = vm.runInContext(source + '\n;displayColumns;', context);
  const observerSettings = new HudModel().snapshot().observerSettings;
  const columnsAt = clockTime => Array.from(displayColumns({ clockTime, observerSettings }));
  assert.deepEqual(columnsAt(14), []);
  assert.deepEqual(columnsAt(345), ['level', 'net-worth']);
  assert.deepEqual(columnsAt(1845), ['level', 'net-worth', 'buyback']);
  assert.deepEqual(columnsAt(344), ['last-hits']);
  assert.deepEqual(displayColumns({ clockTime: 345, observerSettings, previewColumns: ['buyback'] }), ['buyback']);
  const custom = { stages: [
    { startSeconds: -90, hidden: true, columns: [] },
    { startSeconds: 0, columns: ['last-hits'] },
    { startSeconds: 420, columns: ['net-worth'] },
    { startSeconds: 600, hidden: true, columns: [] }
  ] };
  for (const [clockTime, expected] of [
    [-91, []], [-90, []], [-1, []], [0, ['last-hits']], [419, ['last-hits']],
    [420, ['net-worth']], [600, []], [419, ['last-hits']]
  ]) assert.deepEqual(Array.from(displayColumns({ clockTime, observerSettings: custom })), expected);
  assert.deepEqual(displayColumns({ clockTime: 420, observerSettings: custom, previewColumns: [] }), []);
});

test('a pause starts a fresh countdown without requiring assignment to a team', () => {
  const model = new HudModel();
  model.setObserverSettings({ pauseSeconds: 12, stages: [{ startSeconds: 0, columns: ['last-hits'] }] });
  const feed = (paused, now) => model.ingest({ map: { matchid: '42', paused, clock_time: 60 } }, now);
  feed(true, 1000);
  assert.equal(model.snapshot(6000).pause.countdownMs, 7000);
  assert.equal(model.snapshot(16000).pause.countdownMs, 0);
  assert.equal(model.snapshot(16000).pause.assignedSide, null);
  feed(false, 17000);
  assert.equal(model.snapshot(17000).pause.active, false);
  feed(true, 20000);
  assert.equal(model.snapshot(20000).pause.countdownMs, 12000);
});

