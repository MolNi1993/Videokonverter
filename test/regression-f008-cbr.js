'use strict';
/*
 * F008 – CBR must deliver approximately the chosen constant video bitrate, also on easily compressible material.
 *   1) 104 / 105 exactly as reported (M8 reference 60 s → MP4 H.264 1080p30 CBR 2000 / 8000 kbit/s, AAC), measured
 *      over the full 60 s and in 5-s windows.
 *   2) every CPU encoder with CBR 2000 / 8000 on a 10-s 1080p30 excerpt of the same reference. Encoders that can pad
 *      (filler data / stuffing) must reach ≥ 90 %; encoders that cannot (SVT-AV1, VP8, VP9, WMV 8) are listed as INFO –
 *      the profile panel tells the user that the rate is a ceiling for them.
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f008-cbr.js <V6 package dir> [--skip-long]
 */
process.env.VK_THREADS = process.env.VK_THREADS || '24';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const log = require('../src/main/logger');
const queue = require('../src/main/queue');
const capsMod = require('../src/main/caps');
const { probe } = require('../src/main/probe');
const { resolveAll } = require('../src/main/bins');
const F = require('../src/shared/formats');

const PKG = process.argv[2];
const SKIP_LONG = process.argv.includes('--skip-long');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7); // e.g. --only=ts
const WORK = path.join(os.tmpdir(), 'vk-f008');
fs.mkdirSync(WORK, { recursive: true });
log.init(path.join(WORK, 'logs'));
const bins = resolveAll();
const results = [];
function run(spec) {
  return new Promise((resolve) => {
    const job = queue.add(Object.assign({ collision: 'overwrite' }, spec));
    const fin = (j) => { if (j.id === job.id) { queue.off('finished', fin); resolve(j); } };
    queue.on('finished', fin);
  });
}
function report(name, ok, detail, info) {
  if (info) { console.log(`INFO  ${name.padEnd(48)} ${detail}`); return; }
  results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(48)} ${detail}`);
}
function measure(file) {
  const pk = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=size,pts_time', '-of', 'json', file], { encoding: 'utf8', maxBuffer: 1 << 29 })).packets
    .map((p) => ({ t: Number(p.pts_time), b: Number(p.size) * 8 })).sort((a, b) => a.t - b.t);
  const t0 = pk.length ? pk[0].t : 0; // MPEG-TS starts at ~1.4 s
  for (const p of pk) p.t -= t0;
  const dur = pk.length > 1 ? pk[pk.length - 1].t + (pk[1].t - pk[0].t) : 1;
  const avg = pk.reduce((a, p) => a + p.b, 0) / dur / 1000;
  const win = [];
  for (let s = 0; s + 5 <= dur + 1e-6; s += 5) win.push(pk.filter((p) => p.t >= s && p.t < s + 5).reduce((a, p) => a + p.b, 0) / 5 / 1000);
  return { avg, minWin: win.length ? Math.min(...win) : avg, dur };
}

(async () => {
  const caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => ({ parallelJobs: 1, priority: 'normal', noThrottle: false, gpuFallback: true }), tmpRoot: () => path.join(WORK, 'tmp') });
  const m8 = path.join(PKG, 'Quellen', 'M8_Referenz_60s.mkv');
  const M8 = { path: m8, probe: await probe('ffprobe', m8) };

  if (!SKIP_LONG) {
    for (const id of ['104', '105']) {
      const prof = JSON.parse(fs.readFileSync(path.join(PKG, 'Belege', id, 'Auftrag.json'), 'utf8')).profile;
      const j = await run({ kind: 'convert', name: id, input: M8, profile: F.normalizeProfile(prof), output: path.join(WORK, `${id}.mp4`) });
      if (j.status !== 'done') { report(`${id}: H.264 MP4 1080p30 CBR ${prof.videoBitrate}`, false, j.error); continue; }
      const m = measure(j.output);
      report(`${id}: H.264 MP4 1080p30 CBR ${prof.videoBitrate} (60 s)`, m.avg >= 0.9 * prof.videoBitrate && m.avg <= 1.1 * prof.videoBitrate && m.minWin >= 0.8 * prof.videoBitrate,
        `${m.avg.toFixed(1)} kbit/s = ${(m.avg / prof.videoBitrate * 100).toFixed(1)} %, lowest 5-s window ${(m.minWin / prof.videoBitrate * 100).toFixed(1)} %, ${m.dur.toFixed(1)} s`);
    }
  }

  const clip = path.join(WORK, 'm8_1080p30_10s.mkv');
  if (!fs.existsSync(clip)) execFileSync(bins.ffmpeg, ['-v', 'error', '-y', '-t', '10', '-i', m8, '-map', '0:v:0', '-vf', 'scale=1920:1080,fps=30,format=yuv420p', '-c:v', 'ffv1', '-level', '3', clip]);
  const CLIP = { path: clip, probe: await probe('ffprobe', clip) };
  const pads = { h264: true, hevc: true, mpeg4: true, mpeg2: true };
  for (const [vc, cont] of [['h264', 'mp4'], ['h264', 'mkv'], ['h264', 'ts'], ['h264', 'mov'], ['hevc', 'mp4'], ['mpeg4', 'mp4'], ['mpeg2', 'ts'], ['av1', 'mkv'], ['vp9', 'webm'], ['vp8', 'webm'], ['wmv', 'asf']]) {
    if (ONLY && cont !== ONLY && vc !== ONLY) continue;
    for (const B of [2000, 8000]) {
      const profile = F.normalizeProfile({ container: cont, vcodec: vc, acodec: 'none', hwMode: 'cpu', speed: 'balanced', keepOriginalRes: true, fps: '30', fpsMode: 'cfr', bitrateMode: 'manual', rateControl: 'cbr', videoBitrate: B, bitDepth: '8' });
      const j = await run({ kind: 'convert', name: `${vc} ${cont} ${B}`, input: CLIP, profile, output: path.join(WORK, `cbr_${vc}_${cont}_${B}.${F.CONTAINERS[cont].ext}`) });
      if (j.status !== 'done') { report(`CBR ${vc}/${cont} ${B}`, false, j.error); continue; }
      const m = measure(j.output);
      const pct = m.avg / B * 100;
      report(`CBR ${vc}/${cont} ${B} kbit/s (${j.info.video})`, pct >= 90 && pct <= 110, `${m.avg.toFixed(0)} kbit/s = ${pct.toFixed(1)} %${pads[vc] ? '' : ' (no filler data possible – UI says rate is a ceiling)'}`, !pads[vc]);
    }
  }
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
