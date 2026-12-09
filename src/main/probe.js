'use strict';
/* Media probing with FFprobe and recursive folder scanning. */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const F = require('../shared/formats');

function run(bin, args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    execFile(bin, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({ err, stdout: stdout ? stdout.toString() : '', stderr: stderr ? stderr.toString() : '', code: err ? (err.code ?? 1) : 0 });
    });
  });
}

function rotationOf(s) {
  // legacy "rotate" tag is clockwise; side-data "rotation" (FFprobe) is counter-clockwise – normalise to the latter
  if (s.tags && s.tags.rotate) return -Number(s.tags.rotate) || 0;
  const sd = (s.side_data_list || []).find((d) => d.rotation !== undefined);
  return sd ? Number(sd.rotation) || 0 : 0;
}

function normalize(file, json) {
  const fmt = json.format || {};
  const streams = json.streams || [];
  const vids = streams.filter((s) => s.codec_type === 'video');
  const realV = vids.find((s) => !(s.disposition && s.disposition.attached_pic));
  const cover = vids.find((s) => s.disposition && s.disposition.attached_pic);
  const auds = streams.filter((s) => s.codec_type === 'audio');
  const subs = streams.filter((s) => s.codec_type === 'subtitle');
  let duration = Number(fmt.duration) || 0;
  if (!duration) {
    for (const s of streams) duration = Math.max(duration, Number(s.duration) || 0);
  }
  let stat = null;
  try { stat = fs.statSync(file); } catch (_) { /* ignore */ }
  const info = {
    path: file,
    name: path.basename(file),
    size: stat ? stat.size : Number(fmt.size) || 0,
    mtime: stat ? stat.mtimeMs : 0,
    duration,
    startTime: Number(fmt.start_time) || 0,
    format: fmt.format_name || '',
    formatLong: fmt.format_long_name || '',
    bitrate: Number(fmt.bit_rate) || 0,
    video: null,
    audio: auds.map((a) => ({
      index: a.index,
      codec_name: a.codec_name,
      profile: a.profile,
      sample_rate: Number(a.sample_rate) || 0,
      channels: Number(a.channels) || 0,
      channel_layout: a.channel_layout || '',
      bit_rate: Number(a.bit_rate) || 0,
      language: a.tags ? a.tags.language || '' : ''
    })),
    subtitles: subs.length,
    cover: !!cover
  };
  if (realV) {
    const r = Number(eval_rate(realV.r_frame_rate));
    const avg = Number(eval_rate(realV.avg_frame_rate));
    info.video = {
      index: realV.index,
      codec_name: realV.codec_name,
      profile: realV.profile,
      width: realV.width,
      height: realV.height,
      sar: realV.sample_aspect_ratio && realV.sample_aspect_ratio !== '0:1' ? realV.sample_aspect_ratio : '1:1',
      dar: realV.display_aspect_ratio || '',
      pix_fmt: realV.pix_fmt,
      r_frame_rate: realV.r_frame_rate,
      avg_frame_rate: realV.avg_frame_rate,
      time_base: realV.time_base || '',   // F004: needed to keep VFR timestamps exactly
      fps: avg || r || 0,
      vfr: !!(r && avg && Math.abs(r - avg) > 0.05 * r),
      bit_rate: Number(realV.bit_rate) || 0,
      rotation: rotationOf(realV),
      field_order: realV.field_order || '',
      color_transfer: realV.color_transfer || '',
      bits: /10le|10be|p010/.test(realV.pix_fmt || '') ? 10 : /12le|12be/.test(realV.pix_fmt || '') ? 12 : 8
    };
  }
  return info;
}

function eval_rate(r) {
  if (!r || r === '0/0') return 0;
  const [a, b] = String(r).split('/').map(Number);
  return b ? a / b : Number(a) || 0;
}

async function probe(ffprobe, file) {
  const res = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 120000);
  if (res.code !== 0 && !res.stdout) {
    const e = new Error((res.stderr || 'ffprobe failed').trim().split('\n').slice(-3).join(' '));
    e.code = 'PROBE_FAILED';
    throw e;
  }
  let json;
  try { json = JSON.parse(res.stdout); } catch (e) { throw new Error('ffprobe: invalid output'); }
  const info = normalize(file, json);
  if (!info.video && !info.audio.length) {
    const e = new Error('NO_MEDIA_STREAMS');
    e.code = 'NO_MEDIA_STREAMS';
    throw e;
  }
  return info;
}

/** Recursively collect media files below a folder. */
function scanFolder(dir, recursive, out = [], depth = 0) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (recursive && depth < 64 && !e.name.startsWith('$') && e.name !== 'System Volume Information') scanFolder(full, recursive, out, depth + 1);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).slice(1).toLowerCase();
      if (F.MEDIA_EXTENSIONS.includes(ext) && !/\.vkpart\./i.test(e.name)) out.push(full);
    }
  }
  return out;
}

module.exports = { probe, scanFolder, run };
