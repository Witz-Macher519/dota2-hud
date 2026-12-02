'use strict';
const { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut, ipcMain, dialog, screen } = require('electron');
app.setName('Dota2CommunityHUD');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { DETAIL_KEYS, normalize, shouldShow, uiZoomFactor } = require('./rules');
const root = path.join(__dirname, '..');
const hasSponsorImages = ['sponsor-wechat.jpg', 'sponsor-alipay.jpg'].every(file =>
  fs.existsSync(path.join(root, 'public', file)));
const suppliedProfile = app.commandLine.getSwitchValue('user-data-dir');
app.setPath('userData', suppliedProfile ? path.resolve(suppliedProfile) : path.join(app.getPath('appData'), 'Dota2CommunityHUD'));
const dataDir = path.join(app.getPath('userData'), 'data');
process.env.COMMUNITY_HUD_DATA_DIR = dataDir;
const settingsFile = path.join(dataDir, 'referee-settings.json');
let settings = normalize();
try { settings = normalize(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); } catch { }
let overlay, preferences, tray, helper, server, timer, pollTimer;
let foreground = { active: false }, monitorAt = 0, stateAt = 0, matchVisible = false, loaded = false;
let registeredKey = null, failure = '';
let quitting = false;
const port = 31985;
const base = `http://127.0.0.1:${port}`;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => openSettings());
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('HUD 启动失败', error.message);
    app.quit();
  });
}
function persist(next) {
  fs.mkdirSync(dataDir, { recursive: true });
  const staging = settingsFile + '.tmp';
  fs.writeFileSync(staging, JSON.stringify(next, null, 2));
  fs.renameSync(staging, settingsFile);
  const detailKeyChanged = next.detailKey !== settings.detailKey;
  settings = next;
  if (detailKeyChanged) configureDetailKey();
  applyUiZoom();
  if (preferences && !preferences.isDestroyed()) preferences.webContents.send('referee:settings', settings);
  updateMenu(); sync();
}
const detailKeyCode = () => DETAIL_KEYS[settings.detailKey];
function configureDetailKey() {
  server?.setDetailHeld(false);
  if (helper?.stdin.writable) helper.stdin.write(detailKeyCode() + '\n');
}
function registerKey(key) {
  if (key === registeredKey) return;
  if (!globalShortcut.register(key, () => persist({ ...settings, enabled: !settings.enabled }))) throw new Error('快捷键已被其他程序占用，请选择另一组组合键。');
  if (registeredKey) globalShortcut.unregister(registeredKey);
  registeredKey = key;
}
function trusted(event) { return [overlay, preferences].some(win => win && !win.isDestroyed() && win.webContents === event.sender); }
function applyUiZoom() {
  if (!preferences || preferences.isDestroyed()) return;
  // Windows DPI scaling already applies to Electron. Only compensate for an explicit override.
  const display = screen.getDisplayMatching(preferences.getBounds());
  const next = uiZoomFactor(settings.uiScale, display.scaleFactor);
  if (Math.abs(preferences.webContents.getZoomFactor() - next) > .001) {
    preferences.webContents.setZoomFactor(next);
  }
}

function publishWindowState() {
  if (preferences && !preferences.isDestroyed()) {
    preferences.webContents.send('community:window-state', { maximized: preferences.isMaximized() });
  }
}

function openSettings(tab = 'control') {
  if (preferences && !preferences.isDestroyed()) { preferences.webContents.send('referee:navigate', tab); preferences.show(); preferences.focus(); return; }
  preferences = new BrowserWindow({ title: 'Dota 2 观战 HUD 社区版', frame: false, show: false,
    width: 1080, height: 780, minWidth: 760, minHeight: 600, backgroundColor: '#1e1819',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: true } });
  preferences.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  preferences.webContents.on('will-navigate', event => event.preventDefault());
  preferences.removeMenu();
  preferences.webContents.on('did-finish-load', () => { applyUiZoom(); publishWindowState(); });
  for (const event of ['move', 'resize']) preferences.on(event, applyUiZoom);
  for (const event of ['maximize', 'unmaximize']) preferences.on(event, publishWindowState);
  preferences.once('ready-to-show', () => { applyUiZoom(); preferences?.show(); });
  preferences.loadFile(path.join(__dirname, 'settings.html'), {
    query: { tab, port: String(port), sponsor: hasSponsorImages ? '1' : '0' }
  });
  preferences.on('closed', () => { preferences = null; });
}
function updateMenu() {
  if (!tray) return;
  tray.setToolTip(`Dota 2 观战 HUD 社区版 · 观战覆盖${settings.enabled ? '已开启' : '已隐藏'}${failure ? ' · ' + failure : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '开启观战覆盖', type: 'checkbox', checked: settings.enabled, click: item => persist({ ...settings, enabled: item.checked }) },
    { label: `显隐快捷键：${settings.hotkey}`, enabled: false },
    { label: '战场数据', click: () => openSettings('control') },
    { label: '场上队伍', click: () => openSettings('library') },
    { label: '比赛记录', click: () => openSettings('records') },
    { label: 'HUD 布局', click: () => openSettings('layout') },
    { label: '设置', click: () => openSettings('settings') },
    { type: 'separator' }, { label: '退出 HUD', click: () => app.quit() }
  ]));
}
function sync() {
  if (!overlay || overlay.isDestroyed()) return;
  server?.setDetailHeld(foreground.detailHeld === true && foreground.detailKey === detailKeyCode() && Date.now() - monitorAt < 250);
  const visible = shouldShow({ enabled: settings.enabled, foreground, monitorAge: Date.now() - monitorAt,
    stateAge: Date.now() - stateAt, matchVisible, loaded });
  if (!visible) { if (overlay.isVisible()) overlay.hide(); return; }
  const physical = { x: foreground.x, y: foreground.y, width: foreground.width, height: foreground.height };
  const dip = screen.screenToDipRect(null, physical);
  const bounds = Object.fromEntries(Object.entries(dip).map(([key, value]) => [key, Math.round(value)]));
  const current = overlay.getBounds();
  if (Object.keys(bounds).some(key => current[key] !== bounds[key])) overlay.setBounds(bounds);
  if (!overlay.isVisible()) overlay.showInactive();
}
async function poll() {
  try {
    const response = await fetch(base + '/api/state', { signal: AbortSignal.timeout(1200) });
    if (!response.ok) throw new Error('HUD 服务不可用');
    const state = await response.json();
    if (typeof state.matchVisible !== 'boolean') throw new Error('社区版 HUD 服务返回的数据不正确');
    matchVisible = state.matchVisible || state.battleDataVisible === true; stateAt = Date.now();
  } catch { matchVisible = false; }
  sync();
}
async function ensureServer() {
  const { createServer } = require('../src/server');
  const {mergeSettings}=require('../src/referee-settings');
  const candidate = createServer(undefined,{refereeSettings:{get:()=>structuredClone(settings),update:patch=>{const next=mergeSettings(settings,patch);registerKey(next.hotkey);persist(next);return structuredClone(settings);}}});
  await new Promise((resolve, reject) => {
    candidate.once('error', reject);
    candidate.listen(port, '127.0.0.1', () => { server = candidate; resolve(); });
  });
}
async function start() {
  await ensureServer();
  screen.on('display-metrics-changed', applyUiZoom);
  ipcMain.handle('community:window-action', (event, action) => {
    if (event.sender !== preferences?.webContents || event.senderFrame !== preferences.webContents.mainFrame) {
      throw new Error('Unsupported sender');
    }
    if (action === 'minimize') preferences.minimize();
    else if (action === 'maximize') {
      if (preferences.isMaximized()) preferences.unmaximize();
      else preferences.maximize();
    } else if (action === 'close') preferences.close();
  });
  overlay = new BrowserWindow({ title: 'Dota 2 观战 HUD 社区版 · 观战覆盖', show: false, frame: false, transparent: true,
    backgroundColor: '#00000000', focusable: false, skipTaskbar: true, alwaysOnTop: true, resizable: false,
    hasShadow: false, minimizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  overlay.setIgnoreMouseEvents(true);
  overlay.setFocusable(false);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', event => event.preventDefault());
  overlay.webContents.on('render-process-gone', () => { loaded = false; overlay.hide(); failure = '覆盖页面异常，请重启'; updateMenu(); });
  ipcMain.handle('referee:get', event => { if (!trusted(event)) throw new Error('Unsupported sender'); return settings; });
  ipcMain.handle('referee:save', (event, input) => {
    if (!trusted(event) || event.sender !== preferences?.webContents) throw new Error('Unsupported sender');
    const next = normalize(input);
    registerKey(next.hotkey);
    persist(next);
    return settings;
  });
  await overlay.loadURL(base + '/overlay');
  loaded = true;
  tray = new Tray(nativeImage.createFromPath(path.join(root, 'desktop', 'tray.png')));
  tray.on('double-click', () => openSettings());
  try { registerKey(settings.hotkey); } catch (error) { failure = '快捷键不可用'; dialog.showErrorBox('快捷键需要调整', error.message); }
  updateMenu();
  helper = spawn(path.join(__dirname, 'window-monitor.exe'), [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  helper.stdin.on('error', () => server?.setDetailHeld(false));
  configureDetailKey();
  readline.createInterface({ input: helper.stdout }).on('line', line => {
    try {
      const next = JSON.parse(line);
      foreground = next.active === true && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(next[key])) ? next : { active: false };
      monitorAt = Date.now(); sync();
    } catch { foreground = { active: false }; sync(); }
  });
  const monitorFailed = () => { if (quitting) return; foreground = { active: false }; failure = '窗口检测停止，请重启'; sync(); updateMenu(); };
  helper.on('error', monitorFailed); helper.on('exit', monitorFailed);
  timer = setInterval(sync, 100);
  await poll();
  let polling = false;
  pollTimer = setInterval(async () => { if (polling) return; polling = true; try { await poll(); } finally { polling = false; } }, 500);
  openSettings();
}
app.on('window-all-closed', () => {});
app.on('before-quit', () => {
  quitting = true;
  clearInterval(timer); clearInterval(pollTimer); globalShortcut.unregisterAll();
  if (helper) helper.kill(); if (server) { server.closeDetailClients(); server.close(); } if (tray) { tray.destroy(); tray = null; }
});
