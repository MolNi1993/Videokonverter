'use strict';
/* Locates the bundled tools (FFmpeg, FFprobe and the native helpers). */
const fs = require('fs');
const path = require('path');

const isWin = process.platform === 'win32';

function candidates(name) {
  const exe = isWin ? `${name}.exe` : name;
  const list = [];
  if (process.env.VK_BIN_DIR) list.push(path.join(process.env.VK_BIN_DIR, exe));
  if (process.resourcesPath) list.push(path.join(process.resourcesPath, 'bin', exe));
  list.push(path.join(__dirname, '..', '..', 'resources', 'bin', exe));
  list.push(path.join(__dirname, '..', '..', 'vendor', 'ffmpeg', 'bin', exe));
  if (!isWin) list.push(path.join(__dirname, '..', '..', 'native', 'linux', exe));
  return list;
}

function find(name) {
  for (const c of candidates(name)) {
    try { if (fs.statSync(c).isFile()) return c; } catch (_) { /* next */ }
  }
  return null;
}

function resolveAll() {
  const ff = find('ffmpeg');
  const fp = find('ffprobe');
  return {
    ffmpeg: ff || (isWin ? 'ffmpeg.exe' : 'ffmpeg'),
    ffprobe: fp || (isWin ? 'ffprobe.exe' : 'ffprobe'),
    bundledFfmpeg: !!ff,
    heaacenc: find('heaacenc'),
    mfenc: isWin ? find('mfenc') : null,
    procctl: isWin ? find('procctl') : null
  };
}

module.exports = { resolveAll, isWin };
