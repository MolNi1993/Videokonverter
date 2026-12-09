/* Settings page: language (collapsed list), appearance, performance, background operation, hardware. */
(function () {
  const { $, el, t, fillSelect } = VK;
  const A = () => window.VKApp;
  let selftestRows = null;
  let selftestRunning = false;

  function check(label, key, hint) {
    const s = A().settings;
    const i = el('input', { type: 'checkbox' });
    i.checked = !!s[key];
    i.onchange = () => A().saveSettings({ [key]: i.checked });
    return el('div', null, el('label', { class: 'check' }, i, el('span', null, label)), hint ? el('div', { class: 'hint', style: 'margin:3px 0 0 24px' }, hint) : null);
  }
  function selectField(label, key, items, onAfter) {
    const s = A().settings;
    const sel = el('select');
    fillSelect(sel, items, s[key]);
    sel.onchange = () => { const v = typeof s[key] === 'number' ? Number(sel.value) : sel.value; A().saveSettings({ [key]: v }); if (onAfter) onAfter(v); };
    return el('label', { class: 'field' }, el('span', null, label), sel);
  }
  function section(title, ...kids) {
    return el('div', { class: 'panel' }, el('div', { class: 'section' }, el('h3', null, title), ...kids));
  }

  function langBlock() {
    const s = A().settings;
    const curL = VKI18N.LANGS.find((l) => l.code === s.language) || VKI18N.LANGS[0];
    const det = el('details', { class: 'lang' });
    const sum = el('summary', null, VK.icon('globe'), el('span', null, curL.name), el('span', { class: 'hint' }, curL.code === 'de' ? '' : curL.en), el('span', { class: 'chev' }, VK.icon('chevron')));
    det.append(sum);
    const grid = el('div', { class: 'langs' });
    for (const l of VKI18N.LANGS) {
      const b = el('button', { type: 'button', class: l.code === s.language ? 'on' : '', lang: l.code }, el('bdi', null, l.name), el('small', null, l.en));
      b.onclick = () => { A().setLanguage(l.code); };
      grid.append(b);
    }
    det.append(grid);
    return det;
  }

  function capsBlock() {
    const c = A().caps;
    const box = el('div', { style: 'display:flex;flex-direction:column;gap:10px' });
    if (!c) { box.append(el('div', { class: 'hint' }, t('hw.detecting'))); return box; }
    const yes = (v) => el('span', { class: v ? 'ok' : 'no' }, v ? '✓' : '✗');
    const enc = (n) => el('span', null, yes(c.hwTested[n]), ' ');
    const dl = el('dl', { class: 'capgrid' },
      el('dt', null, 'CPU'), el('dd', null, `${c.cpu.model} – ${c.cpu.threads} Threads`),
      el('dt', null, 'RAM'), el('dd', null, `${c.ramGB} GB`),
      el('dt', null, 'GPU'), el('dd', null, (c.gpus || []).map((g) => g.name).join(', ') || '–'),
      el('dt', null, 'NVIDIA NVENC'), el('dd', null, enc('h264_nvenc'), 'H.264  ', enc('hevc_nvenc'), 'HEVC  ', enc('av1_nvenc'), 'AV1'),
      el('dt', null, 'NVDEC / CUDA'), el('dd', null, yes(c.cuda)),
      el('dt', null, 'AMD AMF'), el('dd', null, enc('h264_amf'), 'H.264  ', enc('hevc_amf'), 'HEVC  ', enc('av1_amf'), 'AV1'),
      el('dt', null, 'Intel QSV'), el('dd', null, enc('h264_qsv'), 'H.264  ', enc('hevc_qsv'), 'HEVC  ', enc('av1_qsv'), 'AV1  ', enc('vp9_qsv'), 'VP9'),
      el('dt', null, 'D3D11VA'), el('dd', null, yes(c.d3d11va)),
      el('dt', null, 'Media Foundation'), el('dd', null, yes(c.mf && c.mf.wvc1), ' VC-1  ', yes(c.mf && c.mf.wmv3), ' WMV9'),
      el('dt', null, 'HE-AAC'), el('dd', null, yes(c.heaacenc)),
      el('dt', null, 'FFmpeg'), el('dd', null, c.ffmpegVersion)
    );
    box.append(dl);
    if (c.cuda && !c.hwTested.av1_nvenc && c.hwTested.h264_nvenc) box.append(el('div', { class: 'hint' }, t('hw.noAv1Nvenc')));
    const re = el('button', { class: 'btn', type: 'button' }, VK.icon('retry'), el('span', null, t('hw.redetect')));
    re.onclick = async () => { re.disabled = true; A().caps = await window.vk.redetect(); A().onCaps(A().caps); };
    const st = el('button', { class: 'btn', type: 'button', disabled: selftestRunning }, VK.icon('chip'), el('span', null, selftestRunning ? t('hw.selftestRunning') : t('hw.selftest')));
    st.onclick = async () => {
      selftestRunning = true;
      selftestRows = [];
      render();
      await window.vk.selfTest();
      selftestRunning = false;
      render();
    };
    box.append(el('div', { class: 'row' }, re, st));
    if (selftestRows) {
      const list = el('div', { class: 'selftest', id: 'selftestList' });
      for (const r of selftestRows) list.append(stRow(r));
      box.append(list);
    }
    return box;
  }
  function stRow(r) {
    return el('div', null, el('span', null, r.label), el('span', { class: r.ok ? 'ok' : 'no', title: r.err || '' }, r.ok ? `✓ ${(r.ms / 1000).toFixed(1)} s` : `✗ ${t('hw.failed')}`));
  }

  function render() {
    const s = A().settings;
    const grid = $('#settingsGrid');
    grid.innerHTML = '';
    grid.append(section(t('set.language'), langBlock(), el('div', { class: 'hint' }, t('set.languageHint'))));
    const theme = el('div', { class: 'seg' });
    for (const v of ['system', 'dark', 'light']) {
      const b = el('button', { type: 'button', class: s.theme === v ? 'on' : '' }, t(`set.theme.${v}`));
      b.onclick = () => { A().saveSettings({ theme: v }); A().applyTheme(); render(); };
      theme.append(b);
    }
    grid.append(section(t('set.appearance'), theme));
    const tempIn = el('input', { type: 'text', value: s.tempDir || '', placeholder: A().paths.temp });
    tempIn.onchange = () => A().saveSettings({ tempDir: tempIn.value.trim() });
    const tempBrowse = el('button', { class: 'btn', type: 'button' }, t('common.browse'));
    tempBrowse.onclick = async () => { const d = await window.vk.chooseDir(s.tempDir || undefined); if (d) { A().saveSettings({ tempDir: d }); render(); } };
    grid.append(section(t('set.performance'),
      el('div', { class: 'grid2' },
        selectField(t('set.parallel'), 'parallelJobs', [1, 2, 3, 4, 5, 6, 8].map((n) => ({ value: n, label: String(n) })), () => VKQueue.refreshText()),
        selectField(t('set.priority'), 'priority', ['below', 'normal', 'above'].map((v) => ({ value: v, label: t(`prio.${v}`) })))),
      el('div', { class: 'hint' }, t('set.parallelHint')),
      check(t('set.gpuFallback'), 'gpuFallback', t('set.gpuFallbackHint')),
      check(t('set.noThrottle'), 'noThrottle', t('set.noThrottleHint')),
      el('label', { class: 'field' }, el('span', null, t('set.tempDir')), el('div', { class: 'inline-input' }, tempIn, tempBrowse))
    ));
    grid.append(section(t('set.background'),
      check(t('set.minimizeToTray'), 'minimizeToTray', t('set.minimizeToTrayHint')),
      check(t('set.closeToTrayAlways'), 'closeToTrayAlways'),
      check(t('set.preventSleep'), 'preventSleep', t('set.preventSleepHint')),
      check(t('set.notify'), 'notify'),
      check(t('set.autoStart'), 'autoStart'),
      selectField(t('set.afterQueue'), 'afterQueue', ['nothing', 'open', 'sleep', 'shutdown'].map((v) => ({ value: v, label: t(`after.${v}`) })), () => VKQueue.refreshText())
    ));
    grid.append(section(t('set.hardware'), capsBlock()));
    const cache = el('button', { class: 'btn', type: 'button' }, VK.icon('broom'), el('span', null, t('set.clearCache')));
    cache.onclick = async () => { await window.vk.clearCache(); VK.toast(t('set.cacheCleared')); };
    const logs = el('button', { class: 'btn', type: 'button' }, VK.icon('folder'), el('span', null, t('log.folder')));
    logs.onclick = () => window.vk.openLogFolder();
    grid.append(section(t('set.storage'), el('dl', { class: 'capgrid' },
      el('dt', null, t('set.dataDir')), el('dd', { style: 'direction:ltr;text-align:start' }, A().paths.userData),
      el('dt', null, t('set.logDir')), el('dd', { style: 'direction:ltr;text-align:start' }, A().paths.logs)), el('div', { class: 'row' }, cache, logs)));
  }

  function init() {
    window.vk.on.selftest(({ r }) => {
      if (!selftestRows) selftestRows = [];
      selftestRows.push(r);
      const list = document.getElementById('selftestList');
      if (list) list.append(stRow(r)); else render();
    });
    render();
  }

  window.VKSettings = { init, render };
})();
