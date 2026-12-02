'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const FORMAT = 'zm-hud-team-library';
const MAX_PACKAGE = 32 * 1024 * 1024;
function imageData(value, { maxBytes = 2 * 1024 * 1024, label = '队标' } = {}) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw new Error(label + '格式不正确');
  const match = value.match(/^data:image\/(png|webp|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error(label + '仅支持 PNG、WebP 或 JPG');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > maxBytes || bytes.toString('base64') !== match[2]) throw new Error(label + '不能超过 ' + maxBytes / 1024 / 1024 + ' MB，且必须是有效图片数据');
  const png = bytes.length >= 24 && bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  const webp = bytes.length >= 12 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP';
  const jpeg = bytes.length >= 4 && bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
  if (!(match[1]==='png' && png || match[1]==='webp' && webp || match[1]==='jpeg' && jpeg)) throw new Error(label + '文件内容与格式不符');
  return { bytes, type: 'image/' + match[1] };
}
function validateEntry(input, requireId = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('战队资料格式不正确');
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g,' ').trim() : '';
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (!name || name.length > 40) throw new Error('战队全名需为 1–40 个字符');
  if (!displayName || displayName.length > 12 || /[\r\n\u0000-\u001f]/u.test(displayName)) throw new Error('显示名称需为 1–12 个字符');
  if(requireId && typeof input.id!=='string') throw new Error('资料包缺少战队编号');
  const id = input.id || randomUUID();
  if(typeof id!=='string') throw new Error('战队编号无效');
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) throw new Error('战队编号无效');
  const logo = input.logo ?? null; imageData(logo);
  const updatedAt=requireId && typeof input.updatedAt==='string' && Number.isFinite(Date.parse(input.updatedAt)) ? input.updatedAt : new Date().toISOString();
  const rawId = input.gameTeamId === undefined || input.gameTeamId === null ? '' : String(input.gameTeamId).trim();
  if (rawId && !/^[1-9]\d{0,15}$/.test(rawId)) throw new Error('游戏战队编号请填写正整数，或留空');
  return { id:id.toLowerCase(), name, displayName, logo, updatedAt, gameTeamId: rawId || null };
}
class TeamLibrary {
  constructor(file = null, { portable = false } = {}) {
    this.portable=portable;
    this.file=file; this.entries=[]; this.assignments={radiant:null,dire:null}; this.revision=randomUUID(); this.updatedAt=null;
    if (file && fs.existsSync(file)) {
      if (portable && fs.lstatSync(file).size > MAX_PACKAGE) throw new Error('战队资料包不能超过 32 MB');
      const saved=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/, ''));
      this.entries=this.validatePackage(saved);
      this.revision=saved.revision || this.revision; this.updatedAt=saved.updatedAt || null;
      for (const side of ['radiant','dire']) {
        const assignment=portable ? null : saved.assignments?.[side];
        if (assignment && (assignment.manual === true || this.entries.some(team=>team.id===assignment.teamId)) && typeof assignment.matchId==='string') this.assignments[side]=assignment;
      }
    }
  }
  validatePackage(input) {
    if (!input || input.format !== FORMAT || input.version !== 1 || !Array.isArray(input.teams) || input.teams.length > 100) throw new Error('请选择有效的战队资料包（最多 100 支队伍）');
    if (Buffer.byteLength(JSON.stringify(input),'utf8') > MAX_PACKAGE) throw new Error('战队资料包不能超过 32 MB');
    const teams=input.teams.map(team=>validateEntry(team,true));
    if (new Set(teams.map(team=>team.id)).size!==teams.length) throw new Error('资料包中存在重复战队编号');
    const gameIds=teams.map(team=>team.gameTeamId).filter(Boolean);
    if(new Set(gameIds).size!==gameIds.length) throw new Error('资料包中存在重复游戏战队编号');
    return teams;
  }
  export() { return {format:FORMAT,version:1,revision:this.revision,updatedAt:this.updatedAt,teams:this.entries}; }
  change(fn, { assignmentOnly = false } = {}) {
    const previous={entries:this.entries,assignments:structuredClone(this.assignments),revision:this.revision,updatedAt:this.updatedAt};
    try {
      fn();
      if (assignmentOnly && this.portable) return;
      this.revision=randomUUID(); this.updatedAt=new Date().toISOString();
      if (Buffer.byteLength(JSON.stringify(this.export()),'utf8')>MAX_PACKAGE) throw new Error('战队库总容量不能超过 32 MB');
      if (this.file) {
        fs.mkdirSync(path.dirname(this.file),{recursive:true});
        fs.writeFileSync(this.file+'.tmp',JSON.stringify(this.portable ? this.export() : {...this.export(),assignments:this.assignments}));
        fs.renameSync(this.file+'.tmp',this.file);
      }
    } catch(error) { Object.assign(this,previous); throw error; }
  }
  upsert(input) {
    const team=validateEntry(input);
    if (this.entries.some(entry=>entry.id!==team.id && entry.name.toLowerCase()===team.name.toLowerCase())) throw new Error('此战队全名已存在，请编辑原条目');
    if (team.gameTeamId && this.entries.some(entry=>entry.id!==team.id && entry.gameTeamId===team.gameTeamId)) throw new Error('游戏战队编号已存在，请编辑原条目');
    this.change(()=>{
      this.entries=this.entries.filter(entry=>entry.id!==team.id).concat(team);
      if (this.entries.length>100) throw new Error('战队库最多 100 支队伍');
    }); return team;
  }
  get(id) { const team=this.entries.find(entry=>entry.id===id); if (!team) throw new Error('找不到这支战队'); return team; }
  delete(id) {
    this.get(id);
    if (Object.values(this.assignments).some(item=>item?.teamId===id)) throw new Error('这支队伍正在使用，请先在本场战队中切回自动读取');
    this.change(()=>{this.entries=this.entries.filter(entry=>entry.id!==id);});
  }
  import(input) {
    const incoming=this.validatePackage(input);
    const merged=new Map(this.entries.map(entry=>[entry.id,entry]));
    for(const team of incoming) merged.set(team.id,team);
    const teams=[...merged.values()];
    if(teams.length>100) throw new Error('合并后超过 100 支队伍');
    if(new Set(teams.map(team=>team.name.toLowerCase())).size!==teams.length) throw new Error('同名队伍的编号不同，请先处理本地同名条目再导入');
    const gameIds=teams.map(team=>team.gameTeamId).filter(Boolean);
    if(new Set(gameIds).size!==gameIds.length) throw new Error('合并后游戏战队编号重复，请处理原条目');
    this.change(()=>{this.entries=teams;}); return incoming.length;
  }
  assign(side,id,matchId) {
    if(!['radiant','dire'].includes(side)) throw new Error('未知阵营');
    if(id) this.get(id);
    this.change(()=>{this.assignments[side]=id?{teamId:id,matchId:String(matchId??'pending')}:null;},{ assignmentOnly: true });
  }
  clear(side) { if(this.assignments[side]) this.assign(side,null); }
  manual(side,matchId) {
    if(!['radiant','dire'].includes(side)) throw new Error('未知阵营');
    this.change(()=>{this.assignments[side]={manual:true,teamId:null,matchId:String(matchId??'pending')};},{ assignmentOnly: true });
  }
  isManual(side,matchId) {
    const entry=this.assignments[side];
    return entry?.manual===true && (entry.matchId==='pending' || entry.matchId===String(matchId));
  }
  match(team) {
    const rawId=team.teamId===null || team.teamId===undefined ? '' : String(team.teamId);
    const gameId=/^[1-9]\d{0,15}$/.test(rawId)?rawId:null;
    if(gameId) { const found=this.entries.find(entry=>entry.gameTeamId===gameId); if(found) return found; }
    const normalize=name=>String(name??'').replace(/\s+/g,' ').trim().toLowerCase();
    const name=normalize(team.detectedName);
    if(!name || ['天辉','夜魇','radiant','dire'].includes(name)) return null;
    const matches=this.entries.filter(entry=>normalize(entry.name)===name && !(gameId && entry.gameTeamId && entry.gameTeamId!==gameId));
    return matches.length===1 ? matches[0] : null;
  }
  bindMatch(matchId) {
    if(matchId===null || matchId===undefined) return;
    const id=String(matchId);
    const changed=Object.values(this.assignments).some(entry=>entry && entry.matchId!==id);
    if(!changed) return;
    this.change(()=>{for(const side of ['radiant','dire']) {const entry=this.assignments[side]; if(entry?.matchId==='pending') entry.matchId=id; else if(entry && entry.matchId!==id) this.assignments[side]=null;}},{ assignmentOnly: true });
  }
  selected(side,matchId) {
    const entry=this.assignments[side];
    return entry && (entry.matchId==='pending' || entry.matchId===String(matchId)) ? this.entries.find(team=>team.id===entry.teamId) : null;
  }
  logoUrl(team) {return team.logo?`/library-logos/${team.id}?v=${this.revision}`:null;}
  summary() {return {revision:this.revision,updatedAt:this.updatedAt,teams:this.entries.map(({logo,...team})=>({...team,logoUrl:this.logoUrl({id:team.id,logo})}))};}
}
module.exports={TeamLibrary,imageData,MAX_PACKAGE};
