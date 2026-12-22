'use strict';
/* Remote access without the user interface: queue, FFmpeg and server are the real ones. Used by remote-test.js. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const log = require('../src/main/logger');
const queue = require('../src/main/queue');
const capsMod = require('../src/main/caps');
const { probe, scanFolder } = require('../src/main/probe');
const { resolveAll } = require('../src/main/bins');
const { RemoteHub } = require('../src/main/remote/hub');
const F = require('../src/shared/formats');

async function create(work, extra) {
  for (const d of ['data', 'cache', 'videos/Urlaub', 'out', 'tmp']) fs.mkdirSync(path.join(work, d), { recursive: true });
  log.init(path.join(work, 'logs'));
  const bins = resolveAll();
  const ff = (a) => execFileSync(bins.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
  const settings = Object.assign({
    parallelJobs: 1, priority: 'normal', noThrottle: false, gpuFallback: true, autoStart: true, collision: 'rename', afterQueue: 'nothing', outputDir: '',
    keepFolderStructure: true, fileSuffix: '_konvertiert', userPresets: [{ name: 'Für die Oma', p: { container: 'mp4', vcodec: 'mpeg4', resolution: '480p' } }],
    // constant frame rate: the FFmpeg of the Linux test machine is older than the bundled one and cannot keep variable rates here
    profile: Object.assign(F.defaultProfile(), { fpsMode: 'cfr', speed: 'fastest' }),
    remoteEnabled: true, remotePort: 48870, remoteLan: true, remoteTailscale: true, remoteFolders: [path.join(work, 'videos')], remoteOutputDir: path.join(work, 'out')
  }, extra || {});
  const caps = await capsMod.detect(bins);
  queue.init({ dataDir: path.join(work, 'data'), bins, caps: () => caps, settings: () => settings, tmpRoot: () => path.join(work, 'tmp') });
  const hub = new RemoteHub({
    queue, settings: () => settings, saveSettings: (p) => { Object.assign(settings, p); if ('parallelJobs' in p) queue.pump(); }, dataDir: path.join(work, 'data'), cacheDir: path.join(work, 'cache'),
    bins, caps: () => caps, probe, scanFolder, videosDir: path.join(work, 'videos'), version: '8.0.0'
  });
  return { hub, queue, settings, bins, ff, work, F, log };
}

module.exports = { create };
