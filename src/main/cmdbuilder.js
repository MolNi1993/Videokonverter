'use strict';
/*
 * Videokonverter – builds execution plans (FFmpeg command lines and helper pipelines)
 * for conversion jobs and editor timeline exports.
 *
 * A plan is a list of steps that the queue runner executes in order:
 *   { type: 'ffmpeg', args, duration, weight, label }
 *   { type: 'pipe', producer: { args }, consumer: { bin, args }, duration, weight, label }
 *   { type: 'write', file, content }
 */
const edition = require('./edition');
const path = require('path');
const F = require('../shared/formats');

const STD_FPS = [
  ['24000/1001', 23.976], ['24', 24], ['25', 25], ['30000/1001', 29.97], ['30', 30],
  ['48', 48], ['50', 50], ['60000/1001', 59.94], ['60', 60], ['100', 100], ['120000/1001', 119.88], ['120', 120]
];
const MP4LIKE = ['mp4', 'mov', '3gp'];
const MPEG2_FPS = ['24000/1001', '24', '25', '30000/1001', '30', '50', '60000/1001', '60'];

/* ------------------------------------------------------------- helpers */
function parseRate(r) {
  if (r === undefined || r === null || r === '') return 0;
  if (typeof r === 'number') return r;
  const s = String(r).trim();
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number);
    return b ? a / b : 0;
  }
  return Number(s) || 0;
}
/** Convert a decimal frame rate into an exact FFmpeg rational when it is a standard rate. */
function rateToString(v) {
  const n = parseRate(v);
  if (!n) return null;
  for (const [s, val] of STD_FPS) if (Math.abs(val - n) < 0.011) return s;
  return String(Math.round(n * 1000) / 1000);
}
function snapRate(v, allowed) {
  const n = parseRate(v) || 25;
  let best = allowed[0], bd = Infinity;
  for (const a of allowed) {
    const d = Math.abs(parseRate(a) - n);
    if (d < bd) { bd = d; best = a; }
  }
  return best;
}
function even(n) {
  n = Math.max(2, Math.round(n));
  return n % 2 ? n + 1 : n;
}
function parseAspect(a) {
  if (!a) return 0;
  const s = String(a).trim();
  if (s.includes(':')) {
    const [x, y] = s.split(':').map(Number);
    return y ? x / y : 0;
  }
  return Number(s) || 0;
}
function kbit(n) { return `${Math.round(Number(n))}k`; }
function esc(p) {
  // escape a path for use inside an FFmpeg filter argument
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/* --------------------------------------------------------- source info */
function videoStream(probe) {
  return probe && probe.video ? probe.video : null;
}
function audioStream(probe) {
  return probe && probe.audio && probe.audio.length ? probe.audio[0] : null;
}

/** Display geometry of a source (applies rotation and sample aspect ratio). */
function sourceGeometry(v) {
  let w = v.width || 0, h = v.height || 0;
  const rot = Math.abs(Number(v.rotation || 0)) % 180 === 90;
  if (rot) [w, h] = [h, w];
  const sar = parseAspect(v.sar) || 1;
  const dispW = rot ? w : w * sar;
  return { w, h, dispW: Math.round(dispW), aspect: h ? dispW / h : 16 / 9, sar };
}

/**
 * GPU transpose for sources with a rotation flag (e.g. phone videos stored landscape and shown portrait).
 * FFmpeg rotates automatically only for frames in system memory, never for CUDA frames,
 * so the full GPU pipeline must rotate itself (same mapping as FFmpeg's autorotate).
 */
function cudaTransposeFor(v) {
  const theta = ((Math.round(-Number(v && v.rotation ? v.rotation : 0)) % 360) + 360) % 360;
  if (Math.abs(theta - 90) <= 1) return 'clock';
  if (Math.abs(theta - 270) <= 1) return 'cclock';
  if (Math.abs(theta - 180) <= 1) return 'reversal';
  return null;
}

/** Compute target frame size and the filters needed for resolution / aspect ratio. */
function computeGeometry(v, profile) {
  const g = sourceGeometry(v);
  let targetAspect = g.aspect;
  if (profile.aspect && profile.aspect !== 'original') {
    targetAspect = parseAspect(profile.aspect === 'custom' ? profile.aspectCustom : profile.aspect) || g.aspect;
  }
  const aspectChanged = Math.abs(targetAspect - g.aspect) > 0.01;
  let W, H;
  const res = profile.keepOriginalRes ? 'original' : (profile.resolution || 'original');
  if (res === 'original') {
    H = g.h;
    W = aspectChanged ? H * targetAspect : g.dispW;
  } else if (res === 'custom') {
    const cw = Number(profile.width) || 0, ch = Number(profile.height) || 0;
    if (cw && ch) { W = cw; H = ch; targetAspect = cw / ch; }
    else if (cw) { W = cw; H = cw / targetAspect; }
    else if (ch) { H = ch; W = ch * targetAspect; }
    else { H = g.h; W = H * targetAspect; }
  } else {
    const preset = F.RESOLUTIONS.find((r) => r.id === res) || { h: g.h };
    if (targetAspect < 1) { W = preset.h; H = W / targetAspect; } // portrait video: preset = short side
    else { H = preset.h; W = H * targetAspect; }
  }
  W = even(W); H = even(H);
  const exactAspect = Math.abs(W / H - g.aspect) < 0.01;
  const needScale = W !== g.w || H !== g.h || Math.abs(g.sar - 1) > 0.001;
  let mode = profile.aspectMode || 'pad';
  if (exactAspect) mode = 'stretch'; // plain scale is enough
  return { W, H, needScale, mode, src: g };
}

function swScaleFilters(geo, speed, forcePad) {
  const flags = speed === 'quality' ? 'lanczos' : speed === 'fastest' ? 'fast_bilinear' : 'bicubic';
  const { W, H } = geo;
  if (!geo.needScale && !forcePad) return [];
  if (geo.mode === 'crop') {
    return [`scale=${W}:${H}:force_original_aspect_ratio=increase:flags=${flags}`, `crop=${W}:${H}`, 'setsar=1'];
  }
  if (geo.mode === 'pad' || forcePad) {
    return [`scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=${flags}`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`, 'setsar=1'];
  }
  return [`scale=${W}:${H}:flags=${flags}`, 'setsar=1'];
}

/* ------------------------------------------------------ encoder choice */
function encoderAvailable(name, caps) {
  if (!caps) return true;
  if (name.startsWith('mfenc:')) return !!(caps.mf && caps.mf[name.split(':')[1]]);
  if (caps.hwTested && Object.prototype.hasOwnProperty.call(caps.hwTested, name)) return !!caps.hwTested[name];
  return caps.encoders ? caps.encoders.includes(name) : true;
}

/** Pick the video encoder for a codec given the working mode and detected capabilities. */
function pickVideoEncoder(vcodec, profile, caps, forceCpu) {
  const def = F.VIDEO_CODECS[vcodec];
  if (!def || def.special) return null;
  const enc = def.enc || {};
  const kindOf = (name) => {
    for (const k of Object.keys(enc)) if (enc[k].includes(name)) return k;
    return 'cpu';
  };
  if (profile.encoderPref && profile.encoderPref !== 'auto' && !forceCpu) {
    const n = profile.encoderPref;
    const all = Object.values(enc).flat();
    if (all.includes(n) && encoderAvailable(n, caps)) {
      const kind = kindOf(n);
      return { name: n, kind, hw: ['nvidia', 'amd', 'intel'].includes(kind) };
    }
  }
  const mode = forceCpu ? 'cpu' : (profile.hwMode || 'auto');
  if (mode !== 'cpu') {
    for (const vendor of ['nvidia', 'amd', 'intel']) {
      for (const n of enc[vendor] || []) if (caps && caps.hwTested && caps.hwTested[n]) return { name: n, kind: vendor, hw: true };
    }
  }
  for (const n of enc.mf || []) if (encoderAvailable(n, caps)) return { name: n, kind: 'mf', hw: false };
  for (const n of enc.cpu || []) if (encoderAvailable(n, caps)) return { name: n, kind: 'cpu', hw: false };
  // nothing in software: use any working hardware encoder even in CPU mode
  for (const vendor of ['nvidia', 'amd', 'intel']) {
    for (const n of enc[vendor] || []) if (caps && caps.hwTested && caps.hwTested[n]) return { name: n, kind: vendor, hw: true };
  }
  return null;
}

function pickAudioEncoder(acodec, caps) {
  const def = F.AUDIO_CODECS[acodec];
  if (!def || def.special) return null;
  if (def.ext) return { name: def.ext, ext: true };
  for (const n of def.enc) if (!caps || !caps.encoders || caps.encoders.includes(n)) return { name: n };
  return { name: def.enc[0] };
}

/* ------------------------------------------------------- quality value */
function qualityValue(vcodec, profile) {
  const def = F.VIDEO_CODECS[vcodec];
  if (profile.quality === 'custom' && profile.qualityValue !== '' && !isNaN(Number(profile.qualityValue))) {
    const [lo, hi] = def.range;
    return Math.min(hi, Math.max(lo, Math.round(Number(profile.qualityValue))));
  }
  return def.crf[profile.quality] !== undefined ? def.crf[profile.quality] : def.crf.high;
}

/** Rough bitrate estimate (kbit/s) used where an encoder needs a number in quality mode. */
function estimateBitrate(W, H, fps, vcodec, quality) {
  const bppMap = { veryhigh: 0.2, high: 0.13, medium: 0.09, low: 0.06, verylow: 0.04, custom: 0.12 };
  const codecFactor = { h264: 1, hevc: 0.65, av1: 0.55, vp9: 0.65, vp8: 1.2, mpeg4: 1.4, mpeg2: 2, vc1: 1.2, wmv: 1.3, apv: 6 }[vcodec] || 1;
  return Math.max(300, Math.round((W * H * (fps || 25) * (bppMap[quality] || 0.12) * codecFactor) / 1000));
}

/* ------------------------------------------------ video encoder args */
function videoEncoderArgs(enc, vcodec, profile, ctx) {
  const a = [];
  const name = enc.name;
  const speed = profile.speed || 'balanced';
  const manual = profile.bitrateMode === 'manual';
  const cbr = manual && profile.rateControl === 'cbr';
  const B = Math.max(50, Number(profile.videoBitrate) || 4000);
  const M = Number(profile.maxBitrate) > 0 ? Number(profile.maxBitrate) : Math.round(B * 1.5);
  const q = qualityValue(vcodec, profile);
  // Per-encoder thread limits (verified with the bundled FFmpeg 9.0.2): x265 accepts at most 16 frame
  // threads and liboapv at most 32; x264/x265 choose the best value themselves with 0 (= automatic).
  const cores = Math.max(1, Number(ctx.threads) || 1);
  const threads = String(cores);
  const autoThreads = '0';
  const isTS = ctx.container === 'ts' || ctx.container === 'm2ts';

  a.push('-c:v', name);
  if (name === 'libx264' || name === 'libx265') {
    const pr = { fastest: 'ultrafast', balanced: name === 'libx264' ? 'medium' : 'fast', quality: 'slow' }[speed];
    a.push('-preset', pr);
    const x265p = ['log-level=error'];
    if (!manual) a.push('-crf', String(q));
    else if (cbr) {
      a.push('-b:v', kbit(B), '-maxrate', kbit(B), '-bufsize', kbit(B * 2));
      // F008: without filler data x264 only treats the CBR rate as a ceiling and undershoots on easy material
      // (104: 69.5 %, 105: 41.7 %). TS keeps NAL-HRD CBR (implies filler), all other containers get filler=1.
      if (name === 'libx264') { a.push('-minrate', kbit(B), '-x264-params', isTS ? 'nal-hrd=cbr' : 'filler=1'); }
      else x265p.push('strict-cbr=1');
    } else a.push('-b:v', kbit(B), '-maxrate', kbit(M), '-bufsize', kbit(M * 2));
    if (name === 'libx265' && ctx.rateHint) x265p.push(`fps=${ctx.rateHint}`); // F004: real average rate of a VFR source
    if (name === 'libx265') a.push('-x265-params', x265p.join(':'));
    if (name === 'libx265' && MP4LIKE.includes(ctx.container)) a.push('-tag:v', 'hvc1');
    a.push('-threads', autoThreads);
  } else if (/_nvenc$/.test(name)) {
    const pr = { fastest: 'p1', balanced: 'p4', quality: 'p7' }[speed];
    a.push('-preset', pr, '-tune', 'hq');
    if (speed === 'quality') a.push('-multipass', 'fullres', '-spatial-aq', '1');
    if (name === 'hevc_nvenc' || name === 'av1_nvenc') {
      if (speed !== 'fastest') a.push('-bf', '3', '-b_ref_mode', 'middle');
    }
    // F005 check: for NVENC "-cq 0" means "automatic" (not best quality) – the best real value is 1
    if (!manual) a.push('-rc', 'vbr', '-cq', String(Math.max(1, q)), '-b:v', '0');
    else if (cbr) a.push('-rc', 'cbr', '-b:v', kbit(B), '-maxrate', kbit(B), '-bufsize', kbit(B * 2), '-cbr_padding', '1'); // F008: pad to the target
    else a.push('-rc', 'vbr', '-b:v', kbit(B), '-maxrate', kbit(M), '-bufsize', kbit(M * 2));
    if (name === 'hevc_nvenc' && MP4LIKE.includes(ctx.container)) a.push('-tag:v', 'hvc1');
  } else if (/_amf$/.test(name)) {
    a.push('-quality', { fastest: 'speed', balanced: 'balanced', quality: 'quality' }[speed]);
    if (!manual) a.push('-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q));
    else if (cbr) a.push('-rc', 'cbr', '-b:v', kbit(B), '-maxrate', kbit(B), '-bufsize', kbit(B * 2), '-filler_data', '1'); // F008
    else a.push('-rc', 'vbr_peak', '-b:v', kbit(B), '-maxrate', kbit(M), '-bufsize', kbit(M * 2));
    if (name === 'hevc_amf' && MP4LIKE.includes(ctx.container)) a.push('-tag:v', 'hvc1');
  } else if (/_qsv$/.test(name)) {
    a.push('-preset', { fastest: 'veryfast', balanced: 'medium', quality: 'veryslow' }[speed]);
    if (!manual) a.push('-global_quality', String(Math.max(1, q))); // 0 = not set for QSV (F005 check)
    else if (cbr) a.push('-b:v', kbit(B), '-maxrate', kbit(B), '-bufsize', kbit(B * 2));
    else a.push('-b:v', kbit(B), '-maxrate', kbit(M), '-bufsize', kbit(M * 2));
    if (name === 'hevc_qsv' && MP4LIKE.includes(ctx.container)) a.push('-tag:v', 'hvc1');
  } else if (name === 'libsvtav1') {
    // SVT-AV1 4.x: presets >= 10 are meant for automation only; maxrate is only valid in CRF mode
    a.push('-preset', { fastest: '9', balanced: '7', quality: '5' }[speed]);
    const sp = [];
    // F005 check: FFmpeg treats "-crf 0" as "not set" and SVT-AV1 then silently uses its default CRF 35.
    // 0 is the best value of the scale, so it means lossless here – as with x264, VP9 and libaom.
    // F006 (V7): with 10-bit input SVT-AV1 lossless is not bit-exact in inter frames (1/150 identical). The V6 fix
    // hbd-mds=1 crashes SVT-AV1 (0xC0000005) as soon as it runs with many threads (e.g. 24 logical CPUs of a 12-core desktop CPU).
    // Key frames are always bit-exact and stable – 10-bit lossless therefore uses key frames only (-g 1; larger files).
    if (!manual && q === 0) { sp.push('lossless=1'); if (/10le|10be|p010/.test(ctx.pixFmt || '')) a.push('-g', '1'); }
    else if (!manual) a.push('-crf', String(q));
    else if (cbr) { a.push('-b:v', kbit(B)); sp.push('rc=2', 'pred-struct=1'); }
    else a.push('-b:v', kbit(B));
    if (ctx.rateHint) { const [n, d] = ctx.rateHint.split('/'); sp.push(`fps-num=${n}`, `fps-denom=${d}`); } // F004
    if (process.env.VK_SVT_LP) sp.push(`lp=${Number(process.env.VK_SVT_LP)}`); // tests only: SVT-AV1 parallelism of the target PC
    if (sp.length) a.push('-svtav1-params', sp.join(':'));
  } else if (name === 'libaom-av1') {
    a.push('-cpu-used', { fastest: '8', balanced: '6', quality: '4' }[speed], '-row-mt', '1', '-threads', String(Math.min(64, cores)));
    // F006: value 0 = real lossless mode. In 10 bit libaom is only bit-exact with order hints disabled
    // (7/150 frames identical otherwise, verified with two sources); with cpu-used 4 the temporally filtered
    // alt-ref frames also broke bit-exactness (frames 8/24/40 of each 16-frame group, 8 and 10 bit) –
    // arnr-strength 0 keeps the alt-refs but switches their filtering off.
    // In 10 bit libaom still is not reliably bit-exact (2–3 differing inter frames at cpu-used 4 or with other
    // sources) and key-frame-only encoding (-g 1) crashes libaom in 10 bit. The profile panel therefore warns
    // for libaom + 10 bit + value 0 and recommends SVT-AV1 (the default AV1 encoder, bit-exact) or 8 bit.
    if (!manual && q === 0) a.push('-arnr-strength', '0', '-aom-params', 'lossless=1:enable-order-hint=0');
    else if (!manual) a.push('-crf', String(q), '-b:v', '0');
    else if (cbr) a.push('-b:v', kbit(B), '-minrate', kbit(B), '-maxrate', kbit(B), '-end-usage', 'cbr');
    else a.push('-b:v', kbit(B), '-maxrate', kbit(M));
  } else if (name === 'librav1e') {
    a.push('-speed', { fastest: '10', balanced: '6', quality: '4' }[speed]);
    if (!manual) a.push('-qp', String(Math.min(255, q * 4)));
    else a.push('-b:v', kbit(B));
  } else if (name === 'libvpx-vp9' || name === 'libvpx_vp9') {
    const sp = { fastest: ['realtime', '8'], balanced: ['good', '4'], quality: ['good', '1'] }[speed];
    // F006: value 0 = real lossless mode (-lossless 1). "-crf 0" is not lossless in 10 bit (58/90 frames), and
    // with row multithreading or tile columns 10-bit lossless frames differ (148/150) – one tile, no row-mt.
    const vp9Lossless = !manual && q === 0;
    a.push('-deadline', sp[0], '-cpu-used', sp[1], '-row-mt', vp9Lossless ? '0' : '1', '-tile-columns', vp9Lossless ? '0' : '2', '-threads', String(Math.min(64, cores)));
    if (vp9Lossless) a.push('-lossless', '1');
    else if (!manual) a.push('-crf', String(q), '-b:v', '0');
    else if (cbr) a.push('-b:v', kbit(B), '-minrate', kbit(B), '-maxrate', kbit(B));
    else a.push('-b:v', kbit(B), '-maxrate', kbit(M));
  } else if (name === 'libvpx' || name === 'libvpx_vp8') {
    const sp = { fastest: ['realtime', '16'], balanced: ['good', '4'], quality: ['good', '1'] }[speed];
    a.push('-deadline', sp[0], '-cpu-used', sp[1], '-threads', String(Math.min(16, cores)), '-slices', '4');
    if (!manual) a.push('-crf', String(q), '-b:v', kbit(estimateBitrate(ctx.W, ctx.H, ctx.fps, 'vp8', 'veryhigh') * 2));
    // F008 check: VP8 cannot insert filler data; a lower quantizer floor lets it spend more of the CBR budget on easy
    // material (8000 kbit/s on the M8 reference: 38 % → 61 %). The profile panel says that the rate is a ceiling here.
    else if (cbr) a.push('-b:v', kbit(B), '-minrate', kbit(B), '-maxrate', kbit(B), '-qmin', '0', '-undershoot-pct', '0');
    else a.push('-b:v', kbit(B), '-maxrate', kbit(M));
  } else if (name === 'liboapv') {
    a.push('-preset', { fastest: 'fastest', balanced: 'fast', quality: 'slow' }[speed], '-threads', String(Math.min(32, cores)));
    if (!manual) a.push('-qp', String(q));
    else a.push('-b:v', kbit(B));
  } else if (['mpeg4', 'mpeg2video', 'wmv2', 'wmv1', 'libxvid', 'msmpeg4'].includes(name)) {
    if (speed === 'quality') a.push('-mbd', 'rd', '-trellis', '1');
    if (!manual) a.push('-q:v', String(q));
    else if (cbr) a.push('-b:v', kbit(B), '-minrate', kbit(B), '-maxrate', kbit(B), '-bufsize', kbit(Math.max(B, 1835)));
    else a.push('-b:v', kbit(B), '-maxrate', kbit(M), '-bufsize', kbit(Math.max(M * 2, 1835)));
    if (name === 'mpeg4' && ctx.container === 'avi') a.push('-vtag', 'xvid');
    if (name === 'mpeg2video') a.push('-g', '15');
    a.push('-threads', String(Math.min(16, cores)));
  } else if (/_mf$/.test(name)) {
    if (!manual) a.push('-rate_control', 'quality', '-quality', String(Math.max(1, 100 - q * 2)));
    else a.push('-b:v', kbit(B));
  }
  return a;
}

/** Pixel format for the encoder (software path). */
function pickPixFmt(enc, vcodec, profile, srcPix) {
  const def = F.VIDEO_CODECS[vcodec];
  if (def.forcePix) return def.forcePix;
  const src10 = /10le|10be|p010|12le|p016/.test(srcPix || '');
  let want10 = false;
  if (def.tenBit) {
    if (profile.bitDepth === '10') want10 = true;
    else if (profile.bitDepth === 'auto' && src10) want10 = true;
  }
  if (enc.kind === 'mf') return 'yuv420p';
  if (/_qsv$|_amf$/.test(enc.name)) return want10 ? 'p010le' : 'nv12';
  if (/_nvenc$/.test(enc.name)) return want10 ? 'p010le' : 'yuv420p';
  if (enc.name === 'libvpx' || enc.name === 'libvpx_vp8') return 'yuv420p';
  return want10 ? 'yuv420p10le' : 'yuv420p';
}

/* ----------------------------------------------- audio args / settings */
function resolveAudio(acodec, profile, srcAudio, container) {
  const def = F.AUDIO_CODECS[acodec];
  const srcRate = srcAudio ? Number(srcAudio.sample_rate) || 48000 : 48000;
  const srcCh = srcAudio ? Number(srcAudio.channels) || 2 : 2;
  let rate;
  if (profile.sampleRate && profile.sampleRate !== 'auto') rate = Number(profile.sampleRate);
  else rate = srcRate;
  if (def.rates && !def.rates.includes(rate)) {
    rate = def.rates.includes(48000) ? 48000 : def.rates.reduce((b, r) => (Math.abs(r - rate) < Math.abs(b - rate) ? r : b), def.rates[0]);
  }
  if (container === 'm2ts' && acodec === 'pcm' && ![48000, 96000, 192000].includes(rate)) rate = 48000;
  const auto = !profile.channels || profile.channels === 'auto';
  let ch = auto ? srcCh : Number(profile.channels);
  if (def.maxCh && ch > def.maxCh) ch = def.maxCh > 2 && ch >= 6 ? Math.min(6, def.maxCh) : 2;
  if (def.minCh && ch < def.minCh) ch = def.minCh;
  if (acodec === 'heaac' && ![1, 2, 6].includes(ch)) ch = ch > 2 ? 6 : 2;
  if (container === 'm2ts' && acodec === 'pcm' && ch > 2 && ch !== 6 && ch !== 8) ch = 2;
  // F010: channel layout. "-ac N" always applies FFmpeg's default layout for N channels (3 → 2.1, 4 → 4.0), which
  // moved channels and made encoders with a fixed layout list fail (Opus, E-AC-3 7.1). "Auto" with an unchanged
  // channel count now keeps a known source layout if the encoder supports it; otherwise the encoder's own layout for
  // that channel count is set explicitly. Every change is reported in the job details as "source → target".
  const rawLayout = srcAudio && srcAudio.channel_layout && srcAudio.channel_layout !== 'unknown' ? srcAudio.channel_layout : null;
  const supported = ENC_LAYOUTS[acodec] || null;
  const byCount = Object.assign({}, DEFAULT_LAYOUT, COUNT_LAYOUT[acodec] || {});
  let layout = null; // null = keep the (known, supported) source layout
  if (!(auto && ch === srcCh && rawLayout && (!supported || supported.includes(rawLayout)))) {
    layout = byCount[ch] || null;
    // "Auto" with a known layout the encoder cannot take: the smallest supported layout that contains every source
    // channel (no channel is lost, e.g. Opus 2.1 → 5.1); only without such a layout the channels are remixed
    if (auto && rawLayout && supported && CH_SETS[rawLayout]) {
      const need = CH_SETS[rawLayout];
      const sup = supported.filter((l) => CH_SETS[l] && CH_SETS[l].length <= (def.maxCh || 8) && need.every((c) => CH_SETS[l].includes(c)))
        .sort((x, y) => CH_SETS[x].length - CH_SETS[y].length)[0];
      if (sup) { layout = sup; ch = CH_SETS[sup].length; }
    }
  }
  const srcName = rawLayout || `${srcCh} ch`;
  const target = layout || rawLayout || byCount[ch];
  const note = srcAudio && (ch !== srcCh || (auto && rawLayout && layout && layout !== rawLayout)) ? `${srcName} → ${target}` : null;
  let br = null;
  if (!def.lossless) {
    if (profile.audioBitrate && profile.audioBitrate !== 'auto') br = Number(profile.audioBitrate);
    else {
      br = def.def;
      if (ch > 2) br = { aac: 384, ac3: 448, eac3: 384, opus: 256, heaac: 96, vorbis: 320 }[acodec] || br;
    }
  }
  return { rate, ch, br, layout, note, target };
}
// layouts per channel count (FFmpeg names); encoders not listed accept every layout
const DEFAULT_LAYOUT = { 1: 'mono', 2: 'stereo', 3: '3.0', 4: 'quad', 5: '5.0', 6: '5.1', 7: '6.1', 8: '7.1' };
const AC3_LAYOUTS = ['mono', 'stereo', '3.0(back)', '3.0', 'quad(side)', 'quad', '4.0', '5.0(side)', '5.0', '2.1', '3.1', '4.1', '5.1(side)', '5.1'];
const ENC_LAYOUTS = {
  ac3: AC3_LAYOUTS, eac3: AC3_LAYOUTS,                                                 // bundled FFmpeg encoders: up to 5.1
  alac: ['mono', 'stereo', '3.0', '4.0', '5.0', '5.1', '6.1(back)', '7.1(wide)'],      // ALAC channel layouts
  opus: ['mono', 'stereo', '3.0', 'quad', '5.0', '5.0(side)', '5.1', '5.1(side)', '6.1', '7.1'], // mapping family 1
  vorbis: ['mono', 'stereo', '3.0', 'quad', '5.0', '5.0(side)', '5.1', '5.1(side)', '6.1', '7.1'], // Vorbis order (2.1 became 3.0)
  mp3: ['mono', 'stereo'], wma: ['mono', 'stereo'], heaac: ['mono', 'stereo', '5.1'], heaac2: ['stereo']
};
// speaker positions of the FFmpeg layout names (used to find a layout that keeps every source channel)
const CH_SETS = {
  mono: ['FC'], stereo: ['FL', 'FR'], '2.1': ['FL', 'FR', 'LFE'], '3.0': ['FL', 'FR', 'FC'], '3.0(back)': ['FL', 'FR', 'BC'],
  '4.0': ['FL', 'FR', 'FC', 'BC'], quad: ['FL', 'FR', 'BL', 'BR'], 'quad(side)': ['FL', 'FR', 'SL', 'SR'], '3.1': ['FL', 'FR', 'FC', 'LFE'],
  '5.0': ['FL', 'FR', 'FC', 'BL', 'BR'], '5.0(side)': ['FL', 'FR', 'FC', 'SL', 'SR'], '4.1': ['FL', 'FR', 'FC', 'LFE', 'BC'],
  '5.1': ['FL', 'FR', 'FC', 'LFE', 'BL', 'BR'], '5.1(side)': ['FL', 'FR', 'FC', 'LFE', 'SL', 'SR'], '6.0': ['FL', 'FR', 'FC', 'BC', 'SL', 'SR'],
  hexagonal: ['FL', 'FR', 'FC', 'BL', 'BR', 'BC'], '6.1': ['FL', 'FR', 'FC', 'LFE', 'BC', 'SL', 'SR'], '6.1(back)': ['FL', 'FR', 'FC', 'LFE', 'BL', 'BR', 'BC'],
  '7.0': ['FL', 'FR', 'FC', 'BL', 'BR', 'SL', 'SR'], '7.1': ['FL', 'FR', 'FC', 'LFE', 'BL', 'BR', 'SL', 'SR'],
  '7.1(wide)': ['FL', 'FR', 'FC', 'LFE', 'BL', 'BR', 'FLC', 'FRC'], '7.1(wide-side)': ['FL', 'FR', 'FC', 'LFE', 'FLC', 'FRC', 'SL', 'SR']
};
const COUNT_LAYOUT = { alac: { 3: '3.0', 4: '4.0', 5: '5.0', 6: '5.1', 7: '6.1(back)', 8: '7.1(wide)' } };

function pcmCodecName(profile, container) {
  const cdef = F.CONTAINERS[container] || {};
  if (cdef.pcmCodec === 'pcm_bluray') return 'pcm_bluray';
  if (profile.pcmDepth === '24') return 'pcm_s24le';
  if (profile.pcmDepth === '32f') return container === 'm2ts' ? 'pcm_s24le' : 'pcm_f32le';
  return 'pcm_s16le';
}

function audioEncoderArgs(acodec, enc, au, profile, container, streamSpec) {
  const s = streamSpec || ':a';
  const a = [];
  if (acodec === 'pcm') {
    a.push(`-c${s}`, pcmCodecName(profile, container));
    if (container === 'm2ts') a.push(`-sample_fmt${s}`, profile.pcmDepth === '16' ? 's16' : 's32');
  } else a.push(`-c${s}`, enc.name);
  if (au.br) a.push(`-b${s}`, kbit(au.br));
  if (acodec === 'flac') a.push(`-compression_level${s}`, profile.speed === 'fastest' ? '2' : profile.speed === 'quality' ? '8' : '5');
  // F003: set the ALAC sample format for every offered bit depth (otherwise FFmpeg keeps 24 bit from a 24-bit source)
  if (acodec === 'alac') a.push(`-sample_fmt${s}`, profile.pcmDepth === '24' ? 's32p' : 's16p');
  if (acodec === 'aac' && enc.name === 'aac') a.push(`-aac_coder${s}`, 'twoloop');
  a.push(`-ar${s}`, String(au.rate));
  // F010: explicit target layout (not "-ac", which would pick FFmpeg's default layout); none = keep the source layout
  if (au.layout) a.push(`-ch_layout${s}`, au.layout);
  return a;
}

/* --------------------------------------------------- decode acceleration */
function decodeArgs(v, enc, profile, caps, forceCpu, wantFull) {
  if (!v || forceCpu || profile.hwMode === 'cpu' || !caps) return { args: [], full: false, kind: null };
  const codec = v.codec_name, pix = v.pix_fmt;
  const nvdecOk = caps.cuda && F.NVDEC_CODECS.includes(codec) && F.NVDEC_PIXFMTS.includes(pix);
  if (nvdecOk) {
    if (enc && enc.kind === 'nvidia' && wantFull) {
      return { args: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'], full: true, kind: 'cuda' };
    }
    return { args: ['-hwaccel', 'cuda'], full: false, kind: 'cuda' };
  }
  if (caps.d3d11va && (profile.hwMode === 'gpu' || (enc && enc.hw))) {
    return { args: ['-hwaccel', 'd3d11va'], full: false, kind: 'd3d11va' };
  }
  return { args: [], full: false, kind: null };
}

/* ------------------------------------------------------------ the plan */
/**
 * Build the execution plan for a job.
 * job: { kind: 'convert'|'timeline'|'lossless', input:{path,probe}, segments:[{path,probe,start,end}],
 *        profile, output (final path), tmpOutput (path written by ffmpeg, renamed on success) }
 * ctx: { caps, bins:{ffmpeg, heaacenc, mfenc}, tmpDir, threads, forceCpu }
 */
function buildPlan(job, ctx) {
  const profile = F.normalizeProfile(job.profile);
  if (job.kind === 'lossless') return buildLosslessPlan(job, profile, ctx);
  return buildEncodePlan(job, profile, ctx);
}

function baseArgs(progress) {
  return ['-hide_banner', '-nostdin', '-y', '-loglevel', 'level+info', '-progress', progress || 'pipe:1', '-stats_period', '0.5'];
}

function muxArgs(profile, out) {
  const c = F.CONTAINERS[profile.container];
  const a = ['-f', c.fmt];
  if (c.m2ts) a.push('-mpegts_m2ts_mode', '1');
  if (c.faststart) a.push('-movflags', '+faststart');
  if (profile.container === 'mp3') a.push('-id3v2_version', '3');
  a.push('-max_muxing_queue_size', '4096', out);
  return a;
}

/**
 * Source abstraction: describes inputs and how to obtain the video/audio streams
 * (either a direct stream map or a filter graph output label).
 */
function makeSources(job, profile, ctx, venc) {
  const segs = job.kind === 'timeline'
    ? job.segments
    : [{ path: job.input.path, probe: job.input.probe, start: job.input.start, end: job.input.end }];
  const first = segs.find((s) => videoStream(s.probe)) || segs[0];
  const fv = videoStream(first.probe);
  const fa = segs.map((s) => audioStream(s.probe)).find(Boolean) || null;
  const hasVideo = segs.some((s) => videoStream(s.probe));
  const hasAudio = segs.some((s) => audioStream(s.probe));
  const duration = segs.reduce((acc, s) => {
    const d = s.probe ? Number(s.probe.duration) || 0 : 0;
    const st = Number(s.start) || 0;
    const en = s.end !== undefined && s.end !== null && s.end !== '' ? Number(s.end) : d;
    return acc + Math.max(0, en - st);
  }, 0);
  return { segs, first, fv, fa, hasVideo, hasAudio, duration, timeline: job.kind === 'timeline' };
}

function targetFps(src, profile, venc, vcodec, container) {
  let fpsStr = null; // null = keep source timing
  if (profile.fps && profile.fps !== 'original') fpsStr = rateToString(profile.fps === 'custom' ? profile.fpsCustom : profile.fps);
  const srcFps = src.fv ? parseRate(src.fv.avg_frame_rate) || parseRate(src.fv.r_frame_rate) || 25 : 25;
  const needCfr = (venc && venc.kind === 'mf') || vcodec === 'mpeg2' || src.timeline || ['avi', 'm2ts', 'ts', 'wmv', 'asf'].includes(container) && vcodec !== 'copy';
  if (vcodec === 'mpeg2') fpsStr = snapRate(fpsStr || srcFps, MPEG2_FPS);
  if (!fpsStr && (needCfr || profile.fpsMode === 'cfr')) fpsStr = rateToString(srcFps > 0 && srcFps < 1000 ? srcFps : 25) || '25';
  let mode = profile.fpsMode;
  if (needCfr || (fpsStr && mode === 'auto')) mode = 'cfr';
  // F004: "Original" frame rate in Auto/VFR mode keeps every source timestamp. Without an explicit encoder
  // time base FFmpeg uses 1/r_frame_rate (e.g. 1/30 s) and silently drops the frames in faster sections.
  const keepTiming = !fpsStr && mode !== 'cfr' && vcodec !== 'copy';
  // Real average frame rate of a VFR source as rate-control hint (x265 / SVT-AV1 budget bits per frame
  // from the nominal rate otherwise and miss the target bitrate by up to ±35 %).
  let rateHint = null;
  if (keepTiming && src.fv && src.fv.vfr) {
    const avg = String(src.fv.avg_frame_rate || '');
    if (/^\d+\/\d+$/.test(avg) && parseRate(avg) > 0 && parseRate(avg) < 1000) rateHint = avg;
  }
  return { fpsStr, mode, srcFps, fpsNum: parseRate(fpsStr) || srcFps, keepTiming, rateHint };
}

/** Encoder time base that keeps the source timestamps (F004). */
function encoderTimeBase(encName, fv) {
  // MPEG-4 Part 2 / Xvid allow a time base denominator of at most 65535 (MPEG-TS sources use 1/90000)
  if (!['mpeg4', 'libxvid'].includes(encName)) return 'demux';
  const m = /^(\d+)\/(\d+)$/.exec(String((fv && fv.time_base) || ''));
  if (!m) return '1:60000';
  const num = Number(m[1]), den = Number(m[2]);
  if (num === 1 && den <= 65535) return 'demux';
  if (num !== 1) return '1:60000';
  // largest divisor of the source denominator that MPEG-4 accepts (90000 -> 45000: exact for 1/90000 sources)
  for (let d = 65535; d >= 1000; d--) if (den % d === 0) return `1:${d}`;
  return '1:60000';
}

function buildEncodePlan(job, profile, ctx) {
  const caps = ctx.caps || null;
  const warnings = [];
  const vcodec = profile.vcodec;
  const acodec = profile.acodec;
  const container = profile.container;
  const out = job.tmpOutput || job.output;
  const steps = [];
  const info = {};

  let venc = null;
  if (vcodec !== 'none' && vcodec !== 'copy') {
    venc = pickVideoEncoder(vcodec, profile, caps, ctx.forceCpu);
    if (!venc) throw new Error(`NO_VIDEO_ENCODER:${vcodec}`);
  }
  const aenc = acodec !== 'none' && acodec !== 'copy' ? pickAudioEncoder(acodec, caps) : null;

  const src = makeSources(job, profile, ctx, venc);
  const wantVideo = vcodec !== 'none' && src.hasVideo && !F.CONTAINERS[container].audioOnly;
  const wantAudio = acodec !== 'none' && src.hasAudio;
  if (!wantVideo && !wantAudio) throw new Error('NO_STREAMS');
  if (src.timeline && vcodec === 'copy') throw new Error('TIMELINE_COPY_NEEDS_LOSSLESS');

  const geo = wantVideo && src.fv && vcodec !== 'copy' ? computeGeometry(src.fv, profile) : null;
  const fps = wantVideo ? targetFps(src, profile, venc, vcodec, container) : null;
  const pix = venc ? pickPixFmt(venc, vcodec, profile, src.fv && src.fv.pix_fmt) : null;
  const au = wantAudio && acodec !== 'copy' ? resolveAudio(acodec, profile, src.fa, container) : null;
  const heaac = wantAudio && aenc && aenc.ext;
  const mfvideo = wantVideo && venc && venc.kind === 'mf';

  info.video = wantVideo ? (vcodec === 'copy' ? 'copy' : `${venc.name}${venc.hw ? ' (GPU)' : venc.kind === 'mf' ? ' (Media Foundation)' : ' (CPU)'}`) : '-';
  info.audio = wantAudio ? (acodec === 'copy' ? 'copy' : `${aenc.name}${au && au.note ? ` · ${au.note}` : ''}`) : '-';
  if (geo) info.size = `${geo.W}x${geo.H}`;

  /* ---- decide decode path (full GPU only for single-file NVENC with simple filters) */
  const swOnlyFilters = geo && geo.needScale && geo.mode !== 'stretch';
  const srcPix = src.fv ? src.fv.pix_fmt : '';
  const tryFull = !src.timeline && venc && venc.kind === 'nvidia' && !swOnlyFilters && !mfvideo;

  /* ---- input arguments */
  function inputArgs(forVideo) {
    const args = [];
    src.segs.forEach((s) => {
      const v = videoStream(s.probe);
      if (forVideo && wantVideo && vcodec !== 'copy') {
        const d = decodeArgs(v, venc, profile, caps, ctx.forceCpu, tryFull);
        args.push(...d.args);
        if (d.kind) info.decode = d.kind + (d.full ? ' (GPU-Pipeline)' : '');
        s._full = d.full;
        s._cudaRot = d.full ? cudaTransposeFor(v) : null;
        // rotation is applied by transpose_cuda below; neutralise the flag so it is neither ignored nor applied twice
        if (s._cudaRot) { args.push('-display_rotation:v:0', '0'); info.rotate = s._cudaRot; }
      } else s._full = false;
      const st = Number(s.start) || 0;
      const dur = s.probe ? Number(s.probe.duration) || 0 : 0;
      const en = s.end !== undefined && s.end !== null && s.end !== '' ? Number(s.end) : null;
      if (st > 0) args.push('-ss', st.toFixed(3));
      if (en !== null && (en < dur - 0.001 || !dur)) args.push('-t', Math.max(0.04, en - st).toFixed(3));
      args.push('-i', s.path);
    });
    return args;
  }

  /* ---- video graph (returns {filter, map}) for input base index */
  function videoGraph(base) {
    if (!wantVideo) return null;
    if (vcodec === 'copy') return { filter: null, map: `${base}:v:0` };
    if (!src.timeline) {
      const s = src.segs[0];
      const chain = [];
      if (s._full) {
        const fmt = pix === 'p010le' ? 'p010' : 'nv12';
        const needFmt = (fmt === 'p010') !== /10le|p010|12le/.test(srcPix);
        if (s._cudaRot) chain.push(`transpose_cuda=dir=${s._cudaRot}`);
        if (geo.needScale || needFmt) chain.push(`scale_cuda=w=${geo.W}:h=${geo.H}:format=${fmt}`);
        if (fps.fpsStr) chain.push(`fps=${fps.fpsStr}`);
      } else {
        chain.push(...swScaleFilters(geo, profile.speed));
        if (fps.fpsStr) chain.push(`fps=${fps.fpsStr}`);
        chain.push(`format=${pix}`);
      }
      if (!chain.length) return { filter: null, map: `${base}:v:0` };
      return { filter: `[${base}:v:0]${chain.join(',')}[vout]`, map: '[vout]' };
    }
    // timeline: normalise every segment and concatenate
    const parts = [];
    const labels = [];
    const r = fps.fpsStr || '25';
    src.segs.forEach((s, i) => {
      const v = videoStream(s.probe);
      const idx = base + i;
      const st = Number(s.start) || 0;
      const d = (s.end !== undefined && s.end !== null && s.end !== '' ? Number(s.end) : Number(s.probe.duration) || 0) - st;
      if (v) {
        const g = computeGeometry(v, profile);
        const segGeo = Object.assign({}, g, { W: geo.W, H: geo.H, needScale: true, mode: profile.aspectMode === 'crop' ? 'crop' : profile.aspectMode === 'stretch' ? 'stretch' : 'pad' });
        const chain = swScaleFilters(segGeo, profile.speed, segGeo.mode === 'pad');
        chain.push(`fps=${r}`, `format=${pix}`, 'setpts=PTS-STARTPTS');
        parts.push(`[${idx}:v:0]${chain.join(',')}[v${i}]`);
      } else {
        parts.push(`color=c=black:s=${geo.W}x${geo.H}:r=${r}:d=${Math.max(0.04, d).toFixed(3)},format=${pix},setsar=1[v${i}]`);
      }
      labels.push(`[v${i}]`);
    });
    parts.push(`${labels.join('')}concat=n=${labels.length}:v=1:a=0[vout]`);
    return { filter: parts.join(';'), map: '[vout]' };
  }

  /* ---- audio graph */
  const layout = au ? (au.target || DEFAULT_LAYOUT[au.ch] || 'stereo') : 'stereo';
  function audioGraph(base, toPcm) {
    if (!wantAudio) return null;
    if (!src.timeline) {
      if (acodec === 'copy') return { filter: null, map: profile.allAudioTracks ? `${base}:a?` : `${base}:a:0`, all: !!profile.allAudioTracks };
      if (toPcm) return { filter: null, map: `${base}:a:0` };
      return { filter: null, map: profile.allAudioTracks && !heaac ? `${base}:a?` : `${base}:a:0`, all: !!profile.allAudioTracks && !heaac };
    }
    const parts = [];
    const labels = [];
    src.segs.forEach((s, i) => {
      const a = audioStream(s.probe);
      const idx = base + i;
      const st = Number(s.start) || 0;
      const d = (s.end !== undefined && s.end !== null && s.end !== '' ? Number(s.end) : Number(s.probe.duration) || 0) - st;
      if (a) parts.push(`[${idx}:a:0]aresample=${au.rate}:async=1,aformat=sample_fmts=fltp:sample_rates=${au.rate}:channel_layouts=${layout},apad,atrim=0:${Math.max(0.04, d).toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
      else parts.push(`anullsrc=r=${au.rate}:cl=${layout},atrim=0:${Math.max(0.04, d).toFixed(3)},aformat=sample_fmts=fltp[a${i}]`);
      labels.push(`[a${i}]`);
    });
    parts.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1[aout]`);
    return { filter: parts.join(';'), map: '[aout]' };
  }

  const nIn = src.segs.length;
  const tmpAudio = heaac ? path.join(ctx.tmpDir, 'audio_heaac.aac') : null;
  const tmpVideo = mfvideo ? path.join(ctx.tmpDir, 'video_mf.wmv') : null;
  const totalDur = src.duration || 0;

  /* ---- stage: HE-AAC via heaacenc */
  if (heaac) {
    const args = baseArgs('pipe:2');
    args.push(...inputArgs(false));
    const ag = audioGraph(0, true);
    if (ag.filter) args.push('-filter_complex', ag.filter);
    args.push('-map', ag.map, '-vn', '-sn', '-dn', '-ch_layout', au.target || DEFAULT_LAYOUT[au.ch], '-ar', String(au.rate), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1');
    const prof = aenc.name.split(':')[1];
    const cArgs = ['--rate', String(au.rate), '--channels', String(au.ch), '--profile', prof, '--bitrate', String((au.br || 64) * 1000), '-o', tmpAudio];
    steps.push({ type: 'pipe', label: 'HE-AAC', producer: { args }, consumer: { bin: ctx.bins.heaacenc, args: cArgs, tool: 'heaacenc' }, duration: totalDur, weight: wantVideo ? 0.12 : 0.9 });
  }

  /* ---- stage: VC-1 / WMV9 via Media Foundation */
  if (mfvideo) {
    const args = baseArgs('pipe:2');
    args.push(...inputArgs(true));
    const vg = videoGraph(0);
    const graph = vg.filter;
    if (graph) args.push('-filter_complex', graph);
    args.push('-map', vg.map, '-an', '-sn', '-dn');
    if (fps.fpsStr) args.push('-r', fps.fpsStr);
    args.push('-fps_mode', 'cfr', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1');
    // Media Foundation uses a 1–100 quality scale for both VC-1 and WMV 9
    const q = profile.quality === 'custom' && vcodec === 'vc1' ? qualityValue('vc1', profile) : F.VIDEO_CODECS.vc1.crf[profile.quality] || 85;
    const manual = profile.bitrateMode === 'manual';
    const bitrate = manual ? Number(profile.videoBitrate) || 4000 : estimateBitrate(geo.W, geo.H, fps.fpsNum, vcodec, profile.quality);
    const fpsFrac = (() => {
      const s = fps.fpsStr || '25';
      return s.includes('/') ? s : `${Math.round(parseRate(s) * 1000)}/1000`;
    })();
    const cArgs = ['--codec', venc.name.split(':')[1], '--width', String(geo.W), '--height', String(geo.H), '--fps', fpsFrac,
      '--bitrate', String(bitrate * 1000), '--rc', manual ? (profile.rateControl === 'cbr' ? 'cbr' : 'vbr') : 'quality',
      '--quality', String(q), '--gop', String(Math.round(fps.fpsNum * 2) || 50), '-o', tmpVideo];
    steps.push({ type: 'pipe', label: 'Media Foundation', producer: { args }, consumer: { bin: ctx.bins.mfenc, args: cArgs, tool: 'mfenc' }, duration: totalDur, weight: 0.85 });
  }

  /* ---- final FFmpeg run */
  const args = baseArgs();
  const maps = [];
  const graphs = [];
  let idx = 0;
  let audioDelay = 0;
  if (mfvideo) {
    args.push('-i', tmpVideo);
    maps.push('-map', '0:v:0');
    idx = 1;
  }
  const needSourceInputs = (wantVideo && !mfvideo) || (wantAudio && !heaac);
  const srcBase = idx;
  if (needSourceInputs) {
    args.push(...inputArgs(wantVideo && !mfvideo));
    idx += nIn;
  }
  let audioMapAll = false;
  if (wantVideo && !mfvideo) {
    const vg = videoGraph(srcBase);
    if (vg.filter) graphs.push(vg.filter);
    maps.push('-map', vg.map);
  }
  if (heaac) {
    if (wantVideo && profile.container !== 'aac') {
      const delays = { he: 5058, he2: 7106 };
      audioDelay = (delays[aenc.name.split(':')[1]] || 0) / au.rate;
      args.push('-itsoffset', (-audioDelay).toFixed(4));
    }
    args.push('-i', tmpAudio);
    maps.push('-map', `${idx}:a:0`);
    idx += 1;
  } else if (wantAudio) {
    const ag = audioGraph(srcBase, false);
    if (ag.filter) graphs.push(ag.filter);
    maps.push('-map', ag.map);
    audioMapAll = !!ag.all;
  }
  // cover art for audio files
  const coverOk = F.CONTAINERS[container].audioOnly && ['mp3', 'm4a', 'flac'].includes(container) && profile.copyMetadata && !src.timeline && !heaac;
  const cover = coverOk && job.input && job.input.probe && job.input.probe.cover;
  if (cover) maps.push('-map', `${srcBase}:v:0`);
  // subtitles (Matroska only, stream copy)
  const subs = profile.copySubtitles && container === 'mkv' && !src.timeline && needSourceInputs && job.input && job.input.probe && job.input.probe.subtitles > 0;
  if (subs) maps.push('-map', `${srcBase}:s?`);

  if (graphs.length) args.push('-filter_complex', graphs.join(';'));
  args.push(...maps);

  // video codec args
  if (wantVideo) {
    if (mfvideo || vcodec === 'copy') args.push('-c:v', 'copy');
    else {
      args.push(...videoEncoderArgs(venc, vcodec, profile, { threads: ctx.threads, container, W: geo.W, H: geo.H, fps: fps.fpsNum, rateHint: fps.rateHint, pixFmt: pix }));
      if (fps.fpsStr && fps.mode !== 'vfr') args.push('-r', fps.fpsStr);
      if (fps.mode === 'cfr' || fps.mode === 'vfr') args.push('-fps_mode', fps.mode);
      // F004: keep the source time base so no frame of a variable-frame-rate source is dropped
      if (fps.keepTiming) args.push('-enc_time_base:v', encoderTimeBase(venc.name, src.fv));
      // F005: x264 encodes CRF 0 losslessly, which is only possible in the "High 4:4:4 Predictive" profile –
      // forcing "high" makes x264 abort. x264 then chooses the profile itself (pixels stay 8-bit 4:2:0).
      const x264Lossless = venc.name === 'libx264' && profile.bitrateMode !== 'manual' && qualityValue(vcodec, profile) === 0;
      if (vcodec === 'h264' && pix === 'yuv420p' && !/_nvenc|_qsv|_amf/.test(venc.name) && !x264Lossless) args.push('-profile:v', 'high');
    }
  } else if (!cover) args.push('-vn');
  if (cover) args.push('-c:v', 'copy', '-disposition:v:0', 'attached_pic');

  // audio codec args
  if (wantAudio) {
    if (heaac || acodec === 'copy') args.push('-c:a', 'copy');
    else if (audioMapAll) {
      const n = Math.max(1, (job.input.probe.audio || []).length);
      for (let i = 0; i < n; i++) {
        const aui = resolveAudio(acodec, profile, job.input.probe.audio[i], container);
        args.push(...audioEncoderArgs(acodec, aenc, aui, profile, container, `:a:${i}`));
      }
    } else args.push(...audioEncoderArgs(acodec, aenc, au, profile, container));
  } else args.push('-an');
  if (subs) args.push('-c:s', 'copy');
  if (!subs) args.push('-sn');
  args.push('-dn');

  if (profile.copyMetadata && !src.timeline) args.push('-map_metadata', String(srcBase < idx && needSourceInputs ? srcBase : 0));
  else args.push('-map_metadata', '-1');
  if (!profile.copyMetadata || src.timeline) args.push('-map_chapters', '-1');
  args.push('-metadata', `encoder=${edition.name}`);
  args.push(...muxArgs(profile, out));

  const finalWeight = 1 - steps.reduce((a, s) => a + s.weight, 0);
  steps.push({ type: 'ffmpeg', label: 'FFmpeg', args, duration: totalDur, weight: Math.max(0.05, finalWeight), final: true });
  info.duration = totalDur;
  if (audioDelay) info.audioDelayComp = audioDelay;
  return { steps, info, warnings, profile };
}

/* -------------------------------------------- lossless (stream copy) cut */
function buildLosslessPlan(job, profile, ctx) {
  const steps = [];
  const segs = job.segments;
  const out = job.tmpOutput || job.output;
  const ext = path.extname(job.output).slice(1) || 'mkv';
  const containerKey = F.CONTAINERS[ext] ? ext : null;
  const fmt = containerKey ? F.CONTAINERS[containerKey].fmt : null;
  const total = segs.reduce((a, s) => a + Math.max(0, Number(s.end) - Number(s.start)), 0);
  const audioOnly = segs.every((s) => !videoStream(s.probe));
  const segFiles = [];
  const segArgs = (s, target, single) => {
    const a = baseArgs();
    a.push('-ss', Number(s.start).toFixed(3), '-t', Math.max(0.04, Number(s.end) - Number(s.start)).toFixed(3), '-i', s.path);
    if (!audioOnly) a.push('-map', '0:v:0?');
    a.push('-map', '0:a?', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-map_metadata', '0', '-sn', '-dn');
    if (single && fmt) {
      a.push('-f', fmt);
      if (containerKey === 'm2ts') a.push('-mpegts_m2ts_mode', '1');
      if (['mp4', 'mov', 'm4a', '3gp'].includes(containerKey)) a.push('-movflags', '+faststart');
    } else {
      a.push('-f', 'matroska');
    }
    a.push(target);
    return a;
  };
  if (segs.length === 1) {
    steps.push({ type: 'ffmpeg', label: 'Copy', args: segArgs(segs[0], out, true), duration: total, weight: 1, final: true });
    return { steps, info: { video: 'copy', audio: 'copy', duration: total }, warnings: [], profile };
  }
  segs.forEach((s, i) => {
    const f = path.join(ctx.tmpDir, `seg_${String(i).padStart(3, '0')}.mkv`);
    segFiles.push(f);
    const d = Math.max(0, Number(s.end) - Number(s.start));
    steps.push({ type: 'ffmpeg', label: `Segment ${i + 1}`, args: segArgs(s, f, false), duration: d, weight: (0.7 * d) / (total || 1) });
  });
  const listFile = path.join(ctx.tmpDir, 'concat.txt');
  const content = segFiles.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';
  steps.push({ type: 'write', file: listFile, content, weight: 0 });
  const a = baseArgs();
  a.push('-f', 'concat', '-safe', '0', '-i', listFile, '-map', '0', '-c', 'copy');
  if (fmt) {
    a.push('-f', fmt);
    if (containerKey === 'm2ts') a.push('-mpegts_m2ts_mode', '1');
    if (['mp4', 'mov', 'm4a', '3gp'].includes(containerKey)) a.push('-movflags', '+faststart');
  }
  a.push(out);
  steps.push({ type: 'ffmpeg', label: 'Join', args: a, duration: total, weight: 0.3, final: true });
  return { steps, info: { video: 'copy', audio: 'copy', duration: total }, warnings: [], profile };
}

/** Shell-like rendering of a command line for the debug log. */
function renderCmd(bin, args) {
  const q = (s) => (/[\s"'&|<>^;()]/.test(s) ? `"${String(s).replace(/"/g, '\\"')}"` : s);
  return [bin, ...args].map(q).join(' ');
}

module.exports = {
  buildPlan, renderCmd, pickVideoEncoder, pickAudioEncoder, computeGeometry, sourceGeometry,
  resolveAudio, qualityValue, estimateBitrate, rateToString, parseRate, snapRate, esc
};
