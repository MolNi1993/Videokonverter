/* Output profile editor (codec, container, video/audio settings, working mode). Used by converter and editor. */
(function () {
  const { el, t, $, fillSelect } = VK;
  const F = VKFormats;

  function vendorOf(name) {
    if (/_nvenc$/.test(name)) return 'nvidia';
    if (/_amf$/.test(name)) return 'amd';
    if (/_qsv$/.test(name)) return 'intel';
    if (/^mfenc:/.test(name)) return 'mf';
    return 'cpu';
  }
  function encAvailable(name, caps) {
    if (!caps) return vendorOf(name) === 'cpu';
    if (name.startsWith('mfenc:')) return !!(caps.mf && caps.mf[name.split(':')[1]]);
    if (caps.hwTested && name in caps.hwTested) return !!caps.hwTested[name];
    return (caps.encoders || []).includes(name);
  }
  function encLabel(name) {
    const v = vendorOf(name);
    if (v === 'mf') return `${t('enc.mf')} (${name.split(':')[1].toUpperCase()})`;
    const tag = { nvidia: 'NVIDIA NVENC – GPU', amd: 'AMD AMF – GPU', intel: 'Intel Quick Sync – GPU', cpu: 'CPU' }[v];
    return `${name} · ${tag}`;
  }
  function availableEncoders(vcodec, caps) {
    const def = F.VIDEO_CODECS[vcodec];
    if (!def || def.special) return [];
    const out = [];
    for (const k of ['nvidia', 'amd', 'intel', 'mf', 'cpu']) for (const n of def.enc[k] || []) if (encAvailable(n, caps)) out.push(n);
    return out;
  }
  /** Mirrors the main-process encoder choice so the UI can show what will be used. */
  function resolveEncoder(p, caps) {
    if (p.vcodec === 'none' || p.vcodec === 'copy') return null;
    const def = F.VIDEO_CODECS[p.vcodec];
    if (p.encoderPref && p.encoderPref !== 'auto' && encAvailable(p.encoderPref, caps)) return p.encoderPref;
    if (p.hwMode !== 'cpu' && caps) {
      for (const v of ['nvidia', 'amd', 'intel']) for (const n of def.enc[v] || []) if (caps.hwTested && caps.hwTested[n]) return n;
    }
    for (const n of def.enc.mf || []) if (encAvailable(n, caps)) return n;
    for (const n of def.enc.cpu || []) if (encAvailable(n, caps)) return n;
    for (const v of ['nvidia', 'amd', 'intel']) for (const n of def.enc[v] || []) if (caps && caps.hwTested && caps.hwTested[n]) return n;
    return null;
  }

  function codecLabel(kind, code) {
    if (code === 'copy') return t('codec.copy');
    if (code === 'none') return kind === 'v' ? t('codec.noVideo') : t('codec.noAudio');
    return (kind === 'v' ? F.VIDEO_CODECS : F.AUDIO_CODECS)[code].label;
  }

  function field(label, control, extraClass) {
    return el('label', { class: `field${extraClass ? ' ' + extraClass : ''}` }, el('span', null, label), control);
  }
  function select(items, value, onchange, attrs) {
    const s = el('select', attrs || null);
    fillSelect(s, items, value);
    s.addEventListener('change', () => onchange(s.value));
    return s;
  }
  function seg(items, value, onchange, cls) {
    const box = el('div', { class: `seg${cls ? ' ' + cls : ''}` });
    for (const it of items) {
      const b = el('button', { type: 'button', 'data-v': it.value, class: String(it.value) === String(value) ? 'on' : '' }, it.label);
      b.addEventListener('click', () => onchange(it.value));
      box.append(b);
    }
    return box;
  }
  function numInput(value, onchange, attrs) {
    const i = el('input', Object.assign({ type: 'number', value: value === undefined || value === null ? '' : value }, attrs || {}));
    i.addEventListener('change', () => onchange(i.value));
    return i;
  }
  function check(label, value, onchange) {
    const i = el('input', { type: 'checkbox' });
    i.checked = !!value;
    i.addEventListener('change', () => onchange(i.checked));
    return el('label', { class: 'check' }, i, el('span', null, label));
  }

  /**
   * Mount a profile panel.
   * opts: { getProfile(), setProfile(p), getCaps(), showOutput, getSettings(), setSettings(patch), presets:true }
   */
  function mount(root, opts) {
    let savingPreset = false;
    function update(patch) {
      const p = Object.assign({}, opts.getProfile(), patch);
      opts.setProfile(F.normalizeProfile(p));
      render();
    }
    function render() {
      const p = F.normalizeProfile(opts.getProfile());
      const caps = opts.getCaps();
      const C = F.CONTAINERS[p.container];
      root.innerHTML = '';

      /* presets */
      if (opts.presets !== false) {
        const s = opts.getSettings();
        const user = s.userPresets || [];
        const items = [{ value: '', label: t('prof.presetPick') }]
          .concat(F.BUILTIN_PRESETS.map((x) => ({ value: `b:${x.id}`, label: x.name })))
          .concat(user.map((x, i) => ({ value: `u:${i}`, label: `★ ${x.name}` })));
        const sel = select(items, '', (v) => {
          if (!v) return;
          const [kind, id] = v.split(':');
          const base = Object.assign(F.defaultProfile(), { hwMode: p.hwMode, speed: p.speed });
          const src = kind === 'b' ? F.BUILTIN_PRESETS.find((x) => x.id === id).p : user[Number(id)].p;
          opts.setProfile(F.normalizeProfile(Object.assign(base, src)));
          render();
        });
        const box = el('div', { class: 'section' }, el('h3', null, t('prof.presets')));
        if (savingPreset) {
          const nameIn = el('input', { type: 'text', placeholder: t('prof.presetName') });
          const ok = el('button', { class: 'btn primary', type: 'button' }, t('common.save'));
          const cancel = el('button', { class: 'btn ghost', type: 'button' }, t('common.cancel'));
          const doSave = () => {
            const name = nameIn.value.trim();
            if (!name) return nameIn.focus();
            const list = (opts.getSettings().userPresets || []).filter((x) => x.name !== name);
            list.push({ name, p: Object.assign({}, p) });
            opts.setSettings({ userPresets: list });
            savingPreset = false;
            VK.toast(t('prof.presetSaved', { name }));
            render();
            return undefined;
          };
          ok.onclick = doSave;
          nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); if (e.key === 'Escape') { savingPreset = false; render(); } });
          cancel.onclick = () => { savingPreset = false; render(); };
          box.append(el('div', { class: 'inline-input' }, nameIn, ok, cancel));
          setTimeout(() => nameIn.focus(), 0);
        } else {
          const save = el('button', { class: 'btn', type: 'button', title: t('prof.presetSave') }, VK.icon('save'));
          save.onclick = () => { savingPreset = true; render(); };
          const del = el('button', { class: 'btn ghost', type: 'button', title: t('prof.presetDelete'), disabled: !user.length }, VK.icon('trash'));
          del.onclick = () => {
            const last = user[user.length - 1];
            const pickedIdx = Number(sel.dataset.lastUser || user.length - 1);
            const target = user[pickedIdx] || last;
            opts.setSettings({ userPresets: user.filter((x) => x !== target) });
            VK.toast(t('prof.presetDeleted', { name: target.name }));
            render();
          };
          sel.addEventListener('change', () => { if (sel.value.startsWith('u:')) sel.dataset.lastUser = sel.value.split(':')[1]; });
          box.append(el('div', { class: 'inline-input' }, sel, save, del));
        }
        root.append(box);
      }

      /* working mode */
      const encName = resolveEncoder(p, caps);
      const hw = encName && ['nvidia', 'amd', 'intel'].includes(vendorOf(encName));
      const resolved = el('span', { class: `resolved${hw ? ' hw' : ''}` },
        p.vcodec === 'none' ? '' : p.vcodec === 'copy' ? t('prof.streamCopy') : encName ? `${t('prof.uses')}: ${encName.replace('mfenc:', 'MF ')}${hw ? ' · GPU' : vendorOf(encName) === 'mf' ? '' : ' · CPU'}` : t('prof.noEncoder'));
      const mode = el('div', { class: 'section' },
        el('h3', null, t('prof.mode'), resolved),
        seg([{ value: 'auto', label: t('prof.modeAuto') }, { value: 'gpu', label: t('prof.modeGpu') }, { value: 'cpu', label: t('prof.modeCpu') }], p.hwMode, (v) => update({ hwMode: v, encoderPref: 'auto' }), 'gpu'),
        seg([{ value: 'fastest', label: t('prof.speedFastest') }, { value: 'balanced', label: t('prof.speedBalanced') }, { value: 'quality', label: t('prof.speedQuality') }], p.speed, (v) => update({ speed: v })),
        el('div', { class: 'hint' }, t(`prof.modeHint.${p.hwMode}`))
      );
      if (p.hwMode === 'gpu' && encName && !hw && p.vcodec !== 'none' && p.vcodec !== 'copy') mode.append(el('div', { class: 'hint', style: 'color:var(--warn)' }, t('prof.noGpuForCodec')));
      root.append(mode);

      /* format */
      const contItems = F.CONTAINER_ORDER.map((c) => ({ value: c, label: F.CONTAINERS[c].label }));
      const vItems = F.compatibleVideo(p.container).map((v) => ({ value: v, label: codecLabel('v', v) }));
      const encs = availableEncoders(p.vcodec, caps);
      const fmt = el('div', { class: 'section' }, el('h3', null, t('prof.format')),
        el('div', { class: 'grid2' },
          field(t('prof.container'), select(contItems, p.container, (v) => update({ container: v }))),
          field(t('prof.vcodec'), select(vItems, p.vcodec, (v) => update({ vcodec: v, encoderPref: 'auto' }), { disabled: C.audioOnly })),
          encs.length ? field(t('prof.encoder'), select([{ value: 'auto', label: t('prof.encoderAuto') }].concat(encs.map((n) => ({ value: n, label: encLabel(n) }))), p.encoderPref, (v) => update({ encoderPref: v })), 'span2') : null
        ));
      root.append(fmt);

      /* video */
      if (!C.audioOnly && p.vcodec !== 'none' && p.vcodec !== 'copy') {
        // Media Foundation encoders (VC-1 / WMV 9) use a percentage quality scale
        const def = encName && vendorOf(encName) === 'mf' ? Object.assign({}, F.VIDEO_CODECS[p.vcodec], { crf: F.VIDEO_CODECS.vc1.crf, range: F.VIDEO_CODECS.vc1.range, qualityIsPercent: true }) : F.VIDEO_CODECS[p.vcodec];
        const resItems = F.RESOLUTIONS.map((r) => ({ value: r.id, label: r.id === 'original' ? t('prof.resOriginal') : r.id === 'custom' ? t('prof.custom') : r.id }));
        const sec = el('div', { class: 'section' }, el('h3', null, t('prof.video')));
        const keep = check(t('prof.keepRes'), p.keepOriginalRes, (v) => update({ keepOriginalRes: v, resolution: v ? 'original' : (p.resolution === 'original' ? '1080p' : p.resolution) }));
        sec.append(keep);
        sec.append(el('div', { class: 'grid3' },
          field(t('prof.resolution'), select(resItems, p.keepOriginalRes ? 'original' : p.resolution, (v) => update({ resolution: v, keepOriginalRes: v === 'original' }), { disabled: p.keepOriginalRes })),
          field(t('prof.width'), numInput(p.width, (v) => update({ width: v, resolution: 'custom', keepOriginalRes: false }), { min: 16, max: 16384, step: 2, placeholder: t('prof.auto'), disabled: p.keepOriginalRes })),
          field(t('prof.height'), numInput(p.height, (v) => update({ height: v, resolution: 'custom', keepOriginalRes: false }), { min: 16, max: 16384, step: 2, placeholder: t('prof.auto'), disabled: p.keepOriginalRes }))
        ));
        const aspItems = F.ASPECTS.map((a) => ({ value: a, label: a === 'original' ? t('prof.original') : a === 'custom' ? t('prof.custom') : a }));
        sec.append(el('div', { class: 'grid3' },
          field(t('prof.aspect'), select(aspItems, p.aspect, (v) => update({ aspect: v }))),
          p.aspect === 'custom' ? field(t('prof.aspectCustom'), (() => { const i = el('input', { type: 'text', value: p.aspectCustom, placeholder: '16:9' }); i.addEventListener('change', () => update({ aspectCustom: i.value })); return i; })()) : null,
          field(t('prof.aspectMode'), select([{ value: 'pad', label: t('prof.pad') }, { value: 'crop', label: t('prof.crop') }, { value: 'stretch', label: t('prof.stretch') }], p.aspectMode, (v) => update({ aspectMode: v }), { disabled: p.aspect === 'original' }), p.aspect === 'custom' ? '' : 'span2')
        ));
        const fpsItems = F.FRAMERATES.map((f) => ({ value: f, label: f === 'original' ? t('prof.original') : f === 'custom' ? t('prof.custom') : `${f} fps` }));
        sec.append(el('div', { class: 'grid3' },
          field(t('prof.fps'), select(fpsItems, p.fps, (v) => update({ fps: v }))),
          p.fps === 'custom' ? field(t('prof.fpsCustom'), numInput(p.fpsCustom, (v) => update({ fpsCustom: v }), { min: 1, max: 480, step: 0.001 })) : null,
          field(t('prof.fpsMode'), seg([{ value: 'auto', label: t('prof.auto') }, { value: 'cfr', label: 'CFR' }, { value: 'vfr', label: 'VFR' }], p.fpsMode, (v) => update({ fpsMode: v })), p.fps === 'custom' ? '' : 'span2')
        ));
        sec.append(el('div', { class: 'hint' }, t('prof.fpsHint')));
        // bitrate
        sec.append(field(t('prof.bitrate'), seg([{ value: 'auto', label: t('prof.bitrateAuto') }, { value: 'manual', label: t('prof.bitrateManual') }], p.bitrateMode, (v) => update({ bitrateMode: v }))));
        if (p.bitrateMode === 'auto') {
          const qItems = ['veryhigh', 'high', 'medium', 'low', 'verylow', 'custom'].map((q) => ({ value: q, label: q === 'custom' ? t('prof.qualityCustom', { range: `${def.range[0]}–${def.range[1]}` }) : `${t(`q.${q}`)} (${def.qualityIsPercent ? '' : 'CRF/CQ '}${def.crf[q]}${def.qualityIsPercent ? ' %' : ''})` }));
          sec.append(el('div', { class: 'grid2' },
            field(t('prof.quality'), select(qItems, p.quality, (v) => update({ quality: v }))),
            p.quality === 'custom' ? field(t('prof.qualityValue'), numInput(p.qualityValue, (v) => update({ qualityValue: v }), { min: def.range[0], max: def.range[1] })) : null
          ));
          // F006: say what value 0 really does with the chosen encoder (bit-exact lossless or only the best quality)
          if (p.quality === 'custom' && String(p.qualityValue).trim() !== '' && Number(p.qualityValue) === 0 && def.range[0] === 0 && encName) {
            const lossless0 = ['libx264', 'libsvtav1', 'libvpx-vp9', 'libvpx_vp9', 'libaom-av1'].includes(encName);
            const aom10 = encName === 'libaom-av1' && p.bitDepth !== '8';
            if (aom10) sec.append(el('div', { class: 'hint', style: 'color:var(--warn)' }, t('prof.q0AomWarn')));
            else sec.append(el('div', { class: 'hint' }, t(lossless0 ? 'prof.q0Lossless' : 'prof.q0Best')));
          }
        } else {
          sec.append(el('div', { class: 'grid3' },
            field(t('prof.rc'), seg([{ value: 'cbr', label: 'CBR' }, { value: 'vbr', label: 'VBR' }], p.rateControl, (v) => update({ rateControl: v }))),
            field(t('prof.vbitrate'), numInput(p.videoBitrate, (v) => update({ videoBitrate: Number(v) || 4000 }), { min: 50, max: 800000, step: 100 })),
            p.rateControl === 'vbr' ? field(t('prof.maxBitrate'), numInput(p.maxBitrate, (v) => update({ maxBitrate: v }), { min: 0, max: 1000000, step: 100, placeholder: t('prof.auto') })) : null
          ));
          if (p.vcodec === 'apv') sec.append(el('div', { class: 'hint' }, t('prof.apvAbr')));
          // F008: encoders that cannot pad a CBR stream with filler data
          if (p.rateControl === 'cbr' && encName && /^(libsvtav1|libaom-av1|librav1e|libvpx|libvpx-vp9|libvpx_vp8|libvpx_vp9|wmv2|liboapv)$/.test(encName)) sec.append(el('div', { class: 'hint' }, t('prof.cbrNoFill')));
        }
        if (def.forcePix) sec.append(el('div', { class: 'hint' }, t('prof.apvDepth')));
        else if (def.tenBit) {
          sec.append(field(t('prof.bitDepth'), seg([{ value: 'auto', label: t('prof.bitAuto') }, { value: '8', label: '8 Bit' }, { value: '10', label: '10 Bit' }], p.bitDepth, (v) => update({ bitDepth: v }))));
        }
        root.append(sec);
      } else if (p.vcodec === 'copy') {
        root.append(el('div', { class: 'section' }, el('h3', null, t('prof.video')), el('div', { class: 'hint' }, t('prof.copyHint'))));
      }

      /* audio */
      const aItems = F.compatibleAudio(p.container).map((a) => ({ value: a, label: codecLabel('a', a) }));
      const asec = el('div', { class: 'section' }, el('h3', null, t('prof.audio')));
      asec.append(field(t('prof.acodec'), select(aItems, p.acodec, (v) => update({ acodec: v, audioBitrate: 'auto' }))));
      const adef = F.AUDIO_CODECS[p.acodec];
      if (adef && !adef.special) {
        const g = el('div', { class: 'grid2' });
        if (!adef.lossless) {
          g.append(field(t('prof.abitrate'), select([{ value: 'auto', label: `${t('prof.auto')} · ${adef.def}k` }].concat(adef.bitrates.map((b) => ({ value: String(b), label: `${b} kbit/s` }))), p.audioBitrate, (v) => update({ audioBitrate: v }))));
        }
        const rates = ['auto'].concat((adef.rates || []).map(String));
        g.append(field(t('prof.samplerate'), select(rates.map((r) => ({ value: r, label: r === 'auto' ? t('prof.auto') : `${(Number(r) / 1000).toLocaleString()} kHz` })), p.sampleRate, (v) => update({ sampleRate: v }))));
        const chs = F.CHANNELS.filter((c) => c === 'auto' || !adef.maxCh || Number(c) <= adef.maxCh).filter((c) => c === 'auto' || !adef.minCh || Number(c) >= adef.minCh);
        // F010: say how far "Automatic" goes when the codec cannot keep every source layout
        const chMax = adef.maxCh && adef.maxCh < 8 ? t(`ch.${adef.maxCh}`) : null;
        const chMaxShort = adef.maxCh === 6 ? '5.1' : chMax;
        g.append(field(t('prof.channels'), select(chs.map((c) => ({ value: c, label: c === 'auto' ? (chMax ? t('prof.chAutoMax', { ch: chMaxShort }) : t('prof.auto')) : t(`ch.${c}`) })), p.channels, (v) => update({ channels: v }))));
        const chHint = chMax && adef.maxCh > (adef.minCh || 1) ? el('div', { class: 'hint' }, t('prof.chLimitHint', { codec: adef.label.replace(/ \(.*\)$/, ''), ch: chMax })) : null;
        if (['pcm', 'alac'].includes(p.acodec)) {
          g.append(field(t('prof.pcmDepth'), select([{ value: '16', label: '16 Bit' }, { value: '24', label: '24 Bit' }].concat(p.acodec === 'pcm' && p.container !== 'm2ts' ? [{ value: '32f', label: '32 Bit Float' }] : []), p.pcmDepth, (v) => update({ pcmDepth: v }))));
        }
        asec.append(g);
        if (chHint) asec.append(chHint);
        if (adef.ext) asec.append(el('div', { class: 'hint' }, t('prof.heaacHint')));
      }
      if (opts.showOutput) {
        asec.append(el('div', { class: 'row', style: 'gap:16px' },
          (p.acodec !== 'none' && !(adef && adef.ext)) ? check(t('prof.allTracks'), p.allAudioTracks, (v) => update({ allAudioTracks: v })) : null,
          p.container === 'mkv' ? check(t('prof.subs'), p.copySubtitles, (v) => update({ copySubtitles: v })) : null,
          check(t('prof.metadata'), p.copyMetadata, (v) => update({ copyMetadata: v }))
        ));
      }
      root.append(asec);

      /* output */
      if (opts.showOutput) {
        const s = opts.getSettings();
        const dirIn = el('input', { type: 'text', value: s.outputDir || '', placeholder: t('out.dirPlaceholder') });
        dirIn.addEventListener('change', () => { opts.setSettings({ outputDir: dirIn.value.trim() }); });
        const browse = el('button', { class: 'btn', type: 'button' }, t('common.browse'));
        browse.onclick = async () => {
          const d = await window.vk.chooseDir(s.outputDir || undefined);
          if (d) { opts.setSettings({ outputDir: d }); render(); }
        };
        const clr = el('button', { class: 'btn ghost icon', type: 'button', title: t('out.useInput') }, VK.icon('x'));
        clr.onclick = () => { opts.setSettings({ outputDir: '' }); render(); };
        const suffix = el('input', { type: 'text', value: s.fileSuffix || '' });
        suffix.addEventListener('change', () => opts.setSettings({ fileSuffix: suffix.value }));
        const osec = el('div', { class: 'section' }, el('h3', null, t('out.title')),
          field(t('out.dir'), el('div', { class: 'inline-input' }, dirIn, browse, clr)),
          el('div', { class: 'hint' }, s.outputDir ? t('out.dirSet') : t('out.dirEmpty')),
          check(t('out.keepStructure'), s.keepFolderStructure, (v) => opts.setSettings({ keepFolderStructure: v })),
          el('div', { class: 'grid2' },
            field(t('out.suffix'), suffix),
            field(t('out.collision'), select([{ value: 'rename', label: t('out.rename') }, { value: 'overwrite', label: t('out.overwrite') }, { value: 'skip', label: t('out.skip') }], s.collision, (v) => opts.setSettings({ collision: v }))))
        );
        root.append(osec);
      }
      if (opts.onRender) opts.onRender(p);
    }
    render();
    return { render };
  }

  window.VKProfile = { mount, resolveEncoder, availableEncoders, vendorOf, codecLabel };
})();
