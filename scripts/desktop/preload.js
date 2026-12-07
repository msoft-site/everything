const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('everythingDesktop', {
  isDesktop: true,
  platform: process.platform,
  getAppInfo: () => ipcRenderer.invoke('desktop:get-app-info'),
  signalReady: () => ipcRenderer.send('desktop:renderer-ready'),
  onOpenFiles: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, files) => callback(files);
    ipcRenderer.on('desktop:open-files', listener);
    return () => ipcRenderer.removeListener('desktop:open-files', listener);
  },
  onMenuAction: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('desktop:menu-action', listener);
    return () => ipcRenderer.removeListener('desktop:menu-action', listener);
  },
  readHostFile: (token) => ipcRenderer.invoke('desktop:read-host-file', token),
  writeHostFile: (token, data) => ipcRenderer.invoke('desktop:write-host-file', token, data),
  statHostFile: (token) => ipcRenderer.invoke('desktop:stat-host-file', token),
  showOpenDialog: (options) => ipcRenderer.invoke('desktop:show-open-dialog', options),
  showSaveDialog: (options) => ipcRenderer.invoke('desktop:show-save-dialog', options),
  openAppWindow: (appId, fileTokens) => ipcRenderer.invoke('desktop:open-app-window', appId, fileTokens)
});
