'use strict';
/*
 * Videokonverter – Electron main process.
 */
const { app, BrowserWindow, ipcMain, dialog, Menu, Tray, shell, powerSaveBlocker, Notification, nativeImage, nativeTheme } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const edition = require('./edition');
const log = require('./logger');
const settings = require('./settings');
const queue = require('./queue');
const capsMod = require('./caps');
const { probe, scanFolder } = require('./probe');
const { resolveAll } = require('./bins');
const tools = require('./tools');
const { outputFor } = require('./output');
const { RemoteHub } = require('./remote/hub');
const winconf = require('./remote/winconf');
const F = require('../shared/formats');
const I18N = require('../shared/i18n');

const APP_NAME = edition.name;
const isWin = process.platform === 'win32';
app.setName(APP_NAME);
if (isWin) app.setAppUserModelId(edition.appId);

// keep renderer timers and media running when the window is hidden / minimized
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// let Chromium use the platform HEVC decoder for the editor preview where available
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let caps = null;
let bins = null;
let quitting = false;
let psbId = null;
let trayHintShown = false;
let hub = null;             // remote access
let remotePsb = null;
const START_HIDDEN = process.argv.includes('--tray'); // started with Windows
const ICON = path.join(__dirname, '..', '..', 'resources', 'icon.png');
const ICO = path.join(__dirname, '..', '..', 'resources', 'icon.ico');
const TRAY_ICON = path.join(__dirname, '..', '..', 'resources', 'tray.png');

const userData = app.getPath('userData');
const cacheDir = path.join(userData, 'cache');
const tmpRoot = () => {
  const t = settings.get('tempDir');
  return path.join(t && fs.existsSync(t) ? t : os.tmpdir(), APP_NAME.replace(/\W/g, ''));
};
const t = (key, vars) => I18N.t(settings.get('language') || edition.language, key, Object.assign({ app: APP_NAME, remote: edition.remoteApp }, vars));

/* -------------------------------------------------------------- startup */
function logSystemInfo() {
  log.section(`${APP_NAME} ${app.getVersion()} gestartet`);
  log.info(`Betriebssystem: ${os.type()} ${os.release()} (${os.arch()}), ${os.hostname()}`);
  log.info(`Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, Node ${process.versions.node}`);
  const cpus = os.cpus();
  log.info(`CPU: ${cpus[0] ? cpus[0].model : '?'} – ${cpus.length} logische Kerne`);
  log.info(`RAM: ${(os.totalmem() / 1073741824).toFixed(1)} GB gesamt, ${(os.freemem() / 1073741824).toFixed(1)} GB frei`);
  log.info(`Benutzerdaten: ${userData}`);
  log.info(`Temporärer Ordner: ${tmpRoot()}`);
  log.info(`FFmpeg: ${bins.ffmpeg} (${bins.bundledFfmpeg ? 'mitgeliefert' : 'System'})`);
  log.info(`Hilfsprogramme: heaacenc=${bins.heaacenc || '-'} mfenc=${bins.mfenc || '-'} procctl=${bins.procctl || '-'}`);
}

async function detectCaps(force) {
  const cacheFile = path.join(userData, 'caps.json');
  if (!force) {
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const st = fs.statSync(bins.ffmpeg);
      if (c && c._key === `${bins.ffmpeg}|${st.mtimeMs}|${app.getVersion()}`) {
        caps = c;
        log.info('Hardware-Fähigkeiten (Cache):\n' + capsMod.summary(caps));
        send('caps:update', caps);
        // refresh silently in the background (GPU / driver may have changed)
        setTimeout(() => detectCaps(true), 8000);
        return caps;
      }
    } catch (_) { /* no cache */ }
  }
  log.info('Erkenne Hardware und Encoder …');
  const c = await capsMod.detect(bins);
  try {
    const st = fs.statSync(bins.ffmpeg);
    c._key = `${bins.ffmpeg}|${st.mtimeMs}|${app.getVersion()}`;
  } catch (_) { /* ignore */ }
  caps = c;
  try { fs.writeFileSync(cacheFile, JSON.stringify(c), 'utf8'); } catch (_) { /* ignore */ }
  log.info('Hardware-Fähigkeiten:\n' + capsMod.summary(caps));
  send('caps:update', caps);
  return caps;
}

function send(ch, data) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}

/* --------------------------------------------------------------- window */
let firstWindow = true;
function createWindow() {
  const b = settings.get('windowBounds') || {};
  win = new BrowserWindow({
    width: b.width || 1400,
    height: b.height || 900,
    x: b.x, y: b.y,
    minWidth: 1040,
    minHeight: 680,
    title: APP_NAME,
    icon: fs.existsSync(ICO) && isWin ? ICO : ICON,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1117' : '#f4f6fb',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  });
  if (b.maximized) win.maximize();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  const hidden = START_HIDDEN && firstWindow;
  firstWindow = false;
  win.once('ready-to-show', () => { if (!hidden) win.show(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    const max = win.isMaximized();
    const nb = max ? Object.assign({}, settings.get('windowBounds') || {}, { maximized: true }) : Object.assign(win.getBounds(), { maximized: false });
    settings.set({ windowBounds: nb });
  };
  win.on('resize', debounce(saveBounds, 500));
  win.on('move', debounce(saveBounds, 500));
  win.on('close', (e) => {
    if (quitting) return;
    const busy = queue.isBusy();
    const remote = !!(hub && hub.server && settings.get('remoteStayTray')); // the phone needs the running program
    if ((busy && settings.get('minimizeToTray')) || settings.get('closeToTrayAlways') || remote) {
      e.preventDefault();
      win.hide();
      ensureTray();
      if (!trayHintShown && Notification.isSupported()) {
        trayHintShown = true;
        new Notification({ title: APP_NAME, body: t(remote && !busy ? 'notify.remote' : 'notify.background'), icon: ICON, silent: true }).show();
      }
      return;
    }
    if (busy) {
      const r = dialog.showMessageBoxSync(win, {
        type: 'warning', buttons: [t('dialog.quitAnyway'), t('dialog.toTray'), t('dialog.cancel')], defaultId: 1, cancelId: 2,
        title: APP_NAME, message: t('dialog.busyQuit')
      });
      if (r === 1) { e.preventDefault(); win.hide(); ensureTray(); return; }
      if (r === 2) { e.preventDefault(); return; }
      queue.cancelAll();
    }
    quitting = true;
  });
}

function debounce(fn, ms) {
  let h = null;
  return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); };
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/* ----------------------------------------------------------------- tray */
function ensureTray() {
  if (tray) return tray;
  const img = nativeImage.createFromPath(fs.existsSync(TRAY_ICON) ? TRAY_ICON : ICON);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }));
  tray.setToolTip(APP_NAME);
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  updateTrayMenu();
  return tray;
}
function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('tray.show'), click: showWindow },
    { type: 'separator' },
    { label: queue.paused ? t('tray.resume') : t('tray.pause'), click: () => { queue.setPaused(!queue.paused); updateTrayMenu(); } },
    { label: t('tray.cancelAll'), click: () => queue.cancelAll() },
    { type: 'separator' },
    { label: t('tray.quit'), click: () => { quitting = true; queue.cancelAll(); app.quit(); } }
  ]));
}

/* ----------------------------------------------------------------- menu */
function buildMenu() {
  const nav = (page) => () => { showWindow(); send('menu:navigate', page); };
  const template = [
    {
      label: t('menu.file'),
      submenu: [
        { label: t('menu.addFiles'), accelerator: 'CmdOrCtrl+O', click: () => { showWindow(); send('menu:addFiles'); } },
        { label: t('menu.addFolder'), accelerator: 'CmdOrCtrl+Shift+O', click: () => { showWindow(); send('menu:addFolder'); } },
        { type: 'separator' },
        { label: t('menu.startQueue'), accelerator: 'CmdOrCtrl+Enter', click: () => send('menu:start') },
        { label: t('menu.pauseQueue'), click: () => queue.setPaused(!queue.paused) },
        { type: 'separator' },
        { label: t('menu.quit'), accelerator: 'Alt+F4', click: () => { if (win) win.close(); else app.quit(); } }
      ]
    },
    {
      label: t('menu.view'),
      submenu: [
        { label: t('nav.convert'), accelerator: 'CmdOrCtrl+1', click: nav('convert') },
        { label: t('nav.editor'), accelerator: 'CmdOrCtrl+2', click: nav('editor') },
        { label: t('nav.queue'), accelerator: 'CmdOrCtrl+3', click: nav('queue') },
        { label: t('nav.remote'), accelerator: 'CmdOrCtrl+4', click: nav('remote') },
        { label: t('nav.settings'), accelerator: 'CmdOrCtrl+5', click: nav('settings') },
        { label: t('nav.log'), accelerator: 'CmdOrCtrl+6', click: nav('log') },
        { type: 'separator' },
        { role: 'resetZoom', label: t('menu.zoomReset') },
        { role: 'zoomIn', label: t('menu.zoomIn') },
        { role: 'zoomOut', label: t('menu.zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('menu.fullscreen') }
      ]
    },
    {
      label: t('menu.help'),
      submenu: [
        { label: t('menu.logShow'), accelerator: 'CmdOrCtrl+L', click: nav('log') },
        { label: t('menu.logOpen'), click: () => shell.openPath(log.file) },
        { label: t('menu.logSave'), click: () => saveLogAs() },
        { label: t('menu.logFolder'), click: () => shell.openPath(log.dir) },
        { type: 'separator' },
        { label: t('menu.redetect'), click: () => detectCaps(true) },
        { label: t('menu.devtools'), accelerator: 'F12', click: () => win && win.webContents.toggleDevTools() },
        { type: 'separator' },
        { label: t('menu.about'), click: nav('about') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function saveLogAs() {
  const def = path.join(app.getPath('documents'), path.basename(log.file));
  const r = await dialog.showSaveDialog(win, { title: t('menu.logSave'), defaultPath: def, filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.copyFileSync(log.file, r.filePath);
  log.info(`Debug-Protokoll gespeichert unter: ${r.filePath}`);
  return r.filePath;
}

/* --------------------------------------------------------- power & UI */
function updatePower(active) {
  if (active && settings.get('preventSleep')) {
    if (psbId === null) {
      psbId = powerSaveBlocker.start('prevent-app-suspension');
      log.info('Energiesparmodus/Standby wird während der Konvertierung verhindert (Bildschirm darf sich ausschalten).');
    }
  } else if (psbId !== null) {
    powerSaveBlocker.stop(psbId);
    psbId = null;
    log.info('Standby-Sperre aufgehoben.');
  }
}

function onTotals(tot) {
  send('queue:totals', tot);
  if (win && !win.isDestroyed()) {
    if (tot.active > 0) win.setProgressBar(Math.max(0.01, tot.fraction), { mode: tot.paused ? 'paused' : 'normal' });
    else win.setProgressBar(-1);
    const pct = Math.floor(tot.fraction * 100);
    win.setTitle(tot.active > 0 ? `${pct} % – ${APP_NAME}` : APP_NAME);
  }
  if (tray) tray.setToolTip(tot.active > 0 ? `${APP_NAME}\n${t('tray.progress', { pct: Math.floor(tot.fraction * 100), n: tot.active })}` : APP_NAME);
  updateTrayMenu();
}

let batchFinished = [];
function onFinished(job) {
  batchFinished.push(job);
  const focused = win && !win.isDestroyed() && win.isFocused() && win.isVisible();
  if (settings.get('notify') && !focused && Notification.isSupported() && ['done', 'error'].includes(job.status)) {
    new Notification({
      title: job.status === 'done' ? t('notify.done') : t('notify.failed'),
      body: job.status === 'done' ? path.basename(job.output) : `${job.name}: ${String(job.error || '').slice(0, 120)}`,
      icon: ICON, silent: true
    }).show();
  }
}

function onDrained() {
  if (!batchFinished.length) return;
  const done = batchFinished.filter((j) => j.status === 'done');
  const failed = batchFinished.filter((j) => j.status === 'error');
  log.info(`Warteschlange abgearbeitet: ${done.length} erfolgreich, ${failed.length} fehlgeschlagen.`);
  const focused = win && !win.isDestroyed() && win.isFocused() && win.isVisible();
  if (settings.get('notify') && Notification.isSupported() && !focused && batchFinished.length > 1) {
    new Notification({ title: APP_NAME, body: t('notify.allDone', { ok: done.length, fail: failed.length }), icon: ICON }).show();
  }
  const action = settings.get('afterQueue');
  const last = done[done.length - 1];
  batchFinished = [];
  if (action === 'open' && last) shell.showItemInFolder(last.output);
  if (action === 'sleep' || action === 'shutdown') powerAction();
}

/** Sleep or shut down, but not while a phone is still sending or loading files. */
let powerTimer = null;
function powerAction() {
  const action = settings.get('afterQueue');
  if (queue.isBusy() || quitting) return; // new jobs: decided again when they are done
  clearTimeout(powerTimer);
  if (hub && hub.receiving()) { powerTimer = setTimeout(powerAction, 5000); return; }
  if (action === 'sleep' && isWin) {
    log.info('Aktion nach Abschluss: Energiesparmodus');
    setTimeout(() => execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { windowsHide: true }, () => {}), 5000);
  }
  if (action === 'shutdown' && isWin) {
    log.info('Aktion nach Abschluss: Herunterfahren in 60 s (abbrechen mit "shutdown /a")');
    execFile('shutdown.exe', ['/s', '/t', '60', '/c', t('notify.shutdown')], { windowsHide: true }, () => {});
  }
}

/* ------------------------------------------------------------- settings */
/** Changes from the window and from a paired phone. */
function applySettings(patch) {
  const before = Object.assign({}, settings.data);
  const d = settings.set(patch);
  if (patch.language && patch.language !== before.language) {
    log.info(`Sprache geändert: ${patch.language}`);
    buildMenu();
    updateTrayMenu();
  }
  if ('preventSleep' in patch) updatePower(queue.running.size > 0);
  if ('parallelJobs' in patch) queue.pump();
  if (hub) {
    if ('remoteEnabled' in patch || ('remotePort' in patch && patch.remotePort !== before.remotePort)) {
      (d.remoteEnabled ? hub.start() : hub.stop()).then(updateRemotePower);
    } else if ('remoteLan' in patch || 'remoteTailscale' in patch) { hub.closePairing(); sendRemote(); }
    if ('remoteKeepAwake' in patch) updateRemotePower();
    hub.schedule();
  }
  return d;
}

/* -------------------------------------------------------- remote access */
const exe = () => app.getPath('exe');
const autostart = () => isWin && app.getLoginItemSettings({ path: exe(), args: ['--tray'] }).openAtLogin;
function updateRemotePower() {
  const on = !!(hub && hub.server && (settings.get('remoteKeepAwake') || hub.transfers > 0));
  if (on && remotePsb === null) {
    remotePsb = powerSaveBlocker.start('prevent-app-suspension');
    log.info('Fernzugriff: Energiesparmodus wird verhindert.');
  } else if (!on && remotePsb !== null) {
    powerSaveBlocker.stop(remotePsb);
    remotePsb = null;
  }
}
async function remoteStatus() { return Object.assign(await hub.status(), { autostart: autostart(), windows: isWin }); }
async function sendRemote() { send('remote:status', await remoteStatus()); }
function qrPath(text) {
  const qr = require('qrcode-generator')(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return { n, d };
}
function setupRemote() {
  hub = new RemoteHub({
    queue, settings: () => settings.data, dataDir: userData, cacheDir, bins, caps: () => caps, probe, scanFolder, videosDir: app.getPath('videos'), version: app.getVersion(),
    saveSettings: (patch) => { applySettings(patch); send('settings:update', patch); }
  });
  hub.on('status', sendRemote);
  hub.on('transfer', updateRemotePower);
  hub.on('paired', (name) => {
    send('remote:paired', name);
    if (settings.get('notify') && Notification.isSupported() && win && !win.isFocused()) new Notification({ title: APP_NAME, body: t('rem.paired', { name }), icon: ICON, silent: true }).show();
  });
  if (settings.get('remoteEnabled')) hub.start().then(updateRemotePower);
}
function registerRemoteIpc() {
  ipcMain.handle('remote:status', () => remoteStatus());
  ipcMain.handle('remote:pair', async () => {
    const p = await hub.openPairing();
    return p ? Object.assign(p, { qr: qrPath(p.link) }) : null;
  });
  ipcMain.handle('remote:closePair', () => hub.closePairing());
  ipcMain.handle('remote:remove', (_e, id) => hub.removeDevice(String(id)));
  ipcMain.handle('remote:firewallReady', () => winconf.firewallReady(exe(), edition.firewallRule));
  ipcMain.handle('remote:openFirewall', () => winconf.openFirewall(exe(), edition.firewallRule));
  ipcMain.handle('remote:autostart', (_e, on) => {
    app.setLoginItemSettings({ openAtLogin: !!on, path: exe(), args: ['--tray'] });
    log.info(`Autostart ${on ? 'eingeschaltet' : 'ausgeschaltet'}`);
    return autostart();
  });
  ipcMain.handle('link:open', (_e, name) => {
    const url = { tailscale: 'https://tailscale.com/download', remoteApp: edition.remoteAppUrl, source: edition.sourceUrl }[name];
    return url ? shell.openExternal(url) : undefined;
  });
}

/* ------------------------------------------------------------------ IPC */
function registerIpc() {
  ipcMain.handle('app:init', () => ({
    settings: settings.data, caps, version: app.getVersion(), platform: process.platform,
    edition: { name: APP_NAME, label: edition.label, remoteApp: edition.remoteApp, remoteAppUrl: edition.remoteAppUrl, sourceUrl: edition.sourceUrl },
    askLanguage: edition.askLanguage && !settings.get('languageChosen'), languageGuess: app.getLocale().slice(0, 2),
    logFile: log.file, queue: queue.list(), bins: { ffmpeg: bins.ffmpeg, bundled: bins.bundledFfmpeg, heaacenc: !!bins.heaacenc, mfenc: !!bins.mfenc },
    versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    paths: { userData, logs: log.dir, temp: tmpRoot(), documents: app.getPath('documents'), videos: app.getPath('videos') }
  }));
  ipcMain.handle('settings:set', (_e, patch) => applySettings(patch || {}));

  ipcMain.handle('dialog:openFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: t('menu.addFiles'), defaultPath: settings.get('lastInputDir') || app.getPath('videos'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: t('dialog.mediaFiles'), extensions: F.MEDIA_EXTENSIONS }, { name: t('dialog.allFiles'), extensions: ['*'] }]
    });
    if (r.canceled) return [];
    if (r.filePaths[0]) settings.set({ lastInputDir: path.dirname(r.filePaths[0]) });
    return r.filePaths;
  });
  ipcMain.handle('dialog:openFolders', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: t('menu.addFolder'), defaultPath: settings.get('lastInputDir') || app.getPath('videos'),
      properties: ['openDirectory', 'multiSelections']
    });
    if (r.canceled) return [];
    if (r.filePaths[0]) settings.set({ lastInputDir: r.filePaths[0] });
    return r.filePaths;
  });
  ipcMain.handle('dialog:chooseDir', async (_e, def) => {
    const r = await dialog.showOpenDialog(win, { defaultPath: def || app.getPath('videos'), properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:saveFile', async (_e, opts) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: opts.defaultPath, filters: opts.filters || [] });
    return r.canceled ? null : r.filePath;
  });
  ipcMain.handle('dialog:message', (_e, opts) => dialog.showMessageBox(win, Object.assign({ title: APP_NAME }, opts)).then((r) => r.response));

  ipcMain.handle('files:expand', (_e, { paths, recursive }) => {
    const out = [];
    for (const p of paths || []) {
      let st;
      try { st = fs.statSync(p); } catch (_) { continue; }
      if (st.isDirectory()) {
        const files = scanFolder(p, recursive);
        for (const f of files) out.push({ path: f, baseFolder: p });
        log.info(`Ordner hinzugefügt: ${p} (${files.length} Mediendateien${recursive ? ', inkl. Unterordner' : ''})`);
      } else if (st.isFile()) out.push({ path: p, baseFolder: null });
    }
    return out;
  });
  ipcMain.handle('media:probe', async (_e, file) => {
    try { return { ok: true, info: await probe(bins.ffprobe, file) }; } catch (e) {
      log.warn(`Analyse fehlgeschlagen: ${file}: ${e.message}`);
      return { ok: false, error: e.code || e.message };
    }
  });

  ipcMain.handle('queue:addConvert', (_e, { items, profile, opts }) => {
    const p = F.normalizeProfile(profile);
    const added = [];
    for (const it of items) {
      const output = outputFor(it, p, opts);
      const job = queue.add({ kind: 'convert', name: path.basename(it.path), input: { path: it.path, probe: it.probe }, profile: p, output, collision: opts.collision });
      added.push(job.id);
    }
    return added;
  });
  ipcMain.handle('queue:addTimeline', (_e, spec) => {
    const p = F.normalizeProfile(spec.profile);
    const ids = [];
    const kind = spec.lossless ? 'lossless' : 'timeline';
    if (spec.splitEach) {
      const ext = path.extname(spec.output);
      const base = spec.output.slice(0, -ext.length);
      spec.segments.forEach((s, i) => {
        const job = queue.add({ kind, name: `${path.basename(base)} – ${i + 1}`, segments: [s], profile: p, output: `${base}_${String(i + 1).padStart(2, '0')}${ext}`, collision: spec.collision });
        ids.push(job.id);
      });
    } else {
      const job = queue.add({ kind, name: path.basename(spec.output), segments: spec.segments, profile: p, output: spec.output, collision: spec.collision });
      ids.push(job.id);
    }
    return ids;
  });
  ipcMain.handle('queue:list', () => queue.list());
  ipcMain.handle('queue:action', (_e, { action, id }) => {
    switch (action) {
      case 'pause': queue.pauseJob(id, true); break;
      case 'resume': queue.pauseJob(id, false); break;
      case 'cancel': queue.cancel(id); break;
      case 'remove': queue.remove(id); break;
      case 'retry': queue.retry(id); break;
      case 'up': queue.move(id, -1); break;
      case 'down': queue.move(id, 1); break;
      case 'pauseAll': queue.setPaused(true); break;
      case 'resumeAll': queue.setPaused(false); break;
      case 'cancelAll': queue.cancelAll(); break;
      case 'clearFinished': queue.clearFinished(); break;
      default: break;
    }
    updateTrayMenu();
    return queue.list();
  });

  ipcMain.handle('caps:redetect', () => detectCaps(true));
  ipcMain.handle('caps:selftest', async () => {
    if (!caps) await detectCaps(false);
    log.section('Encoder-Selbsttest');
    return tools.selfTest(queue, bins, caps, tmpRoot(), (r, i, n) => send('caps:selftestProgress', { r, i, n }));
  });

  ipcMain.handle('log:read', () => ({ text: log.read(), file: log.file }));
  ipcMain.handle('log:open', () => shell.openPath(log.file));
  ipcMain.handle('log:saveAs', () => saveLogAs());
  ipcMain.handle('log:folder', () => shell.openPath(log.dir));
  ipcMain.handle('log:write', (_e, { level, msg }) => log.write(level || 'INFO', `[UI] ${msg}`));

  ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
  ipcMain.handle('shell:show', (_e, p) => shell.showItemInFolder(p));
  ipcMain.handle('fs:exists', (_e, p) => { try { return fs.existsSync(p); } catch (_) { return false; } });

  ipcMain.handle('editor:proxy', async (_e, { file, info }) => {
    try {
      const out = await tools.makeProxy(bins, caps, cacheDir, file, info, (f) => send('editor:proxyProgress', { file, f }));
      return { ok: true, path: out };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('editor:thumbs', async (_e, { file, duration, count }) => {
    const list = await tools.thumbnails(bins, cacheDir, file, duration, count, (i, p) => send('editor:thumb', { file, i, p }));
    return list;
  });
  ipcMain.handle('app:clearCache', () => {
    try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    log.info('Vorschau-Cache geleert.');
    return true;
  });
}

/* ------------------------------------------------------------ lifecycle */
app.on('second-instance', (_e, argv) => { if (!argv.includes('--tray')) showWindow(); });

app.whenReady().then(async () => {
  log.init(path.join(userData, 'logs'));
  settings.load(userData);
  if (settings.migratedFrom) log.info(`Einstellungen aus Vorgängerversion übernommen: ${settings.migratedFrom}`);
  bins = resolveAll();
  logSystemInfo();
  if (isWin && bins.procctl && settings.get('noThrottle')) {
    execFile(bins.procctl, ['nothrottle', String(process.pid)], { windowsHide: true }, () => {});
  }
  queue.init({ dataDir: userData, bins, caps: () => caps, settings: () => settings.data, tmpRoot });
  queue.on('queue', (l) => send('queue:update', l));
  queue.on('job', (j) => send('queue:job', j));
  queue.on('progress', (p) => send('queue:progress', p));
  queue.on('totals', onTotals);
  queue.on('active', updatePower);
  queue.on('finished', onFinished);
  queue.on('drained', onDrained);
  log.onLine((lines) => send('log:lines', lines));
  setupRemote();
  registerIpc();
  registerRemoteIpc();
  buildMenu();
  createWindow();
  ensureTray();
  detectCaps(false).catch((e) => log.error(e));
  if (settings.get('autoStart')) setTimeout(() => queue.pump(), 1500);
  else if (queue.jobs.some((j) => j.status === 'waiting')) queue.setPaused(true);
});

app.on('window-all-closed', () => {
  if (queue.isBusy() && !quitting) return; // keep working in the tray
  app.quit();
});
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  updatePower(false);
  if (hub) hub.stop();
  log.info('Programm beendet.');
});
process.on('uncaughtException', (e) => { try { log.error(e); } catch (_) { /* ignore */ } });
process.on('unhandledRejection', (e) => { try { log.error(e instanceof Error ? e : String(e)); } catch (_) { /* ignore */ } });
