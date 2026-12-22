'use strict';
/*
 * Builds the Windows x64 installer (NSIS) for Videokonverter.
 * Works on Windows and on Linux (cross-build, no Wine needed).
 *   npm run dist
 * Prerequisites: vendor/ffmpeg/bin (FFmpeg shared build, see scripts/fetch-ffmpeg.js)
 *                resources/bin (heaacenc.exe, libfdk-aac-2.dll, mfenc.exe, procctl.exe – see native/build.sh)
 */
const fs = require('fs');
const path = require('path');
const builder = require('electron-builder');

const root = path.join(__dirname, '..');
const need = [
  'vendor/ffmpeg/bin/ffmpeg.exe', 'vendor/ffmpeg/bin/ffprobe.exe', 'vendor/ffmpeg/bin/avcodec-63.dll',
  'resources/bin/heaacenc.exe', 'resources/bin/libfdk-aac-2.dll', 'resources/bin/mfenc.exe', 'resources/bin/procctl.exe',
  'resources/icon.ico', 'resources/icon.png'
];
const missing = need.filter((f) => !fs.existsSync(path.join(root, f)));
if (missing.length) {
  console.error('Fehlende Dateien:\n  ' + missing.join('\n  '));
  console.error('FFmpeg: node scripts/fetch-ffmpeg.js   Hilfsprogramme: bash native/build.sh');
  process.exit(1);
}
process.env.ELECTRON_MIRROR = process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';
process.env.ELECTRON_BUILDER_BINARIES_MIRROR = process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/';

// package.json holds the public edition; a local src/main/edition.json gives the second one its own name and identity
const edition = require('../src/main/edition');
const config = {
  appId: edition.appId, productName: edition.name, win: { executableName: edition.name },
  nsis: { shortcutName: edition.name, uninstallDisplayName: edition.name, artifactName: `${edition.setup}.\${ext}` }
};
builder.build({ targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64), projectDir: root, publish: 'never', config })
  .then((files) => { console.log('\nFertig:\n  ' + files.join('\n  ')); })
  .catch((e) => { console.error(e); process.exit(1); });
