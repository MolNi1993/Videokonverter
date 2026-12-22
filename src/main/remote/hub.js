'use strict';
/*
 * Connects the HTTPS server with the program: builds the state for the phone, executes its commands and looks after
 * received files. Has no Electron dependency, so it can be tested with plain Node.js.
 */
const crypto = require('crypto');
const { execFile } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const log = require('../logger');
const F = require('../../shared/formats');
const { outputFor } = require('../output');
const { Devices, PAIRING_MS } = require('./devices');
const { History } = require('./history');
const { Inbox } = require('./inbox');
const { RemoteServer, RemoteError } = require('./server');
const cert = require('./cert');
const netinfo = require('./netinfo');
const P = require('./profile');

const DEFAULT_PORT = 47868;
const MAX_ITEMS = 200;       // more jobs are only counted
const MAX_BROWSE = 3000;
const MAX_CONVERT = 2000;
const PUBLISH_MS = 500;
const KEEP_SOURCE_MS = 24 * 3600 * 1000; // received originals of finished jobs, for "convert again"
const ACTIVE = ['waiting', 'running', 'paused'];
const AFTER = ['nothing', 'open', 'sleep', 'shutdown'];

const round = (v, n = 1) => { const f = 10 ** n; return Math.round((Number(v) || 0) * f) / f; };
const isMedia = (n) => F.MEDIA_EXTENSIONS.includes(path.extname(n).slice(1).toLowerCase());
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
function inside(root, p) {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

class RemoteHub extends EventEmitter {
  /** deps: { queue, settings, saveSettings(patch), dataDir, cacheDir, bins, caps(), probe, scanFolder, videosDir, version } */
  constructor(deps) {
    super();
    Object.assign(this, deps);
    this.dir = path.join(deps.dataDir, 'remote');
    this.devices = new Devices(path.join(this.dir, 'devices.json'));
    this.history = new History(path.join(this.dir, 'results.json'));
    this.inbox = new Inbox(path.join(this.dir, 'inbox'));
    this.server = null;
    this.error = null;
    this.preparing = 0;
    this.addChain = Promise.resolve();
    this.thumbJobs = new Map();
    this.thumbQueue = [];
    this.thumbActive = 0;
    this.totals = {};
    this.adr = { lan: [], tailscale: [] }; // own addresses, so that the phone knows new ones before it needs them
    const q = deps.queue;
    q.on('queue', () => { this.schedule(); this.scheduleClean(); });
    q.on('progress', () => this.schedule());
    q.on('totals', (t) => { this.totals = t; this.schedule(); });
    q.on('finished', (j) => this.finished(j));
    this.cleanInbox();
  }
  get s() { return this.settings(); }

  /* ------------------------------------------------------------- server */
  async start() {
    await this.stop();
    this.error = null;
    try {
      this.tls = cert.ensure(this.dir);
      for (const j of this.queue.jobs) if (j.status === 'done' && !this.history.byPath(j.output)) this.record(j);
      const server = new RemoteServer(this, this.devices, this.inbox);
      await server.start(Number(this.s.remotePort) || DEFAULT_PORT, '0.0.0.0', this.tls);
      this.server = server;
      await this.readAddresses();
      this.adrTimer = setInterval(() => this.readAddresses().then(() => this.schedule()), 60000);
      if (this.adrTimer.unref) this.adrTimer.unref();
      this.publish();
      log.info(`Fernzugriff eingeschaltet (Port ${server.port})`);
    } catch (e) {
      this.error = e.code === 'EADDRINUSE' ? 'port_in_use' : e.message;
      log.error(`Fernzugriff konnte nicht starten: ${e.message}`);
    }
    this.emit('status');
    return !this.error;
  }
  async stop() {
    this.devices.closePairing();
    clearInterval(this.adrTimer);
    if (!this.server) return;
    const s = this.server;
    this.server = null;
    await s.stop();
    log.info('Fernzugriff ausgeschaltet');
    this.emit('status');
  }
  async readAddresses() { this.adr = await netinfo.addresses(); return this.adr; }
  routeAllowed(route) {
    return route === 'local' || (route === 'lan' && this.s.remoteLan !== false) || (route === 'tailscale' && this.s.remoteTailscale !== false);
  }

  /** Everything the page "Fernzugriff" shows. */
  async status() {
    const adr = await this.readAddresses();
    return {
      running: !!this.server, error: this.error, port: this.server ? this.server.port : Number(this.s.remotePort) || DEFAULT_PORT,
      lan: adr.lan, tailscale: adr.tailscale, host: netinfo.hostName(), roots: this.roots(), outputDir: this.outputDir(),
      pairing: this.devices.secondsLeft(),
      devices: this.devices.list.map((d) => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.last_seen, route: d.last_route }))
    };
  }
  /** One-time code and link for the QR code. */
  async openPairing() {
    if (!this.server) return null;
    const adr = await this.readAddresses();
    const link = {
      v: 1, n: netinfo.hostName().slice(0, 40), i: this.devices.serverId, p: this.server.port,
      l: this.s.remoteLan !== false ? adr.lan.slice(0, 4) : [], t: this.s.remoteTailscale !== false ? adr.tailscale.slice(0, 2) : [],
      f: this.tls.fingerprint, c: this.devices.openPairing()
    };
    return { link: `videokonverter://pair?d=${Buffer.from(JSON.stringify(link)).toString('base64url')}`, seconds: PAIRING_MS / 1000, addresses: [...link.l, ...link.t] };
  }
  closePairing() { this.devices.closePairing(); }
  removeDevice(id) {
    if (this.devices.remove(id)) log.info(`Fernzugriff: Gerät ${id} entfernt`);
    if (this.server) this.server.wake(); // waiting requests of the removed device end at once
    this.emit('status');
  }
  transferring(n) { this.transfers = n; this.lastTransfer = Date.now(); this.emit('transfer'); }
  /** Files are on their way or were a moment ago: the phone sends one after the other, so the PC must not go to sleep or shut down yet. */
  receiving() { return !!this.server && (this.transfers > 0 || this.preparing > 0 || Date.now() - (this.lastTransfer || 0) < 60000); }
  devicesChanged(paired) { this.emit('status'); if (paired) this.emit('paired', paired.name); }

  /* -------------------------------------------------------------- state */
  schedule() {
    if (!this.server || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.publish(false); }, PUBLISH_MS);
  }
  publish(urgent = true) { if (this.server) this.server.publish(this.snapshot(), urgent); }

  item(j) {
    const src = j.input ? j.input.path : j.segments && j.segments[0] && j.segments[0].path;
    const pr = (j.input && j.input.probe) || {};
    const v = pr.video;
    const res = j.status === 'done' ? this.history.byPath(j.output) : null;
    const running = this.queue.running.has(j.id);
    return {
      id: j.id, name: j.name, state: j.status === 'paused' && !running ? 'held' : j.status, kind: j.kind,
      phone: !!j.origin, source: src ? path.basename(src) : '', folder: j.origin || !src ? '' : path.basename(path.dirname(src)),
      progress: round((j.progress || 0) * 100), speed: round(j.speed, 2), fps: round(j.fps, 0), eta: running && j.eta !== null && j.eta !== undefined ? Math.round(j.eta) : null,
      elapsed: j.finishedAt && j.startedAt ? Math.round((j.finishedAt - j.startedAt) / 1000) : Math.round(j.elapsed || 0),
      duration: round(pr.duration || 0), size_in: pr.size || 0, size_out: j.outSize || 0,
      source_info: v ? `${v.width}×${v.height} · ${String(v.codec_name || '').toUpperCase()}` : '', target: j.kind === 'lossless' ? '' : P.describe(j.profile),
      encoder: (j.info && j.info.video) || '', output: path.basename(j.output || ''), profile: j.kind === 'convert' ? j.profile : null,
      error: j.status === 'error' || j.status === 'skipped' ? String(j.error || '').slice(0, 400) : '', cpu_fallback: !!j.fallback, result: res ? res.key : null
    };
  }
  snapshot() {
    const jobs = this.queue.jobs;
    let shown = jobs;
    if (jobs.length > MAX_ITEMS) { // active jobs first, then the newest finished ones; the order of the list is kept
      const pick = new Set(jobs.filter((j) => ACTIVE.includes(j.status)).slice(0, MAX_ITEMS));
      for (let i = jobs.length - 1; i >= 0 && pick.size < MAX_ITEMS; i--) pick.add(jobs[i]);
      shown = jobs.filter((j) => pick.has(j));
    }
    const s = this.s;
    const n = (st) => jobs.filter((j) => j.status === st).length;
    const running = this.queue.running.size;
    const held = jobs.filter((j) => j.status === 'paused' && !this.queue.running.has(j.id)).length;
    const caps = this.caps();
    const gpu = caps && ((caps.gpus || []).find((g) => /nvidia|amd|radeon|intel arc/i.test(g.name)) || (caps.gpus || [])[0]);
    return {
      version: this.version, server: netinfo.hostName(), server_id: this.devices.serverId, port: this.server ? this.server.port : 0,
      lan: s.remoteLan !== false ? this.adr.lan : [], tailscale: s.remoteTailscale !== false ? this.adr.tailscale : [], gpu: gpu ? gpu.name : '',
      status: this.queue.paused && (running || n('waiting') || held) ? 'paused' : running ? 'running' : n('waiting') ? 'waiting' : held ? 'paused' : 'idle',
      items: shown.map((j) => this.item(j)), items_total: jobs.length, preparing: this.preparing,
      counts: { running, waiting: n('waiting'), held, done: n('done'), error: n('error') },
      fraction: round(this.totals.active ? this.totals.fraction : 0, 3),
      settings: { profile: s.profile, parallel: s.parallelJobs, after: s.afterQueue, collision: s.collision },
      roots: this.roots().map((r, i) => ({ i, name: path.basename(r) || r })), library_rev: this.history.rev, options_rev: this.optionsRev()
    };
  }
  options() { return Object.assign({ rev: this.optionsRev() }, P.options(this.caps(), this.s)); }
  optionsRev() {
    const c = this.caps(), presets = this.s.userPresets;
    if (!this.optCache || this.optCache.c !== c || this.optCache.presets !== presets) {
      this.optCache = { c, presets, rev: crypto.createHash('sha1').update(JSON.stringify(P.options(c, this.s))).digest('hex').slice(0, 12) };
    }
    return this.optCache.rev;
  }

  /* ----------------------------------------------------------- commands */
  outputDir() { return this.s.remoteOutputDir || this.s.outputDir || path.join(this.videosDir, 'Videokonverter'); }
  roots() { return (Array.isArray(this.s.remoteFolders) ? this.s.remoteFolders : [this.videosDir]).filter(Boolean); }
  job(id) {
    const j = this.queue.get(id);
    if (!j) throw new RemoteError('unknown_item', 404);
    return j;
  }
  async command(name, a) {
    const q = this.queue;
    const need = (j, ...states) => { if (!states.includes(j.status)) throw new RemoteError('wrong_state'); };
    switch (name) {
      case 'start': case 'resume': q.setPaused(false); break;
      case 'pause': q.setPaused(true); break;
      case 'cancel_all': q.cancelAll(); break;
      case 'clear_finished': q.clearFinished(); break;
      case 'item_pause': need(this.job(a.id), 'waiting', 'running'); q.pauseJob(a.id, true); break;
      case 'item_resume': {
        need(this.job(a.id), 'paused');
        if (q.paused) q.setPaused(false);
        q.pauseJob(a.id, false);
        break;
      }
      case 'item_cancel': need(this.job(a.id), ...ACTIVE); q.cancel(a.id); break;
      case 'item_retry': {
        const j = this.job(a.id);
        need(j, 'error', 'canceled');
        this.needSource(j);
        q.retry(a.id);
        break;
      }
      case 'item_remove': if (q.running.has(this.job(a.id).id)) throw new RemoteError('wrong_state'); q.remove(a.id); break;
      case 'item_up': case 'item_down': this.move(this.job(a.id), name === 'item_up' ? -1 : 1); break;
      case 'item_again': return this.again(this.job(a.id), a);
      case 'settings': this.changeSettings(a); break;
      case 'convert': return this.convert(a);
      case 'add_file': return this.addReceived(a);
      default: throw new RemoteError('not_found', 404);
    }
    this.publish(); // the phone sees the effect of its command at once
    return {};
  }

  /** The phone shows waiting jobs together: move past the next waiting one, not just past a finished one in between. */
  move(job, dir) {
    const q = this.queue;
    const pending = (j) => ['waiting', 'paused'].includes(j.status) && !q.running.has(j.id);
    const from = q.jobs.indexOf(job);
    let to = from + dir;
    while (q.jobs[to] && !pending(q.jobs[to])) to += dir;
    if (q.jobs[to]) for (let i = from; i !== to; i += dir) q.move(job.id, dir);
  }

  changeSettings(a) {
    const patch = {};
    if (a.profile && typeof a.profile === 'object') patch.profile = P.merge(this.s.profile, a.profile);
    if ([1, 2, 3, 4, 5, 6, 8].includes(a.parallel)) patch.parallelJobs = a.parallel;
    if (AFTER.includes(a.after)) patch.afterQueue = a.after;
    if (['rename', 'overwrite', 'skip'].includes(a.collision)) patch.collision = a.collision;
    if (Object.keys(patch).length) { this.saveSettings(patch); log.info(`Fernzugriff: Einstellungen geändert (${Object.keys(patch).join(', ')})`); }
  }

  needSource(j) {
    const files = j.input ? [j.input.path] : (j.segments || []).map((x) => x.path);
    if (!files.every((f) => fs.existsSync(f))) throw new RemoteError('file_missing', 404);
  }
  addJob(file, probe, profile, o) {
    const s = this.s;
    const output = outputFor({ path: file, baseFolder: o.baseFolder }, profile, { outputDir: o.outputDir, keepStructure: s.keepFolderStructure, suffix: s.fileSuffix });
    return this.queue.add({
      kind: 'convert', name: path.basename(file), input: { path: file, probe }, profile, output,
      collision: s.collision, hold: o.start === false, origin: o.phone ? 'phone' : null
    });
  }
  /** Video sent by the phone. */
  async addReceived(a) {
    let info;
    try { info = await this.probe(this.bins.ffprobe, a.path); } catch (e) {
      log.warn(`Fernzugriff: gesendete Datei nicht lesbar (${e.message})`);
      throw new RemoteError('not_readable', 415);
    }
    if (!info.video && !info.audio.length) throw new RemoteError('not_readable', 415);
    const dir = this.outputDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { throw new RemoteError('output_folder', 409); }
    const job = this.addJob(a.path, info, P.merge(this.s.profile, a.profile), { outputDir: dir, start: a.start, phone: true });
    this.publish();
    return { id: job.id };
  }
  again(j, a) {
    if (j.kind !== 'convert') throw new RemoteError('wrong_state');
    this.needSource(j);
    const dir = j.origin ? this.outputDir() : this.s.outputDir;
    const job = this.addJob(j.input.path, j.input.probe, P.merge(j.profile, a.profile), { outputDir: dir, start: a.start, phone: !!j.origin });
    this.publish();
    return { id: job.id };
  }

  /* ----------------------------------------------------- shared folders */
  /** Absolute path of something below a shared folder. Links that lead outside are refused. */
  resolve(root, rel) {
    const base = this.roots()[/^\d{1,3}$/.test(String(root)) ? Number(root) : -1];
    if (!base) throw new RemoteError('unknown_folder', 404);
    const p = path.resolve(base, String(rel || '').replace(/\0/g, ''));
    if (!inside(path.resolve(base), p)) throw new RemoteError('forbidden', 403);
    let real, realBase;
    try { realBase = fs.realpathSync.native(base); real = fs.realpathSync.native(p); } catch (_) { throw new RemoteError('file_missing', 404); }
    if (!inside(realBase, real)) throw new RemoteError('forbidden', 403);
    return { base: path.resolve(base), path: p };
  }
  async browse(root, rel) {
    const r = this.resolve(root, rel);
    let entries;
    try { entries = await fs.promises.readdir(r.path, { withFileTypes: true }); } catch (_) { throw new RemoteError('file_missing', 404); }
    entries = entries.filter((e) => !/^[.$~]/.test(e.name));
    const cmp = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }).compare;
    const folders = entries.filter((e) => e.isDirectory() && !/^(System Volume Information|desktop\.ini)$/i.test(e.name)).map((e) => ({ name: e.name })).sort((a, b) => cmp(a.name, b.name));
    const media = entries.filter((e) => e.isFile() && isMedia(e.name)).map((e) => e.name).sort(cmp).slice(0, MAX_BROWSE);
    const files = await Promise.all(media.map(async (name) => {
      try { const st = await fs.promises.stat(path.join(r.path, name)); return { name, size: st.size, time: Math.round(st.mtimeMs) }; } catch (_) { return null; }
    }));
    const up = path.relative(r.base, r.path);
    return { root: Number(root), name: path.basename(r.path) || r.path, path: up.split(path.sep).join('/'), folders: folders.slice(0, MAX_BROWSE), files: files.filter(Boolean) };
  }
  convert(a) {
    if (!Array.isArray(a.paths) || !a.paths.length || a.paths.length > MAX_CONVERT) throw new RemoteError('bad_request', 400);
    const profile = P.merge(this.s.profile, a.profile);
    const list = [];
    for (const rel of a.paths) {
      const r = this.resolve(a.root, rel);
      const st = fs.statSync(r.path);
      if (st.isDirectory()) for (const f of this.scanFolder(r.path, true)) list.push({ path: f, baseFolder: r.path });
      else if (st.isFile() && isMedia(r.path)) list.push({ path: r.path, baseFolder: null });
      if (list.length > MAX_CONVERT) throw new RemoteError('too_many_files', 413);
    }
    if (!list.length) throw new RemoteError('no_media', 404);
    this.preparing += list.length;
    this.publish();
    // Probing takes a moment per file: answer at once and add the jobs in the background, in the given order
    this.addChain = this.addChain.then(async () => {
      for (const f of list) {
        try {
          const info = await this.probe(this.bins.ffprobe, f.path);
          this.addJob(f.path, info, profile, { outputDir: this.s.outputDir, baseFolder: f.baseFolder, start: a.start !== false });
        } catch (e) {
          log.warn(`Fernzugriff: ${f.path} nicht lesbar: ${e.message}`);
          this.queue.addFailed({ name: path.basename(f.path), path: f.path, profile, error: 'PROBE_FAILED' });
        }
        this.preparing--;
      }
      this.schedule();
    }).catch((e) => log.error(e));
    return { accepted: list.length };
  }

  /* ----------------------------------------------------------- results */
  record(j) {
    const pr = (j.input && j.input.probe) || {};
    return this.history.add({
      path: j.output, size: j.outSize || 0, time: j.finishedAt || Date.now(), target: P.describe(j.profile), duration: round(pr.duration || 0),
      size_in: pr.size || 0, phone: !!j.origin, video: !!F.CONTAINERS[j.profile.container] && !F.CONTAINERS[j.profile.container].audioOnly && j.profile.vcodec !== 'none' && (j.kind !== 'convert' || !!pr.video)
    });
  }
  finished(j) {
    if (j.status === 'done' && this.s.remoteEnabled) this.record(this.queue.get(j.id) || j);
    this.schedule();
  }
  library() {
    return this.history.available().map((e) => ({
      key: e.key, name: path.basename(e.path), size: e.size, time: e.time, target: e.target, duration: e.duration, size_in: e.size_in, phone: e.phone, video: e.video
    }));
  }
  fileFor(key) { const e = this.history.get(String(key)); return e ? e.path : null; }

  /** Removes received originals that are no longer needed. */
  cleanInbox() {
    const old = Date.now() - KEEP_SOURCE_MS;
    this.inbox.clean(this.queue.jobs.filter((j) => j.origin && j.input && !(j.status === 'done' && j.finishedAt < old)).map((j) => j.input.path));
  }
  scheduleClean() {
    clearTimeout(this.cleanTimer);
    this.cleanTimer = setTimeout(() => this.cleanInbox(), 60000);
    if (this.cleanTimer.unref) this.cleanTimer.unref();
  }

  /* ----------------------------------------------------- preview images */
  async thumb(q) {
    let file = null;
    if (q.file) file = this.fileFor(q.file);
    else if (q.job) { const j = this.job(q.job); file = j.input ? j.input.path : j.segments[0].path; } else if (q.root !== null && q.root !== undefined) file = this.resolve(q.root, q.path).path;
    if (!file || !isMedia(file)) throw new RemoteError('file_missing', 404);
    let st;
    try { st = await fs.promises.stat(file); } catch (_) { throw new RemoteError('file_missing', 404); }
    const dir = path.join(this.cacheDir, 'remote');
    const out = path.join(dir, `${crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex')}.jpg`);
    if (!fs.existsSync(out)) {
      if (!this.thumbJobs.has(out)) {
        fs.mkdirSync(dir, { recursive: true });
        this.thumbJobs.set(out, this.renderThumb(file, out).finally(() => this.thumbJobs.delete(out)));
      }
      await this.thumbJobs.get(out);
    }
    if (!fs.existsSync(out) || !fs.statSync(out).size) throw new RemoteError('no_preview', 404);
    return out;
  }
  renderThumb(file, out) {
    return new Promise((resolve) => {
      const shot = (ss, done) => execFile(this.bins.ffmpeg, ['-v', 'error', '-nostdin', '-y', '-ss', String(ss), '-i', file, '-map', '0:v:0', '-frames:v', '1', '-an', '-sn',
        '-vf', "scale='min(480,iw)':-2", '-q:v', '5', '-f', 'image2', '-update', '1', out], { windowsHide: true, timeout: 30000 }, () => done(fs.existsSync(out) && fs.statSync(out).size > 0));
      const run = () => {
        this.thumbActive++;
        const end = () => { this.thumbActive--; resolve(); const n = this.thumbQueue.shift(); if (n) n(); };
        // second attempt from the start for very short videos; an empty file marks "no picture" (audio files)
        shot(3, (ok) => { if (ok) end(); else shot(0, (ok2) => { if (!ok2) { try { fs.writeFileSync(out, ''); } catch (_) { /* ignore */ } } end(); }); });
      };
      if (this.thumbActive < 2) run(); else this.thumbQueue.push(run);
    });
  }
}

module.exports = { RemoteHub, DEFAULT_PORT, samePath };
