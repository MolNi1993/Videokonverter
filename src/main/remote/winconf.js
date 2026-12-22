'use strict';
/* Windows Firewall rule for remote access. It admits the own network and Tailscale only, never the internet. */
const { execFile } = require('child_process');
const log = require('../logger');

const isWin = process.platform === 'win32';

/** true / false = rule for exactly this program exists or not, null = cannot be determined */
function firewallReady(exe, rule) {
  if (!isWin) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('netsh.exe', ['advfirewall', 'firewall', 'show', 'rule', `name=${rule}`, 'verbose'], { windowsHide: true, encoding: 'latin1', timeout: 20000 }, (err, out) => {
      if (err && err.code === 'ENOENT') { resolve(null); return; }
      // netsh writes in the OEM code page: letters such as "ü" in the path are compared as "any character"
      const re = new RegExp(exe.split('').map((c) => (/[A-Za-z0-9]/.test(c) ? c : c.charCodeAt(0) > 126 ? '.{1,3}' : `\\${c}`)).join(''), 'i');
      resolve(!err && re.test(String(out)));
    });
  });
}

function commands(exe, rule) {
  const n = 'netsh advfirewall firewall';
  return `${n} delete rule name="${rule}" & ${n} delete rule name=all dir=in program="${exe}" & `
    + `${n} add rule name="${rule}" dir=in action=allow protocol=TCP program="${exe}" remoteip=LocalSubnet,100.64.0.0/10 profile=any`;
}

/** Creates the rule with administrator rights; Windows asks the user. Resolves to false when refused. */
function openFirewall(exe, rule) {
  if (!isWin) return Promise.resolve(false);
  const ps = `$p = Start-Process -FilePath cmd.exe -ArgumentList '${`/c "${commands(exe, rule)}"`.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true, timeout: 180000 }, async () => {
      const ok = await firewallReady(exe, rule);
      log.info(`Fernzugriff: Firewall-Regel ${ok ? 'eingerichtet' : 'nicht eingerichtet'}`);
      resolve(!!ok);
    });
  });
}

module.exports = { firewallReady, openFirewall, commands };
