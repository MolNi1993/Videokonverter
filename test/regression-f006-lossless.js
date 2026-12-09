'use strict';
/*
 * F006 – value 0 ("lossless") must be bit-exact, also in 10 bit.
 * Method as in the bug report: reference = raw frames AFTER the app's own pre-processing (the filter graph of the
 * job's execution plan) and BEFORE the encoder; compared frame by frame (MD5) with the decoded output.
 * Decoded twice: bundled FFmpeg 9 (libdav1d / native VP9 / H.264) and the independent Linux FFmpeg build.
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f006-lossless.js <F006 package dir> [--quick]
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
const { buildPlan } = require('../src/main/cmdbuilder');
const F = require('../src/shared/formats');

const PKG = process.argv[2];
const QUICK = process.argv.includes('--quick');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7); // e.g. --only=libaom
const WORK = path.join(os.tmpdir(), 'vk-f006');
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
const md5list = (bin, args) => execFileSync(bin, ['-v', 'error', ...args, '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 })
  .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim());
const vinfo = (f) => JSON.parse(execFileSync(bins.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt,width,height', '-of', 'json', f], { encoding: 'utf8' })).streams[0];
const known = [];
function report(name, ok, detail, isKnown) {
  if (isKnown) { known.push(`${name}: ${ok ? 'bit-exact this time' : 'not bit-exact'}`); console.log(`${ok ? 'INFO ' : 'KNOWN'} ${name.padEnd(60)} ${detail}`); return; }
  results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(60)} ${detail}`);
}

/** reference: the plan's own inputs + filter graph, written as raw frames instead of being encoded */
function referenceHashes(job) {
  const plan = buildPlan(job, { caps, bins, tmpDir: WORK, threads: Number(process.env.VK_THREADS) });
  const args = plan.steps[plan.steps.length - 1].args;
  const fc = args.indexOf('-filter_complex');
  const firstIn = args.indexOf('-i');
  let start = firstIn; // include input options (-ss / -t / -hwaccel …) that precede -i
  while (start > 0 && !['-stats_period'].includes(args[start - 2])) start--;
  const inputs = args.slice(start, fc > 0 ? fc : args.lastIndexOf('-i') + 2).filter((a) => a !== '-hwaccel_output_format');
  const pre = fc > 0 ? [...inputs, '-filter_complex', args[fc + 1], '-map', '[vout]'] : [...inputs, '-map', '0:v:0'];
  return { hashes: md5list(bins.ffmpeg, pre), plan };
}

async function lcase(name, input, profile, isKnown) {
  const p = F.normalizeProfile(Object.assign({ acodec: 'none', hwMode: 'cpu', quality: 'custom', qualityValue: '0', bitrateMode: 'auto' }, profile));
  const out = path.join(WORK, `${name.replace(/[^\w]+/g, '_')}.${F.CONTAINERS[p.container].ext}`);
  const job = { kind: 'convert', name, input, profile: p, output: out };
  const ref = referenceHashes(job);
  const t0 = Date.now();
  const j = await run(Object.assign({}, job));
  if (j.status !== 'done') return report(name, false, j.error, isKnown);
  const a = md5list(bins.ffmpeg, ['-i', j.output, '-map', '0:v:0']);
  let b = null;
  try { b = md5list('ffmpeg', ['-i', j.output, '-map', '0:v:0']); } catch (_) { /* Linux build may lack the decoder (APV) */ }
  const same = (h) => h && h.length === ref.hashes.length && h.every((x, i) => x === ref.hashes[i]);
  const nA = a.filter((x, i) => x === ref.hashes[i]).length;
  const v = vinfo(j.output);
  const ok = same(a) && (b === null || same(b));
  const encArgs = (() => { const s = ref.plan.steps[ref.plan.steps.length - 1].args; const i = s.indexOf('-c:v'); return s.slice(i + 1, i + 2).concat(s.filter((x, i) => /lossless|hbd-mds|order-hint|^-arnr|^lp=/.test(x) || (x === '1' && s[i - 1] === '-g'))).join(' '); })();
  return report(name, ok, `${nA}/${ref.hashes.length} identical (FFmpeg 9)${b ? `, ${b.filter((x, i) => x === ref.hashes[i]).length}/${ref.hashes.length} (2nd decoder)` : ''}, ${v.pix_fmt}, ${((Date.now() - t0) / 1000).toFixed(0)} s, ${(fs.statSync(j.output).size / 1048576).toFixed(1)} MB [${encArgs}]`, isKnown);
}

(async () => {
  caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => ({ parallelJobs: 1, priority: 'normal', noThrottle: false, gpuFallback: true }), tmpRoot: () => path.join(WORK, 'tmp') });
  const dir = path.join(PKG, 'F006_SVT_AV1_10bit_Lossless');
  const srcPath = path.join(dir, 'F006_Eingang_5s.mkv');
  const SRC = { path: srcPath, probe: await probe('ffprobe', srcPath) };
  const v14 = JSON.parse(fs.readFileSync(path.join(dir, 'Original_Auftrag.json'), 'utf8')).profile;

  if (!ONLY) {
  // V14 exactly as reported (MKV, AV1 libsvtav1, balanced, 720p30 CFR, 10 bit, custom 0, Opus) and V12 (8 bit)
  await lcase('V14: SVT-AV1 10 bit, value 0, balanced (5 s)', SRC, v14);
  await lcase('V12: SVT-AV1 8 bit, value 0, balanced (5 s)', SRC, Object.assign({}, v14, { bitDepth: '8' }));
  await lcase('V14 with "same as source" (10-bit source)', SRC, Object.assign({}, v14, { bitDepth: 'auto' }));
  }

  // second source: moving synthetic 10-bit picture
  const syn = path.join(WORK, 'syn10.mkv');
  execFileSync(bins.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'mandelbrot=s=640x360:r=30',
    '-filter_complex', '[0:v][1:v]blend=all_mode=average,format=yuv420p10le', '-t', '2', '-c:v', 'ffv1', '-level', '3', syn]);
  const SYN = { path: syn, probe: await probe('ffprobe', syn) };

  const short = Object.assign({}, SRC, { start: 0, end: QUICK ? 1 : 2 });
  const speeds = QUICK ? ['balanced'] : ['fastest', 'balanced', 'quality'];
  const matrix = [
    ['SVT-AV1', { container: 'mkv', vcodec: 'av1', encoderPref: 'libsvtav1' }, ['8', '10']],
    ['libaom', { container: 'mkv', vcodec: 'av1', encoderPref: 'libaom-av1' }, ['8', '10']],
    ['VP9', { container: 'webm', vcodec: 'vp9' }, ['8', '10']],
    ['x264', { container: 'mp4', vcodec: 'h264', encoderPref: 'libx264' }, ['8']]
  ];
  for (const [label, base, depths] of matrix) {
    if (ONLY && label !== ONLY) continue;
    if (base.encoderPref && !caps.encoders.includes(base.encoderPref)) continue;
    for (const d of depths) {
      for (const sp of speeds) {
        // known limit: libaom is not reliably bit-exact in 10 bit (the profile panel warns and recommends SVT-AV1)
        await lcase(`${label} ${d} bit, value 0, ${sp}, F006 source`, short, Object.assign({}, base, { bitDepth: d, speed: sp, resolution: '720p', keepOriginalRes: false, fps: '30', fpsMode: 'cfr' }), label === 'libaom' && d === '10');
      }
      await lcase(`${label} ${d} bit, value 0, synthetic 10-bit source`, SYN, Object.assign({}, base, { bitDepth: d, speed: 'balanced' }), label === 'libaom' && d === '10');
    }
  }

  // values above 0 keep the normal (lossy, faster) settings
  {
    const job = { kind: 'convert', input: SRC, profile: F.normalizeProfile(Object.assign({}, v14, { qualityValue: '1' })), output: path.join(WORK, 'q1.mkv') };
    const args = buildPlan(job, { caps, bins, tmpDir: WORK, threads: 24 }).steps.pop().args.join(' ');
    report('Value 1 stays lossy (no lossless / hbd-mds switches)', !/lossless|hbd-mds/.test(args) && /-crf 1/.test(args), args.match(/-c:v \S+.*?-svtav1-params \S+|-c:v \S+ -preset \S+ -crf \d+/)[0]);
    const vp = { kind: 'convert', input: SRC, profile: F.normalizeProfile({ container: 'webm', vcodec: 'vp9', hwMode: 'cpu', quality: 'custom', qualityValue: '1' }), output: path.join(WORK, 'q1.webm') };
    const va = buildPlan(vp, { caps, bins, tmpDir: WORK, threads: 24 }).steps.pop().args.join(' ');
    report('VP9 value 1 keeps row-mt and tiles', /-row-mt 1 -tile-columns 2/.test(va) && !/-lossless/.test(va), va.match(/-deadline.*?-b:v 0/)[0]);
    // V7: SVT-AV1 10-bit lossless = key frames only, never hbd-mds (crashes SVT-AV1 with 24 threads, 0xC0000005)
    const l10 = buildPlan({ kind: 'convert', input: SRC, profile: F.normalizeProfile(v14), output: path.join(WORK, 'l10.mkv') }, { caps, bins, tmpDir: WORK, threads: 24 }).steps.pop().args.join(' ');
    report('V14 plan: SVT-AV1 10 bit lossless = -g 1, no hbd-mds', / -g 1 /.test(l10) && !/hbd-mds/.test(l10) && /lossless=1/.test(l10), l10.match(/-c:v libsvtav1.*?-svtav1-params \S+/)[0]);
    const l8 = buildPlan({ kind: 'convert', input: SRC, profile: F.normalizeProfile(Object.assign({}, v14, { bitDepth: '8' })), output: path.join(WORK, 'l8.mkv') }, { caps, bins, tmpDir: WORK, threads: 24 }).steps.pop().args.join(' ');
    report('V12 plan: SVT-AV1 8 bit lossless keeps inter frames', !/ -g 1 /.test(l8) && !/hbd-mds/.test(l8) && /lossless=1/.test(l8), l8.match(/-c:v libsvtav1.*?-svtav1-params \S+/)[0]);
  }

  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed${known.length ? `; known limit (warned in the UI): ${known.length} libaom 10-bit cases – ${known.join('; ')}` : ''}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
