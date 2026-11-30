'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DEFAULTS,normalize}=require('../desktop/rules');
function mergeSettings(current,patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!['enabled','hotkey','opacity','panels'].includes(k)))throw Error('设置格式不正确');
 const next=structuredClone(current);
 if(Object.hasOwn(patch,'enabled')){if(typeof patch.enabled!=='boolean')throw Error('覆盖开关不正确');next.enabled=patch.enabled;}
 if(Object.hasOwn(patch,'hotkey')){if(typeof patch.hotkey!=='string'||!/^(?:(?:Control|Alt|Shift)\+){1,3}F(?:[1-9]|1[0-2])$/.test(patch.hotkey))throw Error('快捷键需使用 Control、Alt、Shift 与 F1–F12 的组合');next.hotkey=patch.hotkey;}
 if(Object.hasOwn(patch,'opacity')){if(!Number.isFinite(patch.opacity)||patch.opacity<.3||patch.opacity>1)throw Error('透明度须为0.3至1');next.opacity=patch.opacity;}
 if(Object.hasOwn(patch,'panels')){
  if(!patch.panels||typeof patch.panels!=='object'||Array.isArray(patch.panels))throw Error('素材设置不正确');
  for(const [key,fields]of Object.entries(patch.panels)){
   if(!Object.hasOwn(DEFAULTS.panels,key)||!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(f=>!['x','y','scale'].includes(f)))throw Error('素材设置不正确');
   for(const [field,value]of Object.entries(fields)){const [min,max]=field==='scale'?[.4,2]:field==='x'?[0,1920]:[0,1080];if(!Number.isFinite(value)||value<min||value>max)throw Error('素材位置或大小超出范围');next.panels[key][field]=value;}
  }
 }
 return normalize(next);
}
class RefereeSettings {
 constructor(file=null){this.file=file;this.value=normalize();if(file&&fs.existsSync(file))this.value=normalize(JSON.parse(fs.readFileSync(file,'utf8')));}
 get(){return structuredClone(this.value);}
 update(patch){const next=mergeSettings(this.value,patch);if(this.file){fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify(next,null,2));fs.renameSync(this.file+'.tmp',this.file);}this.value=next;return this.get();}
}
module.exports={RefereeSettings,mergeSettings,DEFAULTS};
