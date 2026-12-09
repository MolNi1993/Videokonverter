'use strict';
/*
 * Regression tests for the bug reports of V1.1:
 *   F001 – total progress (footer, window title, taskbar) stayed at 0 % while a job was running
 *   F002 – HEVC on the CPU failed with "-threads 24" (x265 allows at most 16 frame threads)
 * Runs with 24 encoder threads (12-core / 24-thread target PC) regardless of the build machine.
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f001-f002.js <F002 package dir>
 */
process.env.VK_THREADS = process.env.VK_THREADS || '24';
const fs = require('fs');
const os = require('os');
const path = require('path');
const log = require('../src/main/logger');
const queue = require('../src/main/queue');
const capsMod = require('../src/main/caps');
const { probe } = require('../src/main/probe');
const { resolveAll } = require('../src/main/bins');
const F = require('../src/shared/formats');

const PKG = process.argv[2];
const WORK = path.join(os.tmpdir(), 'vk-regression');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
log.init(path.join(WORK, 'logs'));
const bins = resolveAll();
let caps = null;
const settings = { parallelJobs: 1, priority: 'normal', noThrottle: false, gpuFallback: true };
const results = [];

function run(spec) {
  return new Promise((resolve) => {
    const totals = [];
    const progress = [];
    const onTot = (t) => totals.push(Object.assign({ at: Date.now() }, t));
    const onProg = (p) => progress.push(Object.assign({ at: Date.now() }, p));
    queue.on('totals', onTot);
    queue.on('progress', onProg);
    const job = queue.add(Object.assign({ collision: 'overwrite' }, spec));
    const fin = (j) => {
      if (j.id !== job.id) return;
      queue.off('finished', fin); queue.off('totals', onTot); queue.off('progress', onProg);
      resolve({ job: j, totals, progress });
    };
    queue.on('finished', fin);
  });
}
function report(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail || ''}`);
}

(async () => {
  caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => settings, tmpRoot: () => path.join(WORK, 'tmp') });
  const src720 = path.join(PKG, '00_Quellen', 'M720_Vorpruefung_5s.mkv');
  const src8k = path.join(PKG, '00_Quellen', 'M8_Kalibrierung_2s.mkv');
  const p720 = await probe(bins.ffprobe, src720);
  const p8k = await probe(bins.ffprobe, src8k);
  console.log(`threads per job: ${process.env.VK_THREADS}`);

  // ---- F002 / V02 exactly as in the report (profile taken from V02_Auftrag.json)
  const v02 = JSON.parse(fs.readFileSync(path.join(PKG, 'Fehlerberichte', 'F002_HEVC_CPU_Threads', 'V02_Auftrag.json'), 'utf8'));
  let r = await run({ kind: 'convert', name: 'V02', input: { path: src720, probe: p720, start: v02.input.start, end: v02.input.end }, profile: F.normalizeProfile(v02.profile), output: path.join(WORK, 'V02.mp4') });
  let info = r.job.status === 'done' ? await probe(bins.ffprobe, r.job.output) : null;
  report('F002 V02 HEVC/AAC CPU 10 bit (24 threads)', !!info && info.video.codec_name === 'hevc' && info.video.bits === 10 && Math.abs(info.duration - 5) < 0.2,
    info ? `${info.video.codec_name} ${info.video.width}x${info.video.height} ${info.video.bits} bit ${info.duration.toFixed(2)} s` : r.job.error);

  // ---- F002 GUI reproduction: 8K60 10 bit, HEVC CPU, best quality, very high, AAC 320
  // (needs > 8 GB RAM for x265 at 8K – set VK_SKIP_8K=1 on small build machines)
  if (!process.env.VK_SKIP_8K) {
  const guiProfile = F.normalizeProfile({ container: 'mp4', vcodec: 'hevc', hwMode: 'cpu', speed: 'quality', quality: 'veryhigh', bitDepth: 'auto', acodec: 'aac', audioBitrate: '320' });
  r = await run({ kind: 'convert', name: 'GUI-Repro', input: { path: src8k, probe: p8k }, profile: guiProfile, output: path.join(WORK, 'gui_8k_cpu.mp4') });
  info = r.job.status === 'done' ? await probe(bins.ffprobe, r.job.output) : null;
  report('F002 GUI repro 8K60 HEVC CPU (24 threads)', !!info && info.video.width === 7680 && info.video.bits === 10, info ? `${info.video.width}x${info.video.height} ${info.video.bits} bit` : r.job.error);
  }
  // same GUI profile (best quality, very high, AAC 320) on the 720p source
  r = await run({ kind: 'convert', name: 'GUI-Profil-720p', input: { path: src720, probe: p720 }, profile: F.normalizeProfile({ container: 'mp4', vcodec: 'hevc', hwMode: 'cpu', speed: 'quality', quality: 'veryhigh', bitDepth: 'auto', acodec: 'aac', audioBitrate: '320' }), output: path.join(WORK, 'gui_profile_720.mp4') });
  info = r.job.status === 'done' ? await probe(bins.ffprobe, r.job.output) : null;
  report('F002 GUI profile (best quality, very high, AAC 320) on 720p', !!info && info.video.codec_name === 'hevc' && info.video.bits === 10, info ? `${info.video.width}x${info.video.height} ${info.video.bits} bit` : r.job.error);

  // ---- F002 side effect: GPU → CPU fallback for HEVC (NVENC simulated as available; fails here → x265)
  const savedCaps = caps;
  caps = Object.assign({}, caps, { hwTested: Object.assign({}, caps.hwTested, { hevc_nvenc: true }), cuda: true });
  r = await run({ kind: 'convert', name: 'Fallback', input: { path: src720, probe: p720 }, profile: F.normalizeProfile({ container: 'mkv', vcodec: 'hevc', hwMode: 'gpu', acodec: 'opus' }), output: path.join(WORK, 'fallback.mkv') });
  caps = savedCaps;
  report('F002 GPU→CPU fallback ends on x265 with 24 threads', r.job.status === 'done' && r.job.fallback === true && /libx265/.test(r.job.info.video), `${r.job.status} ${r.job.info && r.job.info.video} ${r.job.error || ''}`);

  // ---- F001: footer/title/taskbar values follow the single running job
  await new Promise((res) => setTimeout(res, 300)); // queue idle → next job starts a new batch
  r = await run({ kind: 'convert', name: 'F001', input: { path: src720, probe: p720 }, profile: F.normalizeProfile({ container: 'mp4', vcodec: 'hevc', hwMode: 'cpu', speed: 'quality', acodec: 'aac' }), output: path.join(WORK, 'f001.mp4') });
  const mid = r.totals.filter((t) => t.running === 1 && t.fraction > 0.05 && t.fraction < 0.98);
  let maxGap = 0;
  for (const t of mid) {
    const p = r.progress.filter((x) => x.at <= t.at).pop();
    if (p) maxGap = Math.max(maxGap, Math.abs(p.progress - t.fraction));
  }
  report('F001 total progress follows running job', r.job.status === 'done' && mid.length >= 3 && maxGap < 0.05,
    `${r.progress.length} job updates, ${mid.length} intermediate totals (${mid.map((t) => Math.round(t.fraction * 100) + '%').slice(0, 8).join(' ')} …), max deviation ${(maxGap * 100).toFixed(1)} %`);

  // ---- error messages now name the cause
  const err = queue.errorFromTail(['x265 [error]: frameNumThreads (--frame-threads) must be [0 .. X265_MAX_FRAME_THREADS)', '[libx265 @ 0x1] [error] Cannot open libx265 encoder.', '[fc#0 @ 0x2] [error] Terminating thread with return code -22 (Invalid argument)', 'Conversion failed!'], -22);
  report('Error summary names the root cause', /frameNumThreads/.test(err) && !/Conversion failed/.test(err), err);

  const bad = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
