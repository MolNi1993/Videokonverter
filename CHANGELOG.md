# Changelog

**English** · [Deutsch](CHANGELOG.de.md)

Up to version 7 each version was a program of its own called “Videokonverter (5 Vx)”. Since version 8 the program is called “Videokonverter”, and new versions replace the previous one.
The numbers F001 … F010 refer to bug reports; each has a regression test in `test/`.

## V8 (8.0.0)

- **Remote access** for the Android app [Videokonverter Remote](https://github.com/MolNi1993/Videokonverter-Remote): send videos, choose the target format, control the queue, convert videos in shared folders of the PC, play and load finished files. In the home network and via Tailscale, encrypted, paired by QR code, off by default. Description and interface: [docs/REMOTE-ACCESS.md](docs/REMOTE-ACCESS.md).
- New page *Remote access* in all 11 languages; optional start with Windows in the notification area (`--tray`).
- Jobs sent by the phone carry a phone symbol in the queue.
- New name “Videokonverter” without a number. Installs next to version 7 and takes over its settings and presets; later versions replace this one.
- The program asks for the language on first start; the installer shows the license notes in English or German.

## V7 (7.0.0)

- **F006 (follow-up):** SVT-AV1 crashed with `hbd-mds=1` on many threads (0xC0000005, e.g. 24 logical CPUs). 10-bit lossless now encodes keyframes only (`-g 1`): stable and bit-exact, but larger files.
- **F007:** “Start new jobs immediately” OFF is respected when jobs are added. The job waits, the footer shows “waiting to start” and the “Start” button.
- **F008:** Constant bitrate with filler data: x264 `filler=1` (MPEG-TS keeps `nal-hrd=cbr`), NVENC `-cbr_padding 1`, AMF `-filler_data 1`. VP8 with a lower quantizer floor. A note for encoders without filler data (SVT-AV1, VP8/VP9, WMV 8, libaom, rav1e, APV).
- **F009:** “Clear project” in the video editor can be undone; the clip table is kept.
- **F010:** E-AC-3 limited to 5.1. Channel layouts per encoder instead of `-ac` (which turned 3.0 into 2.1). “Auto” keeps the source layout or picks a supported layout without losing channels; every change appears in the job details (“7.1 → 5.1”), with a note in the interface. Opus/Vorbis with 2.1, 3.0 and quad fixed.

## V6 (6.0.0)

- **F006:** Quality value 0 (lossless) was not bit-exact in 10-bit.
  - SVT-AV1 with `hbd-mds=1` (full 10-bit mode decision; replaced in V7, see above).
  - libaom in true lossless mode with `enable-order-hint=0` and `arnr-strength 0`. Not reliably bit-exact in 10-bit – the interface warns and recommends SVT-AV1.
  - VP9 with `-lossless 1`, without row multithreading and with a single tile (VP9 was not bit-exact even in 8-bit with “Balanced”/“Best quality”).
  - Each checked frame by frame against the pre-processed reference. With value 0 the interface shows whether the result is bit-exact lossless.

## V5 (5.0.0)

- **F005:** H.264 (x264) with a custom CRF 0 aborted (“high profile doesn't support lossless”). With CRF 0, x264 now encodes losslessly and picks the profile (High 4:4:4 Predictive) itself.
- Edges of the quality scale: SVT-AV1 treated CRF 0 as “not set” (default CRF 35) – now lossless. NVENC `-cq 0` means “automatic” – now 1. QSV `global_quality` at least 1.

## V4 (4.0.0)

- **F004:** VFR sources lost frames and timestamps with frame rate “Original” (60 fps sections were reduced to 30 fps). The encoder now gets the source time base (`-enc_time_base:v demux`), also in “Auto” mode.
- MPEG-4 Part 2 gets a valid time base (denominator ≤ 65535, e.g. 1/45000 for TS sources).
- x265 and SVT-AV1 get the real average frame rate for rate control with VFR.
- Queue: a job whose process has exited but whose output pipes stay open no longer hangs forever.

## V3 (3.0.0)

- **F003:** ALAC ignored “16 bit” (a 24-bit source stayed 24-bit). The sample format is now set for 16 and 24 bit.
- Bit depths a format cannot store are no longer offered or are corrected: M2TS PCM without 32-bit float → 24-bit, ALAC without float → 24-bit, APV always 10-bit 4:2:2 with a note instead of an 8/10-bit choice.

## V2 (2.0.0)

- **F001:** The overall progress (footer, window title, taskbar) follows the job continuously; a new run starts at 0 %.
- **F002:** HEVC on the CPU (x265) aborted with `-threads 24`. x265 now chooses its threads itself; thread limits per encoder (APV ≤ 32, VP8/MPEG ≤ 16). This also affected the fallback from GPU to CPU.
- Error messages name the actual cause instead of generic follow-up messages.
- Own app ID: V2 installs next to V1 and takes over its settings on first start.

## V1.1 (5.1.1)

- Portrait phone videos with a rotation flag are rotated correctly in the GPU path.

## V1 (5.1.0)

- First release: video and audio conversion, video editor, batch processing with a queue, hardware acceleration, background operation, debug log, 11 languages.
