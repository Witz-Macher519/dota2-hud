const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('referee', {
  windowAction: action => ipcRenderer.invoke('community:window-action', action),
  onWindowState: callback => ipcRenderer.on('community:window-state', (_event, state) => callback(state)),
  settings: () => ipcRenderer.invoke('referee:get'),
  save: settings => ipcRenderer.invoke('referee:save', settings),
  onNavigate: callback => ipcRenderer.on('referee:navigate', (_event, tab) => callback(tab)),
  onSettings: callback => ipcRenderer.on('referee:settings', (_event, settings) => callback(settings))
});
