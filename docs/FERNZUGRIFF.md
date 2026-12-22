# Fernzugriff

[English](REMOTE-ACCESS.md) · **Deutsch**

Die Android-App [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote) steuert Videokonverter über das Netzwerk: Videos senden, Zielformat wählen, Warteschlange bedienen, Videos aus freigegebenen Ordnern des PCs konvertieren, fertige Dateien abspielen und aufs Handy laden. Der Fernzugriff ist **standardmäßig ausgeschaltet** (links im Programm: *Fernzugriff*).

## Zwei Wege

| Weg | Wann | Voraussetzung |
|---|---|---|
| WLAN/Heimnetz | Handy und PC im selben Netz | keine |
| Tailscale | unterwegs, ohne Portfreigabe im Router | Tailscale auf PC und Handy, gleiches Konto |

Beide Wege lassen sich einzeln abschalten. Die App prüft alle bekannten Adressen gleichzeitig, bevorzugt das Heimnetz und wechselt bei Netzänderungen selbst. Anfragen von öffentlichen Absenderadressen trennt der Server vor dem TLS-Aufbau.

Läuft auf dem PC ein weiteres VPN (z. B. NordVPN), kann es beide Wege blockieren. Abhilfe: Zugriff auf das lokale Netz erlauben und Tailscale vom VPN ausnehmen (Split Tunneling). Android erlaubt nur ein aktives VPN gleichzeitig.

## Sicherheit

- **Kopplung:** Der QR-Code enthält Adressen, Port, Fingerabdruck des Zertifikats und einen Einmalcode (128 Bit, 5 Minuten, eine Kopplung). Nach 10 falschen Codes wird die Kopplung geschlossen.
- **Verschlüsselung:** TLS 1.2/1.3 mit selbst erzeugtem Zertifikat (`remote\cert.pem`, ECDSA P-256). Die App akzeptiert ausschließlich das Zertifikat mit dem Fingerabdruck aus dem QR-Code.
- **Zugangsschlüssel:** je Gerät 256 Bit; auf dem PC liegt nur der SHA-256-Hash (`remote\devices.json`). Entfernte Geräte sind sofort gesperrt. Nach 30 ungültigen Schlüsseln in 5 Minuten wird die Adresse gebremst.
- **Freigegebene Ordner:** Gekoppelte Geräte sehen Ordnernamen und Mediendateien in diesen Ordnern, vorgegeben ist der Ordner *Videos*. Pfade nach außen, auch über Verknüpfungen, werden abgelehnt. Originale werden nie verändert oder gelöscht.
- **Abrufbar** sind nur Dateien, die Videokonverter bei eingeschaltetem Fernzugriff erzeugt hat (`remote\results.json`, höchstens 300), angesprochen über zufällige Schlüssel statt über Pfade.
- **Gesendete Videos** liegen in `remote\inbox` und werden gelöscht, sobald ihr Auftrag aus der Liste entfernt wird, spätestens einen Tag nach dem Konvertieren oder beim nächsten Programmstart. Abgebrochene Übertragungen bleiben 7 Tage fortsetzbar.
- **Einstellungen vom Handy** werden Feld für Feld gegen erlaubte Werte geprüft (`remote/profile.js`). Freie FFmpeg-Optionen gibt es nicht.
- **Firewall:** *Windows-Firewall freigeben* legt eine Regel nur für dieses Programm an, beschränkt auf das eigene Subnetz und `100.64.0.0/10` (Tailscale).

## Aufbau

```
Android-App ──HTTPS──► remote/server.js ──► remote/hub.js ──► queue.js, settings.js, probe.js
```

| Datei | Aufgabe |
|---|---|
| `server.js` | HTTPS-Server (nur Node.js-Standardbibliothek), Anmeldung, fortsetzbare Uploads, Dateien mit `Range` |
| `hub.js` | Zustand für die App (höchstens alle 0,5 s), Befehle, freigegebene Ordner, Vorschaubilder |
| `profile.js` | Auswahllisten und Prüfung der Zielformate |
| `devices.js`, `cert.js` | Kopplung, Geräteliste, Zertifikat |
| `history.js`, `inbox.js` | fertige Dateien, gesendete Videos |
| `netinfo.js`, `winconf.js` | Adressen, Firewall-Regel |

Der Server läuft im Hauptprozess und braucht kein Fenster: Mit *Beim Schließen des Fensters im Infobereich erreichbar bleiben* und *Mit Windows starten* (`--tray`) arbeitet das Programm unsichtbar.

## Schnittstelle (Version 1)

Basis: `https://<adresse>:47868/api/v1`, JSON, `Authorization: Bearer <Zugangsschlüssel>`.

| Aufruf | Zweck |
|---|---|
| `GET /hello` | Erkennung (ohne Schlüssel): `app` (`videokonverter`), `api`, `server_id` |
| `POST /pair` | `{code, device}` → `{token}` (ohne Schlüssel) |
| `POST /unpair` | Kopplung aufheben |
| `GET /state?since=<rev>&wait=<s>` | Zustand; wartet bis zu 25 s auf eine Änderung. Höchstens 200 Aufträge, `items_total` nennt alle |
| `GET /options` | Formate, Codecs (mit GPU-Verfügbarkeit), Auflösungen, Vorlagen; neu laden, wenn sich `options_rev` ändert |
| `GET /upload?id=&name=&size=` | Wird die Datei angenommen, und wie viele Bytes sind schon da? |
| `POST /upload?id=&name=&offset=&size=&start=0/1&profile=<JSON>` | Datei (ab `offset`) als Rohdaten; ohne `profile` gilt die Einstellung des PCs |
| `GET /browse?root=<n>&path=` | Inhalt eines freigegebenen Ordners |
| `POST /convert` | `{root, paths, profile, start}`: Dateien und Ordner auf dem PC konvertieren |
| `POST /action/<name>` | `start`, `pause`, `resume`, `cancel_all`, `clear_finished` |
| `POST /items/<id>/<aktion>` | `pause`, `resume`, `cancel`, `retry`, `remove`, `up`, `down`, `again` (mit `profile`, `start`) |
| `POST /settings` | `profile`, `parallel`, `after`, `collision` |
| `GET /library` | fertige Dateien |
| `GET /files/<schlüssel>` | Datei, mit `Range` und `ETag` |
| `GET /thumb?file=` / `?job=` / `?root=&path=` | Vorschaubild (JPEG) |

Fehler: HTTP-Status und `{"error": "<code>"}`, z. B. `not_paired`, `route_disabled`, `wrong_state`, `unsupported_type`, `not_readable`, `disk_full`, `forbidden`, `file_missing`.

## Tests

- `node test/remote-test.js`: Server von außen, mit echten Konvertierungen
- `xvfb-run node test/ui-remote.js`: Seite *Fernzugriff* im echten Fenster (Playwright)
- im [Projekt der App](https://github.com/MolNi1993/Videokonverter-Remote): `tests/pc_test.js` (installiertes Programm unter Windows) und `tests/device_test.js` (App im Emulator gegen das echte Programm)
