'use strict';
/* Finished files that a paired device may load. Only files listed here can be downloaded, addressed by a random key. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const log = require('../logger');

const MAX = 300;

class History {
  constructor(file) {
    this.file = file;
    this.list = [];
    this.rev = 1;
    try { this.list = JSON.parse(fs.readFileSync(file, 'utf8')).filter((e) => e && e.key && e.path); } catch (_) { /* first start */ }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.list), 'utf8');
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) { log.warn(`Fernzugriff: Ergebnisliste nicht speicherbar (${e.message})`); }
  }
  add(entry) {
    const old = this.list.find((e) => e.path === entry.path);
    const key = crypto.randomBytes(16).toString('hex');
    this.list = [Object.assign({ key }, entry), ...this.list.filter((e) => e !== old)].slice(0, MAX);
    this.rev++;
    this.save();
    return key;
  }
  get(key) { return this.list.find((e) => e.key === key) || null; }
  byPath(p) { return this.list.find((e) => e.path === p) || null; }
  /** Entries whose file still exists, newest first. */
  available() {
    return this.list.filter((e) => { try { return fs.statSync(e.path).isFile(); } catch (_) { return false; } });
  }
}

module.exports = { History };
