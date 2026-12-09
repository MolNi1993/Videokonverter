/* Video editor: preview, filmstrip timeline, trim / split / cut / join, export. */
(function () {
  const { $, $$, el, t, fmtDur, toast } = VK;
  const F = VKFormats;

  const PLAYABLE_CONT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogg', 'oga', 'ogv', 'opus', 'mp3', 'wav', 'flac', 'm4a', 'aac', '3gp'];
  const PLAYABLE_V = ['h264', 'vp8', 'vp9', 'av1', 'theora', 'hevc'];
  const PLAYABLE_A = ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'pcm_u8'];
  const THUMBS = 24;

  const clips = new Map();
  let nextClip = 1;
  let segs = [];          // { clip, start, end }
  let playhead = 0;       // timeline seconds
  let markIn = null, markOut = null;
  let selected = -1;
  let undo = [], redo = [];
  let cur = -1;           // index of the segment shown in the player
  let playing = false;
  let mode = 'encode', outMode = 'single';
  let targetEdited = false;
  let raf = 0;
  let pendingSeek = null;
  let renderTimer = null;

  const video = () => $('#video');
  const A = () => window.VKApp;
  const len = (s) => Math.max(0, s.end - s.start);
  const total = () => segs.reduce((a, s) => a + len(s), 0);
  function offsets() { let o = 0; return segs.map((s) => { const r = o; o += len(s); return r; }); }
  function locate(tt) {
    const offs = offsets();
    for (let i = 0; i < segs.length; i++) {
      if (tt < offs[i] + len(segs[i]) - 1e-6 || i === segs.length - 1) return { i, local: segs[i].start + Math.min(len(segs[i]), Math.max(0, tt - offs[i])), off: offs[i] };
    }
    return { i: -1, local: 0, off: 0 };
  }
  function fpsOf(clip) { return (clip && clip.info.video && clip.info.video.fps) || 25; }

  /* ------------------------------------------------------- history */
  function snapshot() { return JSON.stringify({ segs: segs.map((s) => ({ c: s.clip.id, a: s.start, b: s.end })), markIn, markOut, playhead }); }
  function restore(js) {
    const d = JSON.parse(js);
    segs = d.segs.map((s) => ({ clip: clips.get(s.c), start: s.a, end: s.b })).filter((s) => s.clip);
    markIn = d.markIn; markOut = d.markOut; playhead = Math.min(d.playhead, total());
    selected = -1;
    afterChange(false);
  }
  function commit(fn) {
    const before = snapshot();
    fn();
    segs = segs.filter((s) => len(s) > 0.01);
    if (snapshot() !== before) { undo.push(before); if (undo.length > 200) undo.shift(); redo = []; }
    afterChange(true);
  }
  function afterChange() {
    playhead = Math.max(0, Math.min(playhead, total()));
    if (selected >= segs.length) selected = segs.length - 1;
    cur = -1;
    seek(playhead);
    render();
    updateTarget();
  }

  /** release clips that neither the timeline nor any undo/redo snapshot refers to */
  function pruneClips() {
    const used = new Set(segs.map((x) => x.clip.id));
    for (const js of undo.concat(redo)) for (const x of JSON.parse(js).segs) used.add(x.c);
    for (const id of [...clips.keys()]) if (!used.has(id)) clips.delete(id);
  }

  /* ---------------------------------------------------------- clips */
  function needsProxy(info) {
    const ext = VK.extname(info.path);
    if (!PLAYABLE_CONT.includes(ext)) return true;
    if (info.video && !PLAYABLE_V.includes(info.video.codec_name)) return true;
    if (info.video && info.video.codec_name === 'hevc' && !document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"')) return true;
    if (info.audio[0] && !PLAYABLE_A.includes(info.audio[0].codec_name)) return true;
    if (info.video && /422|444/.test(info.video.pix_fmt || '') && info.video.codec_name === 'h264') return true;
    return false;
  }
  function addClips(list) {
    for (const it of list) {
      const id = nextClip++;
      const c = { id, path: it.path, info: it.info, src: null, proxy: null, proxyState: null, thumbs: [], name: VK.basename(it.path) };
      clips.set(id, c);
      if (needsProxy(it.info)) makeProxy(c); else c.src = VK.fileUrl(it.path);
      if (it.info.video) window.vk.thumbs(it.path, it.info.duration, THUMBS).then((l) => { c.thumbs = l; scheduleRender(); });
      commit(() => { segs.push({ clip: c, start: 0, end: it.info.duration || 0 }); });
    }
    if (segs.length && cur < 0) seek(playhead);
  }
  async function makeProxy(c) {
    if (c.proxyState === 'running') return;
    c.proxyState = 'running';
    c.proxyProgress = 0;
    showVeil();
    const r = await window.vk.proxy(c.path, c.info);
    if (r.ok) { c.proxy = r.path; c.src = VK.fileUrl(r.path); c.proxyState = 'done'; } else { c.proxyState = 'error'; c.proxyError = r.error; }
    if (segs[cur] && segs[cur].clip === c) { cur = -1; video().dataset.clip = ''; seek(playhead); }
    showVeil();
  }
  async function pickClips() {
    const paths = await window.vk.openFiles();
    if (!paths.length) return;
    await addPathList(paths);
  }
  async function addPathList(paths) {
    const items = await window.vk.expand(paths, false);
    const list = [];
    for (const it of items) {
      const r = await window.vk.probe(it.path);
      if (r.ok) list.push({ path: it.path, info: r.info }); else toast(`${VK.basename(it.path)}: ${VK.errorText(r.error)}`, 'err');
    }
    addClips(list);
  }

  /* -------------------------------------------------------- playback */
  function showVeil() {
    const veil = $('#viewerVeil'), txt = $('#veilText'), bar = $('#veilBar');
    const s = segs[cur] || segs[0];
    $('#clipName').hidden = !s;
    if (s) $('#clipName').textContent = s.clip.name;
    if (!segs.length) { veil.hidden = false; txt.textContent = t('editor.empty'); bar.hidden = true; return; }
    const c = s.clip;
    if (c.proxyState === 'running') {
      veil.hidden = false; bar.hidden = false; txt.textContent = t('editor.proxying', { name: c.name });
      bar.firstElementChild.style.width = `${Math.round((c.proxyProgress || 0) * 100)}%`;
    } else if (c.proxyState === 'error') {
      veil.hidden = false; bar.hidden = true; txt.textContent = t('editor.proxyFailed', { err: c.proxyError || '' });
    } else if (!c.info.video) {
      veil.hidden = false; bar.hidden = true; txt.textContent = t('editor.audioClip');
    } else veil.hidden = true;
  }
  function loadClip(i, local, cb) {
    const v = video();
    const s = segs[i];
    cur = i;
    showVeil();
    if (!s.clip.src) return;
    if (v.dataset.clip !== String(s.clip.id)) {
      v.dataset.clip = String(s.clip.id);
      pendingSeek = { local, cb };
      v.src = s.clip.src;
      v.load();
    } else {
      v.currentTime = local;
      if (cb) cb();
    }
  }
  function seek(tt) {
    playhead = Math.max(0, Math.min(tt, total()));
    if (!segs.length) { cur = -1; video().removeAttribute('src'); video().dataset.clip = ''; showVeil(); renderPlayhead(); return; }
    const L = locate(playhead);
    loadClip(L.i, L.local);
    renderPlayhead();
  }
  function play() {
    if (!segs.length) return;
    if (playhead >= total() - 0.02) seek(0);
    const v = video();
    playing = true;
    v.play().catch(() => {});
    setPlayIcon();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    video().pause();
    setPlayIcon();
    cancelAnimationFrame(raf);
  }
  function setPlayIcon() {
    const b = $('#tpPlay');
    b.innerHTML = '';
    b.append(VK.icon(playing ? 'pause' : 'play'));
  }
  function tick() {
    if (!playing) return;
    const v = video();
    const s = segs[cur];
    if (s && !v.seeking && pendingSeek === null) {
      const offs = offsets();
      const fr = 1 / fpsOf(s.clip);
      if (v.currentTime >= s.end - fr / 2 || v.ended) {
        if (cur + 1 < segs.length) {
          const n = segs[cur + 1];
          playhead = offs[cur + 1];
          if (n.clip === s.clip && Math.abs(n.start - s.end) < 0.01) cur += 1;
          else { loadClip(cur + 1, n.start, () => v.play().catch(() => {})); }
        } else { playhead = total(); pause(); }
      } else playhead = offs[cur] + Math.max(0, v.currentTime - s.start);
      renderPlayhead();
    }
    raf = requestAnimationFrame(tick);
  }
  function step(frames) {
    pause();
    const s = segs[cur] || segs[0];
    seek(playhead + frames / fpsOf(s && s.clip));
  }

  /* ---------------------------------------------------------- edits */
  function removeRange(a, b) {
    if (b - a < 0.005) return;
    const offs = offsets();
    const out = [];
    segs.forEach((s, i) => {
      const o = offs[i], e = o + len(s);
      if (e <= a || o >= b) { out.push(s); return; }
      if (o < a) out.push({ clip: s.clip, start: s.start, end: s.start + (a - o) });
      if (e > b) out.push({ clip: s.clip, start: s.start + (b - o), end: s.end });
    });
    segs = out;
  }
  function needMarks() {
    if (markIn === null || markOut === null || markOut - markIn < 0.01) { toast(t('editor.needMarks'), 'err'); return false; }
    return true;
  }
  const ops = {
    markIn() { markIn = playhead; if (markOut !== null && markOut <= markIn) markOut = null; render(); },
    markOut() { markOut = playhead; if (markIn !== null && markIn >= markOut) markIn = null; if (markIn === null) markIn = 0; render(); },
    clearMarks() { markIn = markOut = null; render(); },
    trim() { if (!needMarks()) return; const a = markIn, b = markOut; commit(() => { removeRange(b, total()); removeRange(0, a); playhead = 0; markIn = markOut = null; }); toast(t('editor.didTrim')); },
    trimStart() { if (playhead < 0.01) return; const p = playhead; commit(() => { removeRange(0, p); playhead = 0; markIn = markOut = null; }); },
    trimEnd() { const p = playhead; if (p >= total() - 0.01) return; commit(() => { removeRange(p, total()); markIn = markOut = null; }); },
    split() {
      const L = locate(playhead);
      if (L.i < 0) return;
      const s = segs[L.i];
      if (L.local - s.start < 0.02 || s.end - L.local < 0.02) return toast(t('editor.splitEdge'));
      commit(() => { segs.splice(L.i, 1, { clip: s.clip, start: s.start, end: L.local }, { clip: s.clip, start: L.local, end: s.end }); selected = L.i + 1; });
      return undefined;
    },
    cut() { if (!needMarks()) return; const a = markIn, b = markOut; commit(() => { removeRange(a, b); playhead = a; markIn = markOut = null; }); toast(t('editor.didCut', { d: fmtDur(b - a, true) })); },
    deleteSeg() {
      const i = selected >= 0 ? selected : locate(playhead).i;
      if (i < 0) return;
      const offs = offsets();
      commit(() => { segs.splice(i, 1); playhead = offs[i] || 0; selected = -1; });
    },
    move(dir) {
      const i = selected;
      const k = i + dir;
      if (i < 0 || k < 0 || k >= segs.length) return;
      commit(() => { [segs[i], segs[k]] = [segs[k], segs[i]]; selected = k; playhead = offsets()[k]; });
    },
    undo() { if (!undo.length) return; redo.push(snapshot()); restore(undo.pop()); },
    redo() { if (!redo.length) return; undo.push(snapshot()); restore(redo.pop()); },
    clear() {
      pause();
      commit(() => { segs = []; markIn = markOut = null; playhead = 0; selected = -1; });
      // F009: the clip table must survive "clear project" – the undo/redo snapshots refer to the clips by id, and
      // clearing it made "undo" drop every segment. Only clips that no snapshot refers to any more are released.
      pruneClips();
      targetEdited = false;
      $('#edTarget').value = '';
    }
  };

  /* --------------------------------------------------------- render */
  function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 120); }
  function niceStep(T, W) {
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
    for (const s of steps) if ((W / (T / s)) >= 90) return s;
    return 7200;
  }
  function render() {
    const track = $('#track');
    const T = total();
    const W = track.clientWidth || 800;
    $$('.strip', track).forEach((n) => n.remove());
    const offs = offsets();
    segs.forEach((s, i) => {
      const x = T ? (offs[i] / T) * W : 0;
      const w = T ? Math.max(3, (len(s) / T) * W - 2) : 0;
      const strip = el('div', { class: `strip${i === selected ? ' sel' : ''}${s.clip.info.video ? '' : ' audio'}`, style: `left:${x}px;width:${w}px` });
      const frames = el('div', { class: 'frames' });
      if (s.clip.info.video && s.clip.thumbs.length) {
        const ar = s.clip.info.video.width && s.clip.info.video.height ? s.clip.info.video.width / s.clip.info.video.height : 16 / 9;
        const tw = 74 * ar;
        const n = Math.max(1, Math.ceil(w / tw));
        const d = s.clip.info.duration || 1;
        for (let k = 0; k < n; k++) {
          const tt = s.start + ((k + 0.5) * len(s)) / n;
          const idx = Math.min(THUMBS - 1, Math.max(0, Math.floor((tt / d) * THUMBS)));
          const p = s.clip.thumbs[idx];
          if (p) frames.append(el('img', { src: VK.fileUrl(p), style: `width:${tw}px`, draggable: 'false' }));
        }
      }
      strip.append(frames, el('div', { class: 'label' }, `${i + 1} · ${s.clip.name}`));
      strip.addEventListener('mousedown', (e) => { selected = i; render(); e.stopPropagation(); startScrub(e); });
      track.append(strip);
    });
    // ruler
    const ruler = $('#ruler');
    ruler.innerHTML = '';
    if (T > 0) {
      const st = niceStep(T, W);
      for (let x = 0; x <= T + 1e-6; x += st) ruler.append(el('span', { style: `left:${(x / T) * W}px` }, fmtDur(x)));
    }
    // selection
    const sel = $('#tlSel');
    if (markIn !== null && T > 0) {
      const b = markOut !== null ? markOut : playhead;
      sel.style.display = 'block';
      sel.style.left = `${(Math.min(markIn, b) / T) * W}px`;
      sel.style.width = `${(Math.abs(b - markIn) / T) * W}px`;
    } else sel.style.display = 'none';
    // segment list
    const body = $('#segBody');
    body.innerHTML = '';
    segs.forEach((s, i) => {
      const tr = el('tr', { class: i === selected ? 'sel' : '' },
        el('td', null, String(i + 1)), el('td', null, s.clip.name), el('td', null, fmtDur(s.start, true)), el('td', null, fmtDur(s.end, true)), el('td', null, fmtDur(len(s), true)));
      tr.onclick = () => { selected = i; pause(); seek(offsets()[i]); render(); };
      body.append(tr);
    });
    // info line
    const info = $('#tlInfo');
    info.innerHTML = '';
    info.append(
      el('span', null, `${t('editor.segments')}: `, el('b', null, String(segs.length))),
      el('span', null, `${t('editor.length')}: `, el('b', null, fmtDur(T, true))),
      el('span', null, `${t('editor.in')}: `, el('b', null, markIn === null ? '–' : fmtDur(markIn, true))),
      el('span', null, `${t('editor.out')}: `, el('b', null, markOut === null ? '–' : fmtDur(markOut, true))),
      el('span', null, t('editor.keys'))
    );
    $('#edUndo').disabled = !undo.length;
    $('#edRedo').disabled = !redo.length;
    $('#edExport').disabled = !segs.length;
    renderPlayhead();
    showVeil();
  }
  function renderPlayhead() {
    const T = total();
    const W = $('#track').clientWidth || 800;
    $('#playhead').style.left = `${T ? (playhead / T) * W : 0}px`;
    $('#tcNow').innerHTML = '';
    $('#tcNow').append(fmtDur(playhead, true), ' ', el('small', null, `/ ${fmtDur(T, true)}`));
    if (markIn !== null && markOut === null) {
      const sel = $('#tlSel');
      sel.style.left = `${(Math.min(markIn, playhead) / (T || 1)) * W}px`;
      sel.style.width = `${(Math.abs(playhead - markIn) / (T || 1)) * W}px`;
    }
  }
  function startScrub(e) {
    const track = $('#track');
    const wasPlaying = playing;
    pause();
    const move = (ev) => {
      const r = track.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      seek((x / r.width) * total());
    };
    move(e);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); if (wasPlaying) play(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  /* --------------------------------------------------------- export */
  function losslessExt() {
    const first = segs[0] && VK.extname(segs[0].clip.path);
    const map = { m4v: 'mp4', mts: 'm2ts', m2t: 'ts', mpg: 'ts', mpeg: 'ts', vob: 'ts', ogv: 'mkv', oga: 'ogg', opus: 'ogg', flv: 'mkv', wave: 'wav' };
    const e = map[first] || first;
    return F.CONTAINERS[e] ? F.CONTAINERS[e].ext : 'mkv';
  }
  function updateTarget() {
    const inp = $('#edTarget');
    const ext = mode === 'lossless' ? losslessExt() : F.CONTAINERS[F.normalizeProfile(A().settings.editorProfile).container].ext;
    if (!segs.length) return;
    if (!targetEdited || !inp.value) {
      const c = segs[0].clip;
      const dir = A().settings.outputDir || VK.dirname(c.path);
      inp.value = VK.joinPath(dir, `${VK.stripExt(c.path)}_${t('editor.fileSuffix')}.${ext}`);
    } else {
      inp.value = inp.value.replace(/\.[^.\\/]+$/, '') + `.${ext}`;
    }
  }
  function setMode(m) {
    mode = m;
    VK.segmented($('#edMode'), mode, setMode);
    $('#edModeHint').textContent = t(mode === 'lossless' ? 'editor.losslessHint' : 'editor.encodeHint');
    const pp = $('#editorProfile');
    pp.style.opacity = mode === 'lossless' ? '0.4' : '1';
    pp.style.pointerEvents = mode === 'lossless' ? 'none' : '';
    updateTarget();
  }
  async function exportNow() {
    if (!segs.length) return;
    let lossless = mode === 'lossless';
    const prof = F.normalizeProfile(A().settings.editorProfile);
    if (!lossless && prof.vcodec === 'copy') lossless = true;
    if (lossless && segs.length > 1 && outMode === 'single') {
      const k = (s) => {
        const v = s.clip.info.video, a = s.clip.info.audio[0];
        return JSON.stringify([VK.extname(s.clip.path), v && v.codec_name, v && v.width, v && v.height, v && v.pix_fmt, a && a.codec_name, a && a.sample_rate, a && a.channels]);
      };
      if (new Set(segs.map(k)).size > 1) {
        const r = await window.vk.message({ type: 'warning', buttons: [t('editor.switchEncode'), t('common.cancel')], message: t('editor.losslessMismatch') });
        if (r !== 0) return;
        lossless = false;
        setMode('encode');
      }
    }
    const target = $('#edTarget').value.trim();
    if (!target) return toast(t('editor.noTarget'), 'err');
    const spec = {
      segments: segs.map((s) => ({ path: s.clip.path, probe: s.clip.info, start: Math.round(s.start * 1000) / 1000, end: Math.round(s.end * 1000) / 1000 })),
      profile: prof, lossless, output: target, splitEach: outMode === 'each', collision: A().settings.collision
    };
    const ids = await window.vk.addTimeline(spec);
    toast(t('editor.exportQueued', { n: ids.length }));
    A().navigate('queue');
    return undefined;
  }

  /* ----------------------------------------------------------- init */
  function init() {
    const v = video();
    v.volume = 0.8;
    v.addEventListener('loadedmetadata', () => {
      if (pendingSeek) {
        const ps = pendingSeek;
        pendingSeek = null;
        v.currentTime = ps.local;
        if (ps.cb) ps.cb();
        else if (playing) v.play().catch(() => {});
      }
      const s = segs[cur];
      if (s && s.clip.info.video && !v.videoWidth && !s.clip.proxy) makeProxy(s.clip);
    });
    v.addEventListener('error', () => {
      const s = segs[cur];
      if (s && !s.clip.proxy && s.clip.proxyState !== 'running') { window.vk.log('INFO', `Direktwiedergabe nicht möglich, erstelle Vorschau: ${s.clip.path}`); makeProxy(s.clip); }
    });
    window.vk.on.proxyProgress(({ file, f }) => {
      for (const c of clips.values()) if (c.path === file) c.proxyProgress = f;
      showVeil();
    });
    window.vk.on.thumb(({ file, i, p }) => {
      for (const c of clips.values()) if (c.path === file) c.thumbs[i] = p;
      scheduleRender();
    });
    $('#volume').oninput = (e) => { v.volume = Number(e.target.value); };
    $('#tpPlay').onclick = () => (playing ? pause() : play());
    $('#tpStart').onclick = () => { pause(); seek(0); };
    $('#tpEnd').onclick = () => { pause(); seek(total()); };
    $('#tpBack10').onclick = () => seek(playhead - 10);
    $('#tpFwd10').onclick = () => seek(playhead + 10);
    $('#tpPrevFrame').onclick = () => step(-1);
    $('#tpNextFrame').onclick = () => step(1);
    $('#edAddClip').onclick = pickClips;
    $('#edClear').onclick = ops.clear;
    $('#edIn').onclick = ops.markIn;
    $('#edOut').onclick = ops.markOut;
    $('#edClearMarks').onclick = ops.clearMarks;
    $('#edTrim').onclick = ops.trim;
    $('#edTrimStart').onclick = ops.trimStart;
    $('#edTrimEnd').onclick = ops.trimEnd;
    $('#edSplit').onclick = ops.split;
    $('#edCut').onclick = ops.cut;
    $('#edDelete').onclick = ops.deleteSeg;
    $('#edLeft').onclick = () => ops.move(-1);
    $('#edRight').onclick = () => ops.move(1);
    $('#edUndo').onclick = ops.undo;
    $('#edRedo').onclick = ops.redo;
    $('#edExport').onclick = exportNow;
    $('#edTarget').addEventListener('input', () => { targetEdited = true; });
    $('#edBrowse').onclick = async () => {
      const cur = $('#edTarget').value;
      const ext = VK.extname(cur) || 'mp4';
      const p = await window.vk.saveFile({ defaultPath: cur || undefined, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (p) { $('#edTarget').value = p; targetEdited = true; }
    };
    $('#track').addEventListener('mousedown', startScrub);
    VK.segmented($('#edSplitOut'), outMode, (vv) => { outMode = vv; });
    setMode('encode');
    A().editorPanel = VKProfile.mount($('#editorProfile'), {
      getProfile: () => A().settings.editorProfile,
      setProfile: (p) => { A().saveSettings({ editorProfile: p }); updateTarget(); },
      getCaps: () => A().caps,
      getSettings: () => A().settings,
      setSettings: (patch) => A().saveSettings(patch),
      showOutput: false
    });
    window.addEventListener('resize', scheduleRender);
    document.addEventListener('keydown', (e) => {
      if (A().page !== 'editor') return;
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && k === 'z') { ops.undo(); e.preventDefault(); return; }
      if (e.ctrlKey && (k === 'y' || (e.shiftKey && k === 'z'))) { ops.redo(); e.preventDefault(); return; }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const map = {
        ' ': () => (playing ? pause() : play()), i: ops.markIn, o: ops.markOut, s: ops.split, x: ops.cut,
        delete: ops.deleteSeg, home: () => seek(0), end: () => seek(total()),
        arrowleft: () => (e.shiftKey ? seek(playhead - 1) : step(-1)), arrowright: () => (e.shiftKey ? seek(playhead + 1) : step(1)),
        j: () => seek(playhead - 10), l: () => seek(playhead + 10), k: () => pause()
      };
      if (map[k]) { map[k](); e.preventDefault(); }
    });
    render();
  }

  window.VKEditor = {
    init, addClips, addPathList, render, refreshText: () => { setMode(mode); render(); },
    // read-only state for diagnostics and GUI tests
    state: () => ({ segments: segs.length, total: total(), clips: clips.size, playhead, markIn, markOut, undo: undo.length, redo: redo.length })
  };
})();
