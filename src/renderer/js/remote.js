/* Page "Remote access": server switch, pairing with QR code, paired devices, shared folders. */
(function () {
  const { $, el, t } = VK;
  const A = () => window.VKApp;
  const R = () => window.vk.remote;
  let st = null;        // last status of the main process
  let pairing = null;   // { link, qr, until }
  let expired = false;
  let firewall = null;  // true | false | null (unknown)
  let firewallBusy = false;
  let visible = false;
  let clock = null;

  const save = (patch) => { A().saveSettings(patch); };
  function check(label, on, fn, cls) {
    const i = el('input', { type: 'checkbox' });
    i.checked = !!on;
    i.onchange = () => fn(i.checked, i);
    return el('label', { class: `check${cls ? ` ${cls}` : ''}` }, i, el('span', null, label));
  }
  function button(icon, label, fn, cls) {
    const b = el('button', { class: `btn${cls ? ` ${cls}` : ''}`, type: 'button' }, icon ? VK.icon(icon) : null, el('span', null, label));
    b.onclick = fn;
    return b;
  }
  function section(title, ...kids) { return el('div', { class: 'panel' }, el('div', { class: 'section' }, title ? el('h3', null, title) : null, ...kids)); }
  const ltr = (text) => el('bdi', { dir: 'ltr' }, text);

  function stateLine() {
    if (!A().settings.remoteEnabled) return el('div', { class: 'remote-state' }, t('rem.off'));
    if (st.error) return el('div', { class: 'remote-state err' }, st.error === 'port_in_use' ? t('rem.portInUse', { port: st.port }) : t('rem.startFailed'));
    return el('div', { class: `remote-state${st.running ? ' on' : ''}` }, st.running ? t('rem.active', { port: st.port }) : t('rem.starting'));
  }

  function switchPanel() {
    const s = A().settings;
    const port = el('input', { type: 'number', min: 1024, max: 65535, value: s.remotePort, style: 'width:110px' });
    port.onchange = () => {
      const v = Math.round(Number(port.value));
      if (v >= 1024 && v <= 65535) { closePairing(); save({ remotePort: v }); } else port.value = s.remotePort;
    };
    return section(null,
      el('p', { class: 'remote-text' }, t('rem.intro')),
      VK.state.edition.remoteAppUrl ? el('div', { class: 'row' }, button('external', t('rem.getApp'), () => window.vk.openLink('remoteApp'))) : null,
      check(t('rem.enable'), s.remoteEnabled, (v) => { if (!v) closePairing(); save({ remoteEnabled: v }); render(); }, 'remote-switch'),
      stateLine(),
      el('label', { class: 'field', style: 'align-self:flex-start' }, el('span', null, t('rem.port')), port));
  }

  function pairPanel() {
    const box = section(t('rem.pairNew'));
    const sec = box.firstChild;
    if (!st.running) { sec.append(el('p', { class: 'remote-text' }, t('rem.pairNeedsOn'))); return box; }
    const show = async () => {
      expired = false;
      const p = await R().pair();
      if (p) pairing = { link: p.link, qr: p.qr, until: Date.now() + p.seconds * 1000 };
      render();
    };
    if (!pairing) {
      sec.append(el('p', { class: 'remote-text' }, expired ? t('rem.expired') : t('rem.pairHint')), el('div', { class: 'row' }, button('phone', t(expired ? 'rem.showNewQr' : 'rem.showQr'), show, 'primary')));
      return box;
    }
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${pairing.qr.n} ${pairing.qr.n}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', pairing.qr.d);
    path.setAttribute('fill', '#000');
    svg.append(path);
    sec.append(el('div', { class: 'remote-qr' }, svg, el('div', null,
      el('p', { class: 'remote-text', id: 'remoteClock' }, clockText()),
      button('copy', t('rem.copyCode'), async () => { try { await navigator.clipboard.writeText(pairing.link); VK.toast(t('rem.copied')); } catch (_) { /* ignore */ } }),
      el('div', { class: 'hint' }, t('rem.copyHint')))));
    return box;
  }
  function clockText() {
    const s = Math.max(0, Math.ceil((pairing.until - Date.now()) / 1000));
    return t('rem.scanHint', { time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` });
  }
  function closePairing() { if (pairing) { pairing = null; R().closePair(); } }

  function devicesPanel() {
    const list = el('div', { class: 'remote-list' });
    const route = { lan: t('rem.wifi'), tailscale: 'Tailscale', local: 'localhost' };
    for (const d of st.devices) {
      const when = new Date(d.lastSeen).toLocaleString(VK.state.lang === 'ar' || VK.state.lang === 'ur' ? 'en-GB' : VK.state.lang, { dateStyle: 'short', timeStyle: 'short' });
      list.append(el('div', null, VK.icon('phone'), el('span', { class: 'grow', title: d.name }, el('bdi', null, d.name)),
        el('span', { class: 'hint', title: t('rem.lastSeen') }, `${when}${route[d.route] ? ` · ${route[d.route]}` : ''}`),
        (() => { const b = el('button', { class: 'btn icon ghost danger', type: 'button', title: t('rem.removeDevice') }, VK.icon('trash')); b.onclick = () => R().remove(d.id); return b; })()));
    }
    return section(t('rem.devices'), st.devices.length ? list : el('p', { class: 'remote-text' }, t('rem.noDevices')));
  }

  function routesPanel() {
    const s = A().settings;
    const route = (key, other) => (v, box) => {
      if (!v && !s[other]) { box.checked = true; VK.toast(t('rem.oneRoute'), 'err'); return; }
      closePairing();
      save({ [key]: v });
      render();
    };
    const sec = section(t('rem.routes'),
      el('div', null, check(t('rem.lan'), s.remoteLan, route('remoteLan', 'remoteTailscale')),
        el('div', { class: 'hint remote-sub' }, st.lan.length ? [`${t('rem.address', { address: '' }).trim()} `, ltr(st.lan.join(', '))] : t('rem.noLan'))),
      el('div', null, check(t('rem.tailscale'), s.remoteTailscale, route('remoteTailscale', 'remoteLan')),
        el('div', { class: 'hint remote-sub' }, st.tailscale.length ? [`${t('rem.tsOn', { address: '' }).trim()} `, ltr(st.tailscale.join(', '))] : t('rem.tsOff'))));
    const box = sec.firstChild;
    if (!st.tailscale.length) box.append(el('div', { class: 'row' }, button('external', t('rem.tsGet'), () => window.vk.openLink('tailscale'), 'ghost')));
    if (st.windows) {
      box.append(el('div', { class: 'hint' }, firewall ? t('rem.fwOk') : t('rem.fwHint')));
      if (!firewall) {
        const b = button('shield', t('rem.fwOpen'), async () => { firewallBusy = true; render(); firewall = await R().openFirewall(); firewallBusy = false; render(); });
        b.disabled = firewallBusy;
        box.append(el('div', { class: 'row' }, b));
      }
    }
    return sec;
  }

  function pcPanel() {
    const s = A().settings;
    return section(t('rem.pc'),
      check(t('rem.stayTray'), s.remoteStayTray, (v) => save({ remoteStayTray: v })),
      st.windows ? check(t('rem.autostart'), st.autostart, async (v) => { st.autostart = await R().autostart(v); render(); }) : null,
      check(t('rem.awake'), s.remoteKeepAwake, (v) => save({ remoteKeepAwake: v })));
  }

  function foldersPanel() {
    const s = A().settings;
    const roots = s.remoteFolders || st.roots;
    const set = (list) => { save({ remoteFolders: list }); st.roots = list; render(); };
    const list = el('div', { class: 'remote-list' });
    for (const f of roots) {
      const b = el('button', { class: 'btn icon ghost danger', type: 'button', title: t('common.remove') }, VK.icon('x'));
      b.onclick = () => set(roots.filter((x) => x !== f));
      list.append(el('div', null, VK.icon('folder'), el('span', { class: 'grow', title: f }, ltr(f)), b));
    }
    const add = button('folderPlus', t('convert.addFolder'), async () => { const d = await window.vk.chooseDir(roots[0]); if (d && !roots.includes(d)) set([...roots, d]); });
    const out = el('input', { type: 'text', value: s.remoteOutputDir || '', placeholder: st.outputDir, dir: 'ltr' });
    out.onchange = () => save({ remoteOutputDir: out.value.trim() });
    const pick = button(null, t('common.browse'), async () => { const d = await window.vk.chooseDir(s.remoteOutputDir || st.outputDir); if (d) { save({ remoteOutputDir: d }); render(); } });
    return section(t('rem.folders'), el('div', { class: 'hint' }, t('rem.foldersHint')), roots.length ? list : null, el('div', { class: 'row' }, add),
      el('label', { class: 'field' }, el('span', null, t('rem.output')), el('div', { class: 'inline-input' }, out, pick)));
  }

  function render() {
    const live = $('#remoteLive');
    if (st) { live.hidden = !A().settings.remoteEnabled || !(st.running || st.error); live.classList.toggle('err', !!st.error); }
    if (!visible || !st) return;
    const grid = $('#remoteGrid');
    const top = grid.closest('.page-body').scrollTop;
    grid.innerHTML = '';
    grid.append(el('div', { class: 'remote-col' }, switchPanel(), pairPanel(), devicesPanel()), el('div', { class: 'remote-col' }, routesPanel(), pcPanel(), foldersPanel()));
    grid.closest('.page-body').scrollTop = top;
  }

  async function refresh() { st = await R().status(); render(); }
  function show(on) {
    if (visible === on) return;
    visible = on;
    clearInterval(clock);
    if (!on) { closePairing(); return; }
    refresh();
    R().firewallReady().then((v) => { if (firewall !== v) { firewall = v; render(); } });
    clock = setInterval(() => {
      if (!pairing) return;
      if (Date.now() >= pairing.until) { pairing = null; expired = true; render(); return; }
      const c = document.getElementById('remoteClock');
      if (c) c.textContent = clockText();
    }, 1000);
  }
  function init() {
    window.vk.on.remoteStatus((s) => { st = s; render(); });
    window.vk.on.remotePaired((name) => { pairing = null; expired = false; VK.toast(t('rem.paired', { name })); render(); });
    refresh();
  }

  window.VKRemote = { init, render, show };
})();
