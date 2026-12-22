'use strict';
/* Paired devices (JSON). The access key itself is never stored, only its SHA-256 hash. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const log = require('../logger');

const PAIRING_MS = 5 * 60 * 1000;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const same = (a, b) => { const x = Buffer.from(hash(a)), y = Buffer.from(hash(b)); return crypto.timingSafeEqual(x, y); };

class Devices {
  constructor(file) {
    this.file = file;
    this.serverId = crypto.randomBytes(8).toString('hex');
    this.list = [];
    this.code = null;
    this.until = 0;
    this.fails = 0;
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (d.server_id) this.serverId = String(d.server_id);
      this.list = (d.devices || []).filter((x) => x && x.id && x.token_hash);
    } catch (e) {
      if (e.code !== 'ENOENT') log.warn(`Fernzugriff: Geräteliste nicht lesbar (${e.message})`);
      this.save();
    }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ server_id: this.serverId, devices: this.list }, null, 2), 'utf8');
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) { log.error(`Fernzugriff: Geräteliste nicht speicherbar (${e.message})`); }
  }

  /** Allows exactly one pairing for a short time and returns the one-time code. */
  openPairing() {
    this.code = crypto.randomBytes(16).toString('base64url');
    this.until = Date.now() + PAIRING_MS;
    this.fails = 0;
    return this.code;
  }
  closePairing() { this.code = null; this.until = 0; }
  secondsLeft() { return this.code ? Math.max(0, Math.ceil((this.until - Date.now()) / 1000)) : 0; }

  pair(code, name) {
    if (!this.secondsLeft()) return null;
    if (!same(code, this.code)) {
      if (++this.fails >= 10) { this.closePairing(); log.warn('Fernzugriff: Kopplung nach zu vielen falschen Codes geschlossen'); }
      return null;
    }
    this.closePairing();
    const token = crypto.randomBytes(32).toString('base64url');
    const clean = String(name || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Android';
    const dev = { id: crypto.randomBytes(6).toString('hex'), name: clean, token_hash: hash(token), created: Date.now(), last_seen: Date.now(), last_route: '' };
    this.list.push(dev);
    this.save();
    return { dev, token };
  }

  authenticate(token, route) {
    if (!token) return null;
    const h = Buffer.from(hash(token));
    const dev = this.list.find((d) => { const b = Buffer.from(String(d.token_hash)); return b.length === h.length && crypto.timingSafeEqual(b, h); });
    if (!dev) return null;
    const now = Date.now();
    const write = now - dev.last_seen > 60000 || dev.last_route !== route; // write to disk at most once a minute
    dev.last_seen = now;
    dev.last_route = route;
    if (write) this.save();
    return dev;
  }
  remove(id) {
    const n = this.list.length;
    this.list = this.list.filter((d) => d.id !== id);
    if (this.list.length !== n) this.save();
    return this.list.length !== n;
  }
}

module.exports = { Devices, PAIRING_MS };
