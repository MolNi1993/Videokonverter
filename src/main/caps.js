'use strict';
/*
 * Hardware / encoder capability detection.
 * Every hardware encoder is verified with a tiny real test encode, so the app only
 * offers GPU paths that actually work on this PC (driver, GPU generation, session limits).
 */
const os = require('os');
const { run } = require('./probe');
const log = require('./logger');

const HW_ENCODERS = [
  'h264_nvenc', 'hevc_nvenc', 'av1_nvenc',
  'h264_amf', 'hevc_amf', 'av1_amf',
  'h264_qsv', 'hevc_qsv', 'av1_qsv', 'vp9_qsv', 'mpeg2_qsv'
];

async function listEncoders(ffmpeg) {
  const r = await run(ffmpeg, ['-hide_banner', '-encoders'], 30000);
  const names = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.match(/^\s*[VAS][A-Z.]{5}\s+(\S+)/);
    if (m) names.push(m[1]);
  }
  return names;
}

async function ffmpegVersion(ffmpeg) {
  const r = await run(ffmpeg, ['-hide_banner', '-version'], 20000);
  const first = (r.stdout || '').split(/\r?\n/)[0] || '';
  return first.replace(/^ffmpeg version\s+/, '').split(' ')[0] || '?';
}

async function testEncoder(ffmpeg, enc) {
  const pixfmt = /_qsv$|_amf$/.test(enc) ? 'nv12' : 'yuv420p';
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=25:d=0.4',
    '-pix_fmt', pixfmt, '-frames:v', '8', '-c:v', enc, '-f', 'null', '-'];
  const r = await run(ffmpeg, args, 25000);
  return { ok: r.code === 0, msg: (r.stderr || '').trim().split(/\r?\n/).slice(-2).join(' ') };
}

async function testHwDevice(ffmpeg, type) {
  const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-init_hw_device', `${type}=hw`, '-f', 'lavfi', '-i', 'color=s=64x64:d=0.1', '-f', 'null', '-'], 20000);
  return r.code === 0;
}

async function gpuNames() {
  if (process.platform !== 'win32') return [];
  const ps = 'Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + "|" + $_.DriverVersion + "|" + $_.AdapterRAM }';
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], 20000);
  return r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, driver] = l.split('|');
    return { name, driver };
  });
}

async function detect(bins) {
  const t0 = Date.now();
  const caps = {
    ffmpegVersion: '?', encoders: [], hwTested: {}, hwErrors: {}, cuda: false, d3d11va: false, qsv: false,
    mf: {}, heaacenc: false, gpus: [],
    cpu: { model: (os.cpus()[0] || {}).model || '?', threads: os.cpus().length },
    ramGB: Math.round(os.totalmem() / 1073741824)
  };
  try {
    caps.ffmpegVersion = await ffmpegVersion(bins.ffmpeg);
    caps.encoders = await listEncoders(bins.ffmpeg);
  } catch (e) {
    log.error(`FFmpeg nicht ausführbar: ${e.message}`);
    return caps;
  }
  const [gpus, cuda, d3d] = await Promise.all([
    gpuNames().catch(() => []),
    testHwDevice(bins.ffmpeg, 'cuda').catch(() => false),
    process.platform === 'win32' ? testHwDevice(bins.ffmpeg, 'd3d11va').catch(() => false) : Promise.resolve(false)
  ]);
  caps.gpus = gpus;
  caps.cuda = cuda;
  caps.d3d11va = d3d;
  // test hardware encoders (sequentially: avoids NVENC session limits)
  for (const enc of HW_ENCODERS) {
    if (!caps.encoders.includes(enc)) continue;
    const vendorHint = enc.endsWith('_nvenc') ? /nvidia/i : enc.endsWith('_amf') ? /amd|radeon/i : /intel/i;
    if (process.platform === 'win32' && caps.gpus.length && !caps.gpus.some((g) => vendorHint.test(g.name || ''))) {
      caps.hwTested[enc] = false;
      continue;
    }
    const r = await testEncoder(bins.ffmpeg, enc);
    caps.hwTested[enc] = r.ok;
    if (!r.ok) caps.hwErrors[enc] = r.msg;
  }
  if (bins.mfenc) {
    const r = await run(bins.mfenc, ['--probe'], 20000);
    try { caps.mf = JSON.parse(r.stdout.trim()); } catch (_) { caps.mf = {}; }
  }
  if (bins.heaacenc) {
    const r = await run(bins.heaacenc, ['--version'], 10000);
    caps.heaacenc = r.code === 0;
  }
  caps.detectMs = Date.now() - t0;
  return caps;
}

function summary(caps) {
  const ok = (n) => (caps.hwTested[n] ? '✓' : '✗');
  return [
    `FFmpeg ${caps.ffmpegVersion}`,
    `CPU: ${caps.cpu.model} (${caps.cpu.threads} Threads), RAM ${caps.ramGB} GB`,
    `GPU: ${caps.gpus.map((g) => `${g.name} [${g.driver}]`).join('; ') || '-'}`,
    `CUDA/NVDEC: ${caps.cuda ? '✓' : '✗'}  D3D11VA: ${caps.d3d11va ? '✓' : '✗'}`,
    `NVENC H.264 ${ok('h264_nvenc')} HEVC ${ok('hevc_nvenc')} AV1 ${ok('av1_nvenc')} | AMF H.264 ${ok('h264_amf')} HEVC ${ok('hevc_amf')} AV1 ${ok('av1_amf')} | QSV H.264 ${ok('h264_qsv')} HEVC ${ok('hevc_qsv')} AV1 ${ok('av1_qsv')}`,
    `Media Foundation: ${JSON.stringify(caps.mf)}  HE-AAC: ${caps.heaacenc ? '✓' : '✗'}`,
    `Erkennung: ${caps.detectMs} ms`
  ].join('\n');
}

module.exports = { detect, summary, HW_ENCODERS };
