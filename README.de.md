<p align="center">
  <img src="docs/icon.png" width="112" alt="App-Symbol von Videokonverter">
</p>

<h1 align="center">Videokonverter</h1>

<p align="center">
  <b>Offline-Video- und Audiokonverter mit Videoschnitt für Windows 11</b><br>
  FFmpeg 9 · H.264, HEVC, AV1, VP9, APV u. v. m. · NVIDIA-, AMD- und Intel-Grafikkarten · Stapelverarbeitung · Fernzugriff per Handy · 11 Sprachen · keine Cloud
</p>

<p align="center">
  <a href="LICENSE"><img alt="Lizenz: GPL-3.0-or-later" src="https://img.shields.io/badge/License-GPL--3.0--or--later-blue"></a>
  <img alt="Windows 11 x64" src="https://img.shields.io/badge/Windows-11%20x64-0078D4">
  <a href="../../releases/latest"><img alt="Version 8.0.0" src="https://img.shields.io/badge/Version-8.0.0-success"></a>
  <img alt="Keine Internetverbindung nötig" src="https://img.shields.io/badge/Internet-not%20required-lightgrey">
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.fr.md">Français</a> ·
  <b>Deutsch</b> ·
  <a href="README.ru.md">Русский</a> ·
  <a href="README.zh.md">中文</a> ·
  <a href="README.hi.md">हिन्दी</a>
</p>

---

Videokonverter konvertiert zwischen allen gängigen Video-, Audio- und Containerformaten, schneidet und verbindet Clips und arbeitet ganze Ordner im Hintergrund ab. Wo es schneller ist, nutzt das Programm NVIDIA-, AMD- und Intel-Grafikkarten. FFmpeg, alle Encoder und Schriftarten sind in der Installation enthalten, das Programm braucht keine Internetverbindung.

Auf Wunsch lässt sich das Programm vom Handy aus bedienen: Die Android-App [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote) schickt Videos an den PC und holt die fertigen Dateien zurück.

**Download:** Das Installationsprogramm liegt auf der [Releases-Seite](../../releases/latest). Voraussetzung: Windows 11 (64 Bit).

![Konvertieren – dunkles Design](docs/images/de/convert-dark.png)

<sub>Alle Screenshots stammen aus einer Testumgebung ohne Grafikkarte (daher „Keine GPU-Beschleunigung“ und die CPU-Angabe unten links). Die Demo-Videos sind synthetisch erzeugt.</sub>

## Inhalt

- [Funktionen](#funktionen)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Bedienung](#bedienung)
- [Fernzugriff](#fernzugriff)
- [Formate und Encoder](#formate-und-encoder)
- [Hardwarebeschleunigung](#hardwarebeschleunigung)
- [Aus dem Quellcode bauen](#aus-dem-quellcode-bauen)
- [Aufbau](#aufbau)
- [Technische Details](#technische-details)
- [Tests](#tests)
- [Bekannte Einschränkungen](#bekannte-einschränkungen)
- [Versionen](#versionen)
- [Lizenz](#lizenz)

## Funktionen

| Bereich | Umfang |
|---|---|
| Video-Codecs | H.264/AVC, H.265/HEVC, AV1, APV, VP9, VP8, MPEG-4, MPEG-2, VC-1, WMV (WMV 9 / WMV 8), Stream-Kopie |
| Audio-Codecs | AAC-LC, HE-AAC v1, HE-AAC v2, Opus, MP3, FLAC, PCM (16/24/32 Bit Float), Vorbis, AC-3, E-AC-3, ALAC, WMA (Import und Export), Stream-Kopie |
| Container | MP4, M4A, MKV, WebM, MOV, 3GP, AVI, MPEG-TS, M2TS, OGG, WAV, FLAC, MP3, AAC (ADTS), ASF/WMV (und WMA) |
| Video-Einstellungen | Codec, Container, Encoder, Auflösung (Vorgaben, Breite/Höhe, Original), Seitenverhältnis (Balken, Zuschneiden, Strecken), Bildrate mit CFR/VFR, Qualität automatisch (CRF/CQ) oder Bitrate manuell (CBR/VBR mit Maximum), Farbtiefe 8/10 Bit |
| Audio-Einstellungen | Codec, Bitrate, Abtastrate, Bittiefe, Kanäle (Auto, Mono bis 7.1) mit encodergerechten Kanal-Layouts |
| Arbeitsmodus | Automatisch (schnellster Weg), GPU oder CPU, jeweils „Schnellste“, „Ausgewogen“ oder „Beste Qualität“ |
| Hardware | NVENC (H.264/HEVC, AV1 ab RTX 40), NVDEC/CUDA mit kompletter GPU-Pipeline, AMD AMF, Intel QSV, D3D11VA. Erkennung per Test-Encode, automatischer Rückfall auf die CPU |
| Videoschnitt | Trimmen, Anfang/Ende kürzen, Teilen, Ausschneiden, Verbinden beliebig vieler Clips, Segmente verschieben und löschen, Rückgängig/Wiederholen, In/Out-Punkte, bildgenaue Vorschau mit Filmstreifen-Timeline. Export neu kodiert (bildgenau) oder verlustfrei (Stream-Kopie), als eine Datei oder je Segment |
| Stapelverarbeitung | Mehrfachauswahl, Ordner mit Unterordnern (Ordnerstruktur wird im Ausgabeordner nachgebaut), Drag & Drop, Warteschlange mit Pause/Fortsetzen/Abbrechen/Reihenfolge, 1–8 parallele Aufträge, Wiederherstellung nach einem Neustart |
| Hintergrundbetrieb | Weiterarbeiten im Infobereich, Standby-Sperre (Bildschirm darf ausgehen), EcoQoS-Drosselung für FFmpeg-Prozesse abgeschaltet, Prozesspriorität, Fortschritt in der Taskleiste, Benachrichtigungen, Aktion nach Abschluss (z. B. Herunterfahren) |
| Voreinstellungen | Eigene Profile speichern, laden und löschen |
| Protokoll | Debug-Protokoll als .txt pro Sitzung, im Programm einsehbar, über das Menü „Hilfe“ öffnen, speichern oder den Ordner öffnen |
| Fernzugriff | Videos vom Android-Handy senden, Format wählen, Warteschlange bedienen, Videos aus freigegebenen Ordnern des PCs konvertieren, Ergebnisse abspielen und laden. Im Heimnetz oder über Tailscale, verschlüsselt, standardmäßig aus |
| Sprachen | Englisch, Deutsch, Mandarin, Hindi, Spanisch, Französisch, Arabisch, Bengali, Portugiesisch, Russisch, Urdu. Das Programm fragt beim ersten Start nach der Sprache; in den Einstellungen ist sie jederzeit änderbar |
| Design | Dunkel, hell oder wie Windows |

## Screenshots

| | |
|---|---|
| ![Konvertieren – helles Design](docs/images/de/convert-light.png) | ![Videoschnitt](docs/images/de/editor.png) |
| **Konvertieren** (helles Design): Dateien und Ordner, Profil mit Codec, Qualität, Auflösung, Bildrate und Audio | **Videoschnitt**: drei Segmente aus zwei Quellen, Filmstreifen-Timeline, Segmenttabelle, Export |
| ![Warteschlange](docs/images/de/queue.png) | ![Einstellungen](docs/images/de/settings.png) |
| **Warteschlange**: zwei parallele Aufträge mit Tempo, Restzeit und Encoder, Gesamtfortschritt unten | **Einstellungen**: Sprache, Design, Leistung, Hintergrundbetrieb und die erkannte Hardware |
| ![Seite „Fernzugriff“](docs/images/de/remote.png) | ![Sprachauswahl beim ersten Start](docs/images/de/first-start.png) |
| **Fernzugriff**: Kopplung, Wege, freigegebene Ordner und Zielordner | **Erster Start**: Auswahl aus 11 Sprachen |

## Installation

1. `Videokonverter-v8.0.0-Setup.exe` aus dem [neuesten Release](https://github.com/MolNi1993/Videokonverter/releases/latest) herunterladen oder [selbst bauen](#aus-dem-quellcode-bauen).
2. Ausführen. Die Installation erfolgt ohne Administratorrechte für den aktuellen Benutzer (Ordner wählbar).
3. Beim ersten Start die Sprache wählen. Danach prüft das Programm in wenigen Sekunden, welche Hardware-Encoder auf dem PC wirklich funktionieren.

Voraussetzungen: Windows 11 x64. Eine Grafikkarte ist optional.
Das Programm ist nicht digital signiert, daher zeigt Windows SmartScreen beim ersten Start eine Warnung („Weitere Informationen“ → „Trotzdem ausführen“).

Einstellungen, eigene Voreinstellungen, Warteschlange und Protokolle liegen in `%APPDATA%\Videokonverter`.
Beim ersten Start von Version 8 werden Einstellungen und Voreinstellungen von „Videokonverter (5 V7)“ übernommen.

## Bedienung

**Konvertieren.** Dateien oder Ordner hinzufügen (Schaltflächen, Menü „Datei“ oder Drag & Drop), Zielformat wählen, „Konvertieren“. Ohne Ausgabeordner landet das Ergebnis neben der Quelldatei, mit dem Zusatz `_konvertiert` (änderbar unter „Zusatz am Dateinamen“). Unter „Arbeitsmodus“ nutzt „Automatisch (schnellster)“ für jeden Codec den schnellsten verfügbaren Weg: die Grafikkarte, wenn sie den Codec kodieren kann, sonst alle CPU-Kerne.

**Videoschnitt.** Clips hinzufügen, mit Leertaste abspielen, mit `I`/`O` In- und Out-Punkte setzen, `S` teilt am Abspielkopf, `X` schneidet den markierten Bereich aus, `Entf` löscht ein Segment. Pfeiltasten springen bildweise, mit Umschalt sekundenweise. Segmente lassen sich verschieben; alles ist rückgängig machbar, auch „Projekt leeren“. Beim Export „Neu kodieren“ schneidet bildgenau und bringt verschiedene Clips auf ein gemeinsames Format; „Verlustfrei“ schneidet an Schlüsselbildern ohne Qualitätsverlust.

**Warteschlange.** Jeder Auftrag zeigt Fortschritt, Tempo (× Echtzeit), Bilder pro Sekunde, Dauer, Restzeit, Encoder und Auflösung. Aufträge lassen sich einzeln oder alle pausieren, fortsetzen, abbrechen und neu ordnen. Ist „Neue Aufträge sofort starten“ ausgeschaltet, warten neue Aufträge, bis „Starten“ gedrückt wird. Beim Schließen des Fensters läuft die Warteschlange im Infobereich weiter.

**Protokoll.** Jede Sitzung schreibt eine Protokolldatei mit allen FFmpeg-Befehlen, erkannter Hardware und Fehlerursachen. Sie bleibt auf dem eigenen PC; das Programm überträgt nichts. Das Protokoll enthält die Pfade der verarbeiteten Dateien. Wer es weitergibt, etwa für einen Fehlerbericht, sollte es vorher durchsehen.

## Fernzugriff

Die Android-App [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote) macht den PC zum Konvertierungsserver für das Handy. Nichts läuft über eine Cloud: Das Handy spricht direkt mit dem eigenen PC.

1. Links *Fernzugriff* öffnen, *Fernzugriff einschalten* anhaken und *QR-Code anzeigen* wählen.
2. Blockiert die Windows-Firewall den Zugriff, hilft die Schaltfläche auf derselben Seite. Sie legt eine Regel nur für dieses Programm an, beschränkt auf das eigene Subnetz und Tailscale.
3. Die App auf dem Handy installieren und den Code scannen. Das ist je Handy nur einmal nötig.

| Weg | Wann | Voraussetzung |
|---|---|---|
| WLAN/Heimnetz | Handy und PC im selben Netz | keine |
| Tailscale | unterwegs, ohne Portfreigabe im Router | [Tailscale](https://tailscale.com) auf PC und Handy, gleiches Konto |

Der Fernzugriff ist aus, bis er eingeschaltet wird. Die Verbindung nutzt TLS, und die App akzeptiert nur das Zertifikat aus dem QR-Code. Jedes Handy bekommt einen eigenen Schlüssel, der sich jederzeit entfernen lässt. Gekoppelte Handys sehen nur die freigegebenen Ordner; Originale werden nie verändert oder gelöscht. Mit *Im Infobereich erreichbar bleiben* arbeitet das Programm auch bei geschlossenem Fenster weiter. Details und Schnittstelle: [docs/FERNZUGRIFF.md](docs/FERNZUGRIFF.md).

## Formate und Encoder

| Codec | CPU-Encoder | GPU-Encoder |
|---|---|---|
| H.264 | x264 | NVENC, AMF, QSV |
| HEVC | x265 | NVENC, AMF, QSV |
| AV1 | SVT-AV1 (Standard), libaom, rav1e | NVENC (ab RTX 40), AMF, QSV |
| APV | liboapv (immer 10 Bit 4:2:2) | – |
| VP9 | libvpx-vp9 | QSV |
| VP8 | libvpx | – |
| MPEG-4 Part 2 | mpeg4 | – |
| MPEG-2 | mpeg2video | QSV |
| VC-1 | Windows Media Foundation (`mfenc.exe`) | – |
| WMV 9 / WMV 8 | Media Foundation / FFmpeg wmv2 | – |
| HE-AAC v1/v2 | Fraunhofer FDK AAC (`heaacenc.exe`) | – |
| übrige Audio-Codecs | FFmpeg (aac, libopus, libmp3lame, flac, pcm, libvorbis, ac3, eac3, alac, wmav2) | – |

Das Profil bietet nur Kombinationen an, die der gewählte Container speichern kann. Bittiefen, Kanalzahlen und Abtastraten, die ein Format nicht kann, werden nicht angeboten oder mit einem Hinweis korrigiert.

## Hardwarebeschleunigung

- **Erkennung:** Beim ersten Start (und über „Hilfe → Hardware erneut erkennen“) kodiert das Programm mit jedem Hardware-Encoder ein winziges Testbild. Angeboten wird nur, was dabei wirklich funktioniert hat – unabhängig von Treiberstand, Grafikkartengeneration oder Sitzungslimits. Das Ergebnis wird zwischengespeichert.
- **Komplette GPU-Pipeline (NVIDIA):** Für einzelne Dateien mit einfachen Filtern laufen Dekodieren (NVDEC), Skalieren (`scale_cuda`), Drehen (`transpose_cuda`) und Kodieren (NVENC) vollständig auf der Grafikkarte, ohne Umweg über den Arbeitsspeicher.
- **Hybrid:** AV1 auf einer RTX 30 wird mit NVDEC dekodiert und mit SVT-AV1 auf allen CPU-Kernen kodiert (Ampere kann AV1 dekodieren, aber nicht kodieren).
- **Rückfall:** Scheitert ein Hardware-Encoder während eines Auftrags, wiederholt das Programm den Auftrag automatisch auf der CPU und vermerkt das im Auftrag.

## Aus dem Quellcode bauen

Voraussetzungen: Node.js 20 oder neuer, 7-Zip (`7z`) für den FFmpeg-Download, optional MinGW-w64 für die Hilfsprogramme.

```bash
npm install
node scripts/fetch-ffmpeg.js        # FFmpeg 9.0.2 full_build-shared (gyan.dev) nach vendor/ffmpeg, mit SHA-256-Prüfung
bash native/build.sh                # optional: Hilfsprogramme neu bauen (fertige .exe liegen in resources/bin)
node scripts/render-icon.js         # optional: Programmsymbol neu rendern
npm run dist                        # → dist/Videokonverter-v8.0.0-Setup.exe
npm start                           # Entwicklungsstart
```

Der Installer lässt sich unter Windows oder per Cross-Build unter Linux erzeugen.

> **Wichtig beim Start aus dem Quellcode:** Das Programm erwartet FFmpeg 9.x. Ältere Versionen behandeln `-enc_time_base:v demux` anders – mit FFmpeg 6.1 werden bei „Bildrate: Original“ massenhaft Bilder dupliziert. Der fertige Installer bringt FFmpeg 9.0.2 mit und ist davon nicht betroffen. Mit `VK_BIN_DIR=<ordner>` lässt sich ein anderer FFmpeg-Ordner vorgeben.

## Aufbau

```
src/main/          Electron-Hauptprozess
  main.js          Fenster, Menü, Infobereich, Standby-Sperre, IPC
  cmdbuilder.js    erzeugt die FFmpeg-/Hilfsprogramm-Pipelines (Kern der Konvertierung)
  queue.js         Warteschlange, Fortschritt, Pause, Watchdog, CPU-Rückfall
  caps.js          Hardware-/Encoder-Erkennung per Test-Encode
  probe.js         FFprobe-Analyse, Ordner-Scan
  tools.js         Vorschau-Proxys, Timeline-Miniaturen, Encoder-Selbsttest
  settings.js      Einstellungen, Übernahme aus Vorversionen
  edition.js       Name und Links dieser Ausgabe
  remote/          Fernzugriff: Server, Kopplung, freigegebene Ordner
  logger.js        Debug-Protokoll
src/renderer/      Oberfläche (HTML/CSS/JavaScript ohne Framework, Schrift Barlow)
src/shared/        Codec-/Container-Definitionen (formats.js), Übersetzungen (i18n/*.js)
native/            eigene Hilfsprogramme (C/C++)
  heaacenc.c       HE-AAC v1/v2 über libfdk-aac
  mfenc.cpp        VC-1 / WMV 9 über Windows Media Foundation
  procctl.c        Prozesse anhalten/fortsetzen, EcoQoS aus, Priorität
resources/         Symbole, kompilierte Hilfsprogramme (resources/bin)
third_party/       Header, Importbibliothek und DLL von fdk-aac (für native/build.sh)
scripts/           FFmpeg-Download, Installer-Build, EXE-Metadaten, Symbol
licenses/          Lizenztexte, die mit installiert werden
test/              automatische Tests
docs/              Technikbeschreibung, Screenshots
```

Rund 7.000 Zeilen JavaScript, CSS und C/C++ (ohne Übersetzungen), keine Laufzeitabhängigkeiten außer Electron.

## Technische Details

Kurzfassung – die ausführliche Beschreibung aller Entscheidungen steht in [docs/TECHNIK.md](docs/TECHNIK.md).

- **Ein Plan pro Auftrag.** `cmdbuilder.js` übersetzt Quelle (FFprobe-Daten), Profil und erkannte Hardware in einen Plan aus einer oder mehreren Stufen: FFmpeg direkt, oder FFmpeg → `heaacenc` (HE-AAC) bzw. FFmpeg → `mfenc` (VC-1/WMV 9) → FFmpeg (Muxen). Jeder Befehl steht vollständig im Protokoll.
- **Variable Bildraten.** Bei „Bildrate: Original“ behält der Encoder die Zeitbasis der Quelle (`-enc_time_base:v demux`), sodass kein Bild verloren geht. MPEG-4 Part 2 bekommt eine zulässige Zeitbasis (größter Teiler ≤ 65535, z. B. 1/45000 bei TS-Quellen). x265 und SVT-AV1 erhalten die echte Durchschnittsbildrate als Hinweis für die Bitratensteuerung.
- **Qualitätswert 0 = verlustfrei.** x264 wählt dann selbst das Profil High 4:4:4 Predictive; SVT-AV1, libaom und VP9 laufen im echten Lossless-Modus mit den Einstellungen, die bitgenaue Ergebnisse liefern (10-Bit-SVT-AV1 nur mit Schlüsselbildern). Die Oberfläche zeigt an, ob das Ergebnis bitgenau ist.
- **Konstante Bitrate.** x264 mit Fülldaten (`filler=1`, in TS `nal-hrd=cbr`), NVENC `-cbr_padding 1`, AMF `-filler_data 1`. Encoder ohne Fülldaten behandeln CBR als Obergrenze; die Oberfläche weist darauf hin.
- **Kanal-Layouts.** Statt `-ac` (das immer FFmpegs Standard-Layout erzwingt) wird je Encoder ein unterstütztes Layout gesetzt. „Auto“ behält das Quell-Layout oder wählt das kleinste unterstützte Layout ohne Kanalverlust. Jede Änderung steht in den Auftragsdetails, z. B. „7.1 → 5.1“.
- **Threads.** Encoder bekommen nur Thread-Zahlen, die sie verarbeiten (x264/x265 wählen selbst, APV ≤ 32, VP8/MPEG ≤ 16).
- **Pause und Hintergrund.** Pausieren hält FFmpeg-Prozesse über `NtSuspendProcess` an (`procctl.exe`). EcoQoS wird für FFmpeg abgeschaltet, damit Windows die Kodierung im Hintergrund nicht drosselt. Ein Watchdog erkennt hängende Prozesse und offene Ausgabekanäle.
- **Drehung.** Hochkant-Handyvideos mit Drehungs-Markierung werden in CPU- und GPU-Pfad korrekt gedreht.

## Tests

```bash
node test/run-tests.js              # 97 echte Konvertierungen: alle Codec/Container-Paare, Schnitt, Verbinden, HE-AAC …
node test/check-i18n.js             # Vollständigkeit aller 11 Sprachen
node test/remote-test.js            # Schnittstelle des Fernzugriffs: Kopplung, Uploads, Konvertierung, Schutz
xvfb-run node test/ui-remote.js     # Sprachauswahl und Seite „Fernzugriff“ im echten Fenster
node test/gpu-args-test.js <video>  # GPU-/Media-Foundation-Befehle gegen den FFmpeg-Parser prüfen
node test/regression-f010-channels.js [<7.1-Quelle>]   # alle Audio-Encoder × Layouts Mono…7.1 × Kanalwahl
xvfb-run node test/ui-hints-v7.js   # Hinweise und Kanalauswahl in der echten Oberfläche
xvfb-run node test/ui-quality0.js   # Hinweise bei Qualitätswert 0
xvfb-run node test/ui-screens.js    # Oberfläche starten und Screenshots erzeugen
```

`run-tests.js` erzeugt alle Testmedien selbst mit FFmpeg. Die Tests verwenden FFmpeg aus dem `PATH` oder aus `VK_BIN_DIR`; die Ergebnisse gelten für FFmpeg 9.

Die Regressionstests `regression-f001-f002.js` bis `regression-f008-cbr.js` sowie `ui-v7.js` und `ui-progress-f001.js` prüfen behobene Fehler (siehe [CHANGELOG](CHANGELOG.de.md)). Sie erwarten die Referenzdateien der damaligen Fehlerberichte als Argument; diese Dateien sind nicht Teil des Repositorys. Mit eigenen Videos ähnlicher Art (z. B. VFR-Aufnahme, 10-Bit-Quelle, 60-Sekunden-Referenz) lassen sie sich trotzdem ausführen.

## Bekannte Einschränkungen

- **Arabisch und Urdu:** In der Dateiliste stehen Auflösungen und Einheiten durch die Rechts-nach-links-Darstellung in falscher Reihenfolge (z. B. „1080×1920“ statt „1920×1080“, „MB 232.6“).
- **libaom in 10 Bit:** Qualitätswert 0 ist nicht zuverlässig bitgenau. Die Oberfläche warnt und empfiehlt SVT-AV1 (Standard-Encoder für AV1) oder 8 Bit.
- **CBR ohne Fülldaten:** SVT-AV1, VP8, VP9, WMV 8, libaom, rav1e und APV halten eine konstante Bitrate nur als Obergrenze ein.
- **AMD AMF und Intel QSV** sind implementiert, wurden aber nur gegen den FFmpeg-Parser geprüft, nicht auf echter AMD- oder Intel-Hardware.
- **Verlustfreier Schnitt** schneidet an Schlüsselbildern; für bildgenaue Schnitte „Neu kodieren“ wählen.
- **Untertitel** werden nur in MKV übernommen (andere Container unterstützen nicht alle Untertitelformate).
- **HE-AAC aus Mono-Quellen:** Wegen der impliziten SBR/PS-Signalisierung (für ADTS nötig) melden manche Decoder, auch FFmpeg, die Datei als Stereo; der Inhalt bleibt Mono.
- **Fernzugriff:** Der PC muss eingeschaltet und wach sein (eine Einstellung verhindert den Energiesparmodus). Ein weiteres VPN auf PC oder Handy kann die Verbindung blockieren.
- **Nur Windows:** Das Programm läuft unter Linux zu Testzwecken, ausgeliefert und unterstützt wird nur Windows x64.

## Versionen

Bis Version 7 war jede Version ein eigenes Programm, zuletzt „Videokonverter (5 V7)“. Ab Version 8 heißt das Programm einfach **Videokonverter**, und neue Versionen ersetzen die vorherige. Version 7 bleibt daneben installiert; sie kann deinstalliert werden, sobald Version 8 einmal gestartet ist und die Einstellungen übernommen hat.

Alle Änderungen stehen im [CHANGELOG](CHANGELOG.de.md).

## Lizenz

Videokonverter steht unter der **GNU General Public License v3.0 oder neuer** ([LICENSE](LICENSE)).

Mitgelieferte Komponenten von Dritten (Lizenztexte in [licenses/](licenses/)):

| Komponente | Lizenz |
|---|---|
| FFmpeg 9.0.2 (gyan.dev full_build-shared, mit x264, x265, SVT-AV1, libvpx, libaom, rav1e, libopus, libvorbis, LAME, liboapv u. a.) | GPL-3.0 |
| Fraunhofer FDK AAC (`libfdk-aac-2.dll`, nur von `heaacenc.exe` genutzt) | Fraunhofer-FDK-AAC-Lizenz, ohne Patentrechte |
| `heaacenc.exe` (eigenes Hilfsprogramm, `native/heaacenc.c`) | MIT, weil sich die FDK-AAC-Lizenz nicht mit der GPL verbinden lässt |
| Electron / Chromium | MIT bzw. Chromium-Lizenzen |
| Schrift Barlow | SIL Open Font License 1.1 |
| qrcode-generator (QR-Code zum Koppeln) | MIT |

VC-1 und WMV 9 nutzen die in Windows eingebauten Media-Foundation-Encoder; es werden keine Microsoft-Dateien mitgeliefert.
