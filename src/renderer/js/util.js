/* Shared renderer helpers. */
(function () {
  const state = { lang: 'en', edition: {} };
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const t = (key, vars) => VKI18N.t(state.lang, key, Object.assign({ app: state.edition.name, remote: state.edition.remoteApp }, vars));

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'html') e.innerHTML = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(e.dataset, v);
        else if (v === true) e.setAttribute(k, '');
        else e.setAttribute(k, v);
      }
    }
    for (const k of kids.flat()) {
      if (k === null || k === undefined || k === false) continue;
      e.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
    return e;
  }
  function icon(name) {
    const i = document.createElement('i');
    i.dataset.icon = name;
    i.innerHTML = VKIcons.svg(name);
    i.style.display = 'inline-flex';
    i.dataset.done = name;
    return i;
  }
  function applyI18n(root) {
    $$('[data-i18n]', root).forEach((e) => { e.textContent = t(e.dataset.i18n); });
    $$('[data-tip]', root).forEach((e) => { e.title = t(e.dataset.tip); });
    $$('[data-i18n-ph]', root).forEach((e) => { e.placeholder = t(e.dataset.i18nPh); });
  }

  function fmtDur(sec, withMs) {
    if (sec === null || sec === undefined || !isFinite(sec)) return '–';
    sec = Math.max(0, sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
    const ms = Math.floor((sec - Math.floor(sec)) * 1000);
    const p = (n, l = 2) => String(n).padStart(l, '0');
    let out = h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
    if (withMs) out = `${p(h)}:${p(m)}:${p(s)}.${p(ms, 3)}`;
    return out;
  }
  function parseTime(str) {
    if (str === null || str === undefined) return NaN;
    const s = String(str).trim().replace(',', '.');
    if (!s) return NaN;
    const parts = s.split(':').map(Number);
    if (parts.some((x) => isNaN(x))) return NaN;
    return parts.reduce((a, v) => a * 60 + v, 0);
  }
  function fmtBytes(b) {
    if (!b) return '–';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return `${b.toFixed(i >= 2 ? 1 : 0)} ${u[i]}`;
  }
  function fmtNum(n, d = 0) {
    try { return Number(n).toLocaleString(state.lang === 'ar' || state.lang === 'ur' ? 'en' : state.lang, { maximumFractionDigits: d, minimumFractionDigits: d }); } catch (_) { return String(n); }
  }
  function basename(p) { return String(p).split(/[\\/]/).pop(); }
  function dirname(p) { const s = String(p); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i >= 0 ? s.slice(0, i) : ''; }
  function extname(p) { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; }
  function stripExt(p) { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(0, i) : b; }
  function joinPath(dir, name) { const sep = dir.includes('\\') ? '\\' : '/'; return dir.replace(/[\\/]+$/, '') + sep + name; }
  function fileUrl(p) {
    let s = String(p).replace(/\\/g, '/');
    if (!s.startsWith('/')) s = '/' + s;
    return 'file://' + encodeURI(s).replace(/#/g, '%23').replace(/\?/g, '%3F');
  }

  function toast(msg, kind) {
    const box = $('#toasts');
    const tEl = el('div', { class: `toast${kind === 'err' ? ' err' : ''}` }, msg);
    box.append(tEl);
    setTimeout(() => { tEl.style.opacity = '0'; tEl.style.transition = 'opacity .3s'; }, kind === 'err' ? 6500 : 3800);
    setTimeout(() => tEl.remove(), kind === 'err' ? 7000 : 4200);
  }

  function option(value, label, selected) {
    const o = el('option', { value }, label);
    if (selected) o.selected = true;
    return o;
  }
  function fillSelect(sel, items, value) {
    sel.innerHTML = '';
    for (const it of items) sel.append(option(it.value, it.label, String(it.value) === String(value)));
    if (![...sel.options].some((o) => o.selected) && sel.options.length) sel.options[0].selected = true;
  }
  function segmented(container, value, onChange) {
    $$('button', container).forEach((b) => {
      b.classList.toggle('on', b.dataset.v === String(value));
      b.onclick = () => {
        $$('button', container).forEach((x) => x.classList.toggle('on', x === b));
        onChange(b.dataset.v);
      };
    });
  }

  function errorText(code) {
    if (!code) return '';
    const s = String(code);
    const known = {
      NO_MEDIA_STREAMS: 'err.noStreams', PROBE_FAILED: 'err.probe', EXISTS_SKIPPED: 'err.skipped', CANCELED: 'err.canceled',
      OUTPUT_MISSING: 'err.output', OUTPUT_EMPTY: 'err.output', NO_STREAMS: 'err.noStreams', TIMELINE_COPY_NEEDS_LOSSLESS: 'err.timelineCopy'
    };
    if (known[s]) return t(known[s]);
    if (s.startsWith('NO_VIDEO_ENCODER')) return t('err.noEncoder', { codec: s.split(':')[1] });
    if (s.startsWith('HELPER_MISSING')) return t('err.helper', { tool: s.split(':')[1] });
    return s;
  }

  window.VK = Object.assign(window.VK || {}, {
    state, $, $$, t, el, icon, applyI18n, fmtDur, parseTime, fmtBytes, fmtNum, basename, dirname, extname, stripExt,
    joinPath, fileUrl, toast, option, fillSelect, segmented, errorText
  });
})();
