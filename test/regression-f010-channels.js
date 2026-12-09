'use strict';
/*
 * F010 – channel layouts: every audio encoder with every common source layout (mono … 7.1) in "Auto",
 * and every channel choice the profile panel offers. A job must either succeed with a layout the encoder supports,
 * and "Auto" must say what it does (job info + plan note) when it reduces channels.
 *   VK_BIN_DIR=<ffmpeg dir> node test/regression-f010-channels.js [<7.1 source, e.g. SURROUND_Referenz_60s.mkv>]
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

const REAL71 = process.argv[2];
const WORK = path.join(os.tmpdir(), 'vk-f010');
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
function report(name, ok, detail) { results.push(ok); if (!ok || process.env.VERBOSE) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(46)} ${detail}`); }
const astream = (f) => JSON.parse(execFileSync(bins.ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,channels,channel_layout,sample_rate', '-of', 'json', f], { encoding: 'utf8' })).streams[0] || {};

// speaker sets; side and back surrounds count as the same position (AC-3 / WMA do not distinguish them)
const SETS = {
  mono: 'FC', stereo: 'FL FR', '2.1': 'FL FR LFE', '3.0': 'FL FR FC', '3.0(back)': 'FL FR BC', '4.0': 'FL FR FC BC', quad: 'FL FR BL BR', 'quad(side)': 'FL FR SL SR',
  '3.1': 'FL FR FC LFE', '5.0': 'FL FR FC BL BR', '5.0(side)': 'FL FR FC SL SR', '4.1': 'FL FR FC LFE BC', '5.1': 'FL FR FC LFE BL BR', '5.1(side)': 'FL FR FC LFE SL SR',
  '6.1': 'FL FR FC LFE BC SL SR', '6.1(back)': 'FL FR FC LFE BL BR BC', '7.1': 'FL FR FC LFE BL BR SL SR', '7.1(wide)': 'FL FR FC LFE BL BR FLC FRC'
};
const canon = (l) => (SETS[l] || l || '').replace(/\bS([LR])\b/g, 'B$1').split(' ').sort().join(' ');
const sameLayout = (a, b) => canon(a) === canon(b);
const LAYOUTS = ['mono', 'stereo', '2.1', '3.0', 'quad', '5.0', '5.1', '6.1', '7.1'];
const COUNT = { mono: 1, stereo: 2, '2.1': 3, '3.0': 3, quad: 4, '5.0': 5, '5.1': 6, '6.1': 7, '7.1': 8 };
const CODECS = [['aac', 'm4a'], ['heaac', 'm4a'], ['heaac2', 'm4a'], ['opus', 'ogg'], ['mp3', 'mp3'], ['flac', 'flac'], ['pcm', 'wav'],
  ['vorbis', 'ogg'], ['ac3', 'mkv'], ['eac3', 'mkv'], ['alac', 'm4a'], ['wma', 'asf']];

(async () => {
  const caps = await capsMod.detect(bins);
  queue.init({ dataDir: WORK, bins, caps: () => caps, settings: () => ({ parallelJobs: 2, priority: 'normal', noThrottle: false, gpuFallback: true }), tmpRoot: () => path.join(WORK, 'tmp') });
  const SRC = {};
  // WAV keeps the channel layout (channel mask), Matroska PCM does not (layout unknown → FFmpeg assumes a default)
  for (const [ext, tag] of [['wav', ''], ['mka', ' (layout unknown)']]) {
    for (const l of LAYOUTS) {
      const f = path.join(WORK, `src_${l.replace('.', '_')}.${ext}`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=440:d=2:sample_rate=48000`, '-af', `aformat=channel_layouts=${l}`, '-c:a', 'pcm_s24le', f]);
      SRC[l + tag] = { path: f, probe: await probe('ffprobe', f), layout: l, count: COUNT[l], known: !tag };
    }
  }
  if (REAL71) SRC['7.1 (SURROUND reference)'] = Object.assign({ path: REAL71, probe: await probe('ffprobe', REAL71) }, { start: 0, end: 3, layout: '7.1', count: 8, known: false });
  for (const [ac, cont] of CODECS) {
    const def = F.AUDIO_CODECS[ac];
    // channel choices exactly as the profile panel offers them
    const offered = F.CHANNELS.filter((c) => c === 'auto' || !def.maxCh || Number(c) <= def.maxCh).filter((c) => c === 'auto' || !def.minCh || Number(c) >= def.minCh);
    let pass = 0, total = 0;
    for (const [lname, input] of Object.entries(SRC)) {
      for (const chSel of offered) {
        if (chSel !== 'auto' && !/^7\.1($| \(SURROUND)/.test(lname)) continue; // explicit choices: from the 7.1 sources
        const profile = F.normalizeProfile({ container: cont, vcodec: 'none', acodec: ac, channels: chSel, sampleRate: '48000' });
        const name = `${ac} ${lname} → ${chSel}`;
        const out = path.join(WORK, `${name.replace(/[^\w]+/g, '_')}.${F.CONTAINERS[cont].ext}`);
        const j = await run({ kind: 'convert', name, input, profile, output: out });
        total++;
        if (j.status !== 'done') { report(name, false, `${j.status}: ${String(j.error).slice(0, 140)}`); continue; }
        const a = astream(j.output);
        const srcCh = input.count;
        const want = chSel === 'auto' ? null : Number(chSel);
        const note = (String(j.info.audio || '').match(/· (.+) → (.+)$/) || []);
        // FFmpeg's AAC decoder reports mono HE-AAC as stereo (implicit parametric-stereo signalling)
        const heMono = ac === 'heaac' && a.channels === 2 && (want === 1 || (!want && srcCh === 1 && !note[2]));
        let ok = !!a.codec_name;
        const lay = a.channel_layout && a.channel_layout !== 'unknown' ? a.channel_layout : null; // ASF/WMA stores none
        if (heMono) ok = ok && true;
        else if (want) ok = ok && a.channels === want;
        else if (note[2]) ok = ok && (lay ? sameLayout(lay, note[2]) : a.channels === (SETS[note[2]] || '').split(' ').length); // exactly the announced layout
        else ok = ok && a.channels === srcCh && (!input.known || !lay || sameLayout(lay, input.layout) || ac === 'pcm');
        // a channel count below the source must always be announced in the job details
        if (ok && !want && a.channels < srcCh && !heMono) ok = !!note[2];
        if (ok) pass++;
        report(name, ok, `${a.codec_name} ${a.channels} ch ${a.channel_layout || ''} | info: ${j.info.audio}`);
      }
    }
    console.log(`${ac.padEnd(7)} ${pass}/${total} (channel choices offered: ${offered.join(', ')})`);
  }
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
