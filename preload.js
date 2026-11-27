const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('aura', {
  win: (action, val) => ipcRenderer.send('win', action, val),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  fontsCss: () => ipcRenderer.invoke('fonts-css'),
  lyricsLookup: (q) => ipcRenderer.invoke('lyrics-lookup', q),
  readSidecar: (p) => ipcRenderer.invoke('read-sidecar', p),
  lookupArtist: (name, lang) => ipcRenderer.invoke('artist-lookup', name, lang),
  allowRoot: (dir) => ipcRenderer.invoke('allow-root', dir),
  scanFolder: (dir) => ipcRenderer.invoke('scan-folder', dir),
  readBytes: (p, start, end) => ipcRenderer.invoke('read-bytes', p, start, end),
  mediaUrl: (p) => 'aura-media://f/?p=' + encodeURIComponent(p)
});

contextBridge.exposeInMainWorld('spotify', {
  status: () => ipcRenderer.invoke('sp-status'),
  setClient: (id) => ipcRenderer.invoke('sp-set-client', id),
  login: () => ipcRenderer.invoke('sp-login'),
  logout: () => ipcRenderer.invoke('sp-logout'),
  api: (method, path, q, body) => ipcRenderer.invoke('sp-api', method, path, q, body),
  image: (url) => ipcRenderer.invoke('sp-image', url),
  openDashboard: () => ipcRenderer.invoke('sp-open')
});
