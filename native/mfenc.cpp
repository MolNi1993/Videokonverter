/*
 * mfenc – Windows Media Foundation video encoder front-end.
 * Part of "Videokonverter (5 V7)".
 *
 * Encodes raw I420 (yuv420p) frames read from stdin into an ASF/WMV file
 * using the Windows built-in Media Foundation encoders:
 *   wvc1 = VC-1 Advanced Profile (Windows Media Video 9 Advanced)
 *   wmv3 = Windows Media Video 9 (VC-1 Simple/Main)
 *   wmv2 = Windows Media Video 8
 *   wmv1 = Windows Media Video 7
 * Audio is muxed afterwards by FFmpeg (stream copy of this video track).
 *
 * Usage:
 *   mfenc --codec wvc1 --width 1920 --height 1080 --fps 30000/1001
 *         --bitrate 8000000 [--rc cbr|vbr|quality] [--quality 1-100]
 *         [--gop FRAMES] -o out.wmv
 *   mfenc --probe          (prints available MF encoders as JSON)
 *   mfenc --version
 */
#ifndef WINVER
#define WINVER 0x0A00
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mferror.h>
#include <strmif.h>
#include <initguid.h>
#include <codecapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <fcntl.h>
#include <io.h>
#include <vector>

#define MFENC_VERSION "1.0.0"

/* IID_ICodecAPI {901db4c7-31ce-41a2-85dc-8fa0bf41b8da} (defined locally; not exported by MinGW import libs) */
static const GUID VK_IID_ICodecAPI = {0x901db4c7, 0x31ce, 0x41a2, {0x85, 0xdc, 0x8f, 0xa0, 0xbf, 0x41, 0xb8, 0xda}};


template <class T> static void SafeRelease(T **pp)
{
    if (*pp) { (*pp)->Release(); *pp = NULL; }
}

static void fail(const char *what, HRESULT hr)
{
    char msg[512] = {0};
    FormatMessageA(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, NULL, (DWORD)hr,
                   0, msg, sizeof(msg) - 1, NULL);
    size_t n = strlen(msg);
    while (n && (msg[n - 1] == '\r' || msg[n - 1] == '\n')) msg[--n] = 0;
    fprintf(stderr, "mfenc: %s failed (hr=0x%08lX) %s\n", what, (unsigned long)hr, msg);
}

#define CHECK(expr, what)            \
    do {                             \
        hr = (expr);                 \
        if (FAILED(hr)) {            \
            fail(what, hr);          \
            goto done;               \
        }                            \
    } while (0)

static bool codecGuid(const wchar_t *name, GUID *g)
{
    if (!_wcsicmp(name, L"wvc1") || !_wcsicmp(name, L"vc1")) { *g = MFVideoFormat_WVC1; return true; }
    if (!_wcsicmp(name, L"wmv3") || !_wcsicmp(name, L"wmv9")) { *g = MFVideoFormat_WMV3; return true; }
    if (!_wcsicmp(name, L"wmv2") || !_wcsicmp(name, L"wmv8")) { *g = MFVideoFormat_WMV2; return true; }
    if (!_wcsicmp(name, L"wmv1") || !_wcsicmp(name, L"wmv7")) { *g = MFVideoFormat_WMV1; return true; }
    return false;
}

static int probe(void)
{
    struct { const char *name; GUID sub; } list[] = {
        {"wvc1", MFVideoFormat_WVC1}, {"wmv3", MFVideoFormat_WMV3},
        {"wmv2", MFVideoFormat_WMV2}, {"wmv1", MFVideoFormat_WMV1},
        {"h264", MFVideoFormat_H264}, {"hevc", MFVideoFormat_HEVC},
    };
    printf("{");
    for (size_t i = 0; i < sizeof(list) / sizeof(list[0]); i++) {
        MFT_REGISTER_TYPE_INFO info = {MFMediaType_Video, list[i].sub};
        IMFActivate **acts = NULL;
        UINT32 count = 0;
        HRESULT hr = MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER,
                               MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_ASYNCMFT | MFT_ENUM_FLAG_HARDWARE |
                                   MFT_ENUM_FLAG_LOCALMFT | MFT_ENUM_FLAG_SORTANDFILTER,
                               NULL, &info, &acts, &count);
        if (FAILED(hr)) count = 0;
        for (UINT32 k = 0; k < count; k++) acts[k]->Release();
        if (acts) CoTaskMemFree(acts);
        printf("%s\"%s\":%u", i ? "," : "", list[i].name, (unsigned)count);
    }
    printf("}\n");
    return 0;
}

static HRESULT setCodecApiU32(ICodecAPI *api, const GUID &key, UINT32 value, const char *name)
{
    VARIANT v;
    VariantInit(&v);
    v.vt = VT_UI4;
    v.ulVal = value;
    HRESULT hr = api->SetValue(&key, &v);
    if (FAILED(hr)) fprintf(stderr, "mfenc: note: %s not supported by encoder (hr=0x%08lX)\n", name, (unsigned long)hr);
    return hr;
}

int wmain(int argc, wchar_t **argv)
{
    const wchar_t *codec = L"wvc1", *outPath = NULL, *rc = L"cbr";
    UINT32 width = 0, height = 0, fpsNum = 30, fpsDen = 1, bitrate = 0, quality = 75, gop = 0;
    bool doProbe = false;

    for (int i = 1; i < argc; i++) {
        const wchar_t *a = argv[i];
        const wchar_t *v = (i + 1 < argc) ? argv[i + 1] : NULL;
        if (!wcscmp(a, L"--version")) { printf("mfenc " MFENC_VERSION "\n"); return 0; }
        if (!wcscmp(a, L"--probe")) { doProbe = true; continue; }
        if (!v) { fprintf(stderr, "mfenc: missing value for %ls\n", a); return 1; }
        if (!wcscmp(a, L"--codec")) codec = v;
        else if (!wcscmp(a, L"--width")) width = (UINT32)wcstoul(v, NULL, 10);
        else if (!wcscmp(a, L"--height")) height = (UINT32)wcstoul(v, NULL, 10);
        else if (!wcscmp(a, L"--fps")) {
            wchar_t *end = NULL;
            fpsNum = (UINT32)wcstoul(v, &end, 10);
            fpsDen = (end && *end == L'/') ? (UINT32)wcstoul(end + 1, NULL, 10) : 1;
            if (!fpsDen) fpsDen = 1;
        } else if (!wcscmp(a, L"--bitrate")) bitrate = (UINT32)wcstoul(v, NULL, 10);
        else if (!wcscmp(a, L"--rc")) rc = v;
        else if (!wcscmp(a, L"--quality")) quality = (UINT32)wcstoul(v, NULL, 10);
        else if (!wcscmp(a, L"--gop")) gop = (UINT32)wcstoul(v, NULL, 10);
        else if (!wcscmp(a, L"-o")) outPath = v;
        else { fprintf(stderr, "mfenc: unknown option %ls\n", a); return 1; }
        i++;
    }

    HRESULT hr = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    if (FAILED(hr)) { fail("CoInitializeEx", hr); return 2; }
    hr = MFStartup(MF_VERSION, MFSTARTUP_FULL);
    if (FAILED(hr)) { fail("MFStartup", hr); CoUninitialize(); return 2; }

    if (doProbe) {
        int r = probe();
        MFShutdown();
        CoUninitialize();
        return r;
    }

    int exitCode = 3;
    IMFAttributes *attrs = NULL;
    IMFSinkWriter *writer = NULL;
    IMFMediaType *outType = NULL, *inType = NULL;
    ICodecAPI *api = NULL;
    DWORD stream = 0;
    GUID outSub, inSub = MFVideoFormat_IYUV;
    bool convertNV12 = false;
    unsigned long long frames = 0;
    std::vector<unsigned char> frame, conv;
    const LONGLONG frameDur = (LONGLONG)(10000000.0 * (double)fpsDen / (double)fpsNum + 0.5);

    if (!outPath || !width || !height || (width & 1) || (height & 1)) {
        fprintf(stderr, "mfenc: need -o, --width and --height (even values)\n");
        exitCode = 1;
        goto done;
    }
    if (!codecGuid(codec, &outSub)) {
        fprintf(stderr, "mfenc: unknown codec %ls\n", codec);
        exitCode = 1;
        goto done;
    }
    if (!bitrate) bitrate = (UINT32)((double)width * height * ((double)fpsNum / fpsDen) * 0.12);
    if (bitrate < 64000) bitrate = 64000;

    _setmode(_fileno(stdin), _O_BINARY);

    CHECK(MFCreateAttributes(&attrs, 2), "MFCreateAttributes");
    attrs->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, TRUE);
    attrs->SetUINT32(MF_SINK_WRITER_DISABLE_THROTTLING, TRUE);
    CHECK(MFCreateSinkWriterFromURL(outPath, NULL, attrs, &writer), "MFCreateSinkWriterFromURL");

    CHECK(MFCreateMediaType(&outType), "MFCreateMediaType(out)");
    CHECK(outType->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video), "out major");
    CHECK(outType->SetGUID(MF_MT_SUBTYPE, outSub), "out subtype");
    CHECK(outType->SetUINT32(MF_MT_AVG_BITRATE, bitrate), "out bitrate");
    CHECK(outType->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive), "out interlace");
    CHECK(MFSetAttributeSize(outType, MF_MT_FRAME_SIZE, width, height), "out size");
    CHECK(MFSetAttributeRatio(outType, MF_MT_FRAME_RATE, fpsNum, fpsDen), "out fps");
    CHECK(MFSetAttributeRatio(outType, MF_MT_PIXEL_ASPECT_RATIO, 1, 1), "out par");
    CHECK(writer->AddStream(outType, &stream), "AddStream");

    {
        const GUID candidates[] = {MFVideoFormat_IYUV, MFVideoFormat_I420, MFVideoFormat_NV12};
        hr = E_FAIL;
        for (size_t c = 0; c < 3; c++) {
            SafeRelease(&inType);
            if (FAILED(MFCreateMediaType(&inType))) break;
            inType->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
            inType->SetGUID(MF_MT_SUBTYPE, candidates[c]);
            inType->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
            inType->SetUINT32(MF_MT_DEFAULT_STRIDE, width);
            inType->SetUINT32(MF_MT_FIXED_SIZE_SAMPLES, TRUE);
            inType->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE);
            inType->SetUINT32(MF_MT_SAMPLE_SIZE, width * height * 3 / 2);
            MFSetAttributeSize(inType, MF_MT_FRAME_SIZE, width, height);
            MFSetAttributeRatio(inType, MF_MT_FRAME_RATE, fpsNum, fpsDen);
            MFSetAttributeRatio(inType, MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
            hr = writer->SetInputMediaType(stream, inType, NULL);
            if (SUCCEEDED(hr)) {
                inSub = candidates[c];
                convertNV12 = (c == 2);
                break;
            }
        }
        if (FAILED(hr)) { fail("SetInputMediaType (IYUV/I420/NV12)", hr); goto done; }
    }

    if (SUCCEEDED(writer->GetServiceForStream(stream, GUID_NULL, VK_IID_ICodecAPI, (void **)&api)) && api) {
        if (!_wcsicmp(rc, L"vbr")) {
            setCodecApiU32(api, CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_PeakConstrainedVBR, "VBR");
            setCodecApiU32(api, CODECAPI_AVEncCommonMeanBitRate, bitrate, "mean bitrate");
        } else if (!_wcsicmp(rc, L"quality")) {
            setCodecApiU32(api, CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_Quality, "quality mode");
            setCodecApiU32(api, CODECAPI_AVEncCommonQuality, quality > 100 ? 100 : quality, "quality");
        } else {
            setCodecApiU32(api, CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_CBR, "CBR");
        }
        if (gop) setCodecApiU32(api, CODECAPI_AVEncMPVGOPSize, gop, "GOP size");
    }

    CHECK(writer->BeginWriting(), "BeginWriting");
    fprintf(stderr, "mfenc: codec=%ls %ux%u fps=%u/%u bitrate=%u rc=%ls input=%s\n", codec, width, height,
            fpsNum, fpsDen, bitrate, rc, convertNV12 ? "NV12" : (inSub == MFVideoFormat_I420 ? "I420" : "IYUV"));

    {
        const size_t ySize = (size_t)width * height, cSize = ySize / 4, fSize = ySize + 2 * cSize;
        frame.resize(fSize);
        if (convertNV12) conv.resize(fSize);
        for (;;) {
            size_t got = 0;
            while (got < fSize) {
                size_t n = fread(frame.data() + got, 1, fSize - got, stdin);
                if (n == 0) break;
                got += n;
            }
            if (got < fSize) break; /* end of stream */

            const unsigned char *src = frame.data();
            if (convertNV12) {
                memcpy(conv.data(), frame.data(), ySize);
                const unsigned char *u = frame.data() + ySize, *v = u + cSize;
                unsigned char *uv = conv.data() + ySize;
                for (size_t k = 0; k < cSize; k++) { uv[2 * k] = u[k]; uv[2 * k + 1] = v[k]; }
                src = conv.data();
            }

            IMFMediaBuffer *buf = NULL;
            IMFSample *sample = NULL;
            BYTE *dst = NULL;
            hr = MFCreateMemoryBuffer((DWORD)fSize, &buf);
            if (SUCCEEDED(hr)) hr = buf->Lock(&dst, NULL, NULL);
            if (SUCCEEDED(hr)) {
                memcpy(dst, src, fSize);
                buf->Unlock();
                hr = buf->SetCurrentLength((DWORD)fSize);
            }
            if (SUCCEEDED(hr)) hr = MFCreateSample(&sample);
            if (SUCCEEDED(hr)) hr = sample->AddBuffer(buf);
            if (SUCCEEDED(hr)) hr = sample->SetSampleTime((LONGLONG)frames * frameDur);
            if (SUCCEEDED(hr)) hr = sample->SetSampleDuration(frameDur);
            if (SUCCEEDED(hr)) hr = writer->WriteSample(stream, sample);
            SafeRelease(&sample);
            SafeRelease(&buf);
            if (FAILED(hr)) { fail("WriteSample", hr); goto done; }
            frames++;
            if ((frames % 250) == 0) fprintf(stderr, "mfenc: %llu frames\n", frames);
        }
    }
    if (frames == 0) {
        fprintf(stderr, "mfenc: no input frames received\n");
        exitCode = 4;
        goto done;
    }
    CHECK(writer->Finalize(), "Finalize");
    fprintf(stderr, "mfenc: done, %llu frames\n", frames);
    exitCode = 0;

done:
    SafeRelease(&api);
    SafeRelease(&inType);
    SafeRelease(&outType);
    SafeRelease(&writer);
    SafeRelease(&attrs);
    MFShutdown();
    CoUninitialize();
    return exitCode;
}
