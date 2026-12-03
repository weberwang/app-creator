# GLB 消费者结构回读

从真实加载器、动画播放、挂点和交互消费者提取其依赖的唯一名称。将所需名称写入当前任务的已有规格或临时合同，字段为 `nodes`、`animations` 和 `materials` 名称数组，至少包含一项。仅在存在依赖时声明；不得使用猜测名称或空合同冒充覆盖。

```json
{"nodes":["Player","WeaponSocket"],"animations":["Run"],"materials":["Body"]}
```

默认检查 GLTFLoader 的 `gltf.scene`，即 GLB 的 `scene` 指定场景，未指定时为第一个场景。实际消费者使用 `gltf.scenes` 中其他场景时，在合同添加唯一的场景名称，例如 `"scene":"Alternate"`；两个模型均需存在该场景。默认选择及场景集合可对照[官方 GLTFLoader 源码](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/loaders/GLTFLoader.js)。

```powershell
node .agents/skills/app-stack-threejs/scripts/glb-contract.mjs source.glb optimized.glb consumer-contract.json
```

工具只读两个 GLB 并输出 SHA-256；逐项要求名称唯一，检查声明节点从所选场景根可达，比较到该场景根的有名父节点链及节点网格的材质槽，以及声明的动画和材质是否仍唯一存在。缺失、重名、循环或结构变化均失败；未声明的节点不在检查范围。若正式消费者按数组索引、未命名节点、额外扩展或运行时生成的结构寻址，应另按真实消费者编写验证，不能用名称合同冒充覆盖。JSON 结构可读不证明 GPU 解码、动画内容、变换、外链纹理或视觉结果，继续在真实宿主验证。

参考 [上游模型加载与优化](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af/skills/web-engines/threejs-gltf-loading/SKILL.md)；压缩工具的参数以当前项目实际版本为准。
