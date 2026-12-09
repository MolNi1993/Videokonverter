/* Videokonverter (5 V7) – translation runtime (main process + renderer). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VKI18N = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  const LANGS = [
    { code: 'de', name: 'Deutsch', en: 'German' },
    { code: 'en', name: 'English', en: 'English' },
    { code: 'zh', name: '中文（普通话）', en: 'Mandarin Chinese' },
    { code: 'hi', name: 'हिन्दी', en: 'Hindi' },
    { code: 'es', name: 'Español', en: 'Spanish' },
    { code: 'fr', name: 'Français', en: 'French' },
    { code: 'ar', name: 'العربية الفصحى', en: 'Arabic (Modern Standard)', dir: 'rtl' },
    { code: 'bn', name: 'বাংলা', en: 'Bengali' },
    { code: 'pt', name: 'Português', en: 'Portuguese' },
    { code: 'ru', name: 'Русский', en: 'Russian' },
    { code: 'ur', name: 'اردو', en: 'Urdu', dir: 'rtl' }
  ];
  let dicts = {};
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    for (const l of LANGS) {
      try { dicts[l.code] = require(`./i18n/${l.code}.js`); } catch (_) { dicts[l.code] = {}; }
    }
  } else dicts = (root && root.VK_LANG) || {};

  function t(lang, key, vars) {
    const d = dicts[lang] || {};
    let s = d[key];
    if (s === undefined) s = (dicts.en || {})[key];
    if (s === undefined) s = (dicts.de || {})[key];
    if (s === undefined) s = key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
    return s;
  }
  function dir(lang) {
    const l = LANGS.find((x) => x.code === lang);
    return l && l.dir === 'rtl' ? 'rtl' : 'ltr';
  }
  function keys(lang) { return Object.keys(dicts[lang] || {}); }
  return { LANGS, t, dir, keys, dicts: () => dicts };
});
