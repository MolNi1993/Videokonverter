'use strict';
/*
 * F005 – custom quality at the ends of the scale.
 *   101 exactly as reported: MP4, H.264 libx264, 1080p, 30 fps CFR, 8 bit, custom CRF 0, AAC.
 *   CRF 0 is lossless: a 1080p30 4:2:0 source must come out bit-identical (framemd5).
 *   Every CPU video encoder at the lowest, second-lowest and highest custom value: the job must succeed,
 *   and the lowest value must not be "worse" (smaller) than the second-lowest (catches "0 = not set").
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f005-quality.js <F005 package dir>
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
const WORK = path.join(os.tmpdir(), 'vk-f005');
fs.rmSync(WORK, { recursive: true, force: true });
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
const vstream = (f) => JSON.parse(execFileSync(bins.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries',
  'stream=codec_name,profile,pix_fmt,width,height,r_frame_rate,nb_read_frames', '-of', 'json', f], { encoding: 'utf8' })).streams[0];
const astream = (f) => (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', f], { encoding: 'utf8' })).streams[0] || {});
function frameHashes(f) {
  return execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v:0', '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim());
}
function decodeOk(f) { try { execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] }); return true; } catch (_) { return false; } }
function report(name, ok, detail) { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(56)} ${detail}`); }

async function job(name, input, profile) {
  const p = F.normalizeProfile(profile);
  const out = path.join(WORK, `${name.replace(/[^\w]+/g, '_')}.${F.CONTAINERS[p.container].ext}`);
  return run({ kind: 'convert', name, input, profile: p, output: out });
}

(async () => {
  const caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => ({ parallelJobs: 2, priority: 'normal', noThrottle: false, gpuFallback: true }), tmpRoot: () => path.join(WORK, 'tmp') });
  const dir = path.join(PKG, 'F005_H264_CRF0_Profil');
  const srcPath = path.join(dir, 'F005_Eingang_5s.mkv');
  const SRC = { path: srcPath, probe: await probe('ffprobe', srcPath) };
  const p101 = JSON.parse(fs.readFileSync(path.join(dir, 'Original_Auftrag.json'), 'utf8')).profile;

  // 101 exactly as reported (custom CRF 0, explicit libx264)
  {
    const j = await job('101 profile: H.264 libx264 1080p30 CRF 0 → MP4', SRC, p101);
    if (j.status !== 'done') report('101 profile: H.264 libx264 1080p30 CRF 0 → MP4', false, j.error);
    else {
      const v = vstream(j.output); const a = astream(j.output); const d = decodeOk(j.output);
      const ok = v.codec_name === 'h264' && v.profile === 'High 4:4:4 Predictive' && v.pix_fmt === 'yuv420p' && v.width === 1920 && v.height === 1080
        && v.r_frame_rate === '30/1' && Number(v.nb_read_frames) === 150 && a.codec_name === 'aac' && a.sample_rate === '48000' && a.channels === 2 && d;
      report('101 profile: H.264 libx264 1080p30 CRF 0 → MP4', ok, `${v.profile}, ${v.pix_fmt}, ${v.width}x${v.height}, ${v.r_frame_rate}, ${v.nb_read_frames} frames, ${a.codec_name} ${a.sample_rate}/${a.channels}ch, decode ${d ? 'ok' : 'ERROR'}, ${j.info.video}`);
    }
  }

  // lossless proof: 1080p30 8-bit 4:2:0 source (no scaling / rate change) must come out bit-identical
  const ref = path.join(WORK, 'ref_1080p30.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=440:d=2:sample_rate=48000',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', ref]);
  const REF = { path: ref, probe: await probe('ffprobe', ref) };
  const refHash = frameHashes(ref);
  for (const [name, patch] of [
    ['CRF 0 lossless: libx264 → MP4 (101 profile)', {}],
    ['CRF 0 lossless: libx264 → MKV, fastest', { container: 'mkv', speed: 'fastest' }],
    ['CRF 0 lossless: libx264 → MOV, best quality', { container: 'mov', speed: 'quality' }],
    ['CRF 0 lossless: libx264 → TS', { container: 'ts' }],
    ['CRF 0 lossless: libx264 → AVI', { container: 'avi', acodec: 'mp3' }],
    ['CRF 0 lossless: libx264 → 3GP', { container: '3gp' }]
  ]) {
    const j = await job(name, REF, Object.assign({}, p101, patch));
    if (j.status !== 'done') { report(name, false, j.error); continue; }
    const h = frameHashes(j.output); const v = vstream(j.output);
    const same = h.length === refHash.length && h.every((x, i) => x === refHash[i]);
    report(name, same && v.pix_fmt === 'yuv420p', `${v.profile}, ${v.pix_fmt}, ${h.length}/${refHash.length} frames bit-identical: ${same}`);
  }
  {
    const name = 'CRF 0 lossless: SVT-AV1 → MKV';
    const j = await job(name, REF, { container: 'mkv', vcodec: 'av1', hwMode: 'cpu', acodec: 'none', quality: 'custom', qualityValue: '0', bitDepth: '8', speed: 'fastest' });
    if (j.status !== 'done') report(name, false, j.error);
    else { const h = frameHashes(j.output); const same = h.length === refHash.length && h.every((x, i) => x === refHash[i]); report(name, same, `${h.length}/${refHash.length} frames bit-identical: ${same}, ${j.info.video}`); }
  }
  {
    const name = 'CRF 0 lossless: VP9 → WebM';
    const j = await job(name, REF, { container: 'webm', vcodec: 'vp9', acodec: 'none', quality: 'custom', qualityValue: '0', bitDepth: '8', speed: 'fastest' });
    if (j.status !== 'done') report(name, false, j.error);
    else { const h = frameHashes(j.output); const same = h.length === refHash.length && h.every((x, i) => x === refHash[i]); report(name, same, `${h.length}/${refHash.length} frames bit-identical: ${same}`); }
  }
  {
    const name = 'CRF 1 keeps the forced High profile (libx264)';
    const j = await job(name, REF, Object.assign({}, p101, { qualityValue: '1' }));
    const v = j.status === 'done' ? vstream(j.output) : {};
    report(name, j.status === 'done' && v.profile === 'High', j.status === 'done' ? `${v.profile}, ${v.pix_fmt}` : j.error);
  }
  {
    // H.264 offers no 10-bit output in the app: a 10-bit source with CRF 0 is encoded as 8-bit 4:2:0 (High 4:4:4 Predictive)
    const name = 'CRF 0 from 10-bit source, 720p, best quality';
    const j = await job(name, SRC, Object.assign({}, p101, { resolution: '720p', speed: 'quality' }));
    const v = j.status === 'done' ? vstream(j.output) : {};
    report(name, j.status === 'done' && v.profile === 'High 4:4:4 Predictive' && v.pix_fmt === 'yuv420p' && v.height === 720, j.status === 'done' ? `${v.profile}, ${v.pix_fmt}, ${v.width}x${v.height}` : j.error);
  }

  // every CPU encoder at both ends of its custom range (1 s, 720p source)
  const short = Object.assign({}, SRC, { start: 0, end: 1 });
  const sweep = [['h264', 'mp4'], ['hevc', 'mp4'], ['av1', 'mkv'], ['apv', 'mov'], ['vp9', 'webm'], ['vp8', 'webm'], ['mpeg4', 'mp4'], ['mpeg2', 'mp4'], ['wmv', 'asf']];
  for (const [vc, cont] of sweep) {
    const def = F.VIDEO_CODECS[vc];
    if (vc === 'apv' && !caps.encoders.includes('liboapv')) continue;
    const [lo, hi] = def.range;
    const sizes = {};
    let allOk = true; const det = [];
    for (const q of [lo, lo + 1, hi]) {
      const j = await job(`sweep ${vc} q${q}`, short, { container: cont, vcodec: vc, hwMode: 'cpu', acodec: 'none', quality: 'custom', qualityValue: String(q), speed: 'fastest', bitDepth: 'auto' });
      if (j.status !== 'done') { allOk = false; det.push(`q${q}: ${j.error}`); continue; }
      sizes[q] = fs.statSync(j.output).size;
      det.push(`q${q} ${(sizes[q] / 1024).toFixed(0)} kB`);
    }
    // value 0 is lossless for x264, SVT-AV1 and VP9 (proven bit-identical above) – a lossless file can be smaller
    // than a near-lossless one, so the size order is only checked for the other encoders
    const losslessAt0 = ['h264', 'av1', 'vp9'].includes(vc);
    const order = allOk && (losslessAt0 || sizes[lo] >= sizes[lo + 1] * 0.95) && sizes[hi] < sizes[lo] && sizes[hi] < sizes[lo + 1];
    report(`Quality scale ${vc.toUpperCase()} ${lo}/${lo + 1}/${hi} → ${cont.toUpperCase()} (${def.enc.cpu[0]})`, order, det.join(', ') + (losslessAt0 ? ' (0 = lossless)' : ''));
  }

  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
