'use strict';
/*
 * Page "Remote access" in the real window (Electron + Playwright): switch on, pair by QR link, device list, settings changed
 * by the phone, closing to the tray.   xvfb-run node test/ui-remote.js [folder for screenshots]
 */
const { _electron: electron } = require('playwright');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'vk-ui-'));
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(detail)}`}`); };

/** Public edition: language selection on the very first start, never again afterwards. */
async function firstStart() {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'vk-new-'));
  const run = () => electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..')], env: Object.assign({}, process.env, { XDG_CONFIG_HOME: cfg }) });
  let app = await run();
  let win = await app.firstWindow();
  await win.waitForSelector('#firstStart');
  await sleep(600);
  await win.screenshot({ path: path.join(OUT, 'first-start.png') });
  check('language selection with 11 languages', await win.evaluate(() => document.querySelectorAll('#firstStart button').length) === 11);
  const log = () => { const d = path.join(cfg, 'Videokonverter', 'logs'); return fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join(''); };
  for (let i = 0; i < 120 && !/Hardware-Fähigkeiten/.test(log()); i++) await sleep(500);
  await sleep(4000); // the detection finishes while the question is still open
  await win.click('#firstStart [data-lang="fr"]');
  await sleep(1500);
  check('hardware detection that finished meanwhile is known', await win.evaluate(() => !!(window.VKApp.caps && window.VKApp.caps.hwTested)));
  check('French after the choice', await win.evaluate(() => document.querySelector('[data-page="remote"]').innerText.trim()) === 'Accès à distance' && !(await win.$('#firstStart')));
  await win.click('button[data-page="about"]');
  await sleep(300);
  await win.screenshot({ path: path.join(OUT, 'about-fr.png') });
  check('no placeholder left', !/\{(app|remote)\}/.test(await win.evaluate(() => document.body.innerText)));
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  app = await run();
  win = await app.firstWindow();
  await sleep(2000);
  check('not asked again', !(await win.$('#firstStart')) && await win.evaluate(() => window.VKApp.settings.language) === 'fr');
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
}

(async () => {
  await firstStart();
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'vk-cfg-'));
  const old = path.join(cfg, 'Videokonverter (5 V7)');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ language: 'de', theme: 'dark', parallelJobs: 3, userPresets: [{ name: 'Alt', p: { container: 'mkv' } }] }));
  const run = (args = []) => electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..'), ...args], env: Object.assign({}, process.env, { XDG_CONFIG_HOME: cfg }) });
  let app = await run();
  let win = await app.firstWindow();
  await sleep(2500);
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  const s0 = await win.evaluate(() => window.VKApp.settings);
  check('settings of V7 are taken over, remote access is off', s0.parallelJobs === 3 && s0.userPresets[0].name === 'Alt' && s0.remoteEnabled === false, s0);
  await win.click('button[data-page="remote"]');
  await sleep(600);
  const text = () => win.evaluate(() => document.querySelector('#remoteGrid').innerText);
  check('page shows "off"', /Ausgeschaltet/.test(await text()) && /zuerst den Fernzugriff einschalten/.test(await text()), await text());
  await win.click('.remote-switch input');
  await sleep(1200);
  check('active', /Aktiv auf Port 47868/.test(await text()), await text());
  await win.click('text=QR-Code anzeigen');
  await sleep(500);
  await win.screenshot({ path: path.join(OUT, 'remote-de-dark.png') });
  await app.evaluate(({ clipboard }) => clipboard.clear());
  await win.click('text=Code kopieren');
  await sleep(300);
  const link = await app.evaluate(({ clipboard }) => clipboard.readText());
  check('link in the clipboard', link.startsWith('videokonverter://pair?d='), link);
  const q = JSON.parse(Buffer.from(link.split('d=')[1], 'base64url').toString());
  const call = (method, p, body, token) => new Promise((resolve, reject) => {
    const d = body ? JSON.stringify(body) : '';
    const r = https.request({ host: '127.0.0.1', port: q.p, path: `/api/v1${p}`, method, rejectUnauthorized: false, headers: Object.assign({ 'Content-Length': Buffer.byteLength(d) }, token ? { Authorization: `Bearer ${token}` } : {}) }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve(JSON.parse(b)));
    });
    r.on('error', reject); r.end(d);
  });
  const { token } = await call('POST', '/pair', { code: q.c, device: 'Pixel-Test' });
  await sleep(500);
  check('device is listed, QR code is gone', /Pixel-Test/.test(await text()) && !(await win.$('.remote-qr')), await text());
  await call('POST', '/settings', { profile: { container: 'mkv', vcodec: 'hevc' }, parallel: 2 }, token);
  await sleep(500);
  const s1 = await win.evaluate(() => ({ p: window.VKApp.settings.profile.container, n: window.VKApp.settings.parallelJobs, sel: document.querySelector('#qParallel').value }));
  check('change by the phone appears in the window', s1.p === 'mkv' && s1.n === 2 && s1.sel === '2', s1);
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark'], ['ru', 'light'], ['de', 'light']]) {
    await win.evaluate(([l, th]) => { window.VKApp.saveSettings({ theme: th }); window.VKApp.applyTheme(); window.VKApp.setLanguage(l); }, [lang, theme]);
    await sleep(400);
    await win.screenshot({ path: path.join(OUT, `remote-${lang}-${theme}.png`) });
  }
  await win.click('button[data-page="convert"]');
  // closing the window keeps the server
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await sleep(500);
  const hidden = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return !!w && !w.isVisible(); });
  check('closing hides the window, phone still connected', hidden && (await call('GET', '/state', null, token)).server.length > 0, hidden);
  check('no errors in the window', errors.length === 0, errors);
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  await sleep(500);
  // start with Windows: no window, but reachable; the device is still paired
  app = await run(['--tray']);
  win = await app.firstWindow();
  await sleep(2500);
  const vis = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
  check('--tray starts without window and with remote access', !vis && (await call('GET', '/state', null, token)).settings.parallel === 2, vis);
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
