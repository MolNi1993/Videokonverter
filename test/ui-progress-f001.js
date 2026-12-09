'use strict';
/* F001 in the real GUI: while one job runs, job card %, footer %, window title and taskbar value must agree. */
const { _electron: electron } = require('playwright');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..')] });
  const win = await app.firstWindow();
  await sleep(2500);
  await win.evaluate((f) => window.VKConvert.addPaths([f], false), process.argv[2]);
  await sleep(2500);
  await win.evaluate((out) => { window.VKApp.saveSettings({ outputDir: out, profile: Object.assign({}, window.VKApp.settings.profile, { container: 'mp4', vcodec: 'hevc', hwMode: 'cpu', speed: 'quality', quality: 'veryhigh', acodec: 'aac' }) }); }, process.argv[3]);
  await win.click('#btnConvert');
  let samples = 0, bad = 0;
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    const s = await win.evaluate(() => {
      const card = document.querySelector('.job.running .meta span.num');
      return { card: card ? card.textContent : null, footer: document.querySelector('#statusPct').textContent, title: document.title };
    });
    const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
    if (!s.card) { if (samples) break; continue; }
    samples++;
    const c = parseInt(s.card, 10), f = parseInt(s.footer, 10), tt = parseInt(title, 10);
    const ok = Math.abs(c - f) <= 5 && Math.abs(c - tt) <= 5;
    if (!ok) bad++;
    console.log(`card ${s.card.padEnd(5)} footer ${String(s.footer).padEnd(5)} title "${title}" ${ok ? '' : '  <-- MISMATCH'}`);
  }
  console.log(`\n${samples} samples, ${bad} mismatches → ${samples >= 3 && !bad ? 'PASS' : 'FAIL'}`);
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
})().catch((e) => { console.error(e); process.exit(1); });
