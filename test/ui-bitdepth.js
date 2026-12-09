'use strict';
/* GUI check for bit-depth options: ALAC 16/24, PCM in M2TS without 32f, APV hint instead of 8/10-bit choice. */
const { _electron: electron } = require('playwright');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', path.join(__dirname, '..')] });
  const win = await app.firstWindow();
  await sleep(2500);
  const check = async (patch) => {
    await win.evaluate((p) => { window.VKApp.saveSettings({ profile: Object.assign({}, window.VKApp.settings.profile, p) }); window.VKApp.profilePanel.render(); }, patch);
    await sleep(200);
    return win.evaluate(() => {
      const fields = [...document.querySelectorAll('#convertProfile label.field')];
      const f = (txt) => fields.find((l) => l.querySelector('span') && l.querySelector('span').textContent === txt);
      const depth = f('Bittiefe'); const color = f('Farbtiefe');
      return {
        audioDepth: depth ? [...depth.querySelectorAll('option')].map((o) => o.textContent + (o.selected ? '*' : '')) : null,
        colorDepth: color ? [...color.querySelectorAll('button')].map((b) => b.textContent) : null,
        hint: [...document.querySelectorAll('#convertProfile .hint')].map((h) => h.textContent).find((t) => /APV/.test(t)) || null
      };
    });
  };
  console.log('M4A ALAC 16 :', JSON.stringify(await check({ container: 'm4a', vcodec: 'none', acodec: 'alac', pcmDepth: '16' })));
  console.log('M2TS PCM    :', JSON.stringify(await check({ container: 'm2ts', vcodec: 'h264', acodec: 'pcm', pcmDepth: '24' })));
  console.log('MOV PCM     :', JSON.stringify(await check({ container: 'mov', vcodec: 'h264', acodec: 'pcm', pcmDepth: '32f' })));
  console.log('MOV APV     :', JSON.stringify(await check({ container: 'mov', vcodec: 'apv', acodec: 'pcm', pcmDepth: '24' })));
  console.log('MKV HEVC    :', JSON.stringify(await check({ container: 'mkv', vcodec: 'hevc', acodec: 'flac' })));
  await win.screenshot({ path: require('path').join(require('os').tmpdir(), 'ui_apv.png') });
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
})().catch((e) => { console.error(e); process.exit(1); });
