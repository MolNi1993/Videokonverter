'use strict';
/*
 * Automated pipeline tests (no GUI): generates sample media with FFmpeg, runs real
 * conversion / editor jobs through the queue and validates the results with FFprobe.
 *   node test/run-tests.js [--quick] [--filter text]
 * Uses FFmpeg from PATH (or VK_BIN_DIR).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const log = require('../src/main/logger');
const queue = require('../src/main/queue');
const caps = require('../src/main/caps');
const { probe } = require('../src/main/probe');
const { resolveAll } = require('../src/main/bins');
const F = require('../src/shared/formats');

const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const FILTER = args.includes('--filter') ? args[args.indexOf('--filter') + 1] : null;
const WORK = process.env.VK_TEST_DIR || path.join(os.tmpdir(), 'vk-tests');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'in'), { recursive: true });
fs.mkdirSync(path.join(WORK, 'out'), { recursive: true });
log.init(path.join(WORK, 'logs'));

const bins = resolveAll();
const ff = (a) => execFileSync(bins.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...a]);

function makeSamples() {
  const I = (n) => path.join(WORK, 'in', n);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=4', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=4', '-ac', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', I('landscape.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=300:r=44100:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', I('portrait.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc=s=640x480:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=500:r=48000:d=3', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', I('clip.webm')]);
  ff(['-f', 'lavfi', '-i', 'testsrc=s=720x576:r=25:d=3', '-f', 'lavfi', '-i', 'sine=f=200:r=44100:d=3', '-c:v', 'wmv2', '-c:a', 'wmav2', I('legacy.wmv')]);
  ff(['-f', 'lavfi', '-i', 'testsrc=s=720x480:r=30000/1001:d=3', '-f', 'lavfi', '-i', 'sine=f=350:r=48000:d=3', '-c:v', 'mpeg2video', '-c:a', 'ac3', '-ac', '6', '-f', 'mpegts', I('broadcast.ts')]);
  ff(['-f', 'lavfi', '-i', 'testsrc=s=320x240:r=25:d=2', '-c:v', 'mpeg4', I('silent.avi')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=440:r=44100:d=5', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '192k', I('song_plain.mp3')]);
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=300x300', '-frames:v', '1', I('cover.jpg')]);
  ff(['-i', I('song_plain.mp3'), '-i', I('cover.jpg'), '-map', '0', '-map', '1', '-c', 'copy', '-disposition:v', 'attached_pic', '-id3v2_version', '3', I('song.mp3')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=660:r=96000:d=3', '-ac', '2', '-c:a', 'pcm_s24le', I('hires.wav')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=440:r=44100:d=3', '-c:a', 'wmav2', I('voice.wma')]);
  ff(['-display_rotation:v:0', '90', '-i', I('landscape.mp4'), '-c', 'copy', I('rotated.mp4')]);
  return {
    rotated: I('rotated.mp4'),
    landscape: I('landscape.mp4'), portrait: I('portrait.mp4'), webm: I('clip.webm'), wmv: I('legacy.wmv'),
    ts: I('broadcast.ts'), silent: I('silent.avi'), song: I('song.mp3'), wav: I('hires.wav'), wma: I('voice.wma')
  };
}

const cfg = { parallelJobs: 2, priority: 'normal', noThrottle: false, gpuFallback: true };
let CAPS = null;

function runJob(spec) {
  return new Promise((resolve) => {
    const job = queue.add(Object.assign({ collision: 'overwrite' }, spec));
    const onFin = (j) => {
      if (j.id !== job.id) return;
      queue.off('finished', onFin);
      resolve(j);
    };
    if (job.status === 'skipped') return resolve(job);
    queue.on('finished', onFin);
    return undefined;
  });
}

const results = [];
async function check(name, spec, expect) {
  if (FILTER && !name.includes(FILTER)) return;
  const t0 = Date.now();
  const j = await runJob(spec);
  let ok = j.status === 'done', why = j.error || '';
  let info = null;
  if (ok) {
    try {
      info = await probe(bins.ffprobe, j.output);
      for (const [k, v] of Object.entries(expect || {})) {
        let actual;
        if (k === 'vcodec') actual = info.video ? info.video.codec_name : 'none';
        else if (k === 'acodec') actual = info.audio[0] ? info.audio[0].codec_name : 'none';
        else if (k === 'aprofile') actual = info.audio[0] ? info.audio[0].profile : '';
        else if (k === 'w') actual = info.video && info.video.width;
        else if (k === 'h') actual = info.video && info.video.height;
        else if (k === 'fps') actual = info.video && Math.round(info.video.fps * 100) / 100;
        else if (k === 'rate') actual = info.audio[0] && info.audio[0].sample_rate;
        else if (k === 'ch') actual = info.audio[0] && info.audio[0].channels;
        else if (k === 'dur') actual = Math.round(info.duration * 10) / 10;
        else if (k === 'durApprox') { actual = info.duration; if (Math.abs(actual - v) > 0.35) { ok = false; why += ` dur=${actual.toFixed(2)}≠${v}`; } continue; }
        else if (k === 'cover') actual = info.cover;
        const exp = Array.isArray(v) ? v : [v];
        if (!exp.includes(actual)) { ok = false; why += ` ${k}=${actual}≠${v}`; }
      }
    } catch (e) { ok = false; why = e.message; }
  }
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(48)} ${((Date.now() - t0) / 1000).toFixed(1)}s  ${j.info ? `[${j.info.video} | ${j.info.audio}]` : ''} ${ok ? '' : why}`;
  console.log(line);
  results.push({ name, ok, why });
}

function outPath(name, ext) { return path.join(WORK, 'out', `${name}.${ext}`); }
function convert(input, profile, name) {
  return { kind: 'convert', name, input, profile: F.normalizeProfile(profile), output: outPath(name, F.CONTAINERS[profile.container].ext) };
}

(async () => {
  const S = makeSamples();
  CAPS = await caps.detect(bins);
  // pretend helpers exist only if found
  console.log(caps.summary(CAPS));
  queue.init({ dataDir: WORK, bins, caps: () => CAPS, settings: () => cfg, tmpRoot: () => path.join(WORK, 'tmp') });
  const P = {};
  for (const k of Object.keys(S)) P[k] = await probe(bins.ffprobe, S[k]);
  const inp = (k) => ({ path: S[k], probe: P[k] });

  // 1) every container × compatible video codec (CPU path)
  const audioCycle = {};
  for (const c of F.CONTAINER_ORDER) {
    const C = F.CONTAINERS[c];
    if (C.audioOnly) continue;
    for (const v of C.video) {
      if (v === 'vc1' || (v === 'apv' && !CAPS.encoders.includes('liboapv'))) continue;
      if (v === 'wmv' && !CAPS.encoders.includes('wmv2')) continue;
      const alist = C.audio.filter((a) => a !== 'heaac' && a !== 'heaac2' || CAPS.heaacenc);
      audioCycle[c] = ((audioCycle[c] || 0) + 1) % alist.length;
      const a = alist[audioCycle[c]];
      if (QUICK && !['h264', 'vp9', 'wmv'].includes(v)) continue;
      const expectV = { h264: 'h264', hevc: 'hevc', av1: 'av1', vp9: 'vp9', vp8: 'vp8', mpeg4: 'mpeg4', mpeg2: 'mpeg2video', wmv: CAPS.mf && CAPS.mf.wmv3 ? 'wmv3' : 'wmv2', apv: 'apv' }[v]; // Windows: Media Foundation (WMV 9)
      const expectA = { aac: 'aac', heaac: 'aac', heaac2: 'aac', opus: 'opus', mp3: 'mp3', flac: 'flac', pcm: ['pcm_s16le', 'pcm_bluray', 'pcm_s16be'], vorbis: 'vorbis', ac3: 'ac3', eac3: 'eac3', alac: 'alac', wma: 'wmav2' }[a];
      await check(`${c}/${v}+${a}`, convert(inp('landscape'), { container: c, vcodec: v, acodec: a, speed: 'fastest', quality: 'medium' }, `m_${c}_${v}_${a}`), { vcodec: expectV, acodec: expectA, w: 1280, h: 720, durApprox: 4 });
    }
  }
  // 2) audio-only containers × codecs
  for (const c of F.CONTAINER_ORDER) {
    const C = F.CONTAINERS[c];
    if (!C.audioOnly) continue;
    for (const a of C.audio) {
      if ((a === 'heaac' || a === 'heaac2') && !CAPS.heaacenc) continue;
      const expectA = { aac: 'aac', heaac: 'aac', heaac2: 'aac', opus: 'opus', mp3: 'mp3', flac: 'flac', pcm: 'pcm_s16le', vorbis: 'vorbis', alac: 'alac', wma: 'wmav2' }[a];
      const ex = { acodec: expectA, vcodec: 'none' };
      if (a === 'heaac') ex.aprofile = 'HE-AAC';
      if (a === 'heaac2') ex.aprofile = 'HE-AACv2';
      await check(`audio ${c}+${a}`, convert(inp('landscape'), { container: c, vcodec: 'none', acodec: a }, `a_${c}_${a}`), ex);
    }
  }
  // 3) special features
  await check('HE-AAC in MP4 with video', convert(inp('landscape'), { container: 'mp4', vcodec: 'h264', acodec: 'heaac', speed: 'fastest' }, 'heaac_mp4'), { acodec: 'aac', aprofile: 'HE-AAC', vcodec: 'h264', durApprox: 4 });
  await check('HE-AACv2 in MKV with video', convert(inp('landscape'), { container: 'mkv', vcodec: 'hevc', acodec: 'heaac2', speed: 'fastest' }, 'heaac2_mkv'), { acodec: 'aac', aprofile: 'HE-AACv2', vcodec: 'hevc' });
  await check('Resolution 480p + pad 4:3', convert(inp('landscape'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', keepOriginalRes: false, resolution: '480p', aspect: '4:3', aspectMode: 'pad', speed: 'fastest' }, 'res_480_43'), { w: 640, h: 480 });
  await check('Custom 1000x1000 crop', convert(inp('landscape'), { container: 'mkv', vcodec: 'h264', acodec: 'opus', keepOriginalRes: false, resolution: 'custom', width: 1000, height: 1000, aspectMode: 'crop', speed: 'fastest' }, 'res_custom_crop'), { w: 1000, h: 1000 });
  await check('Custom width only (keeps aspect)', convert(inp('landscape'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', keepOriginalRes: false, resolution: 'custom', width: 853, height: '', speed: 'fastest' }, 'res_w_only'), { w: 854, h: 480 });
  await check('Portrait 720p preset', convert(inp('portrait'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', keepOriginalRes: false, resolution: '360p', speed: 'fastest' }, 'portrait_360'), { w: 360, h: 640 });
  await check('FPS 50 CFR', convert(inp('landscape'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', fps: '50', fpsMode: 'cfr', speed: 'fastest' }, 'fps50'), { fps: 50 });
  await check('FPS 29.97 VFR mode', convert(inp('landscape'), { container: 'mkv', vcodec: 'h264', acodec: 'aac', fps: '29.97', fpsMode: 'vfr', speed: 'fastest' }, 'fps2997vfr'), { vcodec: 'h264' });
  await check('Manual CBR 2000k x264', convert(inp('landscape'), { container: 'ts', vcodec: 'h264', acodec: 'aac', bitrateMode: 'manual', rateControl: 'cbr', videoBitrate: 2000, speed: 'fastest' }, 'cbr_x264'), { vcodec: 'h264' });
  await check('Manual VBR x265', convert(inp('landscape'), { container: 'mp4', vcodec: 'hevc', acodec: 'aac', bitrateMode: 'manual', rateControl: 'vbr', videoBitrate: 1500, maxBitrate: 3000, speed: 'fastest' }, 'vbr_x265'), { vcodec: 'hevc' });
  await check('Manual CBR x265', convert(inp('landscape'), { container: 'mkv', vcodec: 'hevc', acodec: 'aac', bitrateMode: 'manual', rateControl: 'cbr', videoBitrate: 1500, speed: 'fastest' }, 'cbr_x265'), { vcodec: 'hevc' });
  await check('Manual CBR SVT-AV1', convert(inp('landscape'), { container: 'mkv', vcodec: 'av1', acodec: 'opus', bitrateMode: 'manual', rateControl: 'cbr', videoBitrate: 1500, speed: 'fastest' }, 'cbr_svt'), { vcodec: 'av1' });
  await check('Manual VBR SVT-AV1', convert(inp('landscape'), { container: 'webm', vcodec: 'av1', acodec: 'opus', bitrateMode: 'manual', rateControl: 'vbr', videoBitrate: 1500, speed: 'fastest' }, 'vbr_svt'), { vcodec: 'av1' });
  await check('Manual CBR VP9', convert(inp('landscape'), { container: 'webm', vcodec: 'vp9', acodec: 'opus', bitrateMode: 'manual', rateControl: 'cbr', videoBitrate: 1500, speed: 'fastest' }, 'cbr_vp9'), { vcodec: 'vp9' });
  await check('Manual CBR MPEG-2', convert(inp('landscape'), { container: 'm2ts', vcodec: 'mpeg2', acodec: 'ac3', bitrateMode: 'manual', rateControl: 'cbr', videoBitrate: 6000 }, 'cbr_mpeg2'), { vcodec: 'mpeg2video' });
  await check('Manual VBR MPEG-4 AVI', convert(inp('landscape'), { container: 'avi', vcodec: 'mpeg4', acodec: 'mp3', bitrateMode: 'manual', rateControl: 'vbr', videoBitrate: 2500 }, 'vbr_mpeg4'), { vcodec: 'mpeg4' });
  await check('10-bit HEVC', convert(inp('landscape'), { container: 'mkv', vcodec: 'hevc', acodec: 'flac', bitDepth: '10', speed: 'fastest' }, 'hevc10'), { vcodec: 'hevc' });
  await check('Quality custom CRF 35', convert(inp('landscape'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', quality: 'custom', qualityValue: 35, speed: 'fastest' }, 'crf35'), { vcodec: 'h264' });
  await check('Speed quality preset x264', convert(inp('portrait'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', speed: 'quality' }, 'x264_slow'), { vcodec: 'h264' });
  await check('Rotated phone video → upright portrait', convert(inp('rotated'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', speed: 'fastest' }, 'rotated_upright'), { w: 720, h: 1280 });
  await check('Rotated phone video → 360p portrait', convert(inp('rotated'), { container: 'mkv', vcodec: 'hevc', acodec: 'opus', keepOriginalRes: false, resolution: '360p', speed: 'fastest' }, 'rotated_360'), { w: 360, h: 640 });
  await check('Remux copy MKV', convert(inp('landscape'), { container: 'mkv', vcodec: 'copy', acodec: 'copy' }, 'remux'), { vcodec: 'h264', acodec: 'aac' });
  await check('WMV/WMA import → MP4', convert(inp('wmv'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', speed: 'fastest' }, 'wmv_import'), { vcodec: 'h264', acodec: 'aac', w: 720 });
  await check('WMA import → FLAC', convert(inp('wma'), { container: 'flac', vcodec: 'none', acodec: 'flac' }, 'wma_import'), { acodec: 'flac' });
  await check('MPEG-2 TS 5.1 AC-3 → MKV E-AC-3', convert(inp('ts'), { container: 'mkv', vcodec: 'h264', acodec: 'eac3', speed: 'fastest' }, 'ts_eac3'), { acodec: 'eac3', ch: 6 });
  await check('5.1 → MP3 downmix', convert(inp('ts'), { container: 'mp3', vcodec: 'none', acodec: 'mp3' }, 'ts_mp3'), { acodec: 'mp3', ch: 2 });
  await check('5.1 → HE-AAC 5.1', convert(inp('ts'), { container: 'm4a', vcodec: 'none', acodec: 'heaac', audioBitrate: '96' }, 'ts_heaac51'), { acodec: 'aac', ch: 6 });
  await check('Silent video → MP4 AAC (no audio)', convert(inp('silent'), { container: 'mp4', vcodec: 'h264', acodec: 'aac', speed: 'fastest' }, 'silent'), { vcodec: 'h264', acodec: 'none' });
  await check('MP3 with cover → M4A keeps cover', convert(inp('song'), { container: 'm4a', vcodec: 'none', acodec: 'aac' }, 'song_cover'), { acodec: 'aac', cover: true });
  await check('MP3 with cover → MP3 320', convert(inp('song'), { container: 'mp3', vcodec: 'none', acodec: 'mp3', audioBitrate: '320' }, 'song_320'), { acodec: 'mp3', cover: true });
  await check('Hi-res WAV 96k → Opus (48k)', convert(inp('wav'), { container: 'ogg', vcodec: 'none', acodec: 'opus' }, 'wav_opus'), { acodec: 'opus', rate: 48000 });
  await check('WAV → ALAC 24 bit', convert(inp('wav'), { container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '24' }, 'wav_alac'), { acodec: 'alac' });
  await check('WAV → PCM 24 → WAV', convert(inp('wav'), { container: 'wav', vcodec: 'none', acodec: 'pcm', pcmDepth: '24', sampleRate: '48000' }, 'wav_24'), { rate: 48000 });
  await check('Mono + 22.05k AAC', convert(inp('landscape'), { container: 'aac', vcodec: 'none', acodec: 'aac', channels: '1', sampleRate: '22050' }, 'aac_mono'), { ch: 1, rate: 22050 });
  await check('Image-only MP3 → MP4 video?', convert(inp('song'), { container: 'mp4', vcodec: 'h264', acodec: 'aac' }, 'song_to_mp4'), { acodec: 'aac' });

  // 4) editor timelines
  const segs = [
    { path: S.landscape, probe: P.landscape, start: 0.5, end: 2.0 },
    { path: S.portrait, probe: P.portrait, start: 0, end: 1.5 },
    { path: S.silent, probe: P.silent, start: 0.2, end: 1.2 },
    { path: S.webm, probe: P.webm, start: 1.0, end: 2.5 }
  ];
  const tl = (name, profile, s = segs) => ({ kind: 'timeline', name, segments: s, profile: F.normalizeProfile(profile), output: outPath(name, F.CONTAINERS[profile.container].ext) });
  await check('Timeline join 4 clips → MP4', tl('tl_join', { container: 'mp4', vcodec: 'h264', acodec: 'aac', speed: 'fastest' }), { w: 1280, h: 720, durApprox: 5.5, acodec: 'aac' });
  await check('Timeline join → 720p crop MKV AV1', tl('tl_av1', { container: 'mkv', vcodec: 'av1', acodec: 'opus', keepOriginalRes: false, resolution: '720p', aspectMode: 'crop', speed: 'fastest' }), { h: 720, durApprox: 5.5 });
  await check('Timeline + HE-AAC', tl('tl_heaac', { container: 'mp4', vcodec: 'h264', acodec: 'heaac', speed: 'fastest' }), { aprofile: 'HE-AAC', durApprox: 5.5 });
  await check('Timeline audio-only → MP3', tl('tl_mp3', { container: 'mp3', vcodec: 'none', acodec: 'mp3' }), { acodec: 'mp3', durApprox: 5.5 });
  await check('Timeline trim single (re-encode)', tl('tl_trim', { container: 'webm', vcodec: 'vp9', acodec: 'opus', speed: 'fastest' }, [segs[0]]), { vcodec: 'vp9', durApprox: 1.5 });
  const lossless = (name, s, ext) => ({ kind: 'lossless', name, segments: s, profile: F.defaultProfile(), output: outPath(name, ext) });
  await check('Lossless cut single MP4', lossless('ll_single', [{ path: S.landscape, probe: P.landscape, start: 1, end: 3 }], 'mp4'), { vcodec: 'h264', acodec: 'aac', durApprox: 2 });
  await check('Lossless split+join same source', lossless('ll_join', [
    { path: S.landscape, probe: P.landscape, start: 0, end: 1 },
    { path: S.landscape, probe: P.landscape, start: 2, end: 4 }], 'mkv'), { vcodec: 'h264', durApprox: 3 });
  await check('Lossless cut WMV', lossless('ll_wmv', [{ path: S.wmv, probe: P.wmv, start: 0.5, end: 2.5 }], 'wmv'), { vcodec: 'wmv2' });
  await check('Lossless cut MP3', lossless('ll_mp3', [{ path: S.song, probe: P.song, start: 1, end: 3 }], 'mp3'), { acodec: 'mp3', durApprox: 2 });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) { console.log('FAILED:'); for (const f of failed) console.log(` - ${f.name}: ${f.why}`); }
  console.log(`log: ${log.file}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
