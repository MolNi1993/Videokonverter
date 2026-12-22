'use strict';
/*
 * Self-signed TLS certificate for remote access. The Android app trusts no certificate authority but exactly this
 * certificate: its SHA-256 fingerprint is part of the QR code and checked on every connection.
 * Node.js can create keys but no certificates, so the few X.509 structures needed are written here.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
}
const seq = (...p) => der(0x30, ...p);
const oid = (hex) => der(0x06, Buffer.from(hex, 'hex'));
const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));

function time(d) {
  const p = (n, l = 2) => String(n).padStart(l, '0');
  const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? der(0x17, Buffer.from(p(y % 100) + rest)) : der(0x18, Buffer.from(y + rest));
}

function create(commonName) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // positive and without leading zero
  const name = seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(commonName)))));
  const day = 86400000;
  const extensions = der(0xa3, seq(
    seq(oid('551d13'), der(0x01, Buffer.from([255])), der(0x04, seq())), // basicConstraints: not a CA
    seq(oid('551d11'), der(0x04, seq(der(0x82, Buffer.from('videokonverter.local'))))) // subjectAltName
  ));
  const tbs = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ECDSA_SHA256, name,
    seq(time(new Date(Date.now() - 2 * day)), time(new Date(Date.now() + 20 * 365 * day))), name,
    publicKey.export({ type: 'spki', format: 'der' }), extensions);
  const cert = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  const pem = `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { cert: pem, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** Returns { cert, key, fingerprint }; creates both files on first use. */
function ensure(dir) {
  const cf = path.join(dir, 'cert.pem'), kf = path.join(dir, 'key.pem');
  let pair = null;
  try {
    pair = { cert: fs.readFileSync(cf, 'utf8'), key: fs.readFileSync(kf, 'utf8') };
    if (!new crypto.X509Certificate(pair.cert).checkPrivateKey(crypto.createPrivateKey(pair.key))) pair = null;
  } catch (_) { pair = null; }
  if (!pair) {
    pair = create('Videokonverter');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(kf, pair.key, { mode: 0o600 });
    fs.writeFileSync(cf, pair.cert);
  }
  pair.fingerprint = crypto.createHash('sha256').update(new crypto.X509Certificate(pair.cert).raw).digest('base64url');
  return pair;
}

module.exports = { ensure };
