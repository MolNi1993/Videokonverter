#!/usr/bin/env bash
# Cross-compiles the native helper tools for Windows x64 (MinGW-w64) into resources/bin
# and builds a Linux test copy of heaacenc into native/linux (for automated tests).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=resources/bin
mkdir -p "$OUT" native/linux
CC=x86_64-w64-mingw32-gcc-posix
CXX=x86_64-w64-mingw32-g++-posix
FDK=third_party/fdk-aac

$CC -O2 -s -Wall -Wno-unused-function -o "$OUT/heaacenc.exe" native/heaacenc.c -I"$FDK/include" "$FDK/lib/libfdk-aac.dll.a" -static-libgcc
cp "$FDK/bin/libfdk-aac-2.dll" "$OUT/"
$CXX -O2 -s -Wall -municode -static -o "$OUT/mfenc.exe" native/mfenc.cpp -lmfplat -lmfreadwrite -lmfuuid -lole32 -loleaut32 -luuid
$CC -O2 -s -Wall -static -o "$OUT/procctl.exe" native/procctl.c
# Linux build of heaacenc for the test-suite (links system libfdk-aac)
gcc -O2 -Wall -Wno-unused-function -o native/linux/heaacenc native/heaacenc.c -lfdk-aac
ls -la "$OUT"
