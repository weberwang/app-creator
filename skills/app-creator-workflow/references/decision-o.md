# 技术栈识别与平台差异

优先定位本次要改的可运行模块。以下判断说明如何核实工程归属和设备范围。命令与版本以目标模块锁定的工具链和当前安装的原生规范为准。

<a id="decision-o01"></a>

## O01 Unity

**判定** 核对 Assets、ProjectSettings/ProjectVersion.txt、关联编辑器与实际启动场景。按目标平台回读场景、预制体和文本绑定。

**核对** 游戏选一个设计方向。桌面窗口可调大小时，按选定方向核对视口，不假定固定宽高比。序列化引用放普通目录。仅按键加载时使用 `Resources/`，跨目录核对键唯一性。

仅拿到导出的资源目录时，先定位引用它的工程。检查关键预制体是否从正式场景实例化、语言切换是否仍引用同一文案键。 参见[技术栈证据](task-routing.md#stack-evidence)和[客户端初始化](workflow.md#client-initialization)。

<a id="decision-o02"></a>

## O02 Cocos Creator

**判定** 核对 Creator 工程配置、编辑器版本、资源库和启动场景，沿组件脚本追到节点及序列化资源引用。

**核对** 游戏保持一个设计方向。Web 入口按宿主能力提供方向提示或限制并检查适配。仅由 `resources.load` 或 `resources.loadDir` 寻址的资源进入 `assets/resources/`，普通 UUID 引用与 Asset Bundle 各用原目录。

资源文件存在时仍需核对目标场景实际引用。切换场景后检查订阅与资源释放，避免把编辑器中的对象误作运行实例。 参见[技术栈证据](task-routing.md#stack-evidence)和[客户端初始化](workflow.md#client-initialization)。

<a id="decision-o03"></a>

## O03 Phaser

**判定** 确认目标模块依赖 phaser，实际入口创建 Game 并注册 Scene。核对缩放配置、场景启动顺序与退出清理。

**核对** 游戏选定一个设计方向，浏览器窗口旋转不自动引出第二套设计。

切换页面再返回时，检查游戏实例数量和输入监听是否恢复正常。区分宿主页尺寸、画布显示尺寸和逻辑坐标。 参见[技术栈证据](task-routing.md#stack-evidence)和[客户端初始化](workflow.md#client-initialization)。

<a id="decision-o04"></a>

## O04 Three.js

**判定** 沿实际入口确认谁创建渲染器、场景和相机，谁拥有帧循环。仅依赖 three 或加载三维资源不足以认定整个产品的主栈。

**核对** 游戏保持一个设计方向。窗口尺寸变化时核对画布、相机和输入映射。

若网页框架只嵌入一个三维视图，分别检查页面挂载与渲染循环。视图卸载后核对帧调度和专属资源清理。 参见[技术栈证据](task-routing.md#stack-evidence)和[客户端初始化](workflow.md#client-initialization)。

<a id="decision-o05"></a>

## O05 Roblox

**判定** 核对目标 Studio Place 或确实映射到该 Place 的 Rojo 项目。区分客户端与服务端入口，遵循实际宿主的设备、加载和传送机制。

**核对** 按目标设备、输入方式和实际配置确定方向。支持双方向时分别核对，不把 Studio 模拟结果当真机证据。

界面保存位置与玩家运行实例分开检查。涉及传送或会话变化时，记录对应环境可验证的范围。 参见[客户端初始化](workflow.md#client-initialization)和[显示层与宿主](game-architecture.md#game-display-layer-ownership)。

<a id="decision-o06"></a>

## O06 Flutter

**判定** 核对 pubspec.yaml 的 Flutter 配置、实际 Dart 入口与路由，结合工具链和依赖锁定版本确认目标应用。

**核对** 横屏、竖屏或双方向按已确认范围执行。双方向分别设计、冻结并验证目标。

选择双方向时，用同一业务状态对照两个真实视口，核对安全区、键盘遮挡和旋转后的状态保留。 参见[技术栈证据](task-routing.md#stack-evidence)和[客户端初始化](workflow.md#client-initialization)。

<a id="decision-o07"></a>

## O07 Expo

**判定** 确认目标应用依赖 expo，核实实际应用配置、启动入口或文件路由以及本次目标平台。

**核对** 仅选定双方向时分别准备两个方向的设计、冻结与验收依据。

按目标平台核对原生能力。Web 预览可支持对应路径的检查，涉及原生配置时单列尚未验证的目标。 参见[技术栈证据](task-routing.md#stack-evidence)和[客户端初始化](workflow.md#client-initialization)。

<a id="decision-o08"></a>

## O08 Taro

**判定** 核对 @tarojs/taro 或 @tarojs/cli、config/index.*、应用入口、目标端覆盖配置与 taro build --type 的实际取值。

**核对** 按本次目标端核实能力与验证范围，避免只匹配某一种配置文件扩展名。

同一项目有 H5 和小程序入口时，从实际构建脚本追到输出目录。某端构建成功只覆盖该端，宿主专属能力仍须对应证据。 参见[技术栈证据](task-routing.md#stack-evidence)。

<a id="decision-o09"></a>

## O09 ESP32

**判定** 同时核对 ESP-IDF 工程、目标板型和设备屏幕 GUI 入口，再追踪显示驱动、输入、存储与资源配置。

**核对** 依据实际屏幕和硬件确定方向与资源边界。主机检查与真机证据分开，真机运行需明确授权。

只有固件或通信任务且没有屏幕入口时，不因使用 ESP-IDF 增加 GUI 设计。硬件未接入时，列明主机侧已测内容与设备待测项。 参见[技术栈证据](task-routing.md#stack-evidence)。

<a id="decision-o10"></a>

## O10 Node.js

**判定** 追到实际服务启动命令、请求处理、任务或队列消费者，核对配置来源、失败处理和退出清理。

**核对** 纯服务端模块无需界面语言、方向或视觉阶段。前端构建依赖 Node 不能证明产品无界面。

同仓有客户端和后台服务时，分别确认进程、接口和职责。纯脚本按本次输入、退出状态和输出验收。 参见[技术栈证据](task-routing.md#stack-evidence)和[无界面入口](decision-e.md#decision-e03)。
