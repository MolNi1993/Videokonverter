'use strict';
/*
 * F003 and every other place where the UI offers a bit depth:
 *   ALAC 16/24 (M4A, MKV, MOV, editor timeline, all audio tracks), PCM 16/24/32f (WAV, MOV, MKV, AVI, M2TS),
 *   video colour depth 8/10 (HEVC, VP9, AV1) and APV (always 10 bit 4:2:2).
 * Checks the active depth with FFprobe and – like the F003 validator – decodes to 24-bit PCM and counts
 * samples whose lowest 8 bits are non-zero (16-bit output must have none).
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f003-bitdepth.js <F003 package dir>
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
const WORK = path.join(os.tmpdir(), 'vk-f003');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
log.init(path.join(WORK, 'logs'));
const bins = resolveAll();
const ffprobe = 'ffprobe'; // Linux ffprobe reads the files (faster than Wine)
const results = [];
let caps;

function run(spec) {
  return new Promise((resolve) => {
    const job = queue.add(Object.assign({ collision: 'overwrite' }, spec));
    const fin = (j) => { if (j.id === job.id) { queue.off('finished', fin); resolve(j); } };
    queue.on('finished', fin);
  });
}
function streams(file, bin) {
  return JSON.parse(execFileSync(bin || ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' })).streams;
}
/** decode the first audio stream to s24le and count samples with non-zero low byte */
function lowBits(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-t', '2', '-f', 's24le', '-c:a', 'pcm_s24le', '-'], { maxBuffer: 1 << 28 });
  let n = 0, nz = 0;
  for (let i = 0; i + 2 < raw.length && n < 20000; i += 3 * 97) { n++; if (raw[i] !== 0) nz++; }
  return { n, nz };
}
function report(name, ok, detail) { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(52)} ${detail}`); }

async function audioCase(name, input, profile, expect) {
  const p = F.normalizeProfile(profile);
  const out = path.join(WORK, `${name.replace(/[^\w]+/g, '_')}.${F.CONTAINERS[p.container].ext}`);
  const spec = input.segments ? { kind: 'timeline', name, segments: input.segments, profile: p, output: out } : { kind: 'convert', name, input, profile: p, output: out };
  const j = await run(spec);
  if (j.status !== 'done') return report(name, false, j.error);
  const a = streams(j.output).filter((s) => s.codec_type === 'audio');
  const s = a[0];
  // FFmpeg reports no raw bit depth for 16-bit Blu-ray PCM (pcm-bluray.c sets it only for s32) – use the sample format
  const bits = Number(s.bits_per_raw_sample) || Number(s.bits_per_sample) || (/^s16/.test(s.sample_fmt) ? 16 : 0);
  const lb = lowBits(j.output);
  let ok = s.codec_name === expect.codec && bits === expect.bits;
  if (expect.sample_fmt) ok = ok && s.sample_fmt === expect.sample_fmt;
  if (expect.bits === 16) ok = ok && lb.nz === 0;
  if (expect.bits >= 24 && expect.src24) ok = ok && lb.nz > lb.n * 0.5;
  if (expect.tracks) ok = ok && a.length === expect.tracks && a.every((x) => (Number(x.bits_per_raw_sample) || Number(x.bits_per_sample)) === expect.bits);
  return report(name, ok, `${s.codec_name} ${s.sample_fmt} ${bits} bit, low-byte≠0: ${lb.nz}/${lb.n}${expect.tracks ? `, tracks ${a.length}` : ''}`);
}

async function videoCase(name, input, profile, expect) {
  const p = F.normalizeProfile(profile);
  const out = path.join(WORK, `${name.replace(/[^\w]+/g, '_')}.${F.CONTAINERS[p.container].ext}`);
  const j = await run({ kind: 'convert', name, input, profile: p, output: out });
  if (j.status !== 'done') return report(name, false, j.error);
  const v = streams(j.output, bins.ffprobe).find((s) => s.codec_type === 'video'); // bundled FFprobe 9 (knows APV)
  const ok = v.codec_name === expect.codec && v.pix_fmt === expect.pix;
  return report(name, ok, `${v.codec_name} ${v.pix_fmt}`);
}

(async () => {
  caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => ({ parallelJobs: 2, priority: 'normal', noThrottle: false, gpuFallback: true }), tmpRoot: () => path.join(WORK, 'tmp') });
  const wav = path.join(PKG, 'Fehlerberichte', 'F003_ALAC_Bittiefe', 'F003_Eingang_24bit_5s.wav');
  const W = { path: wav, probe: await probe(ffprobe, wav) };
  // video source with 10-bit picture and two 24-bit audio tracks
  const v10 = path.join(WORK, 'src_v10_2x24.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=3', '-i', wav, '-i', wav, '-map', '0:v', '-map', '1:a', '-map', '2:a',
    '-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le', '-c:a', 'pcm_s24le', '-t', '3', v10]);
  const V = { path: v10, probe: await probe(ffprobe, v10) };
  const v8 = path.join(WORK, 'src_v8.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', v8]);
  const V8 = { path: v8, probe: await probe(ffprobe, v8) };

  // 021 exactly as in the report (profile from 021_Auftrag.json, source = the supplied 24-bit WAV)
  const j021 = JSON.parse(fs.readFileSync(path.join(PKG, 'Fehlerberichte', 'F003_ALAC_Bittiefe', '021_Auftrag.json'), 'utf8'));
  await audioCase('021 profile: M4A ALAC 16 bit', W, j021.profile, { codec: 'alac', bits: 16, sample_fmt: 's16p' });

  await audioCase('ALAC 16 → M4A', W, { container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '16' }, { codec: 'alac', bits: 16, sample_fmt: 's16p' });
  await audioCase('ALAC 24 → M4A', W, { container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '24' }, { codec: 'alac', bits: 24, sample_fmt: 's32p', src24: true });
  await audioCase('ALAC "32f" (not offered) → 24', W, { container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '32f' }, { codec: 'alac', bits: 24, src24: true });
  await audioCase('ALAC 16 → MKV with video', V, { container: 'mkv', vcodec: 'h264', acodec: 'alac', pcmDepth: '16', speed: 'fastest' }, { codec: 'alac', bits: 16 });
  await audioCase('ALAC 24 → MOV with video', V, { container: 'mov', vcodec: 'h264', acodec: 'alac', pcmDepth: '24', speed: 'fastest' }, { codec: 'alac', bits: 24, src24: true });
  await audioCase('ALAC 16 → MKV, all audio tracks', V, { container: 'mkv', vcodec: 'h264', acodec: 'alac', pcmDepth: '16', allAudioTracks: true, speed: 'fastest' }, { codec: 'alac', bits: 16, tracks: 2 });
  await audioCase('ALAC 16 → editor timeline (2 segments)', { segments: [{ path: wav, probe: W.probe, start: 0, end: 1.5 }, { path: wav, probe: W.probe, start: 3, end: 4.5 }] },
    { container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '16' }, { codec: 'alac', bits: 16 });
  await audioCase('ALAC 24 → editor timeline', { segments: [{ path: wav, probe: W.probe, start: 0, end: 2 }] }, { container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '24' }, { codec: 'alac', bits: 24, src24: true });
  for (const [c, codec16, codec24, codecF] of [['wav', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le'], ['mkv', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le'], ['mov', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le'], ['avi', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le']]) {
    const base = c === 'wav' ? { container: c, vcodec: 'none', acodec: 'pcm' } : { container: c, vcodec: c === 'mkv' ? 'hevc' : 'h264', acodec: 'pcm', speed: 'fastest' };
    const src = c === 'wav' ? W : V;
    await audioCase(`PCM 16 → ${c.toUpperCase()}`, src, Object.assign({}, base, { pcmDepth: '16' }), { codec: codec16, bits: 16 });
    await audioCase(`PCM 24 → ${c.toUpperCase()}`, src, Object.assign({}, base, { pcmDepth: '24' }), { codec: codec24, bits: 24, src24: true });
    await audioCase(`PCM 32f → ${c.toUpperCase()}`, src, Object.assign({}, base, { pcmDepth: '32f' }), { codec: codecF, bits: 32, src24: true });
  }
  await audioCase('PCM 16 → M2TS (Blu-ray PCM)', V, { container: 'm2ts', vcodec: 'h264', acodec: 'pcm', pcmDepth: '16', speed: 'fastest' }, { codec: 'pcm_bluray', bits: 16 });
  await audioCase('PCM 24 → M2TS (Blu-ray PCM)', V, { container: 'm2ts', vcodec: 'h264', acodec: 'pcm', pcmDepth: '24', speed: 'fastest' }, { codec: 'pcm_bluray', bits: 24, src24: true });
  await audioCase('PCM "32f" (not offered) → M2TS 24', V, { container: 'm2ts', vcodec: 'h264', acodec: 'pcm', pcmDepth: '32f', speed: 'fastest' }, { codec: 'pcm_bluray', bits: 24, src24: true });

  await videoCase('HEVC 8 bit from 10-bit source', V, { container: 'mkv', vcodec: 'hevc', acodec: 'none', bitDepth: '8', speed: 'fastest', hwMode: 'cpu' }, { codec: 'hevc', pix: 'yuv420p' });
  await videoCase('HEVC 10 bit from 8-bit source', V8, { container: 'mp4', vcodec: 'hevc', acodec: 'none', bitDepth: '10', speed: 'fastest', hwMode: 'cpu' }, { codec: 'hevc', pix: 'yuv420p10le' });
  await videoCase('HEVC "wie Quelle" from 10-bit', V, { container: 'mkv', vcodec: 'hevc', acodec: 'none', bitDepth: 'auto', speed: 'fastest', hwMode: 'cpu' }, { codec: 'hevc', pix: 'yuv420p10le' });
  await videoCase('VP9 10 bit', V8, { container: 'webm', vcodec: 'vp9', acodec: 'none', bitDepth: '10', speed: 'fastest' }, { codec: 'vp9', pix: 'yuv420p10le' });
  await videoCase('AV1 10 bit (SVT-AV1)', V8, { container: 'mkv', vcodec: 'av1', acodec: 'none', bitDepth: '10', speed: 'fastest', hwMode: 'cpu' }, { codec: 'av1', pix: 'yuv420p10le' });
  await videoCase('AV1 8 bit from 10-bit source', V, { container: 'mp4', vcodec: 'av1', acodec: 'none', bitDepth: '8', speed: 'fastest', hwMode: 'cpu' }, { codec: 'av1', pix: 'yuv420p' });
  if (caps.encoders.includes('liboapv')) await videoCase('APV "8 bit" request → 10 bit 4:2:2', V8, { container: 'mov', vcodec: 'apv', acodec: 'none', bitDepth: '8' }, { codec: 'apv', pix: 'yuv422p10le' });

  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
