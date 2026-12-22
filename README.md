<p align="center">
  <img src="docs/icon.png" width="112" alt="Videokonverter app icon">
</p>

<h1 align="center">Videokonverter</h1>

<p align="center">
  <b>Offline video and audio converter with a video editor for Windows 11</b><br>
  FFmpeg 9 · H.264, HEVC, AV1, VP9, APV and more · NVIDIA, AMD and Intel GPUs · batch queue · remote access by phone · 11 languages · no cloud
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: GPL-3.0-or-later" src="https://img.shields.io/badge/License-GPL--3.0--or--later-blue"></a>
  <img alt="Windows 11 x64" src="https://img.shields.io/badge/Windows-11%20x64-0078D4">
  <a href="../../releases/latest"><img alt="Version 8.0.0" src="https://img.shields.io/badge/Version-8.0.0-success"></a>
  <img alt="No internet connection required" src="https://img.shields.io/badge/Internet-not%20required-lightgrey">
</p>

<p align="center">
  <b>English</b> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.ru.md">Русский</a> ·
  <a href="README.zh.md">中文</a> ·
  <a href="README.hi.md">हिन्दी</a>
</p>

---

Videokonverter converts between all common video, audio and container formats, cuts and joins clips, and works through whole folders in the background. It uses NVIDIA, AMD and Intel graphics cards wherever that is faster. FFmpeg, every encoder and all fonts ship with the installer, so the program needs no internet connection.

If you like, you can control it from your phone: the Android app [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote) sends videos to the PC and brings the finished files back.

**Download:** the installer is on the [Releases page](../../releases/latest). Requires Windows 11 (64-bit).

![Convert page, dark theme](docs/images/en/convert-dark.png)

<sub>All screenshots come from a test machine without a graphics card (hence “No GPU acceleration” and the CPU line at the bottom left). The demo videos are synthetic.</sub>

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Usage](#usage)
- [Remote access](#remote-access)
- [Formats and encoders](#formats-and-encoders)
- [Hardware acceleration](#hardware-acceleration)
- [Building from source](#building-from-source)
- [Project structure](#project-structure)
- [Technical details](#technical-details)
- [Tests](#tests)
- [Known limitations](#known-limitations)
- [Versions](#versions)
- [License](#license)

## Features

| Area | What it does |
|---|---|
| Video codecs | H.264/AVC, H.265/HEVC, AV1, APV, VP9, VP8, MPEG-4, MPEG-2, VC-1, WMV (WMV 9 / WMV 8), stream copy |
| Audio codecs | AAC-LC, HE-AAC v1, HE-AAC v2, Opus, MP3, FLAC, PCM (16/24/32-bit float), Vorbis, AC-3, E-AC-3, ALAC, WMA (import and export), stream copy |
| Containers | MP4, M4A, MKV, WebM, MOV, 3GP, AVI, MPEG-TS, M2TS, OGG, WAV, FLAC, MP3, AAC (ADTS), ASF/WMV (and WMA) |
| Video settings | Codec, container, encoder, resolution (presets, width/height, original), aspect ratio (black bars, crop, stretch), frame rate with CFR/VFR, automatic quality (CRF/CQ) or manual bitrate (CBR/VBR with maximum), 8/10-bit colour depth |
| Audio settings | Codec, bitrate, sample rate, bit depth, channels (auto, mono up to 7.1) with channel layouts each encoder supports |
| Working mode | Automatic (fastest path), GPU or CPU, each as “Fastest”, “Balanced” or “Best quality” |
| Hardware | NVENC (H.264/HEVC, AV1 from RTX 40), NVDEC/CUDA with a full GPU pipeline, AMD AMF, Intel QSV, D3D11VA. Detected by a test encode, automatic fallback to the CPU |
| Video editor | Trim, shorten start/end, split, cut out, join any number of clips, move and delete segments, undo/redo, in/out points, frame-accurate preview with a filmstrip timeline. Export re-encoded (frame-accurate) or lossless (stream copy), as one file or one file per segment |
| Batch processing | Multiple selection, folders with sub-folders (the folder structure is rebuilt in the output folder), drag and drop, queue with pause/resume/cancel/reorder, 1–8 parallel jobs, restored after a restart |
| Background operation | Keeps working from the notification area, prevents sleep (the screen may still turn off), EcoQoS throttling switched off for FFmpeg, process priority, taskbar progress, notifications, action when finished (e.g. shut down) |
| Presets | Save, load and delete your own profiles |
| Log | One debug log (.txt) per session, viewable in the program; open, save or show the folder from the “Help” menu |
| Remote access | Send videos from an Android phone, choose the format, control the queue, convert videos in shared folders of the PC, play and load the results. In the home network or via Tailscale, encrypted, off by default |
| Languages | English, German, Mandarin Chinese, Hindi, Spanish, French, Arabic, Bengali, Portuguese, Russian, Urdu. The program asks for the language on first start; it can be changed in the settings at any time |
| Theme | Dark, light or same as Windows |

## Screenshots

| | |
|---|---|
| ![Convert page, light theme](docs/images/en/convert-light.png) | ![Video editor](docs/images/en/editor.png) |
| **Convert** (light theme): files and folders, profile with codec, quality, resolution, frame rate and audio | **Video editor**: three segments from two sources, filmstrip timeline, segment table, export |
| ![Queue](docs/images/en/queue.png) | ![Settings](docs/images/en/settings.png) |
| **Queue**: two parallel jobs with speed, remaining time and encoder, overall progress at the bottom | **Settings**: language, theme, performance, background operation and the detected hardware |
| ![Remote access page](docs/images/en/remote.png) | ![Choosing the language on first start](docs/images/en/first-start.png) |
| **Remote access**: pairing, routes, shared folders and output folder | **First start**: choice of 11 languages |

## Installation

1. Download `Videokonverter-v8.0.0-Setup.exe` from the [latest release](https://github.com/MolNi1993/Videokonverter/releases/latest), or [build it yourself](#building-from-source).
2. Run it. It installs for the current user without administrator rights; the folder can be changed.
3. Choose the language on first start. The program then spends a few seconds checking which hardware encoders really work on this PC.

Requirements: Windows 11 x64. A graphics card is optional.
The installer is not code-signed, so Windows SmartScreen shows a warning on first start (“More info” → “Run anyway”).

Settings, your presets, the queue and the logs live in `%APPDATA%\Videokonverter`.
When version 8 starts for the first time, it takes over the settings and presets of “Videokonverter (5 V7)”.

## Usage

**Convert.** Add files or folders (buttons, “File” menu or drag and drop), pick the target format, click “Convert”. Without an output folder the result is saved next to the source file with the suffix `_konvertiert` (changeable under “File name suffix”). Under “Working mode”, “Automatic (fastest)” uses the fastest path for each codec: the graphics card if it can encode that codec, otherwise all CPU cores.

**Video editor.** Add clips, play with the space bar, set in and out points with `I`/`O`; `S` splits at the playhead, `X` cuts out the marked range, `Del` deletes a segment. Arrow keys step one frame, with Shift one second. Segments can be moved, and everything can be undone, including “Clear project”. On export, “Re-encode (frame-accurate)” cuts exactly and brings different clips to one common format; “Lossless (stream copy)” cuts at keyframes without any quality loss.

**Queue.** Every job shows progress, speed (× real time), frames per second, elapsed and remaining time, encoder and resolution. Jobs can be paused, resumed, cancelled and reordered one by one or all at once. If “Start new jobs immediately” is switched off, new jobs wait until you click “Start”. Closing the window keeps the queue running in the notification area.

**Log.** Every session writes a log file with all FFmpeg commands, the detected hardware and the causes of errors. It stays on your PC; the program sends nothing anywhere. The log contains the paths of the processed files, so look through it before you share it, for example in a bug report.

## Remote access

The Android app [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote) turns the PC into a conversion server for your phone. Nothing goes through a cloud: the phone talks to your PC directly.

1. Open *Remote access* on the left, tick *Turn on remote access* and choose *Show QR code*.
2. If Windows Firewall blocks access, use the button on the same page. It creates a rule for this program only, limited to your own subnet and Tailscale.
3. Install the app on the phone and scan the code. This is needed only once per phone.

| Route | When | Requirement |
|---|---|---|
| Wi-Fi/home network | phone and PC in the same network | none |
| Tailscale | on the go, without opening a port in the router | [Tailscale](https://tailscale.com) on PC and phone, same account |

Remote access is off until you turn it on. The connection uses TLS, and the app accepts only the certificate from the QR code. Each phone gets its own key, which you can remove at any time. Paired phones see only the folders you share; originals are never changed or deleted. With *Stay reachable in the notification area* the program keeps working when the window is closed. Details and the interface: [docs/REMOTE-ACCESS.md](docs/REMOTE-ACCESS.md).

## Formats and encoders

| Codec | CPU encoder | GPU encoder |
|---|---|---|
| H.264 | x264 | NVENC, AMF, QSV |
| HEVC | x265 | NVENC, AMF, QSV |
| AV1 | SVT-AV1 (default), libaom, rav1e | NVENC (RTX 40 and newer), AMF, QSV |
| APV | liboapv (always 10-bit 4:2:2) | – |
| VP9 | libvpx-vp9 | QSV |
| VP8 | libvpx | – |
| MPEG-4 Part 2 | mpeg4 | – |
| MPEG-2 | mpeg2video | QSV |
| VC-1 | Windows Media Foundation (`mfenc.exe`) | – |
| WMV 9 / WMV 8 | Media Foundation / FFmpeg wmv2 | – |
| HE-AAC v1/v2 | Fraunhofer FDK AAC (`heaacenc.exe`) | – |
| Other audio codecs | FFmpeg (aac, libopus, libmp3lame, flac, pcm, libvorbis, ac3, eac3, alac, wmav2) | – |

The profile only offers combinations the chosen container can store. Bit depths, channel counts and sample rates a format cannot hold are not offered, or are corrected with a note.

## Hardware acceleration

- **Detection:** On first start (and via “Help → Detect hardware again”) the program encodes a tiny test image with every hardware encoder. Only what actually worked is offered, whatever the driver version, GPU generation or session limits. The result is cached.
- **Full GPU pipeline (NVIDIA):** For single files with simple filters, decoding (NVDEC), scaling (`scale_cuda`), rotation (`transpose_cuda`) and encoding (NVENC) all run on the graphics card without a detour through system memory.
- **Hybrid:** AV1 on an RTX 30 card is decoded with NVDEC and encoded with SVT-AV1 on all CPU cores (Ampere can decode AV1 but not encode it).
- **Fallback:** If a hardware encoder fails during a job, the program repeats the job on the CPU automatically and notes this in the job.

## Building from source

Requirements: Node.js 20 or newer, 7-Zip (`7z`) for the FFmpeg download, optionally MinGW-w64 for the helper programs.

```bash
npm install
node scripts/fetch-ffmpeg.js        # FFmpeg 9.0.2 full_build-shared (gyan.dev) into vendor/ffmpeg, SHA-256 checked
bash native/build.sh                # optional: rebuild the helper programs (prebuilt .exe files are in resources/bin)
node scripts/render-icon.js         # optional: re-render the program icon
npm run dist                        # → dist/Videokonverter-v8.0.0-Setup.exe
npm start                           # development start
```

The installer can be built on Windows or cross-built on Linux.

> **Important when running from source:** the program expects FFmpeg 9.x. Older versions treat `-enc_time_base:v demux` differently – with FFmpeg 6.1, “Frame rate: Original” duplicates huge numbers of frames. The installer ships FFmpeg 9.0.2 and is not affected. `VK_BIN_DIR=<folder>` points the program to a different FFmpeg folder.

## Project structure

```
src/main/          Electron main process
  main.js          window, menu, notification area, sleep prevention, IPC
  cmdbuilder.js    builds the FFmpeg/helper pipelines (the core of the conversion)
  queue.js         queue, progress, pause, watchdog, CPU fallback
  caps.js          hardware/encoder detection by test encode
  probe.js         FFprobe analysis, folder scan
  tools.js         preview proxies, timeline thumbnails, encoder self-test
  settings.js      settings, takeover from previous versions
  edition.js       name and links of this edition
  remote/          remote access: server, pairing, shared folders
  logger.js        debug log
src/renderer/      user interface (HTML/CSS/JavaScript without a framework, Barlow font)
src/shared/        codec/container definitions (formats.js), translations (i18n/*.js)
native/            own helper programs (C/C++)
  heaacenc.c       HE-AAC v1/v2 via libfdk-aac
  mfenc.cpp        VC-1 / WMV 9 via Windows Media Foundation
  procctl.c        suspend/resume processes, EcoQoS off, priority
resources/         icons, compiled helper programs (resources/bin)
third_party/       fdk-aac headers, import library and DLL (for native/build.sh)
scripts/           FFmpeg download, installer build, EXE metadata, icon
licenses/          license texts that are installed with the program
test/              automated tests
docs/              technical notes, screenshots
```

About 7,000 lines of JavaScript, CSS and C/C++ (not counting translations), no runtime dependencies apart from Electron.

## Technical details

Short version – every decision is explained in detail in [docs/TECHNIK.md](docs/TECHNIK.md) (German).

- **One plan per job.** `cmdbuilder.js` turns the source (FFprobe data), the profile and the detected hardware into a plan of one or more stages: FFmpeg alone, or FFmpeg → `heaacenc` (HE-AAC), or FFmpeg → `mfenc` (VC-1/WMV 9) → FFmpeg (muxing). Every command is written to the log in full.
- **Variable frame rates.** With “Frame rate: Original” the encoder keeps the time base of the source (`-enc_time_base:v demux`), so no frame is lost. MPEG-4 Part 2 gets a valid time base (largest divisor ≤ 65535, e.g. 1/45000 for TS sources). x265 and SVT-AV1 receive the real average frame rate as a hint for rate control.
- **Quality value 0 = lossless.** x264 then picks the High 4:4:4 Predictive profile itself; SVT-AV1, libaom and VP9 run in true lossless mode with the settings that give bit-exact results (10-bit SVT-AV1 with keyframes only). The interface shows whether the result is bit-exact.
- **Constant bitrate.** x264 with filler data (`filler=1`, `nal-hrd=cbr` in TS), NVENC `-cbr_padding 1`, AMF `-filler_data 1`. Encoders without filler data treat CBR as a ceiling; the interface points this out.
- **Channel layouts.** Instead of `-ac` (which always forces FFmpeg's default layout), each encoder gets a layout it supports. “Auto” keeps the source layout or picks the smallest supported layout that loses no channel. Every change appears in the job details, e.g. “7.1 → 5.1”.
- **Threads.** Encoders only get thread counts they can handle (x264/x265 choose themselves, APV ≤ 32, VP8/MPEG ≤ 16).
- **Pause and background.** Pausing suspends FFmpeg processes via `NtSuspendProcess` (`procctl.exe`). EcoQoS is switched off for FFmpeg so that Windows does not throttle encoding in the background. A watchdog detects hung processes and output pipes that stay open.
- **Rotation.** Portrait phone videos with a rotation flag are rotated correctly in both the CPU and the GPU path.

## Tests

```bash
node test/run-tests.js              # 97 real conversions: all codec/container pairs, cutting, joining, HE-AAC …
node test/check-i18n.js             # completeness of all 11 languages
node test/remote-test.js            # interface of the remote access: pairing, uploads, conversion, protection
xvfb-run node test/ui-remote.js     # language selection and the “Remote access” page in the real window
node test/gpu-args-test.js <video>  # check GPU/Media Foundation commands against the FFmpeg parser
node test/regression-f010-channels.js [<7.1 source>]   # all audio encoders × layouts mono…7.1 × channel choice
xvfb-run node test/ui-hints-v7.js   # hints and channel selection in the real interface
xvfb-run node test/ui-quality0.js   # hints for quality value 0
xvfb-run node test/ui-screens.js    # start the interface and take screenshots
```

`run-tests.js` creates all test media itself with FFmpeg. The tests use FFmpeg from `PATH` or from `VK_BIN_DIR`; results apply to FFmpeg 9.

The regression tests `regression-f001-f002.js` to `regression-f008-cbr.js` as well as `ui-v7.js` and `ui-progress-f001.js` check fixed bugs (see the [changelog](CHANGELOG.md)). They expect the reference files of the original bug reports as arguments; those files are not part of the repository. They can still be run with your own videos of a similar kind (e.g. a VFR recording, a 10-bit source, a 60-second reference).

## Known limitations

- **Arabic and Urdu:** because of right-to-left rendering, resolutions and units in the file list appear in the wrong order (e.g. “1080×1920” instead of “1920×1080”, “MB 232.6”).
- **libaom in 10-bit:** quality value 0 is not reliably bit-exact. The interface warns and recommends SVT-AV1 (the default AV1 encoder) or 8-bit.
- **CBR without filler data:** SVT-AV1, VP8, VP9, WMV 8, libaom, rav1e and APV only keep a constant bitrate as a ceiling.
- **AMD AMF and Intel QSV** are implemented but were only checked against the FFmpeg parser, not on real AMD or Intel hardware.
- **Lossless cutting** cuts at keyframes; choose “Re-encode” for frame-accurate cuts.
- **Subtitles** are only carried over into MKV (other containers do not support every subtitle format).
- **HE-AAC from mono sources:** because of implicit SBR/PS signalling (needed for ADTS), some decoders, FFmpeg included, report the file as stereo; the content stays mono.
- **Remote access:** the PC has to be switched on and awake (there is a setting that prevents sleep). Another VPN on the PC or phone can block the connection.
- **Windows only:** the program runs on Linux for testing, but only Windows x64 is released and supported.

## Versions

Up to version 7 each version was a program of its own, most recently “Videokonverter (5 V7)”. From version 8 on the program is simply called **Videokonverter**, and new versions replace the previous one. Version 7 stays installed next to it; you can uninstall it once version 8 has started for the first time and taken over the settings.

All changes are listed in the [changelog](CHANGELOG.md).

## License

Videokonverter is licensed under the **GNU General Public License v3.0 or later** ([LICENSE](LICENSE)).

Bundled third-party components (license texts in [licenses/](licenses/)):

| Component | License |
|---|---|
| FFmpeg 9.0.2 (gyan.dev full_build-shared, with x264, x265, SVT-AV1, libvpx, libaom, rav1e, libopus, libvorbis, LAME, liboapv and more) | GPL-3.0 |
| Fraunhofer FDK AAC (`libfdk-aac-2.dll`, used only by `heaacenc.exe`) | Fraunhofer FDK AAC license, no patent rights |
| `heaacenc.exe` (own helper program, `native/heaacenc.c`) | MIT, because the FDK AAC license cannot be combined with the GPL |
| Electron / Chromium | MIT and Chromium licenses |
| Barlow font | SIL Open Font License 1.1 |
| qrcode-generator (QR code for pairing) | MIT |

VC-1 and WMV 9 use the Media Foundation encoders built into Windows; no Microsoft files are shipped.
