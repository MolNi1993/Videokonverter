'use strict';
/* GUI check (F006): hint below the custom quality value 0 – bit-exact lossless or only best quality; libaom 10-bit warning. */
const { _electron: electron } = require('playwright');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..')] });
  const win = await app.firstWindow();
  await sleep(2500);
  const hint = async (patch) => {
    await win.evaluate((p) => { window.VKApp.saveSettings({ profile: Object.assign({}, window.VKApp.settings.profile, { hwMode: 'cpu', bitrateMode: 'auto', quality: 'custom', qualityValue: '0', encoderPref: 'auto' }, p) }); window.VKApp.profilePanel.render(); }, patch);
    await sleep(200);
    return win.evaluate(() => [...document.querySelectorAll('#convertProfile .hint')].map((h) => h.textContent).find((x) => /Wert 0|libaom/.test(x)) || null);
  };
  let bad = 0;
  const check = async (name, patch, re) => { const h = await hint(patch); const ok = re ? re.test(h || '') : h === null; if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(40)} ${h}`); };
  await check('H.264 x264, 0', { container: 'mp4', vcodec: 'h264' }, /verlustfrei: Die Bilder werden bitgenau/);
  await check('AV1 SVT-AV1 10 bit, 0', { container: 'mkv', vcodec: 'av1', bitDepth: '10' }, /verlustfrei: Die Bilder werden bitgenau/);
  await check('AV1 libaom 10 bit, 0', { container: 'mkv', vcodec: 'av1', bitDepth: '10', encoderPref: 'libaom-av1' }, /libaom speichert .* SVT-AV1/);
  await check('AV1 libaom "same as source", 0', { container: 'mkv', vcodec: 'av1', bitDepth: 'auto', encoderPref: 'libaom-av1' }, /libaom speichert/);
  await check('AV1 libaom 8 bit, 0', { container: 'mkv', vcodec: 'av1', bitDepth: '8', encoderPref: 'libaom-av1' }, /verlustfrei: Die Bilder werden bitgenau/);
  await check('VP9 10 bit, 0', { container: 'webm', vcodec: 'vp9', bitDepth: '10' }, /verlustfrei: Die Bilder werden bitgenau/);
  await check('HEVC x265, 0', { container: 'mp4', vcodec: 'hevc' }, /höchste Qualitätsstufe .* nicht verlustfrei/);
  await check('H.264 x264, value 1 (no hint)', { container: 'mp4', vcodec: 'h264', qualityValue: '1' }, null);
  await win.evaluate(() => { window.VKApp.saveSettings({ profile: Object.assign({}, window.VKApp.settings.profile, { container: 'mkv', vcodec: 'av1', bitDepth: '10', encoderPref: 'libaom-av1', qualityValue: '0' }) }); window.VKApp.profilePanel.render(); });
  await sleep(300);
  const el = await win.$('#convertProfile .hint[style*="warn"]');
  if (el) await el.scrollIntoViewIfNeeded();
  await win.screenshot({ path: path.join(require('os').tmpdir(), 'ui_quality0.png') });
  console.log(bad ? `${bad} failed` : 'all hints correct');
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
