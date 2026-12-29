---
name: app-image-optimization
description: "在用户明确要求压缩图片或转为 WebP 时，为静态 PNG、JPEG、WebP 生成离线候选，保留原件并比较体积。支持同格式量化和 WebP 有损、无损压缩，适用于独立文件和项目资源。"
---

# 图片优化

用户明确要求压缩图片后，按指定文件或目录执行。独立文件任务从下面的命令直接开始。包体分析、发布准备和构建本身不触发压缩。

## 独立压缩图片

在素材目录执行下列命令，将 `<技能目录>` 替换为本技能的绝对路径。输入与输出的相对路径均以当前工作目录为准。也可传入多个文件，或指定目录并加 `--recursive` 处理其子目录。

```sh
node "<技能目录>/scripts/compress.mjs" "banner.png" --output "./candidates" --report "./compression.json"
```

使用新候选目录，按需用 `--report` 写入新的 JSON 报告。脚本复用相邻 `app-skill-runtime` 中的 Sharp；首次运行若提示缺少依赖，在提示给出的工具目录执行 `npm ci`。压缩过程离线，输出文件系统需要支持硬链接。

默认使用 `--format original`，适用于允许有损处理的静态展示图。先做一次 256 色感知量化，再按原格式编码。PNG 保存索引图，WebP 无损写入量化后的像素，JPEG 以 Q90、4:4:4 写入，解码后可能超过 256 色。报告中的 `attempts[0].paletteColors` 是实际调色板色数。

### 直接压缩为 WebP

用户指定 WebP 方案时，加 `--format webp`，跳过调色板量化。处理 PNG、JPEG 前须明确允许转换格式。按用途选择一条命令。

```sh
node "<技能目录>/scripts/compress.mjs" "./photos" --recursive --format webp --quality 82 --output "./photos-webp" --report "./photos.json"
node "<技能目录>/scripts/compress.mjs" "icon.png" --format webp --lossless --output "./icons-webp" --report "./icons.json"
```

- 照片和背景默认使用有损 Q82，`--quality` 可设为 1 到 100 的整数，Alpha 保持不变。Q100 仍为有损模式。
- 文字、细线和透明图标可选 `--lossless`，逐字节核对解码后的 RGBA，包括全透明区域的颜色。该选项与 `--quality` 互斥。无损以校正方向并转换到 sRGB 后的像素为准。

### 核对候选

两种方案都只尝试一次，重编码会按 EXIF 校正方向、转换到 sRGB 并移除原始 EXIF 等元数据。排除法线、遮罩、限定调色板素材以及动画、多页或高于 8 位的图片。

核对报告 `files` 中的 `inputFormat`、实际输出 `format` 和 `outputPath`。只有体积严格缩小才标记 `compressed`，直接编码 WebP 时后缀改为 `.webp`。否则 `kept` 保留原文件名和原始字节，目录内可能混有多种格式。同名候选冲突时保留先写入的文件，后续项报错。查看 `attempts[0]` 中的候选格式、参数、体积和拒绝原因。

交付候选位置和压缩前后的字节数，按需将代表样本交用户检查。整体与最差局部 RMSE、最大 Alpha 误差可用于定位差异。非零退出码时检查逐项错误和报告写入结果。

## 接入项目资源

仅当任务还要求优化或替换项目实际使用的资源时，才进入以下工程流程，阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，按[输出规范](../app-creator-workflow/references/output-files.md)保存候选及所需证据。新制作素材按已定规格归一化尺寸由[素材生产流程](../app-asset-workflow/references/technical-processing.md#正式位图尺寸)负责。

### 输入

- 源图及许可；实际显示尺寸、缩放倍率与DPR；目标设备、Alpha/动画要求；源文件格式、尺寸、方向、文件名及加载路径；用户明确允许的变更范围。

### 共用操作步骤

1. 盘点源图真实解码尺寸、色彩模式、Alpha、方向、文件名、有效边界、帧数和用途，并在正式背景及真实显示尺寸上建立质量基线；默认属性作为需保留的约束。
2. 区分照片、硬边 UI、像素图、透明插画和多帧资源，按上面的独立压缩步骤选择方案。只在用户本次明确允许时转换格式。对有损透明边缘安排预乘和色边检查，要求精确保留源通道值的资源排除并保留原件。
3. 只有本次明确允许且存在可验证的显示/平台依据时，才裁切、缩放改尺寸或重排/拆分图集；未授权时保留原边界、像素尺寸与图集布局。保存源文件，不覆盖原资产。
4. 检查Alpha模式、边缘晕染、色彩空间、mipmap/采样和图集padding；比较相同背景、缩放、压缩后的边缘与细节。
5. 从实际加载路径验证格式解码、方向、像素尺寸和文件名；用户明确允许改变的属性逐项对照目标设备、显示效果和预算，并记录转换参数与工具版本。
6. 保留原图到优化结果的映射、差异数据和回滚方法，对视觉损失需人工审阅的项目单独标出。

### 关键边界

- 包体大、构建失败或发布准备都不构成用户明确的图片优化请求；没有本次变更许可时保持源格式、尺寸、方向、文件名和裁切范围。压缩率下降不等于质量通过。
- 透明图必须在浅色和深色背景上核对边缘；GPU纹理格式、图集和DPR做法由当前Web/引擎适配确认，不将Web工具路径套给Unity或Flutter。

### 交付

- 原图/产物映射、转换参数、尺寸与字节对照、运行加载验证和视觉审查记录。

## 当前技术栈的原生流程

接入已有项目时，按实际加载器和资源配置验证。项目有已登记的专项适配时，从 [native-adapters.json](native-adapters.json) 选取对应模式；其他项目直接使用其已有的导入与加载验证方式。
使用共用读取工具：`node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-image-optimization [sourceSkill]`。单模式可省略来源，多模式必须指定清单中的 `sourceSkill`；输出所选章节、直接公共依赖及按需资源路径，不递归加载其他模式。维护本技能仓库时将 `.agents/skills/` 换为 `skills/`。

