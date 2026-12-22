'use strict';
/*
 * Test of the remote access with real conversions: node test/remote-test.js
 * Uses FFmpeg from PATH (or VK_BIN_DIR); nothing leaves the machine.
 */
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');
const { create } = require('./remote-env');
const cert = require('../src/main/remote/cert');
const netinfo = require('../src/main/remote/netinfo');
const winconf = require('../src/main/remote/winconf');
const { Devices } = require('../src/main/remote/devices');
const { safeName } = require('../src/main/remote/inbox');
const P = require('../src/main/remote/profile');

const WORK = process.env.VK_TEST_DIR || path.join(os.tmpdir(), 'vk-remote-tests');
let ok = 0, failed = 0;
function check(name, cond, info) {
  if (cond) { ok++; console.log(`  ok  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? `  → ${JSON.stringify(info)}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  const env = await create(WORK);
  const { hub, queue, settings, ff } = env;
  const V = path.join(WORK, 'videos');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=4', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(V, 'Übung 1.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=25', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=25', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(V, 'Urlaub', 'Lang.mov')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=300:r=44100:d=3', path.join(V, 'Urlaub', 'Ton.wav')]);
  fs.writeFileSync(path.join(V, 'Notiz.txt'), 'x');
  fs.writeFileSync(path.join(V, 'Urlaub', 'kaputt.mp4'), 'kein Video');
  fs.writeFileSync(path.join(WORK, 'geheim.mp4'), 'x');
  try { fs.symlinkSync(path.join(WORK, 'geheim.mp4'), path.join(V, 'Link.mp4')); } catch (_) { /* needs rights on Windows */ }

  console.log('Building blocks');
  check('address kinds', ['192.168.1.5', '10.1.2.3', '172.20.0.1', '169.254.1.1'].every((a) => netinfo.classify(a) === 'lan') && netinfo.classify('100.101.102.103') === 'tailscale'
    && netinfo.classify('::ffff:192.168.0.2') === 'lan' && ['8.8.8.8', '172.32.0.1', '100.128.0.1', '::1', '1.2.3.999', ''].every((a) => netinfo.classify(a) === 'other'));
  check('file names', safeName('../../a:b?.mp4') === 'a_b_.mp4' && safeName('C:\\x\\CON.mp4') === 'Video_CON.mp4' && safeName('..mp4').endsWith('.mp4') && safeName('ä 1.MP4') === 'ä 1.MP4', [safeName('../../a:b?.mp4'), safeName('..mp4')]);
  const tls = cert.ensure(path.join(WORK, 'data', 'remote'));
  const x = new crypto.X509Certificate(tls.cert);
  check('certificate', x.subject === 'CN=Videokonverter' && x.verify(x.publicKey) && !x.ca && new Date(x.validTo).getFullYear() > 2040 && cert.ensure(path.join(WORK, 'data', 'remote')).fingerprint === tls.fingerprint, [x.subject, x.validTo]);
  check('firewall command', /remoteip=LocalSubnet,100\.64\.0\.0\/10/.test(winconf.commands('C:\\Prog (x)\\a.exe', 'Test')) && !/remoteip=any/i.test(winconf.commands('x', 'Test')));
  const m = P.merge(settings.profile, { container: 'webm', vcodec: 'h264', videoBitrate: 'x; rm', quality: 'low', width: 99999, speed: 'evil', audioBitrate: '128', junk: 1, resolution: '720p' });
  check('profile is checked', m.container === 'webm' && m.vcodec === 'av1' && m.videoBitrate === 8000 && m.quality === 'low' && m.width === '' && m.speed === 'fastest' && !('junk' in m) && m.keepOriginalRes === false && m.acodec === 'opus', m);
  const dv = new Devices(path.join(WORK, 'dev.json'));
  const c1 = dv.openPairing();
  for (let i = 0; i < 10; i++) dv.pair('falsch', 'x');
  check('pairing closes after 10 wrong codes', dv.pair(c1, 'x') === null && dv.secondsLeft() === 0);

  console.log('Server');
  check('starts', await hub.start(), hub.error);
  const port = hub.server.port;
  let token = '';
  const agent = new https.Agent({ keepAlive: true, rejectUnauthorized: false });
  function call(method, p, body, headers = {}) {
    return new Promise((resolve, reject) => {
      const data = Buffer.isBuffer(body) ? body : body ? Buffer.from(JSON.stringify(body)) : method === 'POST' ? Buffer.from('{}') : null;
      const r = https.request({ host: '127.0.0.1', port, path: `/api/v1${p}`, method, agent, headers: Object.assign(token ? { Authorization: `Bearer ${token}` } : {}, data ? { 'Content-Length': data.length } : {}, headers) }, (res) => {
        const fp = crypto.createHash('sha256').update(res.socket.getPeerCertificate().raw || '').digest('base64url');
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          let json = null;
          try { json = JSON.parse(raw.toString()); } catch (_) { /* binary */ }
          resolve({ status: res.statusCode, json, raw, headers: res.headers, fp });
        });
        res.on('error', reject);
      });
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
  }
  const get = (p, h) => call('GET', p, null, h);
  const post = (p, b, h) => call('POST', p, b, h);
  async function until(fn, ms = 60000) {
    const end = Date.now() + ms;
    let st;
    for (;;) { st = (await get('/state')).json; const v = fn(st); if (v) return v === true ? st : v; if (Date.now() > end) return null; await sleep(150); }
  }

  let r = await get('/hello');
  check('hello and certificate', r.status === 200 && r.json.app === 'videokonverter' && r.fp === tls.fingerprint, r);
  check('nothing without key', (await get('/state')).status === 401 && (await get('/library')).status === 401 && (await post('/action/start')).status === 401);
  const pairing = await hub.openPairing();
  const link = JSON.parse(Buffer.from(pairing.link.split('d=')[1], 'base64url').toString());
  check('QR content', link.v === 1 && link.p === port && link.f === tls.fingerprint && link.c.length >= 20 && pairing.link.length < 700, link);
  check('wrong code', (await post('/pair', { code: 'nein', device: 'x' })).json.error === 'pairing_failed');
  r = await post('/pair', { code: link.c, device: 'Test\u0000gerät' });
  check('pairing', r.status === 200 && r.json.token.length > 40, r.json);
  token = r.json.token;
  check('code only once', (await post('/pair', { code: link.c, device: 'x' })).status === 403);
  check('key is not stored', !fs.readFileSync(path.join(WORK, 'data', 'remote', 'devices.json'), 'utf8').includes(token));

  let st = (await get('/state')).json;
  check('state', st.status === 'idle' && st.items.length === 0 && st.route === 'local' && st.roots[0].name === 'videos' && st.settings.profile.container === 'mp4', st);
  const o = (await get('/options')).json;
  check('options', o.containers.length === 17 && o.video.find((v) => v.id === 'h264').available && o.presets.some((p) => p.own && p.name === 'Für die Oma' && p.profile.resolution === '480p') && o.rev === st.options_rev, o.presets.slice(-1));
  const t0 = Date.now();
  await get(`/state?since=${st.rev}&wait=1`);
  check('long poll waits', Date.now() - t0 >= 950);
  r = await get('/options', { 'Accept-Encoding': 'gzip' });
  check('compressed answers', r.headers['content-encoding'] === 'gzip' && JSON.parse(require('zlib').gunzipSync(r.raw)).rev === o.rev);
  const lp = get(`/state?since=${st.rev}&wait=20`);
  setTimeout(() => post('/settings', { parallel: 2, profile: { quality: 'medium' }, after: 'format c:' }), 200);
  r = await lp;
  check('long poll answers at once', r.json.settings.parallel === 2 && r.json.settings.profile.quality === 'medium' && r.json.settings.after === 'nothing' && settings.parallelJobs === 2, r.json.settings);

  console.log('Upload');
  const src = fs.readFileSync(path.join(V, 'Übung 1.mp4'));
  const up = (id, name, off, buf, more = '') => post(`/upload?id=${id}&name=${encodeURIComponent(name)}&offset=${off}&size=${src.length}${more}`, buf, { 'Content-Type': 'application/octet-stream' });
  check('refuses other files', (await get('/upload?id=abcdefgh&name=a.exe&size=5')).json.error === 'unsupported_type' && (await get('/upload?id=abcdefgh&name=a.mp4&size=0')).json.error === 'empty_file');
  check('new upload', (await get(`/upload?id=upload-0001&name=a.mp4&size=${src.length}`)).json.received === 0);
  // connection breaks in the middle
  await new Promise((resolve) => {
    const q = https.request({ host: '127.0.0.1', port, method: 'POST', rejectUnauthorized: false, path: `/api/v1/upload?id=upload-0001&name=a.mp4&offset=0&size=${src.length}`, headers: { Authorization: `Bearer ${token}`, 'Content-Length': src.length } });
    q.on('error', resolve); q.on('close', resolve);
    q.write(src.subarray(0, 100000), () => setTimeout(() => q.destroy(), 300));
  });
  await sleep(300);
  r = await get(`/upload?id=upload-0001&name=a.mp4&size=${src.length}`);
  const have = r.json.received;
  check('keeps the received part', have > 0 && have < src.length, r.json);
  check('gap is refused', (await up('upload-0001', 'a.mp4', have + 5, src.subarray(have + 5))).json.error === 'bad_offset');
  const prof = encodeURIComponent(JSON.stringify({ container: 'mkv', vcodec: 'h264', acodec: 'mp3', resolution: '360p', quality: 'low' }));
  r = await up('upload-0001', 'Mein Vidéo ä.mp4', have, src.subarray(have), `&start=0&profile=${prof}`);
  check('continues and adds a held job', r.status === 200 && r.json.id, r.json);
  const id1 = r.json.id;
  r = await up('upload-0001', 'Mein Vidéo ä.mp4', 0, src);
  check('PC waits with sleep and shutdown', hub.receiving() && hub.transfers === 0, hub.transfers);
  check('no double job', r.json.duplicate === true && r.json.id === id1 && queue.jobs.length === 1, r.json);
  st = (await get('/state')).json;
  let it = st.items[0];
  check('job data', it.state === 'held' && it.phone && it.name === 'Mein Vidéo ä.mp4' && it.target === 'MKV · H.264 · MP3' && it.source_info === '640×360 · H264' && st.status === 'paused', it);
  const junk = crypto.randomBytes(5000);
  r = await post(`/upload?id=upload-junk&name=x.mp4&offset=0&size=5000`, junk);
  check('unreadable video is refused and deleted', r.status === 415 && r.json.error === 'not_readable' && fs.readdirSync(path.join(WORK, 'data', 'remote', 'inbox')).length === 1, r.json);
  await post(`/items/${id1}/resume`);
  st = await until((s) => s.items.every((i) => i.state === 'done') && s);
  it = st && st.items[0];
  check('conversion', it && it.result && it.output === 'Mein Vidéo ä_konvertiert.mkv' && it.size_out > 1000 && fs.existsSync(path.join(WORK, 'out', it.output)), it || (await get('/state')).json.items);

  console.log('Files');
  const lib = (await get('/library')).json.files;
  check('results', lib.length === 1 && lib[0].key === it.result && lib[0].video && lib[0].phone && lib[0].duration > 3.8, lib);
  const whole = fs.readFileSync(path.join(WORK, 'out', it.output));
  r = await get(`/files/${it.result}`);
  check('download', r.raw.equals(whole) && r.headers['content-type'] === 'video/x-matroska' && r.headers['content-disposition'].includes('Mein%20Vid%C3%A9o%20%C3%A4_konvertiert.mkv'), r.headers);
  r = await get(`/files/${it.result}`, { Range: 'bytes=1000-1999' });
  check('part of a file', r.status === 206 && r.raw.equals(whole.subarray(1000, 2000)) && r.headers['content-range'] === `bytes 1000-1999/${whole.length}`);
  r = await get(`/files/${it.result}`, { Range: 'bytes=-10' });
  check('end of a file', r.raw.equals(whole.subarray(whole.length - 10)));
  check('range behind the end', (await get(`/files/${it.result}`, { Range: `bytes=${whole.length}-` })).status === 416);
  check('changed file is sent completely', (await get(`/files/${it.result}`, { Range: 'bytes=5-', 'If-Range': '"alt"' })).status === 200);
  check('unknown key', (await get('/files/0123456789abcdef0123456789abcdef')).status === 404 && (await get('/files/..%2F..%2Fdevices.json')).status === 404);
  r = await get(`/thumb?file=${it.result}`);
  check('preview picture', r.status === 200 && r.raw[0] === 0xff && r.raw[1] === 0xd8 && r.raw.length > 500, r.status);
  check('preview of the job', (await get(`/thumb?job=${id1}`)).status === 200);

  console.log('Shared folders');
  r = await get('/browse?root=0');
  check('folder list', r.json.folders.some((f) => f.name === 'Urlaub') && r.json.files.map((f) => f.name).includes('Übung 1.mp4') && !r.json.files.some((f) => f.name === 'Notiz.txt'), r.json);
  check('leaves no way out', (await get('/browse?root=0&path=..')).json.error === 'forbidden' && (await get(`/browse?root=0&path=${encodeURIComponent(WORK)}`)).json.error === 'forbidden' && (await get('/browse?root=1')).status === 404);
  if (fs.existsSync(path.join(V, 'Link.mp4'))) check('links outside are refused', (await post('/convert', { root: 0, paths: ['Link.mp4'] })).json.error === 'forbidden');
  check('preview from the folder', (await get(`/thumb?root=0&path=${encodeURIComponent('Urlaub/Lang.mov')}`)).status === 200 && (await get(`/thumb?root=0&path=${encodeURIComponent('Urlaub/Ton.wav')}`)).status === 404);
  await post('/settings', { parallel: 1 });
  r = await post('/convert', { root: 0, paths: ['Urlaub'], profile: { container: 'mp4', vcodec: 'h264', acodec: 'aac', speed: 'quality', quality: 'veryhigh', fpsMode: 'cfr' } });
  check('converts a folder', r.json.accepted === 3, r.json);
  st = await until((s) => s.preparing === 0 && s.items.length === 4 && s.items.some((i) => i.state === 'running' && i.progress > 0) && s);
  check('progress', !!st, (await get('/state')).json.items);
  const run = st.items.find((i) => i.state === 'running');
  const bad = st.items.find((i) => i.name === 'kaputt.mp4');
  check('unreadable file is reported', bad && bad.state === 'error' && bad.error === 'PROBE_FAILED' && !bad.phone && bad.folder === 'Urlaub', bad);
  await post(`/items/${run.id}/pause`);
  st = (await get('/state')).json;
  check('pause of a running job', st.items.find((i) => i.id === run.id).state === 'paused', st.items);
  await post(`/items/${run.id}/resume`);
  await post(`/items/${run.id}/cancel`);
  st = await until((s) => s.items.find((i) => i.id === run.id).state === 'canceled' && s);
  check('cancel', !!st);
  await until((s) => s.status === 'idle');
  check('wrong state', (await post(`/items/${run.id}/pause`)).json.error === 'wrong_state' && (await post('/items/gibtsnicht/pause')).json.error === 'unknown_item' && (await post(`/items/${run.id}/format`)).status === 404);
  r = await post(`/items/${id1}/again`, { profile: { container: 'mp3' } });
  st = await until((s) => { const j = s.items.find((i) => i.id === r.json.id); return j && j.state === 'done' && j; });
  check('again with other settings', st && st.target === 'MP3' && st.output.endsWith('.mp3'), st || (await get('/state')).json.items.slice(-1));
  st = (await get('/state')).json;
  const held = [];
  for (const n of ['mp3', 'wav']) held.push((await post(`/items/${id1}/again`, { profile: { container: n }, start: false })).json.id);
  await post(`/items/${id1}/up`);
  await post(`/items/${held[1]}/up`);
  st = (await get('/state')).json;
  check('order of waiting jobs', st.items.findIndex((i) => i.id === held[1]) < st.items.findIndex((i) => i.id === held[0]) && st.counts.held === 2, st.items.map((i) => [i.output, i.state]));
  for (const id of held) await post(`/items/${id}/cancel`);
  await post('/action/clear_finished');
  await sleep(200);
  st = (await get('/state')).json;
  check('clear list, results stay', st.items.length === 0 && (await get('/library')).json.files.length === 3, (await get('/library')).json.files.map((f) => f.name));
  hub.cleanInbox();
  const left = fs.readdirSync(path.join(WORK, 'data', 'remote', 'inbox'));
  for (const d of left) fs.utimesSync(path.join(WORK, 'data', 'remote', 'inbox', d), new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  hub.cleanInbox();
  check('received originals are deleted', fs.readdirSync(path.join(WORK, 'data', 'remote', 'inbox')).length === 0);

  console.log('Protection');
  check('bad requests', (await post('/convert', { root: 0, paths: [] })).status === 400 && (await call('POST', '/settings', Buffer.from('{kaputt'))).status === 400 && (await get('/nichts')).status === 404 && (await get('/__proto__')).status === 404 && (await get('/constructor')).status === 404);
  settings.remoteLan = false; settings.remoteTailscale = false;
  check('routes can be switched off', !hub.routeAllowed('lan') && !hub.routeAllowed('tailscale') && !hub.routeAllowed('other') && hub.routeAllowed('local'));
  settings.remoteLan = true; settings.remoteTailscale = true;
  const own = (await netinfo.addresses()).lan[0];
  if (own) {
    const probeRoute = () => new Promise((resolve) => { const s = net.connect(port, own); s.on('error', () => resolve('closed')); s.on('close', () => resolve('closed')); setTimeout(() => { resolve('open'); s.destroy(); }, 600); });
    settings.remoteLan = false;
    const closed = await probeRoute();
    settings.remoteLan = true;
    check('blocked before TLS', closed === 'closed' && (await probeRoute()) === 'open', closed);
  }
  const wait = get(`/state?since=${(await get('/state')).json.rev}&wait=20`);
  await sleep(200);
  hub.removeDevice(hub.devices.list[0].id);
  check('removed device is out at once', (await wait).status === 401);
  const good = token;
  for (let i = 0; i < 32; i++) { token = `falsch${i}`; r = await get('/state'); }
  check('guessing is slowed down', r.status === 429, r.status);
  token = good;
  await hub.stop();
  check('server is off', await new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); resolve(false); }); s.on('error', () => resolve(true)); }));

  console.log(`\n${ok} ok, ${failed} failed`);
  agent.destroy();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
