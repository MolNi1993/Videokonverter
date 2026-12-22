# Remote access

**English** · [Deutsch](FERNZUGRIFF.md)

The Android app [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote) controls Videokonverter over the network: send videos, choose the target format, control the queue, convert videos in shared folders of the PC, play finished files and load them onto the phone. Remote access is **off by default** (page *Remote access* on the left).

## Two routes

| Route | When | Requirement |
|---|---|---|
| Wi-Fi/home network | phone and PC in the same network | none |
| Tailscale | on the go, without opening a port in the router | Tailscale on PC and phone, same account |

Each route can be switched off separately. The app checks all known addresses at the same time, prefers the home network and switches by itself when the network changes. The server drops requests from public sender addresses before the TLS handshake.

Another VPN on the PC (e.g. NordVPN) can block both routes. Remedy: allow access to the local network and exclude Tailscale from the VPN (split tunnelling). Android allows only one active VPN at a time.

## Security

- **Pairing:** The QR code contains addresses, port, the fingerprint of the certificate and a one-time code (128 bits, 5 minutes, one pairing). After 10 wrong codes the pairing is closed.
- **Encryption:** TLS 1.2/1.3 with a self-generated certificate (`remote\cert.pem`, ECDSA P-256). The app accepts only the certificate whose fingerprint was in the QR code.
- **Access key:** 256 bits per device; the PC stores only its SHA-256 hash (`remote\devices.json`). Removed devices are locked out immediately. After 30 invalid keys in 5 minutes the address is slowed down.
- **Shared folders:** Paired devices see folder names and media files in these folders; the *Videos* folder is preset. Paths that lead outside, including via links, are rejected. Originals are never changed or deleted.
- **Files that can be loaded** are only those Videokonverter created while remote access was on (`remote\results.json`, at most 300), addressed by random keys instead of paths.
- **Received videos** are kept in `remote\inbox` and deleted as soon as their job is removed from the list, at the latest one day after the conversion or at the next program start. Interrupted transfers can be continued for 7 days.
- **Settings sent by the phone** are checked field by field against allowed values (`remote/profile.js`). There are no free FFmpeg options.
- **Firewall:** The button on the *Remote access* page creates a rule for this program only, limited to your own subnet and `100.64.0.0/10` (Tailscale).

## Structure

```
Android app ──HTTPS──► remote/server.js ──► remote/hub.js ──► queue.js, settings.js, probe.js
```

| File | Purpose |
|---|---|
| `server.js` | HTTPS server (Node.js standard library only), sign-in, resumable uploads, files with `Range` |
| `hub.js` | state for the app (at most every 0.5 s), commands, shared folders, thumbnails |
| `profile.js` | option lists and validation of target formats |
| `devices.js`, `cert.js` | pairing, device list, certificate |
| `history.js`, `inbox.js` | finished files, received videos |
| `netinfo.js`, `winconf.js` | addresses, firewall rule |

The server runs in the main process and needs no window: with *Stay reachable in the notification area when the window is closed* and the start with Windows (`--tray`) the program works invisibly.

## Interface (version 1)

Base: `https://<address>:47868/api/v1`, JSON, `Authorization: Bearer <access key>`.

| Call | Purpose |
|---|---|
| `GET /hello` | recognition (without key): `app` (`videokonverter`), `api`, `server_id` |
| `POST /pair` | `{code, device}` → `{token}` (without key) |
| `POST /unpair` | remove the pairing |
| `GET /state?since=<rev>&wait=<s>` | state; waits up to 25 s for a change. At most 200 jobs, `items_total` gives the full number |
| `GET /options` | containers, codecs (with GPU availability), resolutions, presets; reload when `options_rev` changes |
| `GET /upload?id=&name=&size=` | will the file be accepted, and how many bytes are already there? |
| `POST /upload?id=&name=&offset=&size=&start=0/1&profile=<JSON>` | file (from `offset`) as raw data; without `profile` the settings of the PC apply |
| `GET /browse?root=<n>&path=` | contents of a shared folder |
| `POST /convert` | `{root, paths, profile, start}`: convert files and folders on the PC |
| `POST /action/<name>` | `start`, `pause`, `resume`, `cancel_all`, `clear_finished` |
| `POST /items/<id>/<action>` | `pause`, `resume`, `cancel`, `retry`, `remove`, `up`, `down`, `again` (with `profile`, `start`) |
| `POST /settings` | `profile`, `parallel`, `after`, `collision` |
| `GET /library` | finished files |
| `GET /files/<key>` | file, with `Range` and `ETag` |
| `GET /thumb?file=` / `?job=` / `?root=&path=` | thumbnail (JPEG) |

Errors: HTTP status and `{"error": "<code>"}`, e.g. `not_paired`, `route_disabled`, `wrong_state`, `unsupported_type`, `not_readable`, `disk_full`, `forbidden`, `file_missing`.

## Tests

- `node test/remote-test.js`: the server from outside, with real conversions
- `xvfb-run node test/ui-remote.js`: the *Remote access* page in the real window (Playwright)
- in the [app's repository](https://github.com/MolNi1993/Videokonverter-Remote): `tests/pc_test.js` (installed program on Windows) and `tests/device_test.js` (the app in an emulator against the real program)
