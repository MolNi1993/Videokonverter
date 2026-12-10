<p align="center">
  <img src="docs/images/symbol.png" width="128" height="128" alt="Videokonverter (5 V7)">
</p>

<h1 align="center">Videokonverter (5 V7)</h1>

<p align="center">
  <b>适用于 Windows 11 的离线视频与音频转换器，附带视频剪辑</b><br>
  FFmpeg 9 · H.264、HEVC、AV1、VP9、APV 等 · 支持 NVIDIA、AMD 和 Intel 显卡 · 批量队列 · 11 种界面语言 · 完全离线
</p>

<p align="center">
  <a href="LICENSE"><img alt="许可证: GPL-3.0" src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-GPL--3.0-blue"></a>
  <img alt="Windows: 11 x64" src="https://img.shields.io/badge/Windows-11%20x64-0078D4">
  <img alt="版本: 7.0.0" src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-7.0.0-success">
  <img alt="GPU: NVIDIA · AMD · Intel" src="https://img.shields.io/badge/GPU-NVIDIA%20%C2%B7%20AMD%20%C2%B7%20Intel-76B900">
  <img alt="界面: 11 种语言" src="https://img.shields.io/badge/%E7%95%8C%E9%9D%A2-11%20%E7%A7%8D%E8%AF%AD%E8%A8%80-orange">
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a> · <b>中文</b> · <a href="README.hi.md">हिन्दी</a></p>

Videokonverter 可在所有常见的视频、音频和容器格式之间转换，能剪切和合并片段，并在后台处理整个文件夹。在更快的情况下，它会使用 NVIDIA、AMD 和 Intel 显卡。FFmpeg、所有编码器和字体都已包含在安装包中，程序无需联网。

![“转换”页面，深色主题](docs/images/zh/convert-dark.png)

<sub>所有截图均来自一台没有显卡的测试机（因此左下角显示“无 GPU 加速”和处理器信息）。演示视频为合成生成。</sub>

## 目录

- [功能](#功能)
- [截图](#截图)
- [安装](#安装)
- [使用方法](#使用方法)
- [格式与编码器](#格式与编码器)
- [硬件加速](#硬件加速)
- [从源代码构建](#从源代码构建)
- [项目结构](#项目结构)
- [技术细节](#技术细节)
- [测试](#测试)
- [已知限制](#已知限制)
- [名称与版本](#名称与版本)
- [许可证](#许可证)

## 功能

| 方面 | 内容 |
|---|---|
| 视频编解码器 | H.264/AVC、H.265/HEVC、AV1、APV、VP9、VP8、MPEG-4、MPEG-2、VC-1、WMV（WMV 9 / WMV 8）、流复制 |
| 音频编解码器 | AAC-LC、HE-AAC v1、HE-AAC v2、Opus、MP3、FLAC、PCM（16/24/32 位浮点）、Vorbis、AC-3、E-AC-3、ALAC、WMA（导入和导出）、流复制 |
| 容器 | MP4、M4A、MKV、WebM、MOV、3GP、AVI、MPEG-TS、M2TS、OGG、WAV、FLAC、MP3、AAC（ADTS）、ASF/WMV（及 WMA） |
| 视频设置 | 编解码器、容器、编码器、分辨率（预设、宽/高、原始）、宽高比（黑边、裁剪、拉伸）、帧率 CFR/VFR、自动质量（CRF/CQ）或手动码率（CBR/VBR 及上限）、8/10 位色深 |
| 音频设置 | 编解码器、码率、采样率、位深、声道（自动、单声道至 7.1），使用各编码器支持的声道布局 |
| 工作模式 | 自动（最快）、GPU 或 CPU，各有“最快”“均衡”“最佳质量”三档 |
| 硬件 | NVENC（H.264/HEVC，AV1 需 RTX 40 及以上）、带完整 GPU 管线的 NVDEC/CUDA、AMD AMF、Intel QSV、D3D11VA。通过测试编码进行检测，失败时自动回退到 CPU |
| 视频剪辑 | 修剪、截短开头/结尾、分割、剪除、合并任意数量的片段、移动和删除片段、撤销/重做、入点/出点、带胶片时间线的逐帧精确预览。导出可选重新编码（逐帧精确）或无损（流复制），输出为单个文件或每段一个文件 |
| 批量处理 | 多选、包含子文件夹的文件夹（在输出文件夹中重建目录结构）、拖放、可暂停/继续/取消/调整顺序的队列、1–8 个并行任务、重启后自动恢复 |
| 后台运行 | 在通知区域继续工作、阻止睡眠（屏幕仍可关闭）、为 FFmpeg 关闭 EcoQoS 节流、进程优先级、任务栏进度、通知、完成后的操作（例如关机） |
| 预设 | 保存、加载和删除自己的配置 |
| 日志 | 每次会话一个调试日志（.txt），可在程序中查看；可通过“帮助”菜单打开、保存或打开所在文件夹 |
| 语言 | 德语（默认）、英语、普通话（中文）、印地语、西班牙语、法语、阿拉伯语、孟加拉语、葡萄牙语、俄语、乌尔都语。设置中的语言列表默认折叠 |
| 外观 | 深色、浅色或跟随 Windows |

## 截图

| | |
|---|---|
| ![“转换”页面，浅色主题](docs/images/zh/convert-light.png) | ![视频剪辑](docs/images/zh/editor.png) |
| **转换**（浅色主题）：文件和文件夹，包含编解码器、质量、分辨率、帧率和音频的配置 | **视频剪辑**：来自两个源的三个片段、胶片时间线、片段表、导出 |
| ![任务队列](docs/images/zh/queue.png) | ![设置](docs/images/zh/settings.png) |
| **任务队列**：两个并行任务，显示速度、剩余时间和编码器，底部为总进度 | **设置**：语言、外观、性能、后台运行以及检测到的硬件 |

## 安装

1. 从[最新版本](https://github.com/MolNi1993/Videokonverter/releases/latest)下载 `Videokonverter-5V7-Setup-7.0.0-x64.exe`，或[自行构建](#从源代码构建)。
2. 运行安装程序。程序为当前用户安装，无需管理员权限；安装文件夹可更改。
3. 首次启动时，程序会用几秒钟检测本机上哪些硬件编码器真正可用。

系统要求：Windows 11 x64。显卡可选。
程序没有数字签名，因此 Windows SmartScreen 会在首次启动时显示警告（“更多信息”→“仍要运行”）。

设置、自定义预设、队列和日志保存在 `%APPDATA%\Videokonverter (5 V7)`。
新版本首次启动时会沿用上一个版本的设置。

## 使用方法

**转换。** 添加文件或文件夹（按钮、“文件”菜单或拖放），选择目标格式，然后点击“转换”。如果未设置输出文件夹，结果会保存在源文件旁边，文件名带后缀 `_konvertiert`（可在“文件名后缀”中修改）。在“工作模式”中，“自动（最快）”会为每种编解码器选择最快的方式：如果显卡能编码该格式就用显卡，否则使用全部 CPU 核心。

**视频剪辑。** 添加片段，按空格键播放，用 `I`/`O` 设置入点和出点；`S` 在播放头处分割，`X` 剪除标记的范围，`Del` 删除片段。方向键逐帧移动，按住 Shift 则逐秒移动。片段可以移动，所有操作都可撤销，包括“清空项目”。导出时，“重新编码（逐帧精确）”精确剪切并把不同片段统一为同一格式；“无损（流复制）”在关键帧处剪切，完全不损失画质。

**任务队列。** 每个任务显示进度、速度（× 实时）、每秒帧数、已用时间和剩余时间、编码器和分辨率。任务可以逐个或全部暂停、继续、取消和调整顺序。如果关闭了“立即开始新任务”，新任务会等到点击“开始”后才运行。关闭窗口后，队列会在通知区域继续运行。

**日志。** 每次会话都会写入一个日志文件，记录所有 FFmpeg 命令、检测到的硬件和错误原因。日志只保存在您的电脑上，程序不会发送任何数据。日志中包含已处理文件的路径，因此在分享（例如附在错误报告中）之前请先检查一遍。

## 格式与编码器

| 编解码器 | CPU 编码器 | GPU 编码器 |
|---|---|---|
| H.264 | x264 | NVENC、AMF、QSV |
| HEVC | x265 | NVENC、AMF、QSV |
| AV1 | SVT-AV1（默认）、libaom、rav1e | NVENC（RTX 40 及以上）、AMF、QSV |
| APV | liboapv（始终为 10 位 4:2:2） | – |
| VP9 | libvpx-vp9 | QSV |
| VP8 | libvpx | – |
| MPEG-4 Part 2 | mpeg4 | – |
| MPEG-2 | mpeg2video | QSV |
| VC-1 | Windows Media Foundation（`mfenc.exe`） | – |
| WMV 9 / WMV 8 | Media Foundation / FFmpeg wmv2 | – |
| HE-AAC v1/v2 | Fraunhofer FDK AAC（`heaacenc.exe`） | – |
| 其他音频编解码器 | FFmpeg（aac、libopus、libmp3lame、flac、pcm、libvorbis、ac3、eac3、alac、wmav2） | – |

配置只提供所选容器能够保存的组合。格式不支持的位深、声道数和采样率不会出现在选项中，或会被修正并附带提示。

## 硬件加速

- **检测：** 首次启动时（以及通过“帮助 → 重新检测硬件”），程序会用每个硬件编码器编码一张极小的测试图像。只有真正成功的编码器才会被提供，与驱动版本、显卡代数或会话数限制无关。结果会被缓存。
- **完整 GPU 管线（NVIDIA）：** 对于使用简单滤镜的单个文件，解码（NVDEC）、缩放（`scale_cuda`）、旋转（`transpose_cuda`）和编码（NVENC）全部在显卡上完成，无需经过内存中转。
- **混合模式：** 在 RTX 30 上，AV1 由 NVDEC 解码，再由 SVT-AV1 在全部 CPU 核心上编码（Ampere 能解码 AV1，但不能编码）。
- **回退：** 如果硬件编码器在任务中失败，程序会自动在 CPU 上重新执行该任务，并在任务中注明。

## 从源代码构建

需要：Node.js 20 或更高版本、用于下载 FFmpeg 的 7-Zip（`7z`），以及可选的 MinGW-w64（用于辅助程序）。

```bash
npm install
node scripts/fetch-ffmpeg.js        # 将 FFmpeg 9.0.2 full_build-shared（gyan.dev）下载到 vendor/ffmpeg，并校验 SHA-256
bash native/build.sh                # 可选：重新编译辅助程序（编译好的 .exe 位于 resources/bin）
node scripts/render-icon.js         # 可选：重新渲染程序图标
npm run dist                        # → dist/Videokonverter-5V7-Setup-7.0.0-x64.exe
npm start                           # 开发模式启动
```

安装程序可在 Windows 上构建，也可在 Linux 上交叉构建。

> **从源代码运行时请注意：** 程序需要 FFmpeg 9.x。旧版本对 `-enc_time_base:v demux` 的处理不同——在 FFmpeg 6.1 下，“帧率：原始”会大量重复帧。安装程序自带 FFmpeg 9.0.2，不受影响。可用 `VK_BIN_DIR=<文件夹>` 指定其他 FFmpeg 文件夹。

## 项目结构

```
src/main/          Electron 主进程
  main.js          窗口、菜单、通知区域、阻止睡眠、IPC
  cmdbuilder.js    生成 FFmpeg/辅助程序管线（转换的核心）
  queue.js         队列、进度、暂停、看门狗、CPU 回退
  caps.js          通过测试编码检测硬件和编码器
  probe.js         FFprobe 分析、文件夹扫描
  tools.js         预览代理文件、时间线缩略图、编码器自检
  settings.js      设置、从旧版本迁移
  logger.js        调试日志
src/renderer/      界面（无框架的 HTML/CSS/JavaScript，Barlow 字体）
src/shared/        编解码器/容器定义（formats.js）、翻译（i18n/*.js）
native/            自有辅助程序（C/C++）
  heaacenc.c       通过 libfdk-aac 编码 HE-AAC v1/v2
  mfenc.cpp        通过 Windows Media Foundation 编码 VC-1 / WMV 9
  procctl.c        暂停/恢复进程、关闭 EcoQoS、优先级
resources/         图标、编译好的辅助程序（resources/bin）
third_party/       fdk-aac 的头文件、导入库和 DLL（供 native/build.sh 使用）
scripts/           FFmpeg 下载、安装程序构建、EXE 元数据、图标
licenses/          随程序安装的许可证文本
test/              自动化测试
docs/              技术说明、截图
```

约 5,000 行 JavaScript 和 C/C++ 代码（不含翻译），除 Electron 外没有运行时依赖。

## 技术细节

简要说明——所有设计决策的详细解释见 [docs/TECHNIK.md](docs/TECHNIK.md)（德语）。

- **每个任务一个计划。** `cmdbuilder.js` 根据源文件（FFprobe 数据）、配置和检测到的硬件生成由一个或多个阶段组成的计划：仅 FFmpeg，或 FFmpeg → `heaacenc`（HE-AAC），或 FFmpeg → `mfenc`（VC-1/WMV 9）→ FFmpeg（封装）。每条命令都会完整写入日志。
- **可变帧率。** 选择“帧率：原始”时，编码器保留源文件的时间基（`-enc_time_base:v demux`），因此不会丢帧。MPEG-4 Part 2 会得到合法的时间基（不超过 65535 的最大约数，例如 TS 源为 1/45000）。x265 和 SVT-AV1 会收到真实的平均帧率，作为码率控制的参考。
- **质量值 0 = 无损。** 此时 x264 会自行选择 High 4:4:4 Predictive 配置；SVT-AV1、libaom 和 VP9 以真正的无损模式运行，并使用能得到逐位一致结果的设置（10 位 SVT-AV1 仅使用关键帧）。界面会提示结果是否逐位一致。
- **恒定码率。** x264 使用填充数据（`filler=1`，TS 中为 `nal-hrd=cbr`），NVENC 使用 `-cbr_padding 1`，AMF 使用 `-filler_data 1`。不支持填充数据的编码器把 CBR 当作上限，界面会对此作出提示。
- **声道布局。** 不使用 `-ac`（它总是强制使用 FFmpeg 的默认布局），而是为每个编码器设置它支持的布局。“自动”会保留源布局，或选择不丢失任何声道的最小受支持布局。每次变化都会显示在任务详情中，例如“7.1 → 5.1”。
- **线程。** 编码器只会得到它们能处理的线程数（x264/x265 自行选择，APV ≤ 32，VP8/MPEG ≤ 16）。
- **暂停与后台。** 暂停通过 `NtSuspendProcess`（`procctl.exe`）挂起 FFmpeg 进程。为 FFmpeg 关闭 EcoQoS，避免 Windows 在后台限制编码速度。看门狗会检测卡住的进程和未关闭的输出管道。
- **旋转。** 带旋转标记的竖屏手机视频在 CPU 和 GPU 路径下都能正确旋转。

## 测试

```bash
node test/run-tests.js              # 97 次真实转换：所有编解码器/容器组合、剪切、合并、HE-AAC …
node test/check-i18n.js             # 检查全部 11 种语言是否完整
node test/gpu-args-test.js <视频>   # 用 FFmpeg 解析器检查 GPU/Media Foundation 命令
node test/regression-f010-channels.js [<7.1 源文件>]   # 所有音频编码器 × 单声道…7.1 布局 × 声道选择
xvfb-run node test/ui-hints-v7.js   # 在真实界面中检查提示和声道选择
xvfb-run node test/ui-quality0.js   # 质量值为 0 时的提示
xvfb-run node test/ui-screens.js    # 启动界面并截图
```

`run-tests.js` 会用 FFmpeg 自行生成全部测试媒体。测试使用 `PATH` 或 `VK_BIN_DIR` 中的 FFmpeg；结果适用于 FFmpeg 9。

回归测试 `regression-f001-f002.js` 至 `regression-f008-cbr.js` 以及 `ui-v7.js` 和 `ui-progress-f001.js` 用于检查已修复的错误（见[更新日志](CHANGELOG.md)）。它们需要原始错误报告中的参考文件作为参数，这些文件不在仓库中。不过也可以用类似的自有视频运行（例如 VFR 录像、10 位源文件、60 秒参考视频）。

## 已知限制

- **阿拉伯语和乌尔都语：** 由于从右到左显示，文件列表中的分辨率和单位顺序会颠倒（例如显示“1080×1920”而不是“1920×1080”，以及“MB 232.6”）。
- **10 位 libaom：** 质量值 0 不能保证逐位一致。界面会发出警告，并建议使用 SVT-AV1（默认 AV1 编码器）或 8 位。
- **不支持填充数据的 CBR：** SVT-AV1、VP8、VP9、WMV 8、libaom、rav1e 和 APV 只把恒定码率当作上限。
- **AMD AMF 和 Intel QSV** 已实现，但只用 FFmpeg 解析器检查过，没有在真实的 AMD 或 Intel 硬件上测试。
- **无损剪切** 在关键帧处剪切；如需逐帧精确的剪切，请选择“重新编码”。
- **字幕** 只会保留到 MKV 中（其他容器不支持所有字幕格式）。
- **单声道源的 HE-AAC：** 由于隐式 SBR/PS 信令（ADTS 需要），部分解码器（包括 FFmpeg）会把文件识别为立体声；实际内容仍是单声道。
- **仅限 Windows：** 程序可在 Linux 上运行以便测试，但只发布并支持 Windows x64 版本。

## 名称与版本

“5”是程序的内部编号（一系列 Windows 11 程序中的第五个），“V”后面的数字是程序版本：**5 V7** = 第 5 个程序，第 7 版（技术版本号 7.0.0）。
每个版本都以自己的名称安装在前一版本旁边，并沿用其设置。

V1 至 V7 的全部更改见[更新日志](CHANGELOG.md)（英文）。

## 许可证

Videokonverter 采用 **GNU 通用公共许可证 v3.0 或更高版本**（[LICENSE](LICENSE)）。

随附的第三方组件（许可证文本见 [licenses/](licenses/)）：

| 组件 | 许可证 |
|---|---|
| FFmpeg 9.0.2（gyan.dev full_build-shared，包含 x264、x265、SVT-AV1、libvpx、libaom、rav1e、libopus、libvorbis、LAME、liboapv 等） | GPL-3.0 |
| Fraunhofer FDK AAC（`libfdk-aac-2.dll`，仅供 `heaacenc.exe` 使用） | Fraunhofer FDK AAC 许可证，不含专利权 |
| Electron / Chromium | MIT 及 Chromium 许可证 |
| Barlow 字体 | SIL Open Font License 1.1 |

VC-1 和 WMV 9 使用 Windows 内置的 Media Foundation 编码器，不随附任何 Microsoft 文件。
