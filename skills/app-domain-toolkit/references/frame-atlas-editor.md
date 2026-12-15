# V2 帧动画审阅

仅当用户明确要求在制作中审阅或手动编辑动作时，通过[工坊帧动画卡片](../../app-workflow-control/references/stage5-review-cards.md#模型与动画材料)打开指定动作。常规 V2 按组自主制作、导入并记录实际消费路径，V3 在正式宿主验证，V4 集中审阅。使用专项工具时必须核对本轮导出及实际批准记录，不能代签。卡片支持逐帧对齐、选帧、调整顺序、完整播放、正式导出和确认。正式导出保留实际来源、各帧时长、FPS、循环和公共锚点。

## 打开与编辑

通过 `show_app_workshop`（`review: "production_frame_animation_review"`） 打开项目工作项对应的卡片。图片补帧和视频抽帧均使用现有图集脚本产生的 `PASS` 报告和实际 PNG。若图集已换位置，在卡片清单通过 `sheet` 指定对应文件，字节仍须与报告相符。

Unity 或直接交接 PNG 序列的项目可将已确认的帧写入下列来源清单，按实际顺序填写全部条目。路径相对项目根目录，摘要使用现有工作流的 `sha256:<小写十六进制>` 格式。所有 PNG 采用相同画布。

```json
{
  "schema": "frame-atlas-source/1",
  "name": "walk",
  "canvas": { "width": 128, "height": 96 },
  "anchor": { "x": 64, "y": 88 },
  "fps": 12,
  "loop": true,
  "frames": [{ "file": "art/frames/walk-01.png", "sha256": "sha256:<实际摘要>" }]
}
```

1. 选中一帧，拖动帧图或填写 X／Y。勾选参与导出的帧，拖动或使用前移、后移调整顺序。预览和正式导出使用相同的帧选择与顺序。
2. 播放完整序列，检查姿态时点、首尾衔接、锚点和透明边缘。导出自动裁去全透明边缘，全透明帧仍占其原时长。Cocos 和 Three.js 可以开启旋转排版，回放会还原原朝向。Phaser 和 Unity 使用原始朝向。
3. 点击导出。批次目录含 `atlas-*.png`、`animation.json`、可重新编辑的 `project.json`、`adapter/<引擎>/` 和导出清单。确认对应实际导出。重开卡片时会恢复最近已导出的帧选择、顺序和偏移。

## 正式交接与验证

卡片和 CLI 共用打包逻辑。以下命令可复建产物或校验导出目录。PNG 序列来源将 `--report` 改为 `--source`。

```powershell
node .agents/skills/app-domain-toolkit/scripts/animation/atlas-editor/editor-cli.mjs build --report artifacts/walk-report.json --edits artifacts/walk-edit/project.json --out artifacts/walk-rebuild
node .agents/skills/app-domain-toolkit/scripts/animation/atlas-editor/editor-cli.mjs verify --report artifacts/walk-report.json --edits artifacts/walk-edit/project.json --runtime artifacts/walk-edit/animation.json
```

Cocos、Phaser 和 Three.js 的 `visual-manifest` 继续通过源图集 `spritesheet` 和 `quality_report` 追溯图片或视频路线。在 accepted `frame_animation` 中增加两个文件绑定，并在同一资产的 `runtime_outputs` 声明 `animation.json` 和全部正式图集 PNG。游戏导入时把同批适配器代码一并纳入正式资源或源码目录，正式消费者从该适配器读取图集和清单。文件门先校验原路线，再复建并核对派生清单和图集字节。

```json
{
  "edited_atlas": {
    "project": { "file": "artifacts/walk-edit/project.json", "sha256": "sha256:<实际摘要>" },
    "runtime": { "file": "artifacts/walk-edit/animation.json", "sha256": "sha256:<实际摘要>" }
  }
}
```

Unity 将导出目录中的编辑器导入器连同图集与清单一起接入项目，生成正式 `Sprite` 子资源、独立 `.anim`、由 Animancer Pro 的 `NamedAnimancerComponent` 驱动的播放 Prefab，再执行既有的 [Unity 资源交接读回](../../unity-development-workflow/references/resource-loading-and-frame-handoff.md)。若图集重排导致帧跨页，按实际 GUID + localId 更新交接合同。
