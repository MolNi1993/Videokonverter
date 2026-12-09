/* Converter page: input list (files / folders / drag & drop), profile, enqueue. */
(function () {
  const { $, el, t, fmtDur, fmtBytes, toast } = VK;
  const files = [];
  let nextId = 1;
  let probing = 0;
  const probeQueue = [];

  function app() { return window.VKApp; }

  async function addPaths(paths, recursive) {
    if (!paths || !paths.length) return;
    const items = await window.vk.expand(paths, recursive);
    let added = 0;
    for (const it of items) {
      if (files.some((f) => f.path === it.path)) continue;
      const f = { id: nextId++, path: it.path, baseFolder: it.baseFolder, status: 'probing', info: null, error: null };
      files.push(f);
      probeQueue.push(f);
      added++;
    }
    if (!added && items.length) toast(t('convert.alreadyListed'));
    if (!items.length) toast(t('convert.noMedia'), 'err');
    render();
    pumpProbe();
  }

  function pumpProbe() {
    while (probing < 4 && probeQueue.length) {
      const f = probeQueue.shift();
      probing++;
      window.vk.probe(f.path).then((r) => {
        probing--;
        if (r.ok) { f.status = 'ok'; f.info = r.info; } else { f.status = 'error'; f.error = r.error; }
        renderRow(f);
        renderSummary();
        pumpProbe();
      });
    }
    renderSummary();
  }

  function videoCell(info) {
    if (!info) return '';
    const v = info.video;
    if (!v) return el('span', { class: 'tag' }, t('convert.audioOnly'));
    return el('div', null, el('div', { class: 'line' }, el('span', { class: 'tag' }, v.codec_name), `${v.width}×${v.height}`), el('div', { class: 'line' }, v.fps ? `${Math.round(v.fps * 100) / 100} fps` : '', v.vfr ? ' · VFR' : '', v.bits > 8 ? ` · ${v.bits} Bit` : ''));
  }
  function audioCell(info) {
    if (!info) return '';
    const a = info.audio[0];
    if (!a) return el('span', { class: 'st-wait' }, '–');
    return el('div', null, el('div', { class: 'line' }, el('span', { class: 'tag' }, a.codec_name), info.audio.length > 1 ? ` +${info.audio.length - 1}` : ''), el('div', { class: 'line' }, t(`ch.${a.channels}`) !== `ch.${a.channels}` ? t(`ch.${a.channels}`) : `${a.channels} ch`, a.sample_rate ? ` · ${a.sample_rate / 1000} kHz` : ''));
  }

  function rowFor(f) {
    const rm = el('button', { class: 'btn ghost icon', title: t('common.remove') }, VK.icon('x'));
    rm.onclick = () => { const i = files.indexOf(f); if (i >= 0) files.splice(i, 1); render(); };
    const tr = el('tr', { 'data-id': f.id },
      el('td', { class: 'name' }, el('div', null, VK.basename(f.path)), el('small', null, VK.dirname(f.path))),
      el('td', { class: 'num' }, f.info ? fmtDur(f.info.duration) : ''),
      el('td', { class: 'av' }, f.status === 'probing' ? el('span', { class: 'st-wait' }, t('convert.probing')) : f.status === 'error' ? el('span', { class: 'st-err' }, VK.errorText(f.error)) : videoCell(f.info)),
      el('td', { class: 'av' }, audioCell(f.info)),
      el('td', { class: 'num' }, f.info ? fmtBytes(f.info.size) : ''),
      el('td', null, rm));
    return tr;
  }
  function renderRow(f) {
    const old = document.querySelector(`#filesBody tr[data-id="${f.id}"]`);
    if (old) old.replaceWith(rowFor(f));
  }
  function render() {
    const body = $('#filesBody');
    body.innerHTML = '';
    for (const f of files) body.append(rowFor(f));
    $('#filesTable').hidden = !files.length;
    $('#dropEmpty').hidden = !!files.length;
    renderSummary();
  }
  function renderSummary() {
    const ok = files.filter((f) => f.status === 'ok');
    const dur = ok.reduce((a, f) => a + (f.info.duration || 0), 0);
    const size = ok.reduce((a, f) => a + (f.info.size || 0), 0);
    $('#fileSummary').textContent = files.length ? t('convert.summary', { n: files.length, dur: fmtDur(dur), size: fmtBytes(size) }) : '';
    const pend = files.filter((f) => f.status === 'probing').length;
    const err = files.filter((f) => f.status === 'error').length;
    $('#probeState').textContent = pend ? t('convert.probingN', { n: pend }) : err ? t('convert.errorsN', { n: err }) : '';
    const btn = $('#btnConvert');
    btn.disabled = !ok.length;
    $('#btnConvertLabel').textContent = ok.length ? t('convert.go', { n: ok.length }) : t('convert.goNone');
  }

  async function start() {
    const ok = files.filter((f) => f.status === 'ok');
    if (!ok.length) return;
    const s = app().settings;
    const items = ok.map((f) => ({ path: f.path, baseFolder: f.baseFolder, probe: f.info }));
    const ids = await window.vk.addConvert(items, s.profile, { outputDir: s.outputDir, keepStructure: s.keepFolderStructure, suffix: s.fileSuffix, collision: s.collision });
    toast(t('convert.added', { n: ids.length }));
    app().navigate('queue');
  }

  function init() {
    const A = app();
    $('#chkSubfolders').checked = !!A.settings.includeSubfolders;
    $('#chkSubfolders').onchange = (e) => A.saveSettings({ includeSubfolders: e.target.checked });
    $('#btnAddFiles').onclick = async () => addPaths(await window.vk.openFiles(), false);
    $('#btnAddFolder').onclick = async () => addPaths(await window.vk.openFolders(), $('#chkSubfolders').checked);
    $('#btnClearList').onclick = () => { files.length = 0; probeQueue.length = 0; render(); };
    $('#btnConvert').onclick = start;
    $('#btnToEditor').onclick = () => {
      const ok = files.filter((f) => f.status === 'ok');
      if (!ok.length) return toast(t('convert.goNone'), 'err');
      window.VKEditor.addClips(ok.map((f) => ({ path: f.path, info: f.info })));
      A.navigate('editor');
      return undefined;
    };
    A.profilePanel = VKProfile.mount($('#convertProfile'), {
      getProfile: () => A.settings.profile,
      setProfile: (p) => A.saveSettings({ profile: p }),
      getCaps: () => A.caps,
      getSettings: () => A.settings,
      setSettings: (patch) => A.saveSettings(patch),
      showOutput: true
    });
    render();
  }

  window.VKConvert = { init, addPaths, render: () => { render(); if (app().profilePanel) app().profilePanel.render(); }, files };
})();
