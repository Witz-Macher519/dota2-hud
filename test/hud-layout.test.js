'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createServer } = require('../src/server');
const { HudModel } = require('../src/model');
const { RefereeSettings } = require('../src/referee-settings');

test('the transparent page and editor share layout and the saved setting survives restart', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-layout-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'settings.json');
  fs.writeFileSync(filename, JSON.stringify({ panels: { radiant: { x: 333, y: 20, scale: .7 }, pause: { x: 700, y: 45, scale: 1 } } }));
  const refereeSettings = new RefereeSettings(filename);
  const server = createServer(new HudModel(), { refereeSettings });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = url => fetch(base + url);
  const initial = await (await get('/api/state')).json();
  assert.equal(initial.hudLayout.panels.radiant.x, 333);
  assert.equal(initial.hudLayout.panels.pause, undefined);
  assert.equal(initial.hudLayout.panels.detail.scale, 1);
  assert.equal(initial.hudLayout.panels.roshan.scale, 1);
  for (const route of ['/overlay', '/layout']) {
    const result = await get(route);
    assert.equal(result.status, 200);
    const html = await result.text();
    assert.doesNotMatch(html, /<iframe|<!-- HUD_SCENE -->/i);
    assert.equal([...html.matchAll(/data-hud-component="([^"]+)"/g)].map(match => match[1]).join(','),
      'economy,radiant,dire,detail,roshan');
  }
  const edit = { economy: { x: 102, y: 76, scale: 1.3 } };
  const saved = await fetch(base + '/api/referee-settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ panels: { ...edit, detail: { x: 305, scale: .9 } }, outputWidth: 3840, detailKey: 'PageUp' })
  });
  assert.equal(saved.status, 200);
  const state = (await (await get('/api/state')).json()).hudLayout.panels;
  assert.deepEqual(state.economy, edit.economy);
  assert.deepEqual(state.radiant, initial.hudLayout.panels.radiant);
  const restored = new RefereeSettings(filename).get();
  assert.deepEqual(restored.panels, state);
  assert.equal(restored.outputWidth, 3840);
  assert.equal(restored.detailKey, 'PageUp');
  assert.equal(restored.panels.detail.x, 305);
  assert.equal(refereeSettings.update({ detailKey: 'Tab' }).detailKey, 'Tab');
  assert.throws(() => refereeSettings.update({ detailKey: 'ShiftLeft' }), /单键/);
  assert.throws(() => refereeSettings.update({ outputWidth: 9999 }), /1440p/);
});

test('the optional 4K preview is served when installed without enabling window capture', async t => {
  const server = createServer(new HudModel());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const result = await fetch(base + '/layout-reference.png?v=0.1.17');
  if (fs.existsSync(path.join(__dirname, '../public/layout-reference.png'))) {
    assert.equal(result.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await result.arrayBuffer());
    assert.equal(png.readUInt32BE(16), 3840);
    assert.equal(png.readUInt32BE(20), 2160);
  } else {
    assert.equal(result.status, 404);
  }
  for (const route of ['/api/preview-frame', '/preview-background.js']) {
    assert.equal((await fetch(base + route)).status, 404);
  }
});
