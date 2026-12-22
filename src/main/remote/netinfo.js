'use strict';
/* Own IPv4 addresses (home network, Tailscale) and classification of remote peers. */
const os = require('os');
const dgram = require('dgram');

const num = (a) => a.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const inNet = (a, net, bits) => Math.floor(num(a) / 2 ** (32 - bits)) === Math.floor(num(net) / 2 ** (32 - bits));
const LAN = [['192.168.0.0', 16], ['10.0.0.0', 8], ['172.16.0.0', 12], ['169.254.0.0', 16]];

/** 'lan' | 'tailscale' | 'local' | 'other' for an IPv4 address (also in ::ffff: notation). */
function classify(addr) {
  const a = String(addr || '').replace(/^::ffff:/i, '');
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(a) || a.split('.').some((p) => Number(p) > 255)) return 'other';
  if (inNet(a, '127.0.0.0', 8)) return 'local';
  if (inNet(a, '100.64.0.0', 10)) return 'tailscale'; // Tailscale hands out addresses from this range
  return LAN.some(([n, b]) => inNet(a, n, b)) ? 'lan' : 'other';
}

/** Address of the default route; connecting a UDP socket sends no packet. */
function primaryAddress() {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    const done = (v) => { try { s.close(); } catch (_) { /* ignore */ } resolve(v); };
    s.on('error', () => done(null));
    try { s.connect(9, '192.0.2.1', () => { let a = null; try { a = s.address().address; } catch (_) { /* ignore */ } done(a); }); } catch (_) { done(null); }
  });
}

/**
 * { lan: [...], tailscale: [...] }, best address first. Single addresses (/32) belong to VPN tunnels such as NordVPN
 * and cannot be reached from the home network; Tailscale uses /32 as well and is the exception.
 */
async function addresses() {
  const first = await primaryAddress();
  const found = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' && i.family !== 4) continue;
      const kind = classify(i.address);
      if (kind === 'tailscale' || (kind === 'lan' && !/\/32$/.test(i.cidr || ''))) found.push({ a: i.address, kind });
    }
  }
  const order = { 192: 0, 172: 1, 10: 2 };
  const rank = (x) => (x.a === first ? -1 : order[x.a.split('.')[0]] ?? 3);
  found.sort((x, y) => rank(x) - rank(y));
  const pick = (kind) => [...new Set(found.filter((x) => x.kind === kind).map((x) => x.a))];
  const lan = pick('lan');
  const good = lan.filter((a) => !a.startsWith('169.254.')); // emergency addresses only if there is nothing better
  return { lan: good.length ? good : lan, tailscale: pick('tailscale') };
}

module.exports = { classify, addresses, hostName: () => os.hostname() || 'PC' };
