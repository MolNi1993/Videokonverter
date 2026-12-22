'use strict';
/*
 * HTTPS server for remote access (Node.js standard library only). It knows nothing about the user interface: state and
 * commands come from the hub (bridge.js). Interface: docs/FERNZUGRIFF.md
 */
const fs = require('fs');
const https = require('https');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const log = require('../logger');
const { classify } = require('./netinfo');
const F = require('../../shared/formats');

const API_VERSION = 1;
const MAX_JSON = 1024 * 1024;
const MAX_CONNECTIONS = 64;
const LONG_POLL_MAX = 25;
const IDLE_MS = 60000;
const MOBILE_MS = 2000;   // on the way (Tailscale, often mobile data) progress is sent at most this often
const RESERVE = 500 * 1024 * 1024; // bytes that stay free on the PC
const FAIL_LIMIT = 30, FAIL_WINDOW = 5 * 60000;

/** Expected failure; the app evaluates the code. */
class RemoteError extends Error {
  constructor(code, status = 409) { super(code); this.code = code; this.status = status; }
}

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', '3gp': 'video/3gpp', avi: 'video/x-msvideo',
  ts: 'video/mp2t', m2ts: 'video/mp2t', wmv: 'video/x-ms-wmv', asf: 'video/x-ms-asf', m4a: 'audio/mp4', mp3: 'audio/mpeg', aac: 'audio/aac', ogg: 'audio/ogg',
  flac: 'audio/flac', wav: 'audio/wav', wma: 'audio/x-ms-wma'
};

class RemoteServer {
  constructor(hub, devices, inbox) {
    this.hub = hub;
    this.devices = devices;
    this.inbox = inbox;
    this.sockets = new Set();
    this.waiters = new Set();
    this.fails = new Map();
    this.uploading = new Set();
    this.uploaded = new Map(); // finished uploads of this session: a lost answer must not add a video twice
    this.rev = 1;
    this.snapshot = {};
    this.snapshotText = '';
    this.urgent = 0;           // revision of the last change that must not wait
    this.answered = new Map(); // device → time of its last state
    this.transfers = 0;        // running uploads and downloads
    this.closing = false;
  }

  /** Rejects when the port is in use. */
  start(port, host, tls) {
    this.http = https.createServer({ cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' }, (req, res) => this.handle(req, res));
    this.http.requestTimeout = 0;       // uploads may take hours; stalled connections end through the idle timeout
    this.http.headersTimeout = 15000;
    this.http.keepAliveTimeout = 70000;
    this.http.on('tlsClientError', (_e, s) => s.destroy());
    this.http.on('clientError', (_e, s) => s.destroy());
    // The plain listener in front decides before the TLS handshake who may connect at all
    this.net = net.createServer((s) => {
      if (this.closing || this.sockets.size >= MAX_CONNECTIONS || !this.hub.routeAllowed(classify(s.remoteAddress))) { s.destroy(); return; }
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
      s.on('error', () => s.destroy());
      s.setTimeout(IDLE_MS + 15000, () => s.destroy());
      s.setNoDelay(true);
      this.http.emit('connection', s);
    });
    return new Promise((resolve, reject) => {
      this.net.once('error', reject);
      this.net.listen({ port, host, exclusive: true }, () => {
        this.net.removeListener('error', reject);
        this.net.on('error', (e) => log.warn(`Fernzugriff: ${e.message}`));
        this.port = this.net.address().port;
        resolve(this.port);
      });
    });
  }
  stop() {
    this.closing = true;
    this.wake();
    try { this.net.close(); } catch (_) { /* not started */ }
    return new Promise((resolve) => setTimeout(() => { for (const s of this.sockets) s.destroy(); resolve(); }, 150));
  }

  /* ------------------------------------------------------------- state */
  publish(snapshot, urgent) {
    const text = JSON.stringify(snapshot);
    if (text === this.snapshotText) return;
    this.snapshotText = text;
    this.snapshot = snapshot;
    this.rev++;
    if (urgent) this.urgent = this.rev;
    this.wake();
  }
  wake() { for (const w of [...this.waiters]) w(); }
  waitForChange(since, seconds, req) {
    if (this.rev !== since || seconds <= 0 || this.closing) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); req.socket.removeListener('close', done); resolve(); };
      const t = setTimeout(done, seconds * 1000);
      this.waiters.add(done);
      req.socket.once('close', done);
    });
  }

  /* ----------------------------------------------------------- requests */
  async handle(req, res) {
    const ip = String(req.socket.remoteAddress || '');
    const ctx = { req, res, ip, route: classify(ip), read: false };
    try {
      if (!this.hub.routeAllowed(ctx.route)) throw new RemoteError('route_disabled', 403);
      let url;
      try { url = new URL(req.url, 'https://pc'); } catch (_) { throw new RemoteError('bad_request', 400); }
      ctx.query = url.searchParams;
      let parts;
      try { parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch (_) { throw new RemoteError('bad_request', 400); }
      if (parts[0] !== 'api' || parts[1] !== `v${API_VERSION}` || !parts[2]) throw new RemoteError('not_found', 404);
      const [name, ...args] = parts.slice(2);
      const get = req.method === 'GET' || req.method === 'HEAD';
      if (!get && req.method !== 'POST') throw new RemoteError('not_found', 404);
      if (get && name === 'hello') return this.json(ctx, 200, { app: 'videokonverter', api: API_VERSION, server_id: this.devices.serverId });
      if (!get && name === 'pair') return await this.pair(ctx);
      this.authenticate(ctx);
      const fn = this[`${get ? 'get' : 'post'}_${name}`];
      if (typeof fn !== 'function') throw new RemoteError('not_found', 404);
      return await fn.call(this, ctx, ...args);
    } catch (e) {
      if (e instanceof RemoteError) return this.fail(ctx, e.status, e.code);
      if (req.destroyed || res.destroyed || ['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE', 'ABORT_ERR'].includes(e.code)) { req.destroy(); return undefined; }
      if (e.code === 'ENOSPC') return this.fail(ctx, 507, 'disk_full');
      log.error(`Fernzugriff: interner Fehler: ${e.stack || e}`);
      return this.fail(ctx, 500, 'internal');
    }
  }
  json(ctx, status, data) {
    const { req, res } = ctx;
    if (res.headersSent) { req.destroy(); return; }
    let body = Buffer.from(JSON.stringify(data));
    const head = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (body.length > 1000 && /\bgzip\b/.test(String(req.headers['accept-encoding']))) { body = zlib.gzipSync(body); head['Content-Encoding'] = 'gzip'; }
    res.writeHead(status, Object.assign(head, { 'Content-Length': body.length }));
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  fail(ctx, status, code) {
    const { req, res } = ctx;
    if (!ctx.read) this.dropBody(ctx);
    this.json(ctx, status, { error: code });
  }

  blocked(ip) {
    const now = Date.now();
    const hits = (this.fails.get(ip) || []).filter((t) => now - t < FAIL_WINDOW);
    if (hits.length) this.fails.set(ip, hits); else this.fails.delete(ip);
    return hits.length >= FAIL_LIMIT;
  }
  addFail(ip) {
    if (this.fails.size > 1000) this.fails.clear();
    this.fails.set(ip, [...(this.fails.get(ip) || []), Date.now()]);
  }
  authenticate(ctx) {
    if (this.blocked(ctx.ip)) throw new RemoteError('too_many_attempts', 429);
    const auth = String(ctx.req.headers.authorization || '');
    ctx.token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    ctx.device = this.devices.authenticate(ctx.token, ctx.route);
    if (!ctx.device) { this.addFail(ctx.ip); throw new RemoteError('not_paired', 401); }
  }

  async body(ctx) {
    ctx.read = true;
    const chunks = [];
    let n = 0;
    for await (const c of ctx.req) {
      n += c.length;
      if (n > MAX_JSON) { ctx.read = false; throw new RemoteError('too_large', 413); }
      chunks.push(c);
    }
    let d;
    try { d = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (_) { throw new RemoteError('bad_request', 400); }
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new RemoteError('bad_request', 400);
    return d;
  }

  /* ------------------------------------------------------------ pairing */
  async pair(ctx) {
    if (this.blocked(ctx.ip)) throw new RemoteError('too_many_attempts', 429);
    const d = await this.body(ctx);
    const r = this.devices.pair(String(d.code || ''), d.device);
    if (!r) { this.addFail(ctx.ip); throw new RemoteError('pairing_failed', 403); }
    log.info(`Fernzugriff: Gerät gekoppelt (${r.dev.id}, über ${ctx.route})`);
    this.hub.devicesChanged(r.dev);
    this.json(ctx, 200, { token: r.token, device_id: r.dev.id, server_id: this.devices.serverId });
  }
  async post_unpair(ctx) {
    await this.body(ctx);
    this.devices.remove(ctx.device.id);
    log.info(`Fernzugriff: Gerät ${ctx.device.id} hat die Kopplung aufgehoben`);
    this.hub.devicesChanged(null);
    this.json(ctx, 200, { ok: true });
  }

  /* --------------------------------------------------------------- state */
  async get_state(ctx) {
    const since = Number(ctx.query.get('since') ?? -1);
    const wait = Math.min(LONG_POLL_MAX, Math.max(0, Number(ctx.query.get('wait')) || 0));
    await this.waitForChange(since, wait, ctx.req);
    if (ctx.route === 'tailscale' && wait && this.rev !== since) {
      const end = (this.answered.get(ctx.device.id) || 0) + MOBILE_MS;
      while (Date.now() < end && this.urgent <= since && !this.closing) await new Promise((r) => setTimeout(r, 100));
    }
    this.answered.set(ctx.device.id, Date.now());
    if (this.closing) throw new RemoteError('stopping', 503);
    if (ctx.res.destroyed) return;
    // check again after waiting: the device may have been removed in the meantime
    if (!this.devices.authenticate(ctx.token, ctx.route)) throw new RemoteError('not_paired', 401);
    this.json(ctx, 200, Object.assign({ rev: this.rev, route: ctx.route }, this.snapshot));
  }
  get_options(ctx) { this.json(ctx, 200, this.hub.options()); }
  get_library(ctx) { this.json(ctx, 200, { files: this.hub.library() }); }
  async get_browse(ctx) { this.json(ctx, 200, await this.hub.browse(ctx.query.get('root'), ctx.query.get('path') || '')); }

  /* ------------------------------------------------------------ commands */
  async command(ctx, name, args) { this.json(ctx, 200, Object.assign({ ok: true }, await this.hub.command(name, args))); }
  async post_action(ctx, name) {
    await this.body(ctx);
    if (!['start', 'pause', 'resume', 'cancel_all', 'clear_finished'].includes(name)) throw new RemoteError('not_found', 404);
    await this.command(ctx, name, {});
  }
  async post_items(ctx, id, action) {
    const d = await this.body(ctx);
    if (!['pause', 'resume', 'cancel', 'retry', 'remove', 'up', 'down', 'again'].includes(action)) throw new RemoteError('not_found', 404);
    await this.command(ctx, `item_${action}`, Object.assign(d, { id: String(id) }));
  }
  async post_settings(ctx) { await this.command(ctx, 'settings', await this.body(ctx)); }
  async post_convert(ctx) { await this.command(ctx, 'convert', await this.body(ctx)); }

  /* ------------------------------------------------------------- uploads */
  checkUpload(name, size) {
    const ext = path.extname(name).slice(1).toLowerCase();
    if (!name.trim() || !F.MEDIA_EXTENSIONS.includes(ext)) throw new RemoteError('unsupported_type', 415);
    if (!size) throw new RemoteError('empty_file', 400);
  }
  async checkSpace(size, have) {
    let free = Infinity;
    try { const s = await fs.promises.statfs(this.inbox.dir); free = s.bavail * s.bsize; } catch (_) { /* not available: the write itself will tell */ }
    if (free < size - have + RESERVE) throw new RemoteError('disk_full', 507);
  }
  uploadId(ctx) {
    const id = ctx.query.get('id') || '';
    if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new RemoteError('bad_request', 400);
    return id;
  }
  number(ctx, key) {
    const v = ctx.query.get(key) || '0';
    if (!/^\d{1,15}$/.test(v)) throw new RemoteError('bad_request', 400);
    return Number(v);
  }
  /** Asked before every upload: refusals arrive before gigabytes are sent, and an aborted upload continues at "received". */
  async get_upload(ctx) {
    const id = this.uploadId(ctx);
    const done = this.uploaded.get(`${ctx.device.id}:${id}`);
    if (done) { this.json(ctx, 200, Object.assign({ done: true }, done)); return; }
    const size = this.number(ctx, 'size');
    const received = this.inbox.received(this.inbox.part(ctx.device.id, id));
    this.checkUpload(ctx.query.get('name') || '', size);
    await this.checkSpace(size, received);
    this.json(ctx, 200, { done: false, received });
  }
  /** Raw video data starting at "offset". The profile was sent before with POST /prepare or is taken from the PC. */
  async post_upload(ctx) {
    const { req } = ctx;
    const id = this.uploadId(ctx);
    const key = `${ctx.device.id}:${id}`;
    const name = ctx.query.get('name') || '';
    const offset = this.number(ctx, 'offset');
    const length = Number(req.headers['content-length']);
    const size = this.number(ctx, 'size') || offset + length;
    if (!Number.isInteger(length) || length < 0 || offset + length !== size) throw new RemoteError('bad_request', 400);
    let profile = null;
    if (ctx.query.get('profile')) { try { profile = JSON.parse(ctx.query.get('profile')); } catch (_) { throw new RemoteError('bad_request', 400); } }
    const done = this.uploaded.get(key);
    if (done) { this.finishEarly(ctx, Object.assign({ ok: true, duplicate: true }, done)); return; }
    this.checkUpload(name, size);
    if (this.uploading.has(key)) throw new RemoteError('app_busy', 503); // the old connection is still closing, the app tries again
    this.uploading.add(key);
    this.transfer(1);
    try {
      const part = this.inbox.part(ctx.device.id, id);
      const have = this.inbox.received(part);
      if (offset > have) throw new RemoteError('bad_offset', 409);
      await this.checkSpace(size, offset);
      if (length > 0) {
        ctx.read = true;
        if (have) await fs.promises.truncate(part, offset); else await fs.promises.writeFile(part, '');
        let got = 0;
        const count = new Transform({ highWaterMark: 1024 * 1024, transform(c, _e, cb) { got += c.length; cb(null, c); } });
        await pipeline(req, count, fs.createWriteStream(part, { flags: 'r+', start: offset, highWaterMark: 4 * 1024 * 1024 }));
        if (got !== length) { req.destroy(); return; }
      }
      const target = this.inbox.finish(part, name);
      let r;
      try {
        r = await this.hub.command('add_file', { path: target, profile, start: ctx.query.get('start') !== '0' });
      } catch (e) {
        this.inbox.discard(target);
        throw e;
      }
      this.uploaded.set(key, r);
      if (this.uploaded.size > 500) this.uploaded.delete(this.uploaded.keys().next().value);
      this.json(ctx, 200, Object.assign({ ok: true }, r));
    } finally { this.uploading.delete(key); this.transfer(-1); }
  }
  transfer(n) { this.transfers += n; this.hub.transferring(this.transfers); }
  finishEarly(ctx, data) { this.dropBody(ctx); this.json(ctx, 200, data); }
  /**
   * A body that is not wanted (e.g. gigabytes of a refused video): discard what is on its way for a moment, then hang up.
   * Closing at once would make Windows reset the connection, and the phone would never see the answer.
   */
  dropBody({ req, res }) {
    if (req.complete || res.headersSent) return;
    res.setHeader('Connection', 'close');
    req.resume();
    res.on('finish', () => setTimeout(() => { if (!req.complete) req.destroy(); }, 1000));
  }

  /* --------------------------------------------------------------- files */
  async get_files(ctx, key) {
    const file = /^[0-9a-f]{16,64}$/.test(String(key)) ? this.hub.fileFor(key) : null;
    this.transfer(1);
    try { await this.sendFile(ctx, file, null); } finally { this.transfer(-1); }
  }
  /** Preview picture: ?file=<key>, ?job=<id> or ?root=<n>&path=<path below the shared folder> */
  async get_thumb(ctx) {
    const pic = await this.hub.thumb({ file: ctx.query.get('file'), job: ctx.query.get('job'), root: ctx.query.get('root'), path: ctx.query.get('path') });
    await this.sendFile(ctx, pic, 'image/jpeg');
  }
  async sendFile(ctx, file, type) {
    const { req, res } = ctx;
    let st = null;
    try { st = file ? await fs.promises.stat(file) : null; } catch (_) { /* missing */ }
    if (!st || !st.isFile()) throw new RemoteError('file_missing', 404);
    const size = st.size;
    const tag = `"${size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const head = {
      'Content-Type': type || MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', ETag: tag,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`
    };
    let start = 0, end = size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
    const sameFile = !req.headers['if-range'] || req.headers['if-range'] === tag;
    if (m && (m[1] || m[2]) && sameFile) {
      if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; } else start = Math.max(0, size - Number(m[2]));
      if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': 0, ETag: tag }); res.end(); return; }
      status = 206;
      head['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    head['Content-Length'] = size ? end - start + 1 : 0;
    res.writeHead(status, head);
    if (req.method === 'HEAD' || !size) { res.end(); return; }
    await pipeline(fs.createReadStream(file, { start, end, highWaterMark: 1024 * 1024 }), res);
  }
}

module.exports = { RemoteServer, RemoteError, API_VERSION };
