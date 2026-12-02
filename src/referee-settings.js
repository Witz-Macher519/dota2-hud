'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DEFAULTS,isDetailKey,UI_SCALES,APPEARANCES,OUTPUT_WIDTHS,normalize}=require('../desktop/rules');
function mergeSettings(current,patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!['enabled','hotkey','detailKey','opacity','panels','outputWidth','uiScale','appearance','linkTeamScale'].includes(k)))throw Error('设置格式不正确');
 const next=structuredClone(current);
 if(Object.hasOwn(patch,'enabled')){if(typeof patch.enabled!=='boolean')throw Error('覆盖开关不正确');next.enabled=patch.enabled;}
 if(Object.hasOwn(patch,'hotkey')){if(typeof patch.hotkey!=='string'||!/^(?:(?:Control|Alt|Shift)\+){1,3}F(?:[1-9]|1[0-2])$/.test(patch.hotkey))throw Error('快捷键需使用 Control、Alt、Shift 与 F1–F12 的组合');next.hotkey=patch.hotkey;}
 if (Object.hasOwn(patch, 'detailKey')) {
  if (!isDetailKey(patch.detailKey)) throw Error('请选择受支持的单键作为详情面板快捷键');
  next.detailKey = patch.detailKey;
 }
 if(Object.hasOwn(patch,'opacity')){if(!Number.isFinite(patch.opacity)||patch.opacity<.3||patch.opacity>1)throw Error('透明度须为0.3至1');next.opacity=patch.opacity;}
 if (Object.hasOwn(patch, 'uiScale')) {
  if (!UI_SCALES.includes(patch.uiScale)) throw Error('请选择有效的界面缩放');
  next.uiScale = patch.uiScale;
 }
 if (Object.hasOwn(patch, 'appearance')) {
  if (!APPEARANCES.includes(patch.appearance)) throw Error('请选择有效的外观配色');
  next.appearance = patch.appearance;
 }
 if (Object.hasOwn(patch, 'linkTeamScale')) {
  if (typeof patch.linkTeamScale !== 'boolean') throw Error('队标联动选项无效');
  next.linkTeamScale = patch.linkTeamScale;
 }
 if (Object.hasOwn(patch, 'outputWidth')) {
  if (!OUTPUT_WIDTHS.includes(patch.outputWidth)) throw Error('请选择 1080p、1440p 或 4K 输出');
  next.outputWidth = patch.outputWidth;
 }
 if(Object.hasOwn(patch,'panels')){
  if(!patch.panels||typeof patch.panels!=='object'||Array.isArray(patch.panels))throw Error('素材设置不正确');
  for(const [key,fields]of Object.entries(patch.panels)){
   if(!Object.hasOwn(DEFAULTS.panels,key)||!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(f=>!['x','y','scale'].includes(f)))throw Error('素材设置不正确');
   for(const [field,value]of Object.entries(fields)){const [min,max]=field==='scale'?[.4,2]:field==='x'?[0,1920]:[0,1080];if(!Number.isFinite(value)||value<min||value>max)throw Error('素材位置或大小超出范围');next.panels[key][field]=value;}
  }
 }
 if (next.linkTeamScale && patch.panels?.dire?.scale !== undefined && patch.panels?.radiant?.scale === undefined) {
  next.panels.radiant.scale = next.panels.dire.scale;
 }
 return normalize(next);
}
class RefereeSettings {
 constructor(file=null){this.file=file;this.value=normalize();if(file&&fs.existsSync(file))this.value=normalize(JSON.parse(fs.readFileSync(file,'utf8')));}
 get(){return structuredClone(this.value);}
 update(patch){const next=mergeSettings(this.value,patch);if(this.file){fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify(next,null,2));fs.renameSync(this.file+'.tmp',this.file);}this.value=next;return this.get();}
}
module.exports={RefereeSettings,mergeSettings,DEFAULTS};
