'use strict';
/*
 * Name and identity of this build. The values below belong to the public edition. An optional file edition.json in this
 * folder (local, excluded from version control) overrides them, so that a second edition can be installed next to it.
 */
const fs = require('fs');
const path = require('path');

const PUBLIC = {
  name: 'Videokonverter',                 // window title, start menu, folder for settings
  label: '',                              // small line below the name in the side bar
  appId: 'app.videokonverter',            // Windows AppUserModelId, also the name of the autostart entry
  setup: 'Videokonverter-v${version}-Setup',
  language: 'en',                         // first start, before a language is chosen
  askLanguage: true,                      // language selection on first start
  firewallRule: 'Videokonverter remote access',
  legacy: ['Videokonverter (5 V7)'],      // settings folders of earlier versions, newest first
  remoteApp: 'Videokonverter Remote',     // name of the Android app
  remoteAppUrl: 'https://github.com/MolNi1993/Videokonverter-Remote/releases/latest',
  sourceUrl: 'https://github.com/MolNi1993/Videokonverter'
};

let local = {};
try { local = JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8')); } catch (_) { /* public edition */ }

module.exports = Object.assign({}, PUBLIC, local);
