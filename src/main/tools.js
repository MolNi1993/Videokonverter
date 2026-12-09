'use strict';
/* Editor helpers (preview proxies, timeline thumbnails) and the encoder self-test. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const log = require('./logger');
const F = require('../shared/formats');
const { buildPlan } = require('./cmdbuilder');
const { probe, run } = require('./probe');

function keyFor(file) {
  let st = { size: 0, mtimeMs: 0 };
  try { st = fs.statSync(file); } catch (_) { /* ignore */ }
  return crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20);
}

/** Create (or reuse) a lightweight H.264/AAC preview copy for formats Chromium cannot play. */
function makeProxy(bins, caps, cacheDir, file, info, onProgress) {
  const dir = path.join(cacheDir, 'proxy');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${keyFor(file)}.mp4`);
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return Promise.resolve(out);
  const tmp = out.replace(/\.mp4$/, '.part.mp4');
  const v = info && info.video;
  const useNv = caps && caps.hwTested && caps.hwTested.h264_nvenc;
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-progress', 'pipe:1'];
  if (useNv && v && F.NVDEC_CODECS.includes(v.codec_name) && caps.cuda) args.push('-hwaccel', 'cuda');
  args.push('-i', file, '-map', '0:v:0?', '-map', '0:a:0?', '-sn', '-dn');
  if (v) {
    args.push('-vf', "scale=-2:'min(720,ih)':flags=fast_bilinear,format=yuv420p");
    if (useNv) args.push('-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '28', '-g', '12', '-bf', '0');
    else args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'fastdecode', '-crf', '26', '-g', '12', '-bf', '0', '-threads', '0');
  }
  args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', tmp);
  log.info(`Vorschau-Proxy: ${file}`);
  return new Promise((resolve, reject) => {
    const p = spawn(bins.ffmpeg, args, { windowsHide: true });
    let err = '';
    const dur = (info && info.duration) || 0;
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      const m = d.match(/out_time_us=(\d+)/g);
      if (m && dur) onProgress && onProgress(Math.min(1, Number(m[m.length - 1].split('=')[1]) / 1e6 / dur));
    });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) { fs.renameSync(tmp, out); resolve(out); } else {
        try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
        log.error(`Proxy fehlgeschlagen: ${err.trim().split('\n').slice(-2).join(' ')}`);
        reject(new Error(err.trim().split('\n').pop() || `ffmpeg ${code}`));
      }
    });
  });
}

/** Extract evenly spaced thumbnails for the editor timeline. */
async function thumbnails(bins, cacheDir, file, duration, count, onThumb) {
  const dir = path.join(cacheDir, 'thumbs', keyFor(file));
  fs.mkdirSync(dir, { recursive: true });
  const list = new Array(count);
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const i = next++;
      const out = path.join(dir, `t${String(i).padStart(3, '0')}.jpg`);
      if (!fs.existsSync(out)) {
        const t = Math.max(0, (duration * (i + 0.5)) / count);
        await run(bins.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=-2:72:flags=fast_bilinear', '-q:v', '6', out], 30000);
      }
      if (fs.existsSync(out)) { list[i] = out; onThumb && onThumb(i, out); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return list;
}

/** Real test encodes for every codec / encoder that is available on this PC. */
async function selfTest(queue, bins, caps, tmpRoot, onResult) {
  const dir = path.join(tmpRoot, `selftest_${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  const sample = path.join(dir, 'sample.mkv');
  await run(bins.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=2',
    '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=2', '-ac', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'pcm_s16le', sample], 60000);
  const info = await probe(bins.ffprobe, sample);
  const tests = [];
  for (const v of F.VIDEO_ORDER) {
    const def = F.VIDEO_CODECS[v];
    if (def.special) continue;
    const cont = F.CONTAINER_ORDER.find((c) => !F.CONTAINERS[c].audioOnly && F.CONTAINERS[c].video.includes(v));
    for (const kind of ['nvidia', 'amd', 'intel', 'mf', 'cpu']) {
      for (const enc of (def.enc[kind] || [])) {
        let avail;
        if (kind === 'mf') avail = !!(caps.mf && caps.mf[enc.split(':')[1]]);
        else if (kind === 'cpu') avail = caps.encoders.includes(enc);
        else avail = !!caps.hwTested[enc];
        if (!avail) continue;
        tests.push({ label: `${def.label} – ${enc.replace('mfenc:', 'Media Foundation ')}${['nvidia', 'amd', 'intel'].includes(kind) ? ' (GPU)' : ''}`,
          profile: { container: cont, vcodec: v, acodec: 'none', encoderPref: enc, hwMode: ['nvidia', 'amd', 'intel'].includes(kind) ? 'gpu' : 'cpu', speed: 'fastest', quality: 'medium' } });
        if (kind === 'cpu') break; // one software encoder per codec is enough
      }
    }
  }
  for (const a of F.AUDIO_ORDER) {
    const def = F.AUDIO_CODECS[a];
    if (def.special) continue;
    const cont = F.CONTAINER_ORDER.find((c) => F.CONTAINERS[c].audioOnly && F.CONTAINERS[c].audio.includes(a)) || 'mkv';
    tests.push({ label: def.label, profile: { container: cont, vcodec: 'none', acodec: a } });
  }
  const results = [];
  for (const t of tests) {
    const p = F.normalizeProfile(t.profile);
    const out = path.join(dir, `${results.length}.${F.CONTAINERS[p.container].ext}`);
    const job = { id: `st${results.length}`, kind: 'convert', name: t.label, input: { path: sample, probe: info }, profile: p, output: out, tmpOutput: out, startedAt: Date.now() };
    const t0 = Date.now();
    let ok = false, err = '';
    try {
      const tmpDir = path.join(dir, `tmp${results.length}`);
      fs.mkdirSync(tmpDir, { recursive: true });
      const plan = buildPlan(job, { caps, bins, tmpDir, threads: Number(process.env.VK_THREADS) || os.cpus().length, forceCpu: false });
      const rt = { procs: new Set(), cancel: false, pausedTotal: 0 };
      for (const s of plan.steps) await queue.runStep(job, rt, s, () => {});
      ok = fs.existsSync(out) && fs.statSync(out).size > 0;
      if (ok) await probe(bins.ffprobe, out);
    } catch (e) { ok = false; err = e.message; }
    const r = { label: t.label, ok, ms: Date.now() - t0, err };
    results.push(r);
    log.info(`Selbsttest ${ok ? 'OK    ' : 'FEHLER'} ${t.label} (${r.ms} ms) ${err}`);
    onResult && onResult(r, results.length, tests.length);
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  return results;
}

module.exports = { makeProxy, thumbnails, selfTest };
