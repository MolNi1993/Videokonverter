/* Queue page: job cards with progress, controls and status strip. */
(function () {
  const { $, el, t, fmtDur, fmtBytes } = VK;
  let jobs = [];
  const A = () => window.VKApp;

  const STATUS_ICON = { waiting: 'clock', running: 'play', paused: 'pause', done: 'check', error: 'alert', canceled: 'x', skipped: 'x' };

  function actionBtn(icon, tip, fn, cls) {
    const b = el('button', { class: `btn icon ghost${cls ? ' ' + cls : ''}`, title: t(tip) }, VK.icon(icon));
    b.onclick = fn;
    return b;
  }

  function card(j) {
    const act = (a) => () => window.vk.queueAction(a, j.id);
    const acts = el('div', { class: 'acts' });
    if (j.status === 'running') acts.append(actionBtn('pause', 'queue.pause', act('pause')));
    if (j.status === 'paused') acts.append(actionBtn('play', 'queue.resume', act('resume')));
    if (['waiting', 'paused'].includes(j.status)) { acts.append(actionBtn('up', 'queue.up', act('up')), actionBtn('down', 'queue.down', act('down'))); }
    if (['running', 'paused', 'waiting'].includes(j.status)) acts.append(actionBtn('stop', 'queue.cancel', act('cancel'), 'danger'));
    if (['error', 'canceled'].includes(j.status) && !j.unreadable) acts.append(actionBtn('retry', 'queue.retry', act('retry')));
    if (j.status === 'done') {
      acts.append(actionBtn('play', 'queue.openFile', () => window.vk.openPath(j.output)));
      acts.append(actionBtn('folder', 'queue.showFile', () => window.vk.showItem(j.output)));
    }
    if (!['running', 'paused'].includes(j.status)) acts.append(actionBtn('trash', 'queue.remove', act('remove')));

    const info = j.info || {};
    const meta = el('div', { class: 'meta' });
    const statusText = t(`status.${j.status}`) + (j.fallback && j.status !== 'error' ? ` · ${t('queue.cpuFallback')}` : '');
    meta.append(el('span', null, statusText));
    if (j.status === 'running' || j.status === 'paused') {
      meta.append(el('span', { class: 'num' }, `${Math.floor((j.progress || 0) * 100)} %`));
      if (j.speed) meta.append(el('span', { class: 'num' }, `${j.speed.toFixed(2)}×`));
      if (j.fps) meta.append(el('span', { class: 'num' }, `${Math.round(j.fps)} fps`));
      if (j.elapsed) meta.append(el('span', { class: 'num' }, `${t('queue.elapsed')} ${fmtDur(j.elapsed)}`));
      if (j.eta !== null && j.eta !== undefined) meta.append(el('span', { class: 'num' }, `${t('queue.eta')} ${fmtDur(j.eta)}`));
    }
    if (info.video && info.video !== '-') meta.append(el('span', { class: /GPU/.test(info.video) ? 'hw' : '' }, `${t('col.video')}: ${info.video}`));
    if (info.decode) meta.append(el('span', { class: 'hw' }, `${t('queue.decode')}: ${info.decode}`));
    if (info.audio && info.audio !== '-') meta.append(el('span', null, `${t('col.audio')}: ${info.audio.replace('heaacenc:he2', 'HE-AAC v2').replace('heaacenc:he', 'HE-AAC')}`));
    if (info.size) meta.append(el('span', null, info.size));
    if (j.status === 'done') {
      meta.append(el('span', { class: 'num' }, fmtBytes(j.outSize)));
      if (j.finishedAt && j.startedAt) meta.append(el('span', { class: 'num' }, `${t('queue.took')} ${fmtDur((j.finishedAt - j.startedAt) / 1000)}`));
    }
    if (j.error && ['error', 'skipped'].includes(j.status)) meta.append(el('span', { class: 'err' }, VK.errorText(j.error)));

    const bar = el('div', { class: 'bar' }, el('i', { style: `width:${Math.round((j.status === 'done' || j.status === 'error' ? 1 : j.progress || 0) * 100)}%` }));
    return el('div', { class: `job ${j.status}`, 'data-id': j.id },
      el('div', { class: 'st' }, VK.icon(STATUS_ICON[j.status] || 'clock')),
      el('div', { class: 'title', title: j.name }, j.origin ? el('span', { class: 'from-phone', title: t('rem.fromPhone') }, VK.icon('phone')) : null, j.name),
      acts,
      j.output ? el('div', { class: 'sub', title: j.output }, `→ ${j.output}`) : el('div', { class: 'sub', title: j.input.path }, j.input.path),
      bar, meta);
  }

  function render() {
    const box = $('#jobs');
    box.innerHTML = '';
    if (!jobs.length) {
      box.append(el('div', { class: 'empty-note' }, el('strong', null, t('queue.emptyTitle')), t('queue.emptyHint')));
    } else for (const j of jobs) box.append(card(j));
    const active = jobs.filter((j) => ['waiting', 'running', 'paused'].includes(j.status)).length;
    $('#queueBadge').textContent = active ? String(active) : '';
  }
  function updateOne(j) {
    const i = jobs.findIndex((x) => x.id === j.id);
    if (i >= 0) jobs[i] = j; else jobs.push(j);
    const old = document.querySelector(`.job[data-id="${j.id}"]`);
    if (old) old.replaceWith(card(j)); else render();
  }
  function progress(p) {
    const j = jobs.find((x) => x.id === p.id);
    if (!j) return;
    Object.assign(j, p);
    const node = document.querySelector(`.job[data-id="${p.id}"]`);
    if (node) node.replaceWith(card(j));
  }

  let lastTotals = { running: 0, waiting: 0, active: 0, fraction: 0, paused: false };
  function totals(tot) {
    lastTotals = tot;
    const st = $('#status');
    st.classList.toggle('live', tot.running > 0 && !tot.paused);
    st.classList.toggle('paused', !!tot.paused);
    const pct = Math.floor((tot.fraction || 0) * 100);
    $('#statusBar').style.width = `${tot.active ? pct : 0}%`;
    $('#statusPct').textContent = tot.active ? `${pct} %` : '';
    // F007: jobs held because "start new jobs immediately" is off
    const heldOnly = tot.held > 0 && !tot.running && !tot.waiting && !tot.userPaused;
    $('#statusText').textContent = !tot.active ? t('status.idle') : heldOnly ? t('status.held', { n: tot.held }) : t('status.strip', { r: tot.running, w: tot.waiting });
    const running = jobs.filter((j) => j.status === 'running' && j.eta !== null && j.eta !== undefined);
    const eta = running.length ? Math.max(...running.map((j) => j.eta)) : null;
    $('#statusEta').textContent = tot.active && eta !== null ? `${t('queue.eta')} ${fmtDur(eta)}` : '';
    const pb = $('#statusPause'), qb = $('#qPauseAll');
    for (const b of [pb, qb]) {
      b.innerHTML = '';
      b.append(VK.icon(tot.paused ? 'play' : 'pause'), el('span', null, t(heldOnly ? 'queue.startHeld' : tot.paused ? 'queue.resumeAll' : 'queue.pauseAll')));
      b.onclick = () => window.vk.queueAction(tot.paused ? 'resumeAll' : 'pauseAll');
    }
    A().paused = tot.paused;
  }

  function fillControls() {
    const s = A().settings;
    VK.fillSelect($('#qParallel'), [1, 2, 3, 4, 5, 6, 8].map((n) => ({ value: n, label: String(n) })), s.parallelJobs);
    $('#qParallel').onchange = (e) => A().saveSettings({ parallelJobs: Number(e.target.value) });
    VK.fillSelect($('#qAfter'), ['nothing', 'open', 'sleep', 'shutdown'].map((v) => ({ value: v, label: t(`after.${v}`) })), s.afterQueue);
    $('#qAfter').onchange = (e) => A().saveSettings({ afterQueue: e.target.value });
  }

  function init(initial) {
    jobs = initial || [];
    window.vk.on.queue((l) => { jobs = l; render(); });
    window.vk.on.job(updateOne);
    window.vk.on.progress(progress);
    window.vk.on.totals(totals);
    $('#qCancelAll').onclick = () => window.vk.queueAction('cancelAll');
    $('#qClear').onclick = () => window.vk.queueAction('clearFinished');
    fillControls();
    render();
    totals({ running: 0, waiting: jobs.filter((j) => j.status === 'waiting').length, active: jobs.filter((j) => j.status === 'waiting').length, fraction: 0, paused: false });
  }

  window.VKQueue = { init, render, refreshText: () => { fillControls(); render(); totals(lastTotals); } };
})();
