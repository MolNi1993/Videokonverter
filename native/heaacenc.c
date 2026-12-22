/*
 * heaacenc – HE-AAC v1/v2 and AAC-LC encoder front-end for libfdk-aac.
 * Part of "Videokonverter", but licensed separately: the FDK AAC license cannot be combined with the GPL.
 * SPDX-License-Identifier: MIT   (licenses/heaacenc-MIT.txt)
 *
 * Reads interleaved signed 16-bit little-endian PCM from stdin (or a file)
 * and writes an ADTS AAC elementary stream. The calling application muxes
 * the result into the final container with FFmpeg (-c:a copy).
 *
 * Usage:
 *   heaacenc --rate 48000 --channels 2 --profile he|he2|lc
 *            [--bitrate 64000] [--vbr 0-5] [--afterburner 0|1]
 *            -o out.aac [-i input.pcm|-]
 *   heaacenc --version
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
#include <fdk-aac/aacenc_lib.h>

#define HEAACENC_VERSION "1.0.0"

static void usage(void)
{
    fprintf(stderr,
        "heaacenc " HEAACENC_VERSION " (libfdk-aac)\n"
        "usage: heaacenc --rate HZ --channels N --profile he|he2|lc [--bitrate BPS] [--vbr 0-5]\n"
        "                [--afterburner 0|1] -o out.aac [-i in.pcm|-]\n"
        "input: interleaved s16le PCM\n");
}

static const char *err_name(AACENC_ERROR e)
{
    switch (e) {
    case AACENC_OK: return "OK";
    case AACENC_INVALID_HANDLE: return "invalid handle";
    case AACENC_MEMORY_ERROR: return "memory error";
    case AACENC_UNSUPPORTED_PARAMETER: return "unsupported parameter";
    case AACENC_INVALID_CONFIG: return "invalid configuration (check bitrate/samplerate/channels for this profile)";
    case AACENC_INIT_ERROR: return "init error";
    case AACENC_INIT_AAC_ERROR: return "AAC init error";
    case AACENC_INIT_SBR_ERROR: return "SBR init error";
    case AACENC_INIT_TP_ERROR: return "transport init error";
    case AACENC_INIT_META_ERROR: return "metadata init error";
    case AACENC_ENCODE_ERROR: return "encode error";
    case AACENC_ENCODE_EOF: return "EOF";
    default: return "unknown error";
    }
}

#define SETP(param, value)                                                     \
    do {                                                                       \
        AACENC_ERROR e_ = aacEncoder_SetParam(enc, param, (UINT)(value));     \
        if (e_ != AACENC_OK) {                                                 \
            fprintf(stderr, "heaacenc: cannot set %s=%ld: %s\n", #param,       \
                    (long)(value), err_name(e_));                              \
            aacEncClose(&enc);                                                 \
            return 3;                                                          \
        }                                                                      \
    } while (0)

int main(int argc, char **argv)
{
    long rate = 48000, channels = 2, bitrate = 0, vbr = 0, afterburner = 1;
    const char *profile = "he", *outPath = NULL, *inPath = "-";
    int i;

    for (i = 1; i < argc; i++) {
        const char *a = argv[i];
        const char *v = (i + 1 < argc) ? argv[i + 1] : NULL;
        if (!strcmp(a, "--version")) { printf("heaacenc " HEAACENC_VERSION "\n"); return 0; }
        if (!strcmp(a, "-h") || !strcmp(a, "--help")) { usage(); return 0; }
        if (!v) { usage(); return 1; }
        if (!strcmp(a, "--rate")) rate = strtol(v, NULL, 10);
        else if (!strcmp(a, "--channels")) channels = strtol(v, NULL, 10);
        else if (!strcmp(a, "--profile")) profile = v;
        else if (!strcmp(a, "--bitrate")) bitrate = strtol(v, NULL, 10);
        else if (!strcmp(a, "--vbr")) vbr = strtol(v, NULL, 10);
        else if (!strcmp(a, "--afterburner")) afterburner = strtol(v, NULL, 10);
        else if (!strcmp(a, "-o")) outPath = v;
        else if (!strcmp(a, "-i")) inPath = v;
        else { fprintf(stderr, "heaacenc: unknown option %s\n", a); usage(); return 1; }
        i++;
    }
    if (!outPath) { usage(); return 1; }

    int aot;
    if (!strcmp(profile, "lc")) aot = AOT_AAC_LC;
    else if (!strcmp(profile, "he")) aot = AOT_SBR;
    else if (!strcmp(profile, "he2")) aot = AOT_PS;
    else { fprintf(stderr, "heaacenc: unknown profile %s\n", profile); return 1; }

    CHANNEL_MODE mode;
    switch (channels) {
    case 1: mode = MODE_1; break;
    case 2: mode = MODE_2; break;
    case 3: mode = MODE_1_2; break;
    case 4: mode = MODE_1_2_1; break;
    case 5: mode = MODE_1_2_2; break;
    case 6: mode = MODE_1_2_2_1; break;
    case 8: mode = MODE_7_1_BACK; break;
    default: fprintf(stderr, "heaacenc: unsupported channel count %ld\n", channels); return 1;
    }
    if (aot == AOT_PS && channels != 2) {
        fprintf(stderr, "heaacenc: HE-AAC v2 requires stereo input\n");
        return 1;
    }

    FILE *in = stdin;
    if (strcmp(inPath, "-")) {
        in = fopen(inPath, "rb");
        if (!in) { perror("heaacenc: input"); return 2; }
    }
#ifdef _WIN32
    else _setmode(_fileno(stdin), _O_BINARY);
#endif
    FILE *out = fopen(outPath, "wb");
    if (!out) { perror("heaacenc: output"); return 2; }

    HANDLE_AACENCODER enc = NULL;
    if (aacEncOpen(&enc, 0, (UINT)channels) != AACENC_OK) {
        fprintf(stderr, "heaacenc: aacEncOpen failed\n");
        return 3;
    }
    SETP(AACENC_AOT, aot);
    SETP(AACENC_SAMPLERATE, rate);
    SETP(AACENC_CHANNELMODE, mode);
    SETP(AACENC_CHANNELORDER, 1); /* WAV channel order (as delivered by FFmpeg) */
    if (vbr > 0) {
        SETP(AACENC_BITRATEMODE, vbr);
    } else {
        if (bitrate <= 0) bitrate = (aot == AOT_PS) ? 32000 : (aot == AOT_SBR ? 64000 : 192000);
        SETP(AACENC_BITRATEMODE, 0);
        SETP(AACENC_BITRATE, bitrate);
    }
    SETP(AACENC_TRANSMUX, TT_MP4_ADTS);
    SETP(AACENC_SIGNALING_MODE, 0); /* implicit signalling – required for ADTS */
    SETP(AACENC_AFTERBURNER, afterburner ? 1 : 0);

    AACENC_ERROR err = aacEncEncode(enc, NULL, NULL, NULL, NULL);
    if (err != AACENC_OK) {
        fprintf(stderr, "heaacenc: encoder init failed: %s\n", err_name(err));
        aacEncClose(&enc);
        return 3;
    }
    AACENC_InfoStruct info;
    memset(&info, 0, sizeof(info));
    if (aacEncInfo(enc, &info) != AACENC_OK) {
        fprintf(stderr, "heaacenc: aacEncInfo failed\n");
        aacEncClose(&enc);
        return 3;
    }
    fprintf(stderr, "heaacenc: profile=%s aot=%d rate=%ld ch=%ld bitrate=%u frame=%u delay=%u\n",
            profile, aot, rate, channels, aacEncoder_GetParam(enc, AACENC_BITRATE),
            info.frameLength, info.nDelay);

    const size_t frameSamples = (size_t)info.frameLength * (size_t)channels;
    int16_t *pcm = (int16_t *)malloc(frameSamples * sizeof(int16_t));
    const size_t outCap = 20480;
    uint8_t *outbuf = (uint8_t *)malloc(outCap);
    if (!pcm || !outbuf) { fprintf(stderr, "heaacenc: out of memory\n"); return 4; }

    unsigned long long totalIn = 0, totalOut = 0;
    int eof = 0, rc = 0;
    while (1) {
        size_t got = 0;
        if (!eof) {
            got = fread(pcm, sizeof(int16_t), frameSamples, in);
            if (got < frameSamples) eof = 1; /* last (partial) chunk */
        }
        AACENC_BufDesc inDesc, outDesc;
        AACENC_InArgs inArgs;
        AACENC_OutArgs outArgs;
        memset(&inDesc, 0, sizeof(inDesc));
        memset(&outDesc, 0, sizeof(outDesc));
        memset(&inArgs, 0, sizeof(inArgs));
        memset(&outArgs, 0, sizeof(outArgs));

        void *inPtr = pcm;
        INT inId = IN_AUDIO_DATA, inSize = (INT)(got * sizeof(int16_t)), inEl = sizeof(int16_t);
        void *outPtr = outbuf;
        INT outId = OUT_BITSTREAM_DATA, outSize = (INT)outCap, outEl = 1;

        inDesc.numBufs = 1; inDesc.bufs = &inPtr; inDesc.bufferIdentifiers = &inId;
        inDesc.bufSizes = &inSize; inDesc.bufElSizes = &inEl;
        outDesc.numBufs = 1; outDesc.bufs = &outPtr; outDesc.bufferIdentifiers = &outId;
        outDesc.bufSizes = &outSize; outDesc.bufElSizes = &outEl;
        inArgs.numInSamples = (got > 0) ? (INT)got : -1; /* -1 = flush */

        err = aacEncEncode(enc, &inDesc, &outDesc, &inArgs, &outArgs);
        if (err == AACENC_ENCODE_EOF) break;
        if (err != AACENC_OK) {
            fprintf(stderr, "heaacenc: encoding failed: %s\n", err_name(err));
            rc = 5;
            break;
        }
        if (outArgs.numOutBytes > 0) {
            if (fwrite(outbuf, 1, (size_t)outArgs.numOutBytes, out) != (size_t)outArgs.numOutBytes) {
                fprintf(stderr, "heaacenc: write error\n");
                rc = 6;
                break;
            }
            totalOut += (unsigned long long)outArgs.numOutBytes;
        }
        totalIn += got;
        if (got == 0 && outArgs.numOutBytes == 0 && eof) {
            /* flushing; loop until encoder reports EOF */
        }
    }
    fclose(out);
    if (in != stdin) fclose(in);
    aacEncClose(&enc);
    free(pcm);
    free(outbuf);
    fprintf(stderr, "heaacenc: done, %llu samples in, %llu bytes out\n", totalIn, totalOut);
    return rc;
}
