'use strict';
/* Renders build-assets/icon.svg to PNGs (Chromium via Playwright) and builds a multi-size .ico (Pillow). */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

(async () => {
  const root = path.join(__dirname, '..');
  const svgBig = fs.readFileSync(path.join(root, 'build-assets', 'icon.svg'), 'utf8');
  const svgSmall = fs.readFileSync(path.join(root, 'build-assets', 'icon-small.svg'), 'utf8');
  const outDir = path.join(root, 'build-assets', 'png');
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const s of [16, 20, 24, 32, 40, 48, 64, 96, 128, 256, 512, 1024]) {
    const svg = s <= 24 ? svgSmall : svgBig; // simplified artwork for tiny sizes
    await page.setViewportSize({ width: s, height: s });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${s}" height="${s}" `)}</body></html>`);
    await page.screenshot({ path: path.join(outDir, `icon_${s}.png`), omitBackground: true, clip: { x: 0, y: 0, width: s, height: s } });
  }
  await browser.close();
  fs.copyFileSync(path.join(outDir, 'icon_512.png'), path.join(root, 'resources', 'icon.png'));
  fs.copyFileSync(path.join(outDir, 'icon_32.png'), path.join(root, 'resources', 'tray.png'));
  fs.copyFileSync(path.join(outDir, 'icon_256.png'), path.join(root, 'build-assets', 'icon_256.png'));
  const py = `
from PIL import Image
import os
d = ${JSON.stringify(outDir)}
sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
imgs = [Image.open(os.path.join(d, f'icon_{s}.png')).convert('RGBA') for s in sizes]
imgs[-1].save(${JSON.stringify(path.join(root, 'resources', 'icon.ico'))}, format='ICO', sizes=[(s, s) for s in sizes], append_images=imgs[:-1])
`;
  execFileSync('python3', ['-c', py], { stdio: 'inherit' });
  console.log('icons written');
})();
