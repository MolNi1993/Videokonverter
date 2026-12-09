/*
 * Videokonverter (5 V7) – codec / container definitions.
 * Shared between the main process (require) and the renderer (<script>).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VKFormats = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------------------------------------------------------- video */
  // enc: candidate encoders per backend, in preference order.
  //   nvidia / amd / intel = hardware encoders, cpu = software, mf = Windows Media Foundation helper
  const VIDEO_CODECS = {
    h264: {
      label: 'H.264 / AVC',
      enc: { nvidia: ['h264_nvenc'], amd: ['h264_amf'], intel: ['h264_qsv'], cpu: ['libx264'] },
      crf: { veryhigh: 17, high: 20, medium: 23, low: 27, verylow: 31 },
      range: [0, 51], tenBit: false
    },
    hevc: {
      label: 'H.265 / HEVC',
      enc: { nvidia: ['hevc_nvenc'], amd: ['hevc_amf'], intel: ['hevc_qsv'], cpu: ['libx265'] },
      crf: { veryhigh: 19, high: 22, medium: 26, low: 29, verylow: 33 },
      range: [0, 51], tenBit: true
    },
    av1: {
      label: 'AV1',
      enc: { nvidia: ['av1_nvenc'], amd: ['av1_amf'], intel: ['av1_qsv'], cpu: ['libsvtav1', 'libaom-av1', 'librav1e'] },
      crf: { veryhigh: 22, high: 27, medium: 32, low: 38, verylow: 44 },
      range: [0, 63], tenBit: true
    },
    apv: {
      label: 'APV (Advanced Professional Video)',
      enc: { cpu: ['liboapv'] },
      crf: { veryhigh: 16, high: 24, medium: 32, low: 40, verylow: 48 },
      range: [0, 63], tenBit: true, forcePix: 'yuv422p10le'
    },
    vp9: {
      label: 'VP9',
      enc: { intel: ['vp9_qsv'], cpu: ['libvpx-vp9', 'libvpx_vp9'] },
      crf: { veryhigh: 24, high: 28, medium: 32, low: 37, verylow: 42 },
      range: [0, 63], tenBit: true
    },
    vp8: {
      label: 'VP8',
      enc: { cpu: ['libvpx', 'libvpx_vp8'] },
      crf: { veryhigh: 6, high: 10, medium: 16, low: 24, verylow: 32 },
      range: [4, 63], tenBit: false
    },
    mpeg4: {
      label: 'MPEG-4 Part 2 (Xvid/DivX-kompatibel)',
      enc: { cpu: ['mpeg4', 'libxvid'] },
      crf: { veryhigh: 2, high: 3, medium: 5, low: 8, verylow: 12 },
      range: [1, 31], tenBit: false
    },
    mpeg2: {
      label: 'MPEG-2',
      enc: { intel: ['mpeg2_qsv'], cpu: ['mpeg2video'] },
      crf: { veryhigh: 2, high: 3, medium: 5, low: 8, verylow: 12 },
      range: [1, 31], tenBit: false
    },
    vc1: {
      label: 'VC-1 (WMV9 Advanced Profile)',
      enc: { mf: ['mfenc:wvc1'] },
      crf: { veryhigh: 95, high: 85, medium: 75, low: 60, verylow: 45 },
      range: [1, 100], tenBit: false, qualityIsPercent: true
    },
    wmv: {
      label: 'WMV (Windows Media Video)',
      enc: { mf: ['mfenc:wmv3'], cpu: ['wmv2'] },
      crf: { veryhigh: 2, high: 3, medium: 5, low: 8, verylow: 12 },
      range: [1, 31], tenBit: false
    },
    copy: { label: 'copy', special: true },
    none: { label: 'none', special: true }
  };

  /* ---------------------------------------------------------------- audio */
  const AUDIO_CODECS = {
    aac:    { label: 'AAC-LC', enc: ['aac'], bitrates: [96, 128, 160, 192, 256, 320], def: 192, rates: [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000] },
    heaac:  { label: 'HE-AAC (v1)', ext: 'heaacenc:he', bitrates: [32, 40, 48, 56, 64, 80, 96], def: 64, rates: [32000, 44100, 48000], maxCh: 6 },
    heaac2: { label: 'HE-AAC v2', ext: 'heaacenc:he2', bitrates: [16, 20, 24, 32, 40, 48, 56], def: 32, rates: [32000, 44100, 48000], maxCh: 2, minCh: 2 },
    opus:   { label: 'Opus', enc: ['libopus', 'opus'], bitrates: [32, 48, 64, 96, 128, 160, 192, 256, 320, 510], def: 128, rates: [48000] },
    mp3:    { label: 'MP3', enc: ['libmp3lame'], bitrates: [64, 96, 128, 160, 192, 224, 256, 320], def: 192, rates: [22050, 24000, 32000, 44100, 48000], maxCh: 2 },
    flac:   { label: 'FLAC', enc: ['flac'], lossless: true, rates: [44100, 48000, 88200, 96000, 176400, 192000] },
    pcm:    { label: 'PCM (unkomprimiert)', enc: ['pcm_s16le'], lossless: true, rates: [44100, 48000, 88200, 96000, 192000] },
    vorbis: { label: 'Vorbis', enc: ['libvorbis', 'vorbis'], bitrates: [64, 96, 128, 160, 192, 224, 256, 320], def: 192, rates: [44100, 48000] },
    ac3:    { label: 'AC-3 (Dolby Digital)', enc: ['ac3'], bitrates: [96, 128, 192, 224, 256, 320, 384, 448, 640], def: 384, rates: [32000, 44100, 48000], maxCh: 6 },
    eac3:   { label: 'E-AC-3 (Dolby Digital Plus)', enc: ['eac3'], bitrates: [96, 128, 192, 224, 256, 320, 384, 448, 640, 1024], def: 256, rates: [32000, 44100, 48000], maxCh: 6 }, // F010: the bundled E-AC-3 encoder supports at most 5.1
    alac:   { label: 'ALAC (Apple Lossless)', enc: ['alac'], lossless: true, rates: [44100, 48000, 88200, 96000, 192000] },
    wma:    { label: 'WMA (Windows Media Audio 2)', enc: ['wmav2'], bitrates: [64, 96, 128, 160, 192, 256, 320], def: 192, rates: [22050, 32000, 44100, 48000], maxCh: 2 },
    copy:   { label: 'copy', special: true },
    none:   { label: 'none', special: true }
  };

  /* ----------------------------------------------------------- containers */
  const ALL_V = ['h264', 'hevc', 'av1', 'apv', 'vp9', 'vp8', 'mpeg4', 'mpeg2', 'vc1', 'wmv'];
  const ALL_A = ['aac', 'heaac', 'heaac2', 'opus', 'mp3', 'flac', 'pcm', 'vorbis', 'ac3', 'eac3', 'alac', 'wma'];
  const CONTAINERS = {
    mp4:  { label: 'MP4', ext: 'mp4', fmt: 'mp4', video: ['h264', 'hevc', 'av1', 'apv', 'vp9', 'mpeg4', 'mpeg2'], audio: ['aac', 'heaac', 'heaac2', 'mp3', 'opus', 'flac', 'alac', 'ac3', 'eac3'], faststart: true },
    mkv:  { label: 'MKV (Matroska)', ext: 'mkv', fmt: 'matroska', video: ALL_V.filter((c) => c !== 'apv'), audio: ALL_A },
    webm: { label: 'WebM', ext: 'webm', fmt: 'webm', video: ['vp9', 'vp8', 'av1'], audio: ['opus', 'vorbis'] },
    mov:  { label: 'MOV (QuickTime)', ext: 'mov', fmt: 'mov', video: ['h264', 'hevc', 'apv', 'mpeg4', 'mpeg2'], audio: ['aac', 'heaac', 'heaac2', 'alac', 'pcm', 'mp3', 'ac3', 'eac3'], faststart: true, pcmCodec: 'pcm_s16le' },
    '3gp': { label: '3GP', ext: '3gp', fmt: '3gp', video: ['h264', 'mpeg4'], audio: ['aac', 'heaac', 'heaac2'], faststart: true },
    avi:  { label: 'AVI', ext: 'avi', fmt: 'avi', video: ['h264', 'mpeg4', 'mpeg2', 'vp8', 'vc1', 'wmv'], audio: ['mp3', 'ac3', 'eac3', 'pcm', 'aac', 'wma'] },
    ts:   { label: 'MPEG-TS (.ts)', ext: 'ts', fmt: 'mpegts', video: ['h264', 'hevc', 'mpeg2', 'mpeg4', 'vc1'], audio: ['aac', 'heaac', 'heaac2', 'mp3', 'ac3', 'eac3', 'opus'] },
    m2ts: { label: 'M2TS (Blu-ray/AVCHD)', ext: 'm2ts', fmt: 'mpegts', m2ts: true, video: ['h264', 'hevc', 'mpeg2', 'vc1'], audio: ['ac3', 'eac3', 'pcm'], pcmCodec: 'pcm_bluray' },
    wmv:  { label: 'WMV (ASF)', ext: 'wmv', fmt: 'asf', video: ['wmv', 'vc1'], audio: ['wma', 'mp3'] },
    asf:  { label: 'ASF', ext: 'asf', fmt: 'asf', video: ['wmv', 'vc1'], audio: ['wma', 'mp3'] },
    // audio-only containers
    m4a:  { label: 'M4A (Audio)', ext: 'm4a', fmt: 'ipod', audioOnly: true, audio: ['aac', 'heaac', 'heaac2', 'alac'], faststart: true },
    mp3:  { label: 'MP3 (Audio)', ext: 'mp3', fmt: 'mp3', audioOnly: true, audio: ['mp3'] },
    aac:  { label: 'AAC / ADTS (Audio)', ext: 'aac', fmt: 'adts', audioOnly: true, audio: ['aac', 'heaac', 'heaac2'] },
    ogg:  { label: 'OGG (Audio)', ext: 'ogg', fmt: 'ogg', audioOnly: true, audio: ['vorbis', 'opus', 'flac'] },
    flac: { label: 'FLAC (Audio)', ext: 'flac', fmt: 'flac', audioOnly: true, audio: ['flac'] },
    wav:  { label: 'WAV (Audio)', ext: 'wav', fmt: 'wav', audioOnly: true, audio: ['pcm'] },
    wma:  { label: 'WMA (Audio)', ext: 'wma', fmt: 'asf', audioOnly: true, audio: ['wma'] }
  };
  const CONTAINER_ORDER = ['mp4', 'mkv', 'webm', 'mov', '3gp', 'avi', 'ts', 'm2ts', 'wmv', 'asf', 'm4a', 'mp3', 'aac', 'ogg', 'flac', 'wav', 'wma'];
  const VIDEO_ORDER = ['h264', 'hevc', 'av1', 'apv', 'vp9', 'vp8', 'mpeg4', 'mpeg2', 'vc1', 'wmv', 'copy', 'none'];
  const AUDIO_ORDER = ['aac', 'heaac', 'heaac2', 'opus', 'mp3', 'flac', 'pcm', 'vorbis', 'ac3', 'eac3', 'alac', 'wma', 'copy', 'none'];

  /* ---------------------------------------------------------- misc lists */
  const RESOLUTIONS = [
    { id: 'original' },
    { id: '4320p', h: 4320, w: 7680 },
    { id: '2160p', h: 2160, w: 3840 },
    { id: '1440p', h: 1440, w: 2560 },
    { id: '1080p', h: 1080, w: 1920 },
    { id: '720p', h: 720, w: 1280 },
    { id: '576p', h: 576, w: 1024 },
    { id: '480p', h: 480, w: 854 },
    { id: '360p', h: 360, w: 640 },
    { id: '240p', h: 240, w: 426 },
    { id: 'custom' }
  ];
  const ASPECTS = ['original', '16:9', '4:3', '21:9', '1:1', '9:16', '4:5', '3:2', '2.39:1', 'custom'];
  const FRAMERATES = ['original', '23.976', '24', '25', '29.97', '30', '48', '50', '59.94', '60', '100', '119.88', '120', 'custom'];
  const SAMPLE_RATES = ['auto', '8000', '11025', '16000', '22050', '24000', '32000', '44100', '48000', '88200', '96000', '176400', '192000'];
  const CHANNELS = ['auto', '1', '2', '6', '8'];

  const MEDIA_EXTENSIONS = [
    'mp4', 'm4v', 'mkv', 'webm', 'mov', 'qt', '3gp', '3g2', 'avi', 'ts', 'mts', 'm2ts', 'm2t', 'mpg', 'mpeg', 'mpe', 'vob',
    'm2v', 'mpv', 'wmv', 'asf', 'flv', 'f4v', 'ogv', 'ogm', 'divx', 'xvid', 'rm', 'rmvb', 'dv', 'mxf', 'y4m', 'apv', 'ivf',
    'obu', 'h264', '264', 'h265', '265', 'hevc', 'vc1', 'nut', 'gxf', 'amv',
    // audio
    'm4a', 'm4b', 'aac', 'adts', 'mp3', 'mp2', 'mpa', 'ogg', 'oga', 'opus', 'flac', 'wav', 'wave', 'w64', 'aif', 'aiff',
    'aifc', 'caf', 'wma', 'ac3', 'eac3', 'ec3', 'dts', 'mka', 'alac', 'ape', 'wv', 'tta', 'amr', 'au', 'snd', 'mid', 'spx', 'dsf'
  ];

  // decoders NVDEC (CUDA) can accelerate on NVIDIA GPUs (Ampere and newer)
  const NVDEC_CODECS = ['h264', 'hevc', 'av1', 'vp9', 'vp8', 'mpeg2video', 'mpeg1video', 'mpeg4', 'vc1', 'wmv3', 'mjpeg'];
  const NVDEC_PIXFMTS = ['yuv420p', 'yuvj420p', 'nv12', 'yuv420p10le', 'p010le', 'yuv420p12le', 'yuv444p', 'yuvj444p', 'yuv444p10le'];

  function compatibleVideo(container) {
    const c = CONTAINERS[container];
    if (!c || c.audioOnly) return ['none'];
    return VIDEO_ORDER.filter((v) => v === 'copy' || v === 'none' || c.video.includes(v));
  }
  function compatibleAudio(container) {
    const c = CONTAINERS[container];
    if (!c) return [];
    return AUDIO_ORDER.filter((a) => a === 'copy' || (a === 'none' && !c.audioOnly) || c.audio.includes(a));
  }
  function containersForVideo(vcodec) {
    return CONTAINER_ORDER.filter((k) => {
      const c = CONTAINERS[k];
      if (vcodec === 'none') return true;
      if (c.audioOnly) return false;
      return vcodec === 'copy' || c.video.includes(vcodec);
    });
  }

  /** Default output profile */
  function defaultProfile() {
    return {
      container: 'mp4',
      vcodec: 'h264',
      encoderPref: 'auto',     // auto or explicit encoder name
      hwMode: 'auto',          // auto | gpu | cpu
      speed: 'balanced',       // fastest | balanced | quality
      resolution: 'original',  // id from RESOLUTIONS
      width: '',
      height: '',
      keepOriginalRes: true,
      aspect: 'original',
      aspectCustom: '16:9',
      aspectMode: 'pad',       // pad | crop | stretch
      fps: 'original',
      fpsCustom: '',
      fpsMode: 'auto',         // auto | cfr | vfr
      bitrateMode: 'auto',     // auto | manual
      rateControl: 'vbr',      // cbr | vbr  (manual)
      quality: 'high',         // veryhigh | high | medium | low | verylow | custom (auto)
      qualityValue: '',        // custom CRF/CQ value
      videoBitrate: 8000,      // kbit/s
      maxBitrate: '',          // kbit/s (VBR peak)
      bitDepth: 'auto',        // auto | 8 | 10
      acodec: 'aac',
      audioBitrate: 'auto',
      sampleRate: 'auto',
      channels: 'auto',
      pcmDepth: '16',          // 16 | 24 | 32f
      allAudioTracks: false,
      copySubtitles: false,
      copyMetadata: true
    };
  }

  const BUILTIN_PRESETS = [
    { id: 'mp4_h264', name: 'MP4 · H.264 + AAC', p: { container: 'mp4', vcodec: 'h264', acodec: 'aac' } },
    { id: 'mp4_hevc', name: 'MP4 · H.265/HEVC + AAC', p: { container: 'mp4', vcodec: 'hevc', acodec: 'aac' } },
    { id: 'mkv_av1', name: 'MKV · AV1 + Opus', p: { container: 'mkv', vcodec: 'av1', acodec: 'opus' } },
    { id: 'webm_vp9', name: 'WebM · VP9 + Opus', p: { container: 'webm', vcodec: 'vp9', acodec: 'opus' } },
    { id: 'mov_apv', name: 'MOV · APV + PCM', p: { container: 'mov', vcodec: 'apv', acodec: 'pcm', pcmDepth: '24', quality: 'veryhigh' } },
    { id: 'remux_mkv', name: 'MKV · Remux (Kopie)', p: { container: 'mkv', vcodec: 'copy', acodec: 'copy', allAudioTracks: true, copySubtitles: true } },
    { id: 'mp4_mobile', name: 'MP4 · 720p HE-AAC', p: { container: 'mp4', vcodec: 'h264', acodec: 'heaac', resolution: '720p', keepOriginalRes: false, quality: 'medium' } },
    { id: 'wmv_vc1', name: 'WMV · VC-1 + WMA', p: { container: 'wmv', vcodec: 'vc1', acodec: 'wma' } },
    { id: 'dvd_mpeg2', name: 'MPEG-TS · MPEG-2 + AC-3', p: { container: 'ts', vcodec: 'mpeg2', acodec: 'ac3' } },
    { id: 'mp3_320', name: 'MP3 · 320 kbit/s', p: { container: 'mp3', vcodec: 'none', acodec: 'mp3', audioBitrate: '320' } },
    { id: 'm4a_aac', name: 'M4A · AAC 256 kbit/s', p: { container: 'm4a', vcodec: 'none', acodec: 'aac', audioBitrate: '256' } },
    { id: 'm4a_heaac', name: 'M4A · HE-AAC 64 kbit/s', p: { container: 'm4a', vcodec: 'none', acodec: 'heaac', audioBitrate: '64' } },
    { id: 'flac', name: 'FLAC · verlustfrei', p: { container: 'flac', vcodec: 'none', acodec: 'flac' } },
    { id: 'wav', name: 'WAV · PCM 16 Bit', p: { container: 'wav', vcodec: 'none', acodec: 'pcm', pcmDepth: '16' } },
    { id: 'ogg_opus', name: 'OGG · Opus 160 kbit/s', p: { container: 'ogg', vcodec: 'none', acodec: 'opus', audioBitrate: '160' } }
  ];

  /** Make a profile consistent (codecs allowed for container etc.). Returns a new object. */
  function normalizeProfile(p) {
    const out = Object.assign(defaultProfile(), p || {});
    const c = CONTAINERS[out.container] || CONTAINERS.mp4;
    if (!CONTAINERS[out.container]) out.container = 'mp4';
    if (c.audioOnly) out.vcodec = 'none';
    else if (!compatibleVideo(out.container).includes(out.vcodec)) out.vcodec = compatibleVideo(out.container)[0];
    const al = compatibleAudio(out.container);
    if (!al.includes(out.acodec)) out.acodec = al[0];
    if (out.vcodec === 'none' && out.acodec === 'none') out.acodec = al.find((a) => a !== 'none' && a !== 'copy') || al[0];
    // bit depths that the chosen format cannot store: ALAC and Blu-ray PCM (M2TS) have no 32-bit float
    if (out.pcmDepth === '32f' && (out.acodec === 'alac' || (out.acodec === 'pcm' && out.container === 'm2ts'))) out.pcmDepth = '24';
    if (!['16', '24', '32f'].includes(String(out.pcmDepth))) out.pcmDepth = '16';
    // APV only exists as 10 bit 4:2:2
    if (out.vcodec === 'apv') out.bitDepth = 'auto';
    // F010: an explicit channel choice the audio codec cannot encode (e.g. E-AC-3 + 7.1 from an older profile) → its maximum
    const adef = AUDIO_CODECS[out.acodec];
    if (adef && adef.maxCh && out.channels !== 'auto' && Number(out.channels) > adef.maxCh) out.channels = String(CHANNELS.filter((c) => c !== 'auto' && Number(c) <= adef.maxCh).pop());
    return out;
  }

  return {
    VIDEO_CODECS, AUDIO_CODECS, CONTAINERS, CONTAINER_ORDER, VIDEO_ORDER, AUDIO_ORDER,
    RESOLUTIONS, ASPECTS, FRAMERATES, SAMPLE_RATES, CHANNELS, MEDIA_EXTENSIONS,
    NVDEC_CODECS, NVDEC_PIXFMTS, BUILTIN_PRESETS,
    compatibleVideo, compatibleAudio, containersForVideo, defaultProfile, normalizeProfile
  };
});
