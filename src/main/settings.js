'use strict';
/* Persistent application settings (JSON in the user data folder). */
const fs = require('fs');
const path = require('path');
const F = require('../shared/formats');
const edition = require('./edition');

const DEFAULTS = {
  language: edition.language,
  languageChosen: false,      // false = ask on start (public edition)
  theme: 'system',            // system | dark | light
  outputDir: '',              // '' = same folder as the input file
  keepFolderStructure: true,  // when adding folders: rebuild sub-folders below the output folder
  includeSubfolders: true,
  fileSuffix: '_konvertiert',
  collision: 'rename',        // rename | overwrite | skip
  parallelJobs: 2,
  autoStart: true,
  priority: 'normal',         // below | normal | above
  minimizeToTray: true,       // closing the window keeps the app running while jobs are active
  closeToTrayAlways: false,
  preventSleep: true,
  noThrottle: true,           // opt FFmpeg out of Windows EcoQoS / background throttling
  notify: true,
  afterQueue: 'nothing',      // nothing | open | sleep | shutdown
  gpuFallback: true,          // retry on CPU if a GPU pipeline fails
  tempDir: '',
  profile: F.defaultProfile(),
  editorProfile: Object.assign(F.defaultProfile(), { container: 'mp4', vcodec: 'h264', acodec: 'aac' }),
  userPresets: [],
  lastInputDir: '',
  windowBounds: null,
  /* remote access with the Android app */
  remoteEnabled: false,
  remotePort: 47868,
  remoteLan: true,
  remoteTailscale: true,
  remoteStayTray: true,       // closing the window keeps the app reachable in the tray
  remoteKeepAwake: false,
  remoteFolders: null,        // folders a paired device may browse; null = the user's video folder
  remoteOutputDir: ''         // converted videos of the phone; '' = output folder or Videos\\Videokonverter
};

class Settings {
  constructor() {
    this.file = null;
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
  }
  load(dir) {
    this.file = path.join(dir, 'settings.json');
    this.migratedFrom = null;
    // First start of a new version: take over settings and own presets of the previous one (separate app folder)
    if (!fs.existsSync(this.file)) {
      // newest previous version first
      const v1 = edition.legacy.map((d) => path.join(path.dirname(dir), d, 'settings.json')).find((f) => fs.existsSync(f));
      try {
        if (v1) {
          fs.mkdirSync(dir, { recursive: true });
          const old = JSON.parse(fs.readFileSync(v1, 'utf8'));
          delete old.windowBounds;
          old.languageChosen = true;
          fs.writeFileSync(this.file, JSON.stringify(old, null, 2), 'utf8');
          this.migratedFrom = v1;
        }
      } catch (_) { /* start with defaults */ }
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = Object.assign({}, JSON.parse(JSON.stringify(DEFAULTS)), raw);
      this.data.profile = F.normalizeProfile(Object.assign(F.defaultProfile(), raw.profile || {}));
      this.data.editorProfile = F.normalizeProfile(Object.assign(F.defaultProfile(), raw.editorProfile || {}));
    } catch (_) {
      this.data = JSON.parse(JSON.stringify(DEFAULTS));
    }
    return this.data;
  }
  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (_) { /* ignore */ }
  }
  get(k) { return this.data[k]; }
  set(patch) {
    Object.assign(this.data, patch);
    this.save();
    return this.data;
  }
}

module.exports = new Settings();
module.exports.DEFAULTS = DEFAULTS;
