'use strict';
/* Secure bridge between the renderer UI and the main process. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (ch) => (cb) => {
  const fn = (_e, d) => cb(d);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('vk', {
  init: () => ipcRenderer.invoke('app:init'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  openFiles: () => ipcRenderer.invoke('dialog:openFiles'),
  openFolders: () => ipcRenderer.invoke('dialog:openFolders'),
  chooseDir: (def) => ipcRenderer.invoke('dialog:chooseDir', def),
  saveFile: (opts) => ipcRenderer.invoke('dialog:saveFile', opts),
  message: (opts) => ipcRenderer.invoke('dialog:message', opts),
  expand: (paths, recursive) => ipcRenderer.invoke('files:expand', { paths, recursive }),
  probe: (file) => ipcRenderer.invoke('media:probe', file),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } },
  addConvert: (items, profile, opts) => ipcRenderer.invoke('queue:addConvert', { items, profile, opts }),
  addTimeline: (spec) => ipcRenderer.invoke('queue:addTimeline', spec),
  queueList: () => ipcRenderer.invoke('queue:list'),
  queueAction: (action, id) => ipcRenderer.invoke('queue:action', { action, id }),
  redetect: () => ipcRenderer.invoke('caps:redetect'),
  selfTest: () => ipcRenderer.invoke('caps:selftest'),
  readLog: () => ipcRenderer.invoke('log:read'),
  openLog: () => ipcRenderer.invoke('log:open'),
  saveLogAs: () => ipcRenderer.invoke('log:saveAs'),
  openLogFolder: () => ipcRenderer.invoke('log:folder'),
  log: (level, msg) => ipcRenderer.invoke('log:write', { level, msg }),
  openPath: (p) => ipcRenderer.invoke('shell:open', p),
  showItem: (p) => ipcRenderer.invoke('shell:show', p),
  exists: (p) => ipcRenderer.invoke('fs:exists', p),
  proxy: (file, info) => ipcRenderer.invoke('editor:proxy', { file, info }),
  thumbs: (file, duration, count) => ipcRenderer.invoke('editor:thumbs', { file, duration, count }),
  clearCache: () => ipcRenderer.invoke('app:clearCache'),
  remote: {
    status: () => ipcRenderer.invoke('remote:status'),
    pair: () => ipcRenderer.invoke('remote:pair'),
    closePair: () => ipcRenderer.invoke('remote:closePair'),
    remove: (id) => ipcRenderer.invoke('remote:remove', id),
    firewallReady: () => ipcRenderer.invoke('remote:firewallReady'),
    openFirewall: () => ipcRenderer.invoke('remote:openFirewall'),
    autostart: (on) => ipcRenderer.invoke('remote:autostart', on)
  },
  openLink: (name) => ipcRenderer.invoke('link:open', name),
  on: {
    settings: on('settings:update'),
    remoteStatus: on('remote:status'),
    remotePaired: on('remote:paired'),
    queue: on('queue:update'),
    job: on('queue:job'),
    progress: on('queue:progress'),
    totals: on('queue:totals'),
    log: on('log:lines'),
    caps: on('caps:update'),
    selftest: on('caps:selftestProgress'),
    navigate: on('menu:navigate'),
    addFiles: on('menu:addFiles'),
    addFolder: on('menu:addFolder'),
    start: on('menu:start'),
    proxyProgress: on('editor:proxyProgress'),
    thumb: on('editor:thumb')
  }
});
