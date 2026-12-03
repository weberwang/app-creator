# Unity 构建体积归因

确认目标平台限制的是下载、安装、更新还是单个文件大小，并保存当前候选、平台、Build Profile、构建命令、版本和原始日志的真实关联。优先复用该次构建的专用日志与已有候选证据；共享 Editor 日志含多次 Build Report 时，先从已记录的原始构建证据取得本次独立日志，不自动选最后一次。实际候选与日志关系不明确时保留未验证。

只读工具接受一个实际交付文件及本次构建日志，摘要来自已冻结候选证据。以下 PowerShell 示例仅展示核对方式；计算当前文件摘要不能单独证明日志来自该候选。

```powershell
$buildLogHash = (Get-FileHash -Algorithm SHA256 build.log).Hash
$candidateHash = (Get-FileHash -Algorithm SHA256 game.zip).Hash
node .agents/skills/app-stack-unity/scripts/build-size-report.mjs build.log $buildLogHash game.zip $candidateHash
```

工具核对两个文件身份，输出报告分类、用户资产合计、资源条目和单个交付文件字节数。资源条目缺失时 `assetDetails` 为 `NOT_AVAILABLE`，资产级归因未验证。退出码 2 表示文件缺失、空文件、摘要不匹配、日志存在多个报告或报告不完整，归因未运行；报告本身无法证明内容属于所选构建。Build Report 大小按日志单位转换为未压缩字节，候选文件大小直接读取，下载、安装及平台计算值需另取真实证据。

定位占用最高的类别后核对目标平台纹理覆盖、模型内嵌贴图、音频导入、构建场景、Resources 和 StreamingAssets；Addressables 的包内条目查其实际报告。只在用户已授权的优化范围内修改，重建后用同一构建条件和口径比较。运行加载、显示质量及目标平台结果按现有验证和人工确认记录。

方法参考 [上游 Unity 包体归因](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af/skills/unity/unity-build-size/SKILL.md)。工具格式根据实际 Unity 版本复核，无法解析时保留原始证据并报告未验证。
