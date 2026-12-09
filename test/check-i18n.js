'use strict';
/* Verifies that every language has every key, identical {placeholders}, and that all keys used in the code exist. */
const fs = require('fs');
const path = require('path');
const I18N = require('../src/shared/i18n');

const dicts = I18N.dicts();
const de = dicts.de;
let problems = 0;
const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');

// keys used in code
const used = new Set();
const walk = (d) => {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) { if (f !== 'i18n') walk(p); continue; }
    if (!/\.(js|html)$/.test(f)) continue;
    const s = fs.readFileSync(p, 'utf8');
    for (const m of s.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
    for (const m of s.matchAll(/data-(?:i18n|tip|i18n-ph)="([^"]+)"/g)) used.add(m[1]);
    for (const m of s.matchAll(/actionBtn\('[^']+', '([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  }
};
walk(path.join(__dirname, '..', 'src'));
const dynamic = ['prof.modeHint.auto', 'prof.modeHint.gpu', 'prof.modeHint.cpu', 'q.veryhigh', 'q.high', 'q.medium', 'q.low', 'q.verylow',
  'ch.1', 'ch.2', 'ch.6', 'ch.8', 'status.waiting', 'status.running', 'status.paused', 'status.done', 'status.error', 'status.canceled',
  'status.skipped', 'after.nothing', 'after.open', 'after.sleep', 'after.shutdown', 'prio.below', 'prio.normal', 'prio.above',
  'set.theme.system', 'set.theme.dark', 'set.theme.light', 'err.noStreams', 'err.probe', 'err.skipped', 'err.canceled', 'err.output',
  'err.timelineCopy', 'editor.losslessHint', 'editor.encodeHint', 'queue.resumeAll'];
for (const k of dynamic) used.add(k);
for (const k of used) if (!(k in de)) { console.log(`missing in de: ${k}`); problems++; }
for (const k of Object.keys(de)) if (!used.has(k)) console.log(`(unused key: ${k})`);

for (const l of I18N.LANGS) {
  const d = dicts[l.code] || {};
  const miss = Object.keys(de).filter((k) => !(k in d));
  const extra = Object.keys(d).filter((k) => !(k in de));
  const badPh = Object.keys(de).filter((k) => k in d && ph(d[k]) !== ph(de[k]));
  const same = l.code === 'de' ? [] : Object.keys(de).filter((k) => d[k] === de[k] && /[a-zäöüß]{4,}/i.test(de[k]) && !/^(Video|Audio|Info|Mono|Stereo|Container|Encoder|Version|Original|Export|Bitrate|CRF|GPU|CPU|Windows|HE-AAC)/.test(de[k]));
  console.log(`${l.code}: ${Object.keys(d).length} keys, missing ${miss.length}, extra ${extra.length}, placeholder mismatch ${badPh.length}${same.length ? `, identical to German: ${same.length}` : ''}`);
  if (miss.length) console.log('   missing:', miss.join(' '));
  if (extra.length) console.log('   extra:', extra.join(' '));
  if (badPh.length) console.log('   placeholders:', badPh.join(' '));
  if (same.length && same.length < 15) console.log('   same:', same.join(' '));
  problems += miss.length + badPh.length;
}
console.log(problems ? `\n${problems} problem(s)` : '\nall translations complete');
process.exit(problems ? 1 : 0);
