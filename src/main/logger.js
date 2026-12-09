'use strict';
/*
 * Debug log: one .txt file per app session in <userData>/logs.
 * Can be viewed, opened or exported from the "Hilfe/Help" menu.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const MAX_LOG_FILES = 40;

function stamp(d = new Date()) {
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

class Logger {
  constructor() {
    this.file = null;
    this.dir = null;
    this.buffer = [];
    this.listeners = new Set();
    this.recent = []; // last lines for the in-app viewer
  }

  init(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    const name = `debug_${stamp().replace(/[: ]/g, '-').replace(/\..*$/, '')}.txt`;
    this.file = path.join(dir, name);
    fs.writeFileSync(this.file, '﻿', 'utf8'); // BOM so Windows Notepad detects UTF-8
    this.prune();
    if (this.buffer.length) {
      fs.appendFileSync(this.file, this.buffer.join(''), 'utf8');
      this.buffer = [];
    }
    return this.file;
  }

  prune() {
    try {
      const files = fs.readdirSync(this.dir).filter((f) => /^debug_.*\.txt$/.test(f)).sort();
      while (files.length > MAX_LOG_FILES) {
        const f = files.shift();
        try { fs.unlinkSync(path.join(this.dir, f)); } catch (_) { /* ignore */ }
      }
    } catch (_) { /* ignore */ }
  }

  write(level, msg) {
    const text = typeof msg === 'string' ? msg : (msg instanceof Error ? `${msg.message}\n${msg.stack}` : JSON.stringify(msg, null, 2));
    const lines = text.split(/\r?\n/).map((l) => `[${stamp()}] [${level}] ${l}`);
    const block = lines.join(os.EOL) + os.EOL;
    if (this.file) {
      try { fs.appendFileSync(this.file, block, 'utf8'); } catch (_) { /* disk full etc. */ }
    } else this.buffer.push(block);
    for (const l of lines) {
      this.recent.push(l);
      if (this.recent.length > 3000) this.recent.shift();
    }
    for (const fn of this.listeners) {
      try { fn(lines); } catch (_) { /* ignore */ }
    }
  }

  info(m) { this.write('INFO', m); }
  warn(m) { this.write('WARN', m); }
  error(m) { this.write('ERROR', m); }
  debug(m) { this.write('DEBUG', m); }
  section(title) { this.write('INFO', `==================== ${title} ====================`); }

  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  read() {
    try { return fs.readFileSync(this.file, 'utf8').replace(/^﻿/, ''); } catch (_) { return this.recent.join('\n'); }
  }
}

module.exports = new Logger();
module.exports.stamp = stamp;
