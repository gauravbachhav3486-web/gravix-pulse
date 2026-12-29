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
  toggleCaptureProtection: (enabled) => ipcRenderer.invoke('gravix:toggle-content-protection', enabled),
});

contextBridge.exposeInMainWorld('electronAPI', {
  ollamaListModels: (baseUrl, timeoutMs = 1500) =>
    ipcRenderer.invoke('ollama:listModels', baseUrl, timeoutMs),
  ollamaAbort: (requestId) => {
    ipcRenderer.send('ollama:abortStream', requestId);
  },
  ollamaChat: (params, onChunk) => {
    const requestId =
      params?.requestId || `ol_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const listener = (_event, payload) => {
      if (!payload || payload.requestId !== requestId) return;
      if (typeof onChunk === 'function') {
        onChunk(payload);
      }
      if (payload.done || payload.error) {
        ipcRenderer.removeListener('ollama:chatChunk', listener);
      }
    };

    if (params?.stream !== false) {
      ipcRenderer.on('ollama:chatChunk', listener);
    }

    return ipcRenderer
      .invoke('ollama:chatStream', { ...params, requestId })
      .finally(() => {
        if (params?.stream !== false) {
          ipcRenderer.removeListener('ollama:chatChunk', listener);
        }
      });
  },
});
