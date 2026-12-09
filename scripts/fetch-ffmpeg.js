'use strict';
/*
 * Downloads the FFmpeg "release full shared" build for Windows from gyan.dev into vendor/ffmpeg
 * (needs 7-Zip: 7z/7za in PATH). Only required for building the installer.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const URL = 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-full_build-shared.7z';
const root = path.join(__dirname, '..');
const dlDir = path.join(root, 'vendor', 'download');
fs.mkdirSync(dlDir, { recursive: true });
const file = path.join(dlDir, path.basename(URL));

function get(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(get(res.headers.location, dest));
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on('finish', () => out.close(resolve));
      return undefined;
    }).on('error', reject);
  });
}

(async () => {
  if (!fs.existsSync(file)) { console.log('Lade', URL); await get(URL, file); }
  const sha = await new Promise((r) => https.get(URL + '.sha256', (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => r(d.trim().split(/\s+/)[0])); }));
  const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (sha && sha.length === 64 && sha !== actual) throw new Error(`SHA-256 stimmt nicht: ${actual} != ${sha}`);
  const tmp = path.join(dlDir, 'x');
  fs.rmSync(tmp, { recursive: true, force: true });
  execFileSync(process.platform === 'win32' ? '7z.exe' : '7z', ['x', '-y', `-o${tmp}`, file], { stdio: 'inherit' });
  const top = fs.readdirSync(tmp).map((d) => path.join(tmp, d)).find((d) => fs.statSync(d).isDirectory());
  const dest = path.join(root, 'vendor', 'ffmpeg');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.join(dest, 'bin'), { recursive: true });
  for (const f of fs.readdirSync(path.join(top, 'bin'))) if (f !== 'ffplay.exe') fs.copyFileSync(path.join(top, 'bin', f), path.join(dest, 'bin', f));
  fs.copyFileSync(path.join(top, 'LICENSE'), path.join(dest, 'FFmpeg-LICENSE.txt'));
  fs.copyFileSync(path.join(top, 'README.txt'), path.join(dest, 'FFmpeg-README.txt'));
  console.log('FFmpeg bereit in', dest);
})().catch((e) => { console.error(e.message); process.exit(1); });
