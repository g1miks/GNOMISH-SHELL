const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('center', {
  info: invoke('center:info'),
  getPrefs: invoke('prefs:get'),
  setPrefs: invoke('prefs:set'),
  install: invoke('center:install'),
  uninstall: invoke('center:uninstall'),
  setAutostart: invoke('center:autostart'),
  launchShell: invoke('center:launch'),
  restartShell: invoke('center:restart'),
  open: invoke('center:open'),
  win: invoke('center:window'),
  on: (channel, fn) => {
    if (!['prefs:changed', 'center:progress', 'center:shell', 'center:maximized'].includes(channel)) throw new Error('unknown channel ' + channel);
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
});
