const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gravixElectron', {
  isElectron: true,
  setIgnoreMouseEvents: (ignore, options) => {
    ipcRenderer.send('gravix:set-ignore-mouse', Boolean(ignore), options || { forward: true });
  },
  hideWindow: () => {
    ipcRenderer.send('gravix:hide-window');
  },
  showWindow: () => {
    ipcRenderer.send('gravix:show-window');
  },
  setLiveMode: (active) => {
    ipcRenderer.send('gravix:set-live-mode', Boolean(active));
  },
  captureScreen: () => {
    return ipcRenderer.invoke('gravix:capture-screen');
  },
  onScreenCaptured: (callback) => {
    const handler = (_event, dataUrl) => callback(dataUrl);
    ipcRenderer.on('gravix:screen-captured', handler);
    return () => ipcRenderer.removeListener('gravix:screen-captured', handler);
  },
});
