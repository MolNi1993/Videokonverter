'use strict';
/* Output profile as seen by the phone: lists to choose from, and strict checking of everything that comes back. */
const F = require('../../shared/formats');

const oneOf = (list) => (v) => (list.includes(String(v)) ? String(v) : undefined);
const int = (min, max, empty) => (v) => {
  if (empty && (v === '' || v === null)) return '';
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};
const bool = (v) => (typeof v === 'boolean' ? v : undefined);
const text = (re) => (v) => (re.test(String(v)) ? String(v) : undefined);

const FIELDS = {
  container: oneOf(F.CONTAINER_ORDER),
  vcodec: oneOf(F.VIDEO_ORDER),
  hwMode: oneOf(['auto', 'gpu', 'cpu']),
  speed: oneOf(['fastest', 'balanced', 'quality']),
  resolution: oneOf(F.RESOLUTIONS.map((r) => r.id)),
  width: int(16, 16384, true),
  height: int(16, 16384, true),
  aspect: oneOf(F.ASPECTS),
  aspectCustom: text(/^\d{1,5}(\.\d{1,3})?[:/]\d{1,5}(\.\d{1,3})?$/),
  aspectMode: oneOf(['pad', 'crop', 'stretch']),
  fps: oneOf(F.FRAMERATES),
  fpsCustom: text(/^(\d{1,3}(\.\d{1,3})?)?$/),
  fpsMode: oneOf(['auto', 'cfr', 'vfr']),
  bitrateMode: oneOf(['auto', 'manual']),
  rateControl: oneOf(['cbr', 'vbr']),
  quality: oneOf(['veryhigh', 'high', 'medium', 'low', 'verylow', 'custom']),
  qualityValue: int(0, 100, true),
  videoBitrate: int(50, 800000),
  maxBitrate: int(50, 800000, true),
  bitDepth: oneOf(['auto', '8', '10']),
  acodec: oneOf(F.AUDIO_ORDER),
  audioBitrate: (v) => (v === 'auto' || (/^\d{1,4}$/.test(String(v)) && Number(v) >= 8 && Number(v) <= 2048) ? String(v) : undefined),
  sampleRate: oneOf(F.SAMPLE_RATES),
  channels: oneOf(F.CHANNELS),
  pcmDepth: oneOf(['16', '24', '32f']),
  allAudioTracks: bool,
  copySubtitles: bool,
  copyMetadata: bool,
  keepOriginalRes: bool
};

/** Applies changes sent by the phone to a profile. Unknown fields and invalid values are ignored. */
function merge(base, patch) {
  const p = Object.assign(F.defaultProfile(), base || {});
  for (const [k, check] of Object.entries(FIELDS)) {
    if (!patch || !(k in patch)) continue;
    const v = check(patch[k]);
    if (v === undefined) continue;
    // an encoder chosen by name only fits its own codec
    if (k === 'vcodec' && v !== p.vcodec) p.encoderPref = 'auto';
    if (k === 'hwMode' && v !== p.hwMode) p.encoderPref = 'auto';
    if (k === 'acodec' && v !== p.acodec && !('audioBitrate' in patch)) p.audioBitrate = 'auto';
    if (k === 'resolution') p.keepOriginalRes = v === 'original';
    p[k] = v;
  }
  return F.normalizeProfile(p);
}

const HW = ['nvidia', 'amd', 'intel'];

/** Everything the app needs to offer valid choices offline as well. */
function options(caps, settings) {
  const hw = (n) => !!(caps && caps.hwTested && caps.hwTested[n]);
  return {
    containers: F.CONTAINER_ORDER.map((id) => {
      const c = F.CONTAINERS[id];
      return { id, label: c.label.replace(/ \((Audio|Matroska|QuickTime|\.ts)\)$/, ''), audio_only: !!c.audioOnly, video: F.compatibleVideo(id), audio: F.compatibleAudio(id) };
    }),
    video: F.VIDEO_ORDER.filter((v) => !F.VIDEO_CODECS[v].special).map((id) => {
      const c = F.VIDEO_CODECS[id];
      const gpu = HW.some((k) => (c.enc[k] || []).some(hw));
      const cpu = (c.enc.cpu || []).some((n) => !caps || (caps.encoders || []).includes(n)) || (c.enc.mf || []).some((n) => !caps || (caps.mf && caps.mf[n.split(':')[1]]));
      return { id, label: c.label.replace(/ \(.*\)$/, ''), gpu, available: gpu || cpu };
    }),
    audio: F.AUDIO_ORDER.filter((a) => !F.AUDIO_CODECS[a].special).map((id) => {
      const c = F.AUDIO_CODECS[id];
      return { id, label: c.label.replace(/ \((Dolby.*|unkomprimiert|Apple.*|Windows.*)\)$/, ''), lossless: !!c.lossless, bitrates: c.bitrates || [], max_channels: c.maxCh || 8 };
    }),
    resolutions: F.RESOLUTIONS.filter((r) => r.h).map((r) => ({ id: r.id, w: r.w, h: r.h })),
    framerates: F.FRAMERATES.filter((f) => f !== 'original' && f !== 'custom'),
    channels: F.CHANNELS.filter((c) => c !== 'auto'),
    presets: [
      ...F.BUILTIN_PRESETS.map((x) => ({ id: x.id, name: x.name, own: false, profile: F.normalizeProfile(x.p) })),
      ...(settings.userPresets || []).filter((x) => x && x.p).map((x, i) => ({ id: `own_${x.id || i}`, name: String(x.name || i + 1), own: true, profile: F.normalizeProfile(x.p) }))
    ],
    formats: F.MEDIA_EXTENSIONS
  };
}

const SHORT_V = { h264: 'H.264', hevc: 'H.265', av1: 'AV1', apv: 'APV', vp9: 'VP9', vp8: 'VP8', mpeg4: 'MPEG-4', mpeg2: 'MPEG-2', vc1: 'VC-1', wmv: 'WMV' };
const SHORT_A = { aac: 'AAC', heaac: 'HE-AAC', heaac2: 'HE-AAC v2', opus: 'Opus', mp3: 'MP3', flac: 'FLAC', pcm: 'PCM', vorbis: 'Vorbis', ac3: 'AC-3', eac3: 'E-AC-3', alac: 'ALAC', wma: 'WMA' };

/** e.g. "MP4 · H.265 · AAC" */
function describe(p) {
  const c = F.CONTAINERS[p.container] || F.CONTAINERS.mp4;
  if (p.vcodec === 'copy') return [c.ext.toUpperCase(), 'Remux', SHORT_A[p.acodec]].filter(Boolean).join(' · ');
  const parts = [c.ext.toUpperCase(), SHORT_V[p.vcodec], SHORT_A[p.acodec]].filter(Boolean);
  return [...new Set(parts)].join(' · ');
}

module.exports = { merge, options, describe };
