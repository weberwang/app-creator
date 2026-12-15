# Three.js 渲染与验证

涉及性能定位或优化时，遵循[公共性能优化规范](../../app-domain-toolkit/references/performance-optimization.md)，按实际瓶颈区分 CPU 更新、GPU 渲染与资源成本，结合 `renderer.info` 和可用采样工具检查几何、材质、纹理及释放；相同视口、场景负载和构建条件下复验，重复进出时核对共享资源仍可使用。

新浏览器工程用 WebGL2 `WebGLRenderer`，按实际 Renderer 检查 Context 属性、颜色空间、自动清屏和设备缩放。WebGPU 采用须有单独的目标浏览器运行证据，静态声明或构建通过不足。

根据面数、实例数、灯光、粒子和目标设备校验 `renderer.info`、GPU 纹理预算、阴影绘制、透明排序和目标帧率。基准在加载前、Scene 稳定运行、动画关闭和 Scene 离开后分别采集。World scene 必须通过实际 3D renderer 检查；表格、静态 UI 和局部屏幕元素可单独测。

阶段范围：V2 核对工程类别和 Profile `evidenceRequirements.assetImport`（`asset-import`），在隔离加载检查中确认实际 GLB/GLTF、纹理、PBR/数据色彩空间及声明的 decoder/transcoder 路径可被加载；不要求完成正式宿主 World Scene 的视觉验收。V3 执行完整 `visual` 证据，包括相机/renderer 世界画面、viewport、交互与退出后的 GPU 资源释放。V4 将实际画面交给用户检查。

浏览器/Three scene 捕获生成证据交给用户检查画面，不自动从截图宣称视觉验收通过。Canvas render/build 成功不能证明模型色彩、碰撞、输入映射、缓存所有权、骨骼动画或其释放真实可用。

按源文件和服务分辨率之外确认当前 Vite base、public 路径、decoder URL、透明边界和打包片段。引擎与基础模块按需使用 TypeScript 检查、相关单测、Vite build 及被工作项声明的场景/显存验证。

涉及渲染器、着色器或灯光时，先从目标模块的锁文件和实际宿主核对 Three.js 版本、渲染器、可用的材质入口及目标浏览器。定位发黑或偏色时，在同一模型、镜头和曝光下分步核对 geometry、材质、颜色纹理及数据纹理、环境光照和色调映射；阴影问题同时查看光源类型、范围、相机边界和实际绘制开销。自定义着色器明确坐标空间、uniform 的单位和时间所有者，并在实际后端编译及执行受影响变体；记录编译错误或降级行为，把正式场景表现交给用户人工确认。引擎范例及常见诊断见[上游 Web 引擎专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/web-engines)与[着色器专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/disciplines/shader-programming)。

来源：`skills/threejs-game-architecture/references/production-build.md`、`skills/threejs-game-asset-integration/references/art-quality-contract.md`、`skills/app-stack-threejs/references/native-contracts.md#mode-threejs-game-model-pipeline`。
