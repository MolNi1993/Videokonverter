/* App shell: navigation, language, theme, drag & drop, log viewer, about page. */
(function () {
  const { $, $$, el, t } = VK;

  const App = {
    settings: null, caps: null, paths: {}, page: 'convert', paused: false, version: '',
    saveTimer: null, pending: {},
    saveSettings(patch) {
      Object.assign(this.settings, patch);
      Object.assign(this.pending, patch);
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => { const p = this.pending; this.pending = {}; window.vk.setSettings(p); }, 150);
    },
    navigate(page) {
      this.page = page;
      $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
      $$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
      if (page === 'editor') setTimeout(() => VKEditor.render(), 0);
      if (page === 'log') loadLog();
      if (page === 'settings') VKSettings.render();
    },
    applyTheme() {
      const th = this.settings.theme || 'system';
      const dark = th === 'dark' || (th === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    },
    setLanguage(code) {
      this.settings.language = code;
      window.vk.setSettings({ language: code });
      this.applyLanguage();
    },
    applyLanguage() {
      const code = this.settings.language || 'de';
      VK.state.lang = code;
      document.documentElement.lang = code;
      document.documentElement.dir = VKI18N.dir(code);
      VK.applyI18n(document);
      VKIcons.apply(document);
      VKConvert.render();
      if (this.editorPanel) this.editorPanel.render();
      VKEditor.refreshText();
      VKQueue.refreshText();
      VKSettings.render();
      renderAbout();
      renderHwChip();
    },
    onCaps(c) {
      this.caps = c;
      renderHwChip();
      if (this.profilePanel) this.profilePanel.render();
      if (this.editorPanel) this.editorPanel.render();
      if (this.page === 'settings') VKSettings.render();
      renderAbout();
    }
  };
  window.VKApp = App;

  function renderHwChip() {
    const c = App.caps;
    if (!c) { $('#hwGpu').textContent = t('hw.detecting'); $('#hwCpu').textContent = ''; return; }
    const nv = c.hwTested && (c.hwTested.h264_nvenc || c.hwTested.hevc_nvenc);
    const anyHw = c.hwTested && Object.values(c.hwTested).some(Boolean);
    const gpuName = (c.gpus && c.gpus.find((g) => /nvidia|amd|radeon|intel arc/i.test(g.name))) || (c.gpus || [])[0];
    $('#hwDotGpu').classList.toggle('on', !!anyHw);
    $('#hwGpu').textContent = gpuName ? `${gpuName.name.replace(/NVIDIA GeForce |AMD Radeon |Intel\(R\) /, '')}${nv ? ' · NVENC' : ''}` : (anyHw ? 'GPU' : t('hw.noGpu'));
    $('#hwGpu').title = gpuName ? gpuName.name : '';
    $('#hwCpu').textContent = `${(c.cpu.model || 'CPU').replace(/\(R\)|\(TM\)|CPU|Processor|\d+-Core/g, '').replace(/\s+/g, ' ').trim()} · ${c.cpu.threads} T`;
    $('#hwCpu').title = c.cpu.model;
  }

  /* -------------------------------------------------------------- log */
  let logLines = [];
  function lineNode(l) {
    const cls = /\[ERROR\]/.test(l) ? 'e' : /\[WARN\]/.test(l) ? 'w' : /\[DEBUG\]/.test(l) ? 'd' : '';
    return cls ? el('span', { class: cls }, l + '\n') : document.createTextNode(l + '\n');
  }
  async function loadLog() {
    const r = await window.vk.readLog();
    $('#logPath').textContent = `${t('log.file')}: ${r.file}`;
    logLines = r.text.split(/\r?\n/).slice(-4000);
    const v = $('#logView');
    v.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const l of logLines) frag.append(lineNode(l));
    v.append(frag);
    v.scrollTop = v.scrollHeight;
  }
  function appendLog(lines) {
    if (App.page !== 'log') return;
    const v = $('#logView');
    const atBottom = v.scrollTop + v.clientHeight >= v.scrollHeight - 30;
    for (const l of lines) v.append(lineNode(l));
    while (v.childNodes.length > 6000) v.removeChild(v.firstChild);
    if (atBottom) v.scrollTop = v.scrollHeight;
  }

  /* ------------------------------------------------------------ about */
  function renderAbout() {
    const box = $('#about');
    box.innerHTML = '';
    const c = App.caps;
    box.append(
      el('div', { class: 'hero' }, el('img', { src: '../../resources/icon.png', alt: '' }),
        el('div', null, el('h2', null, 'Videokonverter (5 V7)'), el('p', null, `${t('about.version')} ${App.version} · ${t('about.tagline')}`))),
      el('p', null, t('about.text')),
      el('table', null,
        el('tr', null, el('td', null, 'FFmpeg'), el('td', null, `${c ? c.ffmpegVersion : '…'} – ${t('about.ffmpeg')}`)),
        el('tr', null, el('td', null, 'Fraunhofer FDK AAC'), el('td', null, t('about.fdk'))),
        el('tr', null, el('td', null, 'Media Foundation'), el('td', null, t('about.mf'))),
        el('tr', null, el('td', null, 'Electron'), el('td', null, `${App.versions.electron} (Chromium ${App.versions.chrome}) – MIT`)),
        el('tr', null, el('td', null, 'Barlow'), el('td', null, 'SIL Open Font License 1.1')),
        el('tr', null, el('td', null, t('about.data')), el('td', { style: 'direction:ltr' }, App.paths.userData))),
      el('p', null, t('about.offline'))
    );
  }

  /* ----------------------------------------------------- drag & drop */
  function setupDnD() {
    let depth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; document.body.classList.add('dragging'); });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('dragging'); });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      document.body.classList.remove('dragging');
      const paths = Array.from(e.dataTransfer.files || []).map((f) => window.vk.pathForFile(f)).filter(Boolean);
      if (!paths.length) return;
      if (App.page === 'editor') VKEditor.addPathList(paths);
      else { if (App.page !== 'convert') App.navigate('convert'); VKConvert.addPaths(paths, App.settings.includeSubfolders); }
    });
  }

  /* -------------------------------------------------------------- boot */
  async function boot() {
    const init = await window.vk.init();
    App.settings = init.settings;
    App.caps = init.caps;
    App.paths = init.paths;
    App.version = init.version;
    App.versions = init.versions;
    VK.state.lang = App.settings.language || 'de';
    document.documentElement.lang = VK.state.lang;
    document.documentElement.dir = VKI18N.dir(VK.state.lang);
    App.applyTheme();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => App.applyTheme());
    VK.applyI18n(document);
    VKIcons.apply(document);
    $$('#nav button').forEach((b) => { b.onclick = () => App.navigate(b.dataset.page); });
    VKConvert.init();
    VKEditor.init();
    VKQueue.init(init.queue);
    VKSettings.init();
    renderHwChip();
    renderAbout();
    setupDnD();
    window.vk.on.caps((c) => App.onCaps(c));
    window.vk.on.log(appendLog);
    window.vk.on.navigate((p) => App.navigate(p));
    window.vk.on.addFiles(async () => { App.navigate('convert'); VKConvert.addPaths(await window.vk.openFiles(), false); });
    window.vk.on.addFolder(async () => { App.navigate('convert'); VKConvert.addPaths(await window.vk.openFolders(), App.settings.includeSubfolders); });
    window.vk.on.start(() => { if (App.page === 'editor') $('#edExport').click(); else $('#btnConvert').click(); });
    $('#logOpen').onclick = () => window.vk.openLog();
    $('#logSave').onclick = async () => { const p = await window.vk.saveLogAs(); if (p) VK.toast(t('log.saved', { path: p })); };
    $('#logFolder').onclick = () => window.vk.openLogFolder();
    $('#logCopy').onclick = async () => { const r = await window.vk.readLog(); try { await navigator.clipboard.writeText(r.text); VK.toast(t('log.copied')); } catch (_) { /* ignore */ } };
    App.navigate('convert');
    window.vk.log('INFO', `Oberfläche bereit (Sprache ${VK.state.lang}, Design ${document.documentElement.dataset.theme})`);
  }
  window.addEventListener('error', (e) => { try { window.vk.log('ERROR', `${e.message} @ ${e.filename}:${e.lineno}`); } catch (_) { /* ignore */ } });
  window.addEventListener('unhandledrejection', (e) => { try { window.vk.log('ERROR', `Promise: ${e.reason && (e.reason.stack || e.reason.message || e.reason)}`); } catch (_) { /* ignore */ } });
  document.addEventListener('DOMContentLoaded', boot);
})();
