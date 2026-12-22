'use strict';
/*
 * Folder for videos sent by a paired device. Every file gets its own sub-folder so that its name (and with it the name
 * of the converted file) is kept. Unfinished uploads are stored as <key>.part and can be continued.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PART_DAYS = 7;

/** File name that Windows accepts, without any path. */
function safeName(name) {
  const base = String(name).split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim();
  const ext = path.extname(base).slice(0, 12);
  let stem = base.slice(0, base.length - path.extname(base).length).replace(/[. ]+$/, '').slice(0, 150);
  if (!stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = `Video_${stem}`;
  return stem + ext;
}

class Inbox {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  part(deviceId, uploadId) { return path.join(this.dir, `${crypto.createHash('sha256').update(`${deviceId}:${uploadId}`).digest('hex').slice(0, 24)}.part`); }
  received(part) { try { return fs.statSync(part).size; } catch (_) { return 0; } }

  finish(part, name) {
    const dir = path.join(this.dir, crypto.randomBytes(6).toString('hex'));
    fs.mkdirSync(dir);
    const target = path.join(dir, safeName(name));
    fs.renameSync(part, target);
    return target;
  }
  contains(file) { return path.dirname(path.dirname(path.resolve(file))) === path.resolve(this.dir); }
  discard(file) { if (this.contains(file)) fs.rmSync(path.dirname(file), { recursive: true, force: true }); }

  /** Deletes everything no job refers to any more, and uploads that were never finished. */
  clean(usedFiles) {
    const used = new Set(usedFiles.map((f) => path.dirname(path.resolve(f))));
    let entries = [];
    try { entries = fs.readdirSync(this.dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      const p = path.join(this.dir, e.name);
      try {
        const age = Date.now() - fs.statSync(p).mtimeMs;
        if (e.isDirectory() ? !used.has(path.resolve(p)) && age > 30000 : age > PART_DAYS * 86400000) fs.rmSync(p, { recursive: true, force: true });
      } catch (_) { /* in use, next time */ }
    }
  }
}

module.exports = { Inbox, safeName };
