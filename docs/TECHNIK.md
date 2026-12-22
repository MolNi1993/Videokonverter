# Technikbeschreibung

Diese Seite beschreibt, wie Videokonverter intern arbeitet und warum bestimmte FFmpeg-Optionen gesetzt werden. Die Begründungen stehen auch als Kommentare im Code, vor allem in [`src/main/cmdbuilder.js`](../src/main/cmdbuilder.js). Fehlernummern (F001 …) verweisen auf das [CHANGELOG](../CHANGELOG.md).

## Prozessmodell

- **Hauptprozess** (`src/main`): Fenster, Menü, Infobereich, Dateidialoge, Warteschlange, Start der FFmpeg-Prozesse.
- **Oberfläche** (`src/renderer`): reines HTML/CSS/JavaScript ohne Framework. Das Fenster läuft mit `contextIsolation`, `sandbox` und ohne `nodeIntegration`; alle Zugriffe gehen über die schmale Brücke in `preload.js` (`window.vk`).
- **Gemeinsam** (`src/shared`): `formats.js` beschreibt alle Codecs, Container, Encoder-Kandidaten, Qualitätsskalen und Abtastraten; `i18n.js` und `i18n/*.js` die Übersetzungen.
- **Externe Programme**: `ffmpeg.exe`/`ffprobe.exe` (FFmpeg 9.0.2, gyan.dev full_build-shared) und drei eigene Hilfsprogramme in `resources/bin`. `bins.js` sucht sie in dieser Reihenfolge: `VK_BIN_DIR`, Programmordner `resources\bin`, `resources/bin` und `vendor/ffmpeg/bin` im Quellbaum.

Das Programm stellt von sich aus keine Netzwerkverbindungen her. Nur der ausdrücklich eingeschaltete [Fernzugriff](FERNZUGRIFF.md) nimmt Verbindungen gekoppelter Geräte an.

## Analyse der Quellen

`probe.js` ruft FFprobe mit JSON-Ausgabe auf und liest Streams, Dauer, Bildrate (`r_frame_rate` und `avg_frame_rate`), Pixelformat, Kanal-Layout und die Drehung (Side-Data `rotation` oder das ältere `rotate`-Tag, auf eine Richtung normalisiert). Beim Hinzufügen von Ordnern werden Unterordner rekursiv durchsucht; die relative Ordnerstruktur wird im Ausgabeordner nachgebaut, wenn das eingestellt ist.

## Hardwareerkennung

`caps.js` ermittelt beim ersten Start:

1. die Liste der Encoder des mitgelieferten FFmpeg,
2. ob CUDA (NVDEC) und D3D11VA als Hardware-Geräte initialisiert werden können,
3. für jeden Hardware-Encoder (`h264/hevc/av1_nvenc`, `h264/hevc/av1_amf`, `h264/hevc/av1/vp9/mpeg2_qsv`) einen echten Test-Encode eines kleinen Bildes – nacheinander, damit das NVENC-Sitzungslimit nicht greift. Encoder eines Herstellers, dessen Grafikkarte nicht im System steckt, werden übersprungen.

Nur Encoder, deren Test gelungen ist, werden angeboten. Das Ergebnis liegt in `caps.json` und lässt sich über „Hilfe → Hardware erneut erkennen“ neu ermitteln. Die Media-Foundation-Encoder (VC-1/WMV 9) werden über `mfenc.exe` geprüft.

## Encoderwahl

`pickVideoEncoder()` wählt je Codec:

1. einen ausdrücklich gewählten Encoder, wenn er verfügbar ist;
2. im Modus „Automatisch“ oder „GPU“ den ersten funktionierenden Hardware-Encoder (NVIDIA, dann AMD, dann Intel);
3. Media Foundation für VC-1/WMV 9;
4. den ersten verfügbaren CPU-Encoder (z. B. SVT-AV1 vor libaom vor rav1e);
5. notfalls einen Hardware-Encoder auch im CPU-Modus, wenn es keinen Software-Encoder gibt.

Die Dekodierung läuft über NVDEC, wenn Codec und Pixelformat das erlauben, sonst über D3D11VA, sonst auf der CPU.

**Komplette GPU-Pipeline:** Bei einer einzelnen Datei mit NVENC und ohne Filter, die nur auf der CPU existieren (Balken, Zuschneiden), bleiben die Bilder im Grafikspeicher: `-hwaccel cuda -hwaccel_output_format cuda`, dann `transpose_cuda` (Drehung), `scale_cuda` (Größe und Pixelformat nv12/p010) und `fps`. Die Drehungs-Markierung wird dabei neutralisiert, damit sie weder ignoriert noch doppelt angewendet wird.

## Der Auftragsplan

`buildPlan()` erzeugt für jeden Auftrag eine Liste von Stufen. Jede Stufe hat ein Gewicht für den Gesamtfortschritt.

| Fall | Stufen |
|---|---|
| normale Konvertierung | ein FFmpeg-Lauf |
| HE-AAC | FFmpeg dekodiert zu 16-Bit-PCM → Pipe → `heaacenc` schreibt AAC → FFmpeg muxt Video und Audio |
| VC-1 / WMV 9 | FFmpeg liefert Rohbilder (yuv420p) → Pipe → `mfenc` → FFmpeg muxt |
| verlustfreier Schnitt, ein Segment | ein FFmpeg-Lauf mit `-c copy` |
| verlustfreier Schnitt, mehrere Segmente | je Segment ein Kopierlauf nach Matroska, dann Verbinden mit dem concat-Demuxer |

Ausgaben entstehen zuerst als `<name>.vkpart.<endung>` und werden erst nach Erfolg umbenannt; bei Fehlern oder Abbruch wird die Teildatei gelöscht. Existiert die Zieldatei schon, wird je nach Einstellung ein neuer Name gewählt (Standard), überschrieben oder übersprungen.

## Geometrie

`computeGeometry()` berechnet aus Quellgröße, Sample Aspect Ratio und Drehung die Anzeigegröße und daraus die Zielgröße (Vorgabe, nur Breite, nur Höhe oder Original; immer gerade Werte). Bei abweichendem Seitenverhältnis gibt es drei Modi: Balken (`pad`), Zuschneiden (`crop`) und Strecken. Der Skalierer richtet sich nach der Stufe: „Schnellste“ `fast_bilinear`, „Ausgewogen“ `bicubic`, „Beste Qualität“ `lanczos`.

## Bildrate (F004)

- **CFR** setzt die gewählte Bildrate fest (`fps`-Filter), Standardraten als exakte Brüche (z. B. 30000/1001).
- **„Original“ in VFR- oder Auto-Modus** behält jeden Zeitstempel der Quelle: `-enc_time_base:v demux`. Ohne diese Option verwendet FFmpeg 1/r_frame_rate als Zeitbasis und verwirft in schnelleren Abschnitten Bilder (60-fps-Abschnitte wurden zu 30 fps).
- **MPEG-4 Part 2** erlaubt höchstens 65535 als Nenner der Zeitbasis. Das Programm nimmt den größten Teiler des Quellnenners, der passt (1/90000 aus MPEG-TS → 1/45000, verlustfrei für die Zeitstempel).
- **x265 und SVT-AV1** verteilen die Bitrate nach der nominellen Bildrate. Bei VFR-Quellen bekommen sie die echte Durchschnittsbildrate als Hinweis, sonst verfehlen sie die Zielbitrate um bis zu ±35 %.

> FFmpeg 6.1 behandelt `-enc_time_base:v demux` anders und dupliziert massenhaft Bilder. Das Programm setzt FFmpeg 9 voraus.

## Qualität und Bitrate

Jeder Codec hat in `formats.js` eine Qualitätsskala (CRF, CQ, QP oder Media-Foundation-Qualität 1–100) mit Werten für „Schnellste“, „Ausgewogen“ und „Beste Qualität“ und einen erlaubten Bereich für eigene Werte.

### Wert 0 (verlustfrei, F005/F006)

| Encoder | Umsetzung |
|---|---|
| x264 | `-crf 0` ohne festes Profil – x264 wählt High 4:4:4 Predictive selbst (mit `-profile high` bricht x264 ab) |
| SVT-AV1 | Lossless-Modus; FFmpeg behandelt `-crf 0` als „nicht gesetzt“ (sonst Standard-CRF 35). In 10 Bit nur mit Schlüsselbildern (`-g 1`), weil Inter-Frames nicht bitgenau sind und `hbd-mds=1` mit vielen Threads abstürzt (0xC0000005, F006 in V7) |
| libaom | `-aom-params lossless=1:enable-order-hint=0`, `-arnr-strength 0`. In 10 Bit trotzdem nicht zuverlässig bitgenau – die Oberfläche warnt und empfiehlt SVT-AV1 |
| VP9 | `-lossless 1 -row-mt 0 -tile-columns 0` (mit Zeilen-Multithreading oder Kacheln sind 10-Bit-Bilder nicht bitgenau, `-crf 0` ist in 10 Bit nicht verlustfrei) |
| NVENC | `-cq 0` bedeutet „automatisch“, daher mindestens 1 |
| QSV | `global_quality` mindestens 1 |

Alle Fälle wurden Bild für Bild gegen die vorverarbeitete Referenz geprüft (zwei Decoder).

### Konstante Bitrate (F008)

Ohne Fülldaten behandeln viele Encoder CBR nur als Obergrenze und unterschreiten die Rate bei einfachem Material deutlich (x264 bei einer Referenz: 41,7 % der Zielrate).

| Encoder | Option |
|---|---|
| x264 | `-x264-params filler=1`, in MPEG-TS `nal-hrd=cbr` |
| NVENC | `-cbr_padding 1` |
| AMF | `-filler_data 1` |
| VP8 | `-qmin 0 -undershoot-pct 0` (keine Fülldaten möglich, aber deutlich näher an der Rate) |

SVT-AV1, VP9, WMV 8, libaom, rav1e und APV können keine Fülldaten erzeugen; die Oberfläche zeigt dann einen Hinweis.

### Threads (F002)

Die Thread-Zahl richtet sich nach den logischen CPUs (`VK_THREADS` überschreibt das für Tests). x264 und x265 bekommen `0` (automatisch), weil x265 mit `-threads 24` abbricht (höchstens 16 Frame-Threads). liboapv ist auf 32, VP8 und MPEG-1/2/4 sind auf 16 Threads begrenzt.

## Farbtiefe und Pixelformate (F003)

`pickPixFmt()` wählt das Pixelformat passend zu Encoder, Farbtiefe und Quelle (yuv420p, yuv420p10le, nv12, p010le …). APV kodiert immer 10 Bit 4:2:2; die Oberfläche zeigt das als Hinweis statt einer Auswahl. Bei Audio werden Bittiefen, die ein Format nicht speichern kann, gar nicht angeboten oder korrigiert: M2TS-PCM kennt kein 32 Bit Float (→ 24 Bit), ALAC kein Float (→ 24 Bit). Für ALAC wird das Sampleformat für 16 und 24 Bit ausdrücklich gesetzt, sonst behält FFmpeg 24 Bit einer 24-Bit-Quelle.

## Audio-Kanäle (F010)

`-ac N` setzt immer FFmpegs Standard-Layout für N Kanäle (3 → 2.1, 4 → 4.0). Das verschob Kanäle und ließ Encoder mit fester Layout-Liste scheitern. Stattdessen:

- `ENC_LAYOUTS` listet je Encoder die unterstützten Layouts (AC-3/E-AC-3, ALAC, Opus, Vorbis, MP3, WMA, HE-AAC).
- „Auto“ behält ein bekanntes Quell-Layout, wenn der Encoder es kann. Sonst wird das kleinste unterstützte Layout gewählt, das alle Lautsprecherpositionen der Quelle enthält (`CH_SETS`, z. B. Opus 2.1 → 5.1). Nur wenn es keines gibt, wird heruntergemischt.
- Das Ziel-Layout wird mit `-ch_layout` gesetzt. Jede Änderung steht in den Auftragsdetails, z. B. „7.1 → 5.1“.
- E-AC-3 kann mit dem mitgelieferten Encoder höchstens 5.1.

## HE-AAC

FFmpeg enthält keinen HE-AAC-Encoder. `heaacenc.exe` (C, `native/heaacenc.c`) liest 16-Bit-PCM von stdin und kodiert mit der Fraunhofer-FDK-Bibliothek HE-AAC v1 (AOT 5, bis 5.1) oder v2 (AOT 29, nur Stereo) als ADTS mit impliziter Signalisierung. Beim Muxen mit Video wird die Encoder-Verzögerung ausgeglichen (`-itsoffset`, 5058 bzw. 7106 Samples), damit Bild und Ton synchron bleiben.

## VC-1 und WMV 9

FFmpeg hat keinen VC-1-Encoder. `mfenc.exe` (C++, `native/mfenc.cpp`) nutzt die in Windows eingebauten Media-Foundation-Encoder: Rohbilder kommen per Pipe, Ausgabe ist ASF. Unterstützt werden Qualitätsmodus (1–100), CBR und VBR sowie die GOP-Länge (zwei Sekunden). WMV 8 steht zusätzlich über FFmpeg (`wmv2`) bereit.

## Videoschnitt

- **Vorschau:** Formate, die Chromium nicht abspielen kann, bekommen eine leichte H.264/AAC-Vorschaukopie (höchstens 720p, kurze GOP für schnelles Springen; mit NVENC, wenn vorhanden) im Cache-Ordner. Die Filmstreifen-Miniaturen werden mit FFmpeg erzeugt und zwischengespeichert.
- **Neu kodieren:** Jedes Segment wird mit `-ss`/`-t` gelesen, auf Zielgröße, Bildrate und Pixelformat gebracht (`setpts=PTS-STARTPTS`) und mit dem `concat`-Filter verbunden. Segmente ohne Audio bekommen Stille (`anullsrc`), Segmente ohne Video ein schwarzes Bild. Das Ergebnis ist bildgenau.
- **Verlustfrei:** Stream-Kopie mit `-avoid_negative_ts make_zero`; Schnitte liegen an Schlüsselbildern.
- **Rückgängig/Wiederholen** umfasst alle Bearbeitungen einschließlich „Projekt leeren“ (F009).

## Warteschlange

- **Persistenz:** Die Warteschlange liegt in `queue.json` und wird nach einem Neustart wiederhergestellt (laufende Aufträge beginnen neu).
- **Fortschritt:** FFmpeg schreibt mit `-progress` Schlüssel-Wert-Paare; aus `out_time_us`, `speed` und `fps` werden Fortschritt, Tempo und Restzeit berechnet. Mehrstufige Aufträge gewichten die Stufen. Der Gesamtfortschritt (Fußzeile, Fenstertitel, Taskleiste) zählt alle Aufträge der aktuellen Sitzung (F001).
- **Sofortstart (F007):** Ist „Neue Aufträge sofort starten“ aus, bekommen neue Aufträge den Status „angehalten“ und warten auf „Starten“.
- **Pause:** `procctl.exe` hält Prozesse über `NtSuspendProcess` an und setzt sie fort.
- **Watchdog:** beendet Prozesse, die keine Ausgabe mehr liefern oder nach einer fatalen Fehlermeldung hängen bleiben (15 s). Ein Prozess, der beendet ist, dessen Ausgabekanäle aber offen bleiben (etwa durch einen Enkelprozess), wird nach 5 Sekunden geschlossen (F004).
- **CPU-Rückfall:** Scheitert ein Auftrag mit Hardware-Encoder, wird er automatisch mit CPU-Encoder wiederholt (abschaltbar).
- **Fehlerursache:** Aus den letzten Zeilen der FFmpeg-Ausgabe wird die eigentliche Ursache herausgesucht; allgemeine Folgemeldungen („Conversion failed!“) werden übersprungen.
- **Hintergrund:** Priorität einstellbar, EcoQoS-Drosselung für FFmpeg aus (`procctl nothrottle`), Standby-Sperre über `powerSaveBlocker`, Weiterarbeiten im Infobereich, Benachrichtigungen je Auftrag und am Ende, Aktion danach (nichts, Ausgabeordner öffnen, Energiesparmodus, PC herunterfahren).

## Einstellungen und Versionen

Einstellungen und eigene Voreinstellungen liegen als JSON im Benutzerordner (`%APPDATA%\Videokonverter`). Beim ersten Start übernimmt `settings.js` die Datei von „Videokonverter (5 V7)“ (ohne Fensterposition), falls vorhanden. Name, Ordner und Links stehen in `src/main/edition.js`.

## Protokoll

`logger.js` schreibt pro Sitzung eine Datei `debug_<Datum>-<Uhrzeit>.txt` (UTF-8 mit BOM, damit der Windows-Editor sie richtig anzeigt) in den Unterordner `logs`; die letzten 40 Dateien werden behalten. Protokolliert werden Programm- und FFmpeg-Version, erkannte Hardware, jeder Befehl und jede Fehlermeldung. Die Pfade der verarbeiteten Dateien stehen darin; das Protokoll verlässt den PC nicht.

## Sprachen

Elf Sprachen in `src/shared/i18n/`. Arabisch und Urdu schalten die Oberfläche auf Rechts-nach-links. `test/check-i18n.js` prüft, dass jede Sprache alle Schlüssel und Platzhalter hat.

## Build

- `scripts/fetch-ffmpeg.js` lädt das FFmpeg-Paket von gyan.dev, prüft die SHA-256-Summe und entpackt `bin` nach `vendor/ffmpeg` (ohne ffplay).
- `native/build.sh` baut die Hilfsprogramme mit MinGW-w64 (statisch gelinkt; `heaacenc` gegen `libfdk-aac-2.dll`) und eine Linux-Version von `heaacenc` für die Tests.
- `scripts/build-win.js` ruft electron-builder für einen NSIS-Installer (x64, pro Benutzer, Installationsordner wählbar, mehrsprachig) auf.
- `scripts/after-pack.mjs` schreibt Symbol und Versionsinformationen mit `resedit` in die EXE.

## Umgebungsvariablen

| Variable | Wirkung |
|---|---|
| `VK_BIN_DIR` | Ordner mit `ffmpeg`/`ffprobe`, der vor dem mitgelieferten durchsucht wird |
| `VK_THREADS` | Anzahl logischer CPUs für die Thread-Berechnung (Tests) |
| `VK_SVT_LP` | setzt SVT-AV1 `lp=` (Tests: verhält sich wie ein PC mit so vielen Threads) |
| `VK_TEST_DIR` | Arbeitsordner von `test/run-tests.js` |
