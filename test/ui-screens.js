'use strict';
/* Launches the real Electron app, drives the UI and captures screenshots of every page (needs a display / xvfb). */
const { _electron: electron } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = process.env.VK_SHOTS || '/tmp/vk-shots';
const SAMPLES = process.env.VK_SAMPLES; // folder with sample media
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', path.join(__dirname, '..')],
    env: Object.assign({}, process.env, { ELECTRON_ENABLE_LOGGING: '1' })
  });
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
  win.on('pageerror', (e) => console.log('page error:', e.message));
  await win.setViewportSize({ width: 1440, height: 900 });
  await sleep(2500);
  const shot = async (name) => { await win.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log('shot', name); };

  await win.evaluate(() => { window.VKApp.saveSettings({ theme: 'dark' }); window.VKApp.applyTheme(); });
  await sleep(300);
  await shot('01_convert_empty');
  const files = fs.readdirSync(SAMPLES).filter((f) => !f.startsWith('cover')).map((f) => path.join(SAMPLES, f));
  await win.evaluate((list) => window.VKConvert.addPaths(list, false), files);
  await sleep(3000);
  await win.evaluate(() => { window.VKApp.saveSettings({ profile: Object.assign({}, window.VKApp.settings.profile, { bitrateMode: 'manual', keepOriginalRes: false, resolution: '1080p' }) }); window.VKApp.profilePanel.render(); });
  await sleep(500);
  await shot('02_convert_files');
  await win.evaluate(() => { document.querySelector('#convertProfile').scrollTop = 900; });
  await sleep(300);
  await shot('03_convert_profile_scrolled');

  // editor
  await win.evaluate(() => window.VKApp.navigate('editor'));
  await win.evaluate((list) => window.VKEditor.addPathList(list), files.filter((f) => /landscape|portrait|clip\.webm|legacy/.test(f)));
  await sleep(9000);
  await win.keyboard.press('Escape');
  await win.evaluate(() => { const v = document.querySelector('#video'); v.currentTime = 1.2; });
  await sleep(800);
  await win.click('#track', { position: { x: 300, y: 40 } });
  await win.keyboard.press('i');
  await win.click('#track', { position: { x: 520, y: 40 } });
  await win.keyboard.press('o');
  await sleep(300);
  await shot('04_editor_marks');
  await win.click('#edCut');
  await win.click('#track', { position: { x: 700, y: 40 } });
  await win.keyboard.press('s');
  await sleep(1200);
  await shot('05_editor_after_cut_split');

  // queue: add conversions and look while running
  await win.evaluate(() => window.VKApp.navigate('convert'));
  await win.evaluate((out) => { window.VKApp.saveSettings({ profile: Object.assign({}, window.VKApp.settings.profile, { bitrateMode: 'auto', keepOriginalRes: true, resolution: 'original', container: 'mkv', vcodec: 'hevc', acodec: 'opus', speed: 'quality' }), outputDir: out }); }, process.env.VK_OUT || '');
  await win.click('#btnConvert');
  await sleep(4000);
  await shot('06_queue_running');
  await sleep(25000);
  await shot('07_queue_later');

  // settings – language list collapsed by default, then expanded
  await win.evaluate(() => window.VKApp.navigate('settings'));
  await sleep(600);
  await shot('08_settings_collapsed');
  await win.click('details.lang summary');
  await sleep(300);
  await shot('09_settings_lang_open');
  for (const lang of ['ar', 'zh', 'hi', 'ru', 'ur', 'bn']) {
    await win.evaluate((l) => window.VKApp.setLanguage(l), lang);
    await sleep(600);
    await win.evaluate(() => window.VKApp.navigate('convert'));
    await sleep(400);
    await shot(`10_convert_${lang}`);
  }
  await win.evaluate(() => window.VKApp.setLanguage('en'));
  await win.evaluate(() => { window.VKApp.saveSettings({ theme: 'light' }); window.VKApp.applyTheme(); window.VKApp.navigate('queue'); });
  await sleep(600);
  await shot('11_queue_light_en');
  await win.evaluate(() => { window.VKApp.setLanguage('de'); window.VKApp.saveSettings({ theme: 'dark' }); window.VKApp.applyTheme(); window.VKApp.navigate('log'); });
  await sleep(1200);
  await shot('12_log');
  await win.evaluate(() => window.VKApp.navigate('about'));
  await sleep(400);
  await shot('13_about');
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
})().catch((e) => { console.error(e); process.exit(1); });
