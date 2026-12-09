'use strict';
/*
 * F004 – variable frame rate: "Original" frame rate in VFR (and Auto) mode must keep every source frame and
 * its timestamp. Runs real conversions through the app's queue and compares every frame timestamp of the
 * output with the source (first frame = 0).
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f004-vfr.js <F004 package dir> [--skip-long]
 * Tolerance: 10 µs for MP4/MOV/3GP (exact time scale); Matroska/WebM store milliseconds, so 0.5 ms there.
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
const WORK = path.join(os.tmpdir(), 'vk-f004');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
log.init(path.join(WORK, 'logs'));
const bins = resolveAll();
const results = [];
let caps;

function run(spec) {
  return new Promise((resolve) => {
    const job = queue.add(Object.assign({ collision: 'overwrite' }, spec));
    const fin = (j) => { if (j.id === job.id) { queue.off('finished', fin); resolve(j); } };
    queue.on('finished', fin);
  });
}
/** sorted presentation timestamps (seconds, exact from pts × time base) of the first video stream */
function stamps(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=time_base:packet=pts', '-of', 'json', file], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  const [n, d] = j.streams[0].time_base.split('/').map(Number);
  const t = j.packets.map((p) => Number(p.pts) * n / d).sort((a, b) => a - b);
  return t.map((x) => x - t[0]);
}
function steps(t) {
  const s = new Set();
  for (let i = 1; i < t.length; i++) s.add(Math.round((t[i] - t[i - 1]) * 1e4) / 10); // ms, 0.1 ms resolution
  return [...s].sort((a, b) => a - b);
}
const known = [];
function report(name, ok, detail, isKnown) {
  if (isKnown && !ok) { known.push(name); console.log(`KNOWN ${name.padEnd(58)} ${detail}`); return; }
  results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(58)} ${detail}`);
}
function videoKbit(file, t) {
  const sz = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=size', '-of', 'json', file], { encoding: 'utf8', maxBuffer: 1 << 28 })).packets.reduce((a, x) => a + Number(x.size), 0);
  return sz * 8 / (t[t.length - 1] + (t[t.length - 1] - t[t.length - 2])) / 1000;
}
function decodeOk(file) {
  try { execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] }); return true; } catch (_) { return false; }
}

/**
 * expect: { keep: true }                 – every source timestamp preserved
 *         { cfr: <fps>, frames: <n> }    – constant spacing 1/fps
 *         { bitrate: <kbit> }            – average video bitrate within ±15 % of the same job in CFR (45 fps)
 */
async function vcase(name, input, profile, expect, ref, isKnown) {
  const p = F.normalizeProfile(Object.assign({ acodec: 'none', speed: 'fastest' }, profile));
  const out = path.join(WORK, `${name.replace(/[^\w]+/g, '_')}.${F.CONTAINERS[p.container].ext}`);
  const j = await run({ kind: 'convert', name, input, profile: p, output: out });
  if (j.status !== 'done') return report(name, false, `${j.status}: ${j.error}`, isKnown);
  const t = stamps(j.output);
  const detail = [`${t.length} frames`, `steps ${steps(t).join('/')} ms`, j.info && j.info.video ? j.info.video : ''];
  let ok = true;
  if (expect.keep) {
    const tol = ['mkv', 'webm'].includes(p.container) ? 0.0005 : 0.00001;
    const r = ref || stamps(input.path);
    let maxd = Infinity;
    if (t.length === r.length) maxd = Math.max(...t.map((x, i) => Math.abs(x - r[i])));
    ok = t.length === r.length && maxd <= tol;
    detail.push(t.length === r.length ? `max Δ ${(maxd * 1e6).toFixed(1)} µs` : `source ${r.length} frames`);
  }
  if (expect.cfr) {
    const st = steps(t);
    ok = ok && st.every((x) => Math.abs(x - 1000 / expect.cfr) <= 0.2) && (!expect.frames || Math.abs(t.length - expect.frames) <= 2);
  }
  if (expect.bitrate) {
    const kb = videoKbit(j.output, t);
    const cp = F.normalizeProfile(Object.assign({}, p, { fpsMode: 'cfr' }));
    const cj = await run({ kind: 'convert', name: name + ' (CFR)', input, profile: cp, output: out.replace(/(\.\w+)$/, '_cfr$1') });
    const ck = cj.status === 'done' ? videoKbit(cj.output, stamps(cj.output)) : NaN;
    ok = ok && Math.abs(kb / ck - 1) <= 0.15;
    detail.push(`${kb.toFixed(0)} kbit/s, CFR 45 fps ${ck.toFixed(0)} kbit/s (target ${expect.bitrate})`);
  }
  if (expect.decode) { const d = decodeOk(j.output); ok = ok && d; detail.push(d ? 'full decode ok' : 'decode errors'); }
  return report(name, ok, detail.filter(Boolean).join(', '), isKnown);
}

(async () => {
  caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => ({ parallelJobs: 1, priority: 'normal', noThrottle: false, gpuFallback: true }), tmpRoot: () => path.join(WORK, 'tmp') });
  const dir = path.join(PKG, 'F004_VFR_Zeitstempel');
  const big = path.join(dir, 'F004_VFR_Eingang_60s.mp4');
  const BIG = { path: big, probe: await probe('ffprobe', big) };
  const job067 = JSON.parse(fs.readFileSync(path.join(dir, 'Original_Auftrag.json'), 'utf8'));

  if (!SKIP_LONG) {
    const refBig = stamps(big);
    // 067 exactly as reported (MP4, H.264, 1080p, Original, VFR, 8 bit, AAC) – here on the CPU (no NVIDIA GPU)
    await vcase('067 profile: MP4 H.264 1080p VFR (CPU)', BIG, Object.assign({}, job067.profile, { hwMode: 'cpu' }), { keep: true, decode: true }, refBig);
    await vcase('065 profile: same, frame-rate mode Auto', BIG, Object.assign({}, job067.profile, { hwMode: 'cpu', fpsMode: 'auto' }), { keep: true }, refBig);
    await vcase('066 profile: same, CFR (45 fps)', BIG, Object.assign({}, job067.profile, { hwMode: 'cpu', fpsMode: 'cfr' }), { cfr: 45, frames: 2700 });
  }

  // short VFR sources (4 s at 30 fps, then 4 s at 60 fps = 360 frames) in MP4 (1/60000), MKV (1/1000) and TS (1/90000)
  const s8 = path.join(WORK, 'vfr8.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '26', '-t', '8', '-i', big, '-vf', 'scale=320:180,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26',
    '-fps_mode', 'vfr', '-enc_time_base:v', 'demux', '-c:a', 'aac', '-b:a', '96k', s8]);
  const mk = (ext) => { const f = path.join(WORK, `vfr8.${ext}`); if (ext !== 'mp4') execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', s8, '-c', 'copy', f]); return f; };
  const SRC = {};
  for (const ext of ['mp4', 'mkv', 'ts']) { const f = mk(ext); SRC[ext] = { path: f, probe: await probe('ffprobe', f) }; }
  const ref = stamps(s8);
  if (ref.length !== 360) { console.log('test source broken:', ref.length); process.exit(2); }
  const vfr = { fps: 'original', fpsMode: 'vfr', hwMode: 'cpu' };

  const cases = [
    ['H.264 → MP4', 'mp4', { container: 'mp4', vcodec: 'h264' }],
    ['H.264 → MOV', 'mp4', { container: 'mov', vcodec: 'h264' }],
    ['H.264 → 3GP', 'mp4', { container: '3gp', vcodec: 'h264' }],
    ['H.264 → MKV (from TS 1/90000)', 'ts', { container: 'mkv', vcodec: 'h264' }],
    ['H.264 → MP4 (from MKV 1/1000)', 'mkv', { container: 'mp4', vcodec: 'h264' }],
    ['HEVC x265 → MP4', 'mp4', { container: 'mp4', vcodec: 'hevc' }],
    ['HEVC x265 → MKV (from TS)', 'ts', { container: 'mkv', vcodec: 'hevc' }],
    ['AV1 SVT → MP4', 'mp4', { container: 'mp4', vcodec: 'av1' }],
    ['AV1 SVT → WebM (from TS)', 'ts', { container: 'webm', vcodec: 'av1' }],
    ['VP9 → WebM', 'mp4', { container: 'webm', vcodec: 'vp9' }],
    ['VP8 → WebM (from TS)', 'ts', { container: 'webm', vcodec: 'vp8' }],
    ['MPEG-4 → MP4', 'mp4', { container: 'mp4', vcodec: 'mpeg4' }],
    ['MPEG-4 → MP4 (from TS 1/90000 → 1/45000)', 'ts', { container: 'mp4', vcodec: 'mpeg4' }],
    ['MPEG-4 → MOV (from MKV)', 'mkv', { container: 'mov', vcodec: 'mpeg4' }]
  ];
  if (caps.encoders.includes('liboapv')) cases.push(['APV → MOV', 'mp4', { container: 'mov', vcodec: 'apv' }]);
  for (const [name, src, p] of cases) await vcase(`VFR ${name}`, SRC[src], Object.assign({}, vfr, p), { keep: true });

  await vcase('Auto mode H.264 → MKV', SRC.mp4, { container: 'mkv', vcodec: 'h264', fps: 'original', fpsMode: 'auto', hwMode: 'cpu' }, { keep: true });
  await vcase('Auto mode HEVC → MP4 (from TS)', SRC.ts, { container: 'mp4', vcodec: 'hevc', fps: 'original', fpsMode: 'auto', hwMode: 'cpu' }, { keep: true });

  // trimmed VFR source keeps the timestamps of the chosen range (2 s .. 6 s → 60 frames at 30 fps + 120 at 60 fps)
  {
    const all = stamps(s8);
    const part = all.filter((x) => x >= 2 - 1e-6 && x < 6 - 1e-6).map((x, i, a) => x - a[0]);
    await vcase('VFR trimmed 2–6 s H.264 → MP4', Object.assign({}, SRC.mp4, { start: 2, end: 6 }), Object.assign({}, vfr, { container: 'mp4', vcodec: 'h264' }), { keep: true }, part);
  }
  // explicit frame rates still produce constant spacing
  await vcase('VFR + fixed 25 fps → MP4 (CFR result)', SRC.mp4, { container: 'mp4', vcodec: 'h264', fps: '25', fpsMode: 'vfr', hwMode: 'cpu' }, { cfr: 25, frames: 200 });
  await vcase('CFR original → MP4 (45 fps)', SRC.mp4, { container: 'mp4', vcodec: 'h264', fps: 'original', fpsMode: 'cfr', hwMode: 'cpu' }, { cfr: 45, frames: 360 });
  await vcase('VFR → TS container (needs CFR, 45 fps)', SRC.mp4, Object.assign({}, vfr, { container: 'ts', vcodec: 'h264' }), { cfr: 45, frames: 360 });

  // manual bitrate on a VFR source: x265 and SVT-AV1 must meet the target (they budget bits per frame)
  // known limit: an MPEG-TS source reports no average frame rate (avg_frame_rate 0/0), so x265 gets no hint
  for (const [name, src, p, isKnown] of [
    ['HEVC x265 VBR 300k → MP4', 'mp4', { container: 'mp4', vcodec: 'hevc' }],
    ['HEVC x265 VBR 300k → MKV (from MKV)', 'mkv', { container: 'mkv', vcodec: 'hevc' }],
    ['HEVC x265 VBR 300k → MKV (from TS, no avg rate)', 'ts', { container: 'mkv', vcodec: 'hevc' }, true],
    ['AV1 SVT VBR 300k → WebM (from MKV)', 'mkv', { container: 'webm', vcodec: 'av1' }],
    ['AV1 SVT VBR 300k → MP4', 'mp4', { container: 'mp4', vcodec: 'av1' }],
    ['H.264 x264 VBR 300k → MP4', 'mp4', { container: 'mp4', vcodec: 'h264' }],
    ['VP9 VBR 300k → WebM', 'mp4', { container: 'webm', vcodec: 'vp9' }]
  ]) await vcase(`Bitrate ${name}`, SRC[src], Object.assign({}, vfr, p, { bitrateMode: 'manual', rateControl: 'vbr', videoBitrate: 300, speed: 'balanced' }), { keep: true, bitrate: 300 }, null, isKnown);

  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed${known.length ? `, ${known.length} known limitation(s): ${known.join('; ')}` : ''}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
