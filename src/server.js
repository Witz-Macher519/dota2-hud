'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { HudModel } = require('./model');
const { MatchLog } = require('./match-log');
const { DEFAULT_OBSERVER_SETTINGS } = require('./observer-settings');
const {RefereeSettings,DEFAULTS:REFEREE_DEFAULTS}=require('./referee-settings');
const { DETAIL_KEYS } = require('../desktop/rules');
const { TeamLibrary, imageData, MAX_PACKAGE } = require('./team-library');

const dataDir = process.env.COMMUNITY_HUD_DATA_DIR ?? path.join(__dirname, '..', 'data');
const model = new HudModel({
  settingsPath: path.join(dataDir, 'hud-settings.json'),
  pausePath: path.join(dataDir, 'pause-clock.json'),
  pauseEventLogPath: path.join(dataDir, 'pause-events.jsonl')
});
const publicDir = path.join(__dirname, '..', 'public');
const defaultLogoDir = path.join(dataDir, 'team-logos');
const MAX_BYTES = 2 * 1024 * 1024;
const LOGO_EXTENSIONS = ['png', 'webp', 'jpg'];

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

function readJson(req, limit = MAX_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { reject(new Error(`资料不能超过 ${limit / 1024 / 1024} MB`)); req.resume(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function readImage(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BYTES) { reject(new Error('队标图片不能超过 2 MB')); req.resume(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const bytes = Buffer.concat(chunks);
      const extension = bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'png'
        : bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp'
          : bytes.length >= 4 && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ? 'jpg' : null;
      if (!extension) reject(new Error('请上传 PNG、WebP 或 JPG 图片'));
      else resolve({ bytes, extension });
    });
    req.on('error', reject);
  });
}

function findLogo(logoDir, side, route = '/team-logos') {
  for (const extension of LOGO_EXTENSIONS) {
    const file = path.join(logoDir, `${side}.${extension}`);
    if (fs.existsSync(file)) {
      const stat = fs.statSync(file);
      return { file, extension, url: `${route}/${side}.${extension}?v=${Math.floor(stat.mtimeMs)}-${stat.size}` };
    }
  }
  return null;
}

function clearLogo(logoDir, side) {
  for (const extension of LOGO_EXTENSIONS) fs.rmSync(path.join(logoDir, `${side}.${extension}`), { force: true });
}

function detectedTeamKey(team) {
  const name = team?.detectedName?.trim().toLowerCase();
  if (!name || ['天辉', '夜魇', 'radiant', 'dire'].includes(name)) return null;
  const identity = /^[1-9]\d*$/.test(String(team.teamId)) ? 'id:' + team.teamId : 'name:' + name;
  return createHash('sha256').update(identity).digest('hex');
}

function createServer(currentModel = model, {
  logoDir = defaultLogoDir,
  refereeSettings = new RefereeSettings(currentModel === model ? path.join(dataDir, 'referee-settings.json') : null),
  teamLibrary = new TeamLibrary(currentModel === model ? path.join(dataDir, 'team-library.json') : null),
  matchLog = new MatchLog(currentModel === model ? path.join(dataDir, 'match-records.json') : null)
} = {}) {
  const hasSponsorImages = ['sponsor-wechat.jpg', 'sponsor-alipay.jpg'].every(file =>
    fs.existsSync(path.join(publicDir, file)));
  function controlPage(page) {
    const sponsor = hasSponsorImages ? ' data-sponsor' : '';
    return page.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-appearance="' + refereeSettings.get().appearance + '"' + sponsor + '>');
  }
  const detailClients = new Set();
  let detailHeld = false;
  const detailEvent = () => 'data: ' + (detailHeld ? '1' : '0') + '\n\n';

  const detectedLogoDir = path.join(logoDir, 'detected');
  function snapshot() {
    const state=currentModel.snapshot();
    const { panels, opacity } = refereeSettings.get();
    state.hudLayout = { panels, opacity };
    for(const side of ['radiant','dire']) {
      const selected=teamLibrary.selected(side,state.matchId);
      const manual=!!state.teams[side].override || teamLibrary.isManual(side,state.matchId);
      const team=selected || (!manual ? teamLibrary.match(state.teams[side]) : null);
      state.teams[side].selectionId=selected?.id??(manual?'manual':'');
      state.teams[side].selectionSource=selected?'手动选择战队库':manual?'手动修正':team?'自动匹配战队库':'自动读取';
      state.teams[side].libraryId=team?.id??null;
      const key = state.status === 'live' ? detectedTeamKey(state.teams[side]) : null;
      const stored = key ? findLogo(detectedLogoDir, key, '/detected-logos') : null;
      state.teams[side].detectedLogoKey = key;
      state.teams[side].detectedLogoUrl = stored?.url ?? null;
      state.teams[side].logoUrl = selected ? teamLibrary.logoUrl(selected)
        : manual ? (findLogo(logoDir, side)?.url ?? null)
        : stored?.url ?? (team ? teamLibrary.logoUrl(team) : null);
      if(team) Object.assign(state.teams[side],{name:team.name,override:team.name,displayName:team.displayName,abbreviationOverride:team.displayName});
    }
    return state;
  }
  const server = http.createServer(async (req, res) => {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.headers.host ?? '')) {
      return send(res, 403, { error: '只允许访问本机 HUD' });
    }
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname;
    if (!['GET', 'HEAD'].includes(req.method) &&
        (req.headers['sec-fetch-site'] === 'cross-site' ||
         (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host))) {
      return send(res, 403, { error: '请从本机控制台操作' });
    }
    try {
      if (req.method === 'POST' && route === '/gsi') {
        const payload = await readJson(req);
        currentModel.ingest(payload);
        teamLibrary.bindMatch(currentModel.snapshot().matchId);
        matchLog.observe(payload, snapshot());
        return send(res, 200, { ok: true });
      }
      if(req.method==='GET'&&route==='/api/referee-settings')return send(res,200,{settings:refereeSettings.get(),defaults:REFEREE_DEFAULTS,detailKeys:Object.keys(DETAIL_KEYS)});
      if(req.method==='POST'&&route==='/api/referee-settings')return send(res,200,{settings:refereeSettings.update(await readJson(req)),defaults:REFEREE_DEFAULTS,detailKeys:Object.keys(DETAIL_KEYS)});
      if(req.method==='GET'&&route==='/api/referee-profile')return send(res,200,{refereeId:matchLog.refereeId});
      if(req.method==='POST'&&route==='/api/referee-profile'){matchLog.setRefereeId((await readJson(req)).refereeId);return send(res,200,matchLog.snapshot());}
      if(req.method==='GET' && route==='/api/team-library') return send(res,200,teamLibrary.summary());
      if(req.method==='POST' && route==='/api/team-library') {
        const input = await readJson(req,3*1024*1024);
        const team = teamLibrary.upsert(input);
        return send(res,200,{team,...teamLibrary.summary()});
      }
      if(req.method==='GET' && route==='/api/team-library/export') {
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Content-Disposition':'attachment; filename="team-library.json"'});
        return res.end(JSON.stringify(teamLibrary.export()));
      }
      if(req.method==='POST' && route==='/api/team-library/import') {
        const input = await readJson(req,MAX_PACKAGE);
        const count = teamLibrary.import(input);
        return send(res,200,{count,...teamLibrary.summary()});
      }
      const libraryTeam=route.match(/^\/api\/team-library\/team\/([a-f0-9-]+)$/);
      if(libraryTeam && req.method==='GET') return send(res,200,teamLibrary.get(libraryTeam[1]));
      if(libraryTeam && req.method==='DELETE') {teamLibrary.delete(libraryTeam[1]); return send(res,200,teamLibrary.summary());}
      const assignment=route.match(/^\/api\/team-library\/assign\/(radiant|dire)$/);
      if(assignment && req.method==='POST') {
        const {id}=await readJson(req);
        if(id==='manual') {teamLibrary.manual(assignment[1],currentModel.snapshot().matchId);return send(res,200,snapshot());}
        if(id) teamLibrary.get(id);
        teamLibrary.assign(assignment[1],id,currentModel.snapshot().matchId);
        if(!id) clearLogo(logoDir,assignment[1]);
        currentModel.setTeamName(assignment[1],''); return send(res,200,snapshot());
      }
      const libraryLogo=route.match(/^\/library-logos\/([a-f0-9-]+)$/);
      if(req.method==='GET' && libraryLogo) {
        const logo=imageData(teamLibrary.get(libraryLogo[1]).logo);
        if(!logo) return send(res,404,{error:'队标尚未上传'});
        return send(res,200,logo.bytes,logo.type);
      }
      if (req.method === 'GET' && route === '/api/matches') return send(res,200,matchLog.snapshot());
      if (req.method === 'POST' && route === '/api/matches') {matchLog.upsert(await readJson(req));return send(res,200,matchLog.snapshot());}
      const singleDelete=route.match(/^\/api\/matches\/([a-f0-9-]+)\/delete$/);
      if(req.method==='POST' && singleDelete) {matchLog.delete(singleDelete[1]);return send(res,200,matchLog.snapshot());}
      if (route === '/api/observer-settings') {
        if (req.method === 'GET') return send(res, 200, {
          settings: currentModel.observerSettings, defaults: DEFAULT_OBSERVER_SETTINGS
        });
        if (req.method === 'POST') {
          const patch = await readJson(req, 16384);
          if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
              Object.keys(patch).some(key => !['pauseMode', 'pauseSeconds', 'bpColumns', 'stages'].includes(key))) {
            throw new Error('观战设置格式不正确');
          }
          currentModel.setObserverSettings({ ...currentModel.observerSettings, ...patch });
          return send(res, 200, { settings: currentModel.observerSettings });
        }
      }
      if (req.method === 'POST' && route === '/api/settings') {
        currentModel.setEventTitle((await readJson(req)).eventTitle);
        return send(res, 200, { eventTitle: currentModel.eventTitle });
      }
      if (req.method === 'POST' && route === '/api/pause/assign') {
        currentModel.assignPause((await readJson(req)).side);
        return send(res, 200, currentModel.snapshot().pause);
      }
      if (req.method === 'POST' && route === '/api/pause/reset') {
        currentModel.resetPauseClock();
        return send(res, 200, currentModel.snapshot().pause);
      }
      const teamSetting = route.match(/^\/api\/teams\/(radiant|dire)$/);
      if (req.method === 'POST' && teamSetting) {
        currentModel.setTeamName(teamSetting[1], (await readJson(req)).name);
        teamLibrary.manual(teamSetting[1],currentModel.snapshot().matchId);
        return send(res, 200, currentModel.snapshot().teams[teamSetting[1]]);
      }
      const teamAbbreviationSetting = route.match(/^\/api\/team-abbreviations\/(radiant|dire)$/);
      if (req.method === 'POST' && teamAbbreviationSetting) {
        currentModel.setTeamAbbreviation(teamAbbreviationSetting[1], (await readJson(req)).abbreviation);
        teamLibrary.manual(teamAbbreviationSetting[1],currentModel.snapshot().matchId);
        return send(res, 200, currentModel.snapshot().teams[teamAbbreviationSetting[1]]);
      }
      const detectedUpload = route.match(/^\/api\/detected-logos\/(radiant|dire)$/);
      if (detectedUpload && req.method === 'POST') {
        const { bytes, extension } = await readImage(req);
        const current = currentModel.snapshot();
        const key = current.status === 'live' ? detectedTeamKey(current.teams[detectedUpload[1]]) : null;
        if (!key || req.headers['x-hud-team-key'] !== key) {
          throw new Error('已识别的战队发生变化，请确认队名后重新上传');
        }
        fs.mkdirSync(detectedLogoDir, { recursive: true });
        const staging = path.join(detectedLogoDir, key + '.upload');
        fs.writeFileSync(staging, bytes);
        fs.renameSync(staging, path.join(detectedLogoDir, key + '.' + extension));
        for (const other of LOGO_EXTENSIONS) {
          if (other !== extension) fs.rmSync(path.join(detectedLogoDir, key + '.' + other), { force: true });
        }
        return send(res, 200, { logoUrl: findLogo(detectedLogoDir, key, '/detected-logos').url });
      }
      const detectedImage = route.match(/^\/detected-logos\/([a-f0-9]{64})\.(png|webp|jpg)$/);
      if (detectedImage && req.method === 'GET') {
        const file = findLogo(detectedLogoDir, detectedImage[1], '/detected-logos');
        if (!file || file.extension !== detectedImage[2]) return send(res, 404, { error: '队标未找到' });
        return send(res, 200, fs.readFileSync(file.file), file.extension === 'jpg' ? 'image/jpeg' : 'image/' + file.extension);
      }
      const logoSetting = route.match(/^\/api\/team-logos\/(radiant|dire)$/);
      if (req.method === 'POST' && logoSetting) {
        const { bytes, extension } = await readImage(req);
        teamLibrary.manual(logoSetting[1],currentModel.snapshot().matchId);
        fs.mkdirSync(logoDir, { recursive: true });
        const staging = path.join(logoDir, `${logoSetting[1]}.upload`);
        fs.writeFileSync(staging, bytes);
        clearLogo(logoDir, logoSetting[1]);
        fs.renameSync(staging, path.join(logoDir, `${logoSetting[1]}.${extension}`));
        return send(res, 200, { logoUrl: findLogo(logoDir, logoSetting[1]).url });
      }
      if (req.method === 'DELETE' && logoSetting) {
        teamLibrary.manual(logoSetting[1],currentModel.snapshot().matchId);
        clearLogo(logoDir, logoSetting[1]);
        return send(res, 200, { logoUrl: null });
      }
      if (req.method === 'GET' && route === '/api/detail-panel') {
        if (req.headers['sec-fetch-site'] === 'cross-site' ||
            (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
          return send(res, 403, { error: '只允许本机 HUD 读取详情面板状态' });
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        detailClients.add(res);
        res.on('close', () => detailClients.delete(res));
        return res.write(detailEvent());
      }
      if (req.method === 'GET' && route === '/api/state') {
        const state = snapshot();
        if(url.searchParams.has('library')) {
          const team=teamLibrary.get(url.searchParams.get('library'));
          for(const side of ['radiant','dire']) Object.assign(state.teams[side],{name:team.name,displayName:team.displayName,logoUrl:teamLibrary.logoUrl(team)});
          const isPreview = url.searchParams.get('preview') === '1';
          if (!isPreview || !state.previewMatchActive) {
            state.winProbability.officialRaw = null;
            state.pause.active = false;
          }
          if (isPreview && !state.previewMatchActive) {
              state.winProbability.officialRaw = 62.5;
              state.pause.active = true;
              state.pause.assignedSide = url.searchParams.get('side') === 'dire' ? 'dire' : 'radiant';
              state.pause.remainingMs = { radiant: 754000, dire: 681000 };
            }
        }
        return send(res, 200, state);
      }
      const logo = route.match(/^\/team-logos\/(radiant|dire)\.(png|webp|jpg)$/);
      if (req.method === 'GET' && logo) {
        const current = findLogo(logoDir, logo[1]);
        if (!current || current.extension !== logo[2]) return send(res, 404, { error: '队标尚未上传' });
        return send(res, 200, fs.readFileSync(current.file),
          current.extension === 'jpg' ? 'image/jpeg' : `image/${current.extension}`);
      }
      const portrait = route.match(/^\/(heroes|hero-icons|items|upgrade-icons)\/([a-z0-9_-]+)\.png$/);
      if (req.method === 'GET' && portrait) {
        const file = path.join(publicDir, portrait[1], `${portrait[2]}.png`);
        if (!fs.existsSync(file)) return send(res, 404, { error: 'Portrait not found' });
        return send(res, 200, fs.readFileSync(file), 'image/png');
      }
      if (req.method === 'GET' && ['/layout', '/overlay', '/team-preview'].includes(route)) {
        const file = { '/layout': 'hud-layout.html', '/overlay': 'hud-overlay.html', '/team-preview': 'team-preview.html' }[route];
        const template = fs.readFileSync(path.join(publicDir, file), 'utf8');
        const scene = fs.readFileSync(path.join(publicDir, 'hud-scene.html'), 'utf8');
        const page = template.replace('<!-- HUD_SCENE -->', () => scene);
        return send(res, 200, route === '/layout' ? controlPage(page) : page, 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && route === '/layout-reference.png') {
        const file = path.join(publicDir, 'layout-reference.png');
        if (!fs.existsSync(file)) return send(res, 404, { error: '没有布局参照图' });
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
        return res.end(fs.readFileSync(file));
      }
      if (req.method === 'GET' && route === '/settings') {
        const page = fs.readFileSync(path.join(publicDir, 'settings.html'), 'utf8')
          .replace('{{HUD_VERSION}}', require('../package.json').version);
        return send(res, 200, controlPage(page), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && ['/sponsor-wechat.jpg', '/sponsor-alipay.jpg', '/hud-nav-icons.svg'].includes(route)) {
        const file = path.join(publicDir, route.slice(1));
        if (!fs.existsSync(file)) return send(res, 404, { error: '素材未找到' });
        return send(res, 200, fs.readFileSync(file), route.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg');
      }
      const pages = {
        ...(hasSponsorImages ? { '/sponsor': 'sponsor.html' } : {}),
        '/appearance.css':'appearance.css','/control-theme.css':'control-theme.css','/control-shell.js':'control-shell.js','/ui-settings.js':'ui-settings.js',
        '/roshan.js':'roshan.js','/detail-panel.js':'detail-panel.js','/detail-panel.css':'detail-panel.css',
        '/hud-scene.js':'hud-scene.js','/hud-scene.css':'hud-scene.css','/hud-layout.js':'hud-layout.js', '/desktop/control': 'desktop-control.html', '/': 'desktop-control.html', '/control': 'desktop-control.html', '/hud': 'hud.html',
        '/match-records':'referee-records.html','/referee-records':'referee-records.html','/events':'referee-records.html','/team-library':'referee-records.html','/match-records.css':'match-records.css','/referee-control.js':'referee-control.js','/referee-control.css':'referee-control.css','/hud-preview.js':'hud-preview.js',
        '/teams':'field-teams.html','/field-teams.js':'field-teams.js','/team-picker.js':'team-picker.js',
        '/win-probability': 'win-probability.html',
        '/pause-timer': 'pause-timer.html',
        '/teams/radiant': 'team-radiant.html', '/teams/dire': 'team-dire.html',
        '/control-lists.js':'control-lists.js', '/app.js': 'app.js', '/observer-controls.js': 'observer-controls.js', '/matches.js':'matches.js', '/style.css': 'style.css' };
      if (req.method === 'GET' && Object.hasOwn(pages, route)) {
        const file = pages[route];
        const type = file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8';
        const content = fs.readFileSync(path.join(publicDir, file), 'utf8');
        return send(res, 200, type.startsWith('text/html') && content.includes('/control-theme.css') ? controlPage(content) : content, type);
      }
      return send(res, 404, { error: 'Not found' });
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  });
  server.setDetailHeld = held => {
    if (held === detailHeld) return;
    detailHeld = held;
    for (const response of detailClients) {
      if (!response.write(detailEvent())) response.destroy();
    }
  };
  server.closeDetailClients = () => {
    for (const response of detailClients) response.end();
  };
  return server;
}

if (require.main === module) {
  const port = Number(process.env.COMMUNITY_HUD_PORT ?? 31985);
  createServer().listen(port, '127.0.0.1', () => {
    console.log('Dota 2 观战 HUD 社区版 · by 拾肆丶');
    console.log(`Control: http://127.0.0.1:${port}/control`);
    console.log(`OBS HUD: http://127.0.0.1:${port}/hud`);
    console.log(`GSI: http://127.0.0.1:${port}/gsi`);
  });
}

module.exports = { createServer };
