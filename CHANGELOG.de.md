# Änderungen

**Deutsch** · [English](CHANGELOG.md)

Bis Version 7 war jede Version ein eigenes Programm mit dem Namen „Videokonverter (5 Vx)“. Seit Version 8 heißt das Programm „Videokonverter“, und neue Versionen ersetzen die vorherige.
Die Nummern F001 … F010 bezeichnen Fehlerberichte; zu jedem gibt es einen Regressionstest in `test/`.

## V8 (8.0.0)

- **Fernzugriff** für die Android-App [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote): Videos senden, Zielformat wählen, Warteschlange steuern, Videos aus freigegebenen Ordnern des PCs konvertieren, fertige Dateien abspielen und laden. Im Heimnetz und über Tailscale, verschlüsselt, Kopplung per QR-Code, standardmäßig aus. Beschreibung und Schnittstelle: [docs/FERNZUGRIFF.md](docs/FERNZUGRIFF.md).
- Neue Seite *Fernzugriff* in allen 11 Sprachen; auf Wunsch Start mit Windows im Infobereich (`--tray`).
- Aufträge vom Handy tragen in der Warteschlange ein Handysymbol.
- Neuer Name „Videokonverter“ ohne Nummer. Das Programm installiert sich neben Version 7 und übernimmt deren Einstellungen und Voreinstellungen; spätere Versionen ersetzen diese.
- Das Programm fragt beim ersten Start nach der Sprache; die Installation zeigt die Lizenzhinweise auf Deutsch oder Englisch.

## V7 (7.0.0)

- **F006 (Nachtrag):** SVT-AV1 stürzte mit `hbd-mds=1` bei vielen Threads ab (0xC0000005, z. B. 24 logische CPUs). 10-Bit-Verlustfrei kodiert jetzt nur Schlüsselbilder (`-g 1`): stabil und bitgenau, aber größere Dateien.
- **F007:** „Neue Aufträge sofort starten“ AUS wird beim Hinzufügen beachtet. Der Auftrag wartet, die Fußleiste zeigt „wartet auf Start“ und die Schaltfläche „Starten“.
- **F008:** Konstante Bitrate mit Fülldaten: x264 `filler=1` (MPEG-TS weiter `nal-hrd=cbr`), NVENC `-cbr_padding 1`, AMF `-filler_data 1`. VP8 mit niedrigerer Quantisierer-Untergrenze. Hinweis bei Encodern ohne Fülldaten (SVT-AV1, VP8/VP9, WMV 8, libaom, rav1e, APV).
- **F009:** „Projekt leeren“ im Videoschnitt ist rückgängig machbar; die Clip-Tabelle bleibt erhalten.
- **F010:** E-AC-3 höchstens 5.1. Kanal-Layouts je Encoder statt `-ac` (das 3.0 zu 2.1 machte). „Auto“ behält das Quell-Layout oder wählt ein unterstütztes Layout ohne Kanalverlust; jede Änderung steht in den Auftragsdetails („7.1 → 5.1“), mit Hinweis in der Oberfläche. Opus/Vorbis mit 2.1, 3.0 und Quad behoben.

## V6 (6.0.0)

- **F006:** Qualitätswert 0 (verlustfrei) war in 10 Bit nicht bitgenau.
  - SVT-AV1 mit `hbd-mds=1` (volle 10-Bit-Modusentscheidung; in V7 ersetzt, siehe oben).
  - libaom im echten Lossless-Modus mit `enable-order-hint=0` und `arnr-strength 0`. In 10 Bit nicht verlässlich bitgenau – die Oberfläche warnt und empfiehlt SVT-AV1.
  - VP9 mit `-lossless 1`, ohne Zeilen-Multithreading und mit einer Kachel (VP9 war mit „Ausgewogen“/„Beste Qualität“ auch in 8 Bit nicht bitgenau).
  - Jeweils Bild für Bild gegen die vorverarbeitete Referenz geprüft. Bei Wert 0 zeigt die Oberfläche an, ob das Ergebnis bitgenau verlustfrei ist.

## V5 (5.0.0)

- **F005:** H.264 (x264) mit eigenem CRF 0 brach ab („high profile doesn't support lossless“). Bei CRF 0 kodiert x264 jetzt verlustfrei und wählt das Profil (High 4:4:4 Predictive) selbst.
- Ränder der Qualitätsskala: SVT-AV1 behandelte CRF 0 als „nicht gesetzt“ (Standard-CRF 35) – jetzt verlustfrei. NVENC `-cq 0` bedeutet „automatisch“ – jetzt 1. QSV `global_quality` mindestens 1.

## V4 (4.0.0)

- **F004:** VFR-Quellen verloren bei Bildrate „Original“ Bilder und Zeitstempel (60-fps-Abschnitte wurden auf 30 fps reduziert). Der Encoder bekommt jetzt die Zeitbasis der Quelle (`-enc_time_base:v demux`), auch im Modus „Auto“.
- MPEG-4 Part 2 erhält eine zulässige Zeitbasis (Nenner ≤ 65535, z. B. 1/45000 bei TS-Quellen).
- x265 und SVT-AV1 bekommen bei VFR die echte Durchschnittsbildrate für die Bitratensteuerung.
- Warteschlange: Ein Auftrag, dessen Prozess beendet ist, dessen Ausgabekanäle aber offen bleiben, hängt nicht mehr endlos.

## V3 (3.0.0)

- **F003:** ALAC ignorierte „16 Bit“ (24-Bit-Quelle blieb 24 Bit). Das Sampleformat wird jetzt für 16 und 24 Bit gesetzt.
- Bittiefen, die das Format nicht speichern kann, werden nicht mehr angeboten bzw. korrigiert: M2TS-PCM ohne 32 Bit Float → 24 Bit, ALAC ohne Float → 24 Bit, APV immer 10 Bit 4:2:2 mit Hinweis statt einer 8/10-Bit-Auswahl.

## V2 (2.0.0)

- **F001:** Der Gesamtfortschritt (Fußzeile, Fenstertitel, Taskleiste) folgt laufend dem Auftrag; ein neuer Durchgang beginnt bei 0 %.
- **F002:** HEVC über die CPU (x265) brach mit `-threads 24` ab. x265 wählt die Threads jetzt selbst; Thread-Grenzen je Encoder (APV ≤ 32, VP8/MPEG ≤ 16). Betraf auch den Rückfall von GPU auf CPU.
- Fehlermeldungen nennen die eigentliche Ursache statt allgemeiner Folgemeldungen.
- Eigene App-ID: V2 wird neben V1 installiert und übernimmt beim ersten Start deren Einstellungen.

## V1.1 (5.1.1)

- Hochkant-Handyvideos mit Drehungs-Markierung werden im GPU-Pfad korrekt gedreht.

## V1 (5.1.0)

- Erstausgabe: Video- und Audiokonvertierung, Videoschnitt, Stapelverarbeitung mit Warteschlange, Hardwarebeschleunigung, Hintergrundbetrieb, Debug-Protokoll, 11 Sprachen.
