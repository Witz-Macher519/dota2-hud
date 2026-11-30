const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('referee', {
  settings: () => ipcRenderer.invoke('referee:get'),
  save: settings => ipcRenderer.invoke('referee:save', settings),
  onNavigate: callback => ipcRenderer.on('referee:navigate', (_event, tab) => callback(tab)),
  onSettings: callback => ipcRenderer.on('referee:settings', (_event, settings) => callback(settings))
});
