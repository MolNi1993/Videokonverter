'use strict';
/*
 * GUI checks for V7 in the real window (Electron + Playwright):
 *   F009 – "clear project" can be undone: M4 reference, cut 10–20 s (2 segments, 50 s), clear, Ctrl+Z → 2 / 50 s.
 *   F007 – "start new jobs immediately" OFF: an editor export is held (not running), footer says it waits; "Start"
 *          starts it. ON: the job starts at once (regression).
 *   node test/ui-v7.js <path to M4_Referenz_60s.mp4>     (under xvfb-run)
 */
const { _electron: electron } = require('playwright');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SRC = process.argv[2];
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(62)} ${detail}`); };

(async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..')], env: Object.assign({}, process.env) });
  const win = await app.firstWindow();
  await sleep(2500);
  const st = () => win.evaluate(() => window.VKEditor.state());
  const until = async (fn, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(250); } return false; };
  const key = async (k) => { await win.evaluate(() => document.activeElement && document.activeElement.blur()); await win.keyboard.press(k); await sleep(250); };

  // ---------------- F009
  await win.click('button[data-page="editor"]');
  await win.evaluate((p) => window.VKEditor.addPathList([p]), SRC);
  await until(async () => { const s = await st(); return s.segments === 1 && s.total > 59; });
  await win.click('#tpFwd10'); await sleep(300); await key('i');
  await win.click('#tpFwd10'); await sleep(300); await key('o');
  await key('x');
  let s = await st();
  check('F009 cut 10–20 s: 2 segments, 50 s', s.segments === 2 && Math.abs(s.total - 50) < 0.05, JSON.stringify(s));
  await win.click('#edClear'); await sleep(300);
  s = await st();
  check('F009 clear project: empty', s.segments === 0 && s.total === 0, JSON.stringify(s));
  await key('Control+z');
  s = await st();
  check('F009 Ctrl+Z restores the cleared project', s.segments === 2 && Math.abs(s.total - 50) < 0.05, JSON.stringify(s));
  await key('Control+y');
  s = await st();
  check('F009 Ctrl+Y clears again', s.segments === 0, JSON.stringify(s));
  await win.click('#edUndo'); await sleep(300);
  s = await st();
  check('F009 Undo button restores again', s.segments === 2 && Math.abs(s.total - 50) < 0.05, JSON.stringify(s));
  await key('Control+z'); // undo the cut itself
  s = await st();
  check('F009 one more undo → before the cut (1 segment, 60 s)', s.segments === 1 && s.total > 59.9, JSON.stringify(s));
  await key('Control+y');

  // ---------------- F007
  const jobs = () => win.evaluate(() => window.vk.queueList());
  const footer = () => win.evaluate(() => ({ text: document.querySelector('#statusText').textContent, button: document.querySelector('#statusPause').textContent }));
  await win.evaluate(() => window.VKApp.saveSettings({ autoStart: false, parallelJobs: 2 }));
  await sleep(300);
  await win.click('#edExport');
  await until(async () => (await jobs()).length >= 1, 15000);
  await sleep(2500);
  let list = await jobs();
  let j = list[list.length - 1];
  check('F007 autoStart OFF: new editor export is held (not running)', j && j.status === 'paused' && j.held === true, j ? `status=${j.status} held=${j.held}` : 'no job');
  let f = await footer();
  check('F007 footer shows "waits for start" and a Start button', /wartet auf Start/.test(f.text) && /Starten/.test(f.button), JSON.stringify(f));
  const settingsFile = await win.evaluate(() => window.VKApp.settings.autoStart);
  check('F007 setting still off after queueing', settingsFile === false, `autoStart=${settingsFile}`);
  await win.click('#statusPause');
  await until(async () => { const l = await jobs(); return l[l.length - 1].status === 'running'; }, 15000);
  list = await jobs(); j = list[list.length - 1];
  check('F007 "Start" starts the held job', j.status === 'running', `status=${j.status}`);
  await win.evaluate((id) => window.vk.queueAction('cancel', id), j.id);
  await until(async () => { const l = await jobs(); return !['running', 'waiting', 'paused'].includes(l[l.length - 1].status); }, 20000);

  await win.evaluate(() => window.VKApp.saveSettings({ autoStart: true }));
  await sleep(300);
  await win.click('button[data-page="editor"]');
  await win.click('#edExport');
  await until(async () => { const l = await jobs(); return l.length >= 2 && l[l.length - 1].status === 'running'; }, 15000);
  list = await jobs(); j = list[list.length - 1];
  check('F007 autoStart ON: new job starts immediately', j.status === 'running' && !j.held, `status=${j.status}`);
  await win.evaluate((id) => window.vk.queueAction('cancel', id), j.id);
  await sleep(1500);
  await win.click('button[data-page="queue"]'); await sleep(400);
  await win.screenshot({ path: path.join(require('os').tmpdir(), 'ui_v7_queue.png') });

  console.log(bad ? `${bad} failed` : 'all GUI checks passed');
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
