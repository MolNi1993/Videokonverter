'use strict';
/* GUI check (V7): channel choices and hints (F010) and the CBR "ceiling" hint for encoders without filler data (F008). */
const { _electron: electron } = require('playwright');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..')] });
  const win = await app.firstWindow();
  await sleep(2500);
  let bad = 0;
  const set = async (patch) => {
    await win.evaluate((p) => { window.VKApp.saveSettings({ profile: Object.assign({}, window.VKApp.settings.profile, { hwMode: 'cpu', encoderPref: 'auto' }, p) }); window.VKApp.profilePanel.render(); }, patch);
    await sleep(200);
    return win.evaluate(() => {
      const fields = [...document.querySelectorAll('#convertProfile label.field')];
      const ch = fields.find((l) => l.querySelector('span') && l.querySelector('span').textContent === 'Kanäle');
      const hints = [...document.querySelectorAll('#convertProfile .hint')].map((h) => h.textContent);
      return { channels: ch ? [...ch.querySelectorAll('option')].map((o) => o.textContent) : null, chHint: hints.find((h) => /unterstützt höchstens/.test(h)) || null, cbrHint: hints.find((h) => /Fülldaten/.test(h)) || null };
    });
  };
  const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(46)} ${detail}`); };
  let r = await set({ container: 'mkv', vcodec: 'none', acodec: 'eac3', channels: 'auto' });
  check('E-AC-3: no 7.1 offered, Auto shows its limit', JSON.stringify(r.channels) === JSON.stringify(['Automatisch (max. 5.1)', 'Mono', 'Stereo', '5.1 Surround']) && /E-AC-3 unterstützt höchstens 5.1/.test(r.chHint || ''), `${JSON.stringify(r.channels)} | ${r.chHint}`);
  r = await set({ container: 'mkv', vcodec: 'none', acodec: 'aac', channels: 'auto' });
  check('AAC: 7.1 offered, no limit hint', r.channels.includes('7.1 Surround') && !r.chHint && r.channels[0] === 'Automatisch', JSON.stringify(r.channels));
  r = await set({ container: 'mp3', vcodec: 'none', acodec: 'mp3', channels: 'auto' });
  check('MP3: Auto (at most stereo) + hint', r.channels[0] === 'Automatisch (max. Stereo)' && /MP3 unterstützt höchstens Stereo/.test(r.chHint || ''), `${JSON.stringify(r.channels)} | ${r.chHint}`);
  r = await set({ container: 'm4a', vcodec: 'none', acodec: 'heaac2', channels: 'auto' });
  check('HE-AAC v2 (stereo only): no misleading hint', !r.chHint, `${JSON.stringify(r.channels)} | ${r.chHint}`);
  r = await set({ container: 'mkv', vcodec: 'av1', acodec: 'opus', bitrateMode: 'manual', rateControl: 'cbr' });
  check('SVT-AV1 CBR: ceiling hint', !!r.cbrHint, String(r.cbrHint));
  r = await set({ container: 'mp4', vcodec: 'h264', acodec: 'aac', bitrateMode: 'manual', rateControl: 'cbr' });
  check('x264 CBR: no hint (filler data)', !r.cbrHint, String(r.cbrHint));
  r = await set({ container: 'webm', vcodec: 'vp9', acodec: 'opus', bitrateMode: 'manual', rateControl: 'vbr' });
  check('VP9 VBR: no CBR hint', !r.cbrHint, String(r.cbrHint));
  await set({ container: 'mkv', vcodec: 'none', acodec: 'eac3', channels: 'auto', bitrateMode: 'auto' });
  const el = await win.$('#convertProfile .hint');
  if (el) await el.scrollIntoViewIfNeeded();
  await win.screenshot({ path: path.join(require('os').tmpdir(), 'ui_hints_v7.png') });
  console.log(bad ? `${bad} failed` : 'all hints correct');
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
