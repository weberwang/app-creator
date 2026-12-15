# App 制作工坊

## 安装

按你使用的客户端选择 **Codex** 或 **Orca**。安装前准备好 Git、npm 和 Node.js（20.11.0 及以上的 20.x 版本，或 21.2.0 及以上版本）。

### 让 Codex 帮你安装

将下面的请求发给 Codex。安装完成后，直接跳到[使用](#使用)。

```text
请从 https://github.com/weberwang/app-creator.git 的 codex/stage5-four-phases 分支
安装「App 制作工坊」到 Codex。将源码保存在用户目录下的独立文件夹，保留已有改动。
按 README 的手动安装步骤构建插件、注册本地市场并安装，最后检查插件是否已启用。
```

### 手动安装

#### 获取源码

首次安装四阶段版时，在准备长期存放插件的目录中运行以下命令。已有该分支源码时，直接进入仓库根目录运行 `npm ci`。

```sh
git clone --branch codex/stage5-four-phases https://github.com/weberwang/app-creator.git
cd app-creator
npm ci
```

请保留源码目录，供本地市场或 Orca 开发目录使用。接下来只需完成对应客户端的安装步骤。

#### 安装到 Codex

确认已安装 Codex CLI，在仓库根目录构建插件并注册本地市场。已在同一目录注册过市场时，跳过第二条命令。

```sh
npm run build:codex-plugin
codex plugin marketplace add .
```

在 Codex 桌面端打开「插件」，选择 **App Creator** 来源，安装并启用 **App 制作工坊**。如果看不到该来源，重启 Codex 后再打开插件目录。

如果 `codex plugin --help` 列出了 `add`，也可以直接在终端安装。

```sh
codex plugin add app-creator-workshop@app-creator
```

安装后可在插件设置中选择全局启用工坊子代理、仅为指定项目启用，或跳过。完成设置后新建聊天。

#### 安装到 Orca

使用 Orca 1.4.291 或更高版本。在仓库根目录运行以下命令。

```sh
npm run build:orca-plugin
```

1. 打开「设置 → 插件 → 开发目录」，添加仓库下的 `.agents/orca-plugins/app-creator-workshop/plugin` 目录并批准权限。
2. 打开「设置 → MCP 服务器」，确认目标工作区已启用 `app-creator-workshop-orca`。
3. 在目标工作区新建 Codex 聊天，打开右侧的「App 制作工坊」面板。

## 使用

### 开始新项目

打开用于存放新项目的空文件夹，新建 Codex 聊天。可以复制下面任一示例，替换成自己的目标平台和首批功能。

```text
使用 $app-creator-workshop:app-creator-workflow 创建一个手机记账应用。
支持 Android 和 iOS，先做记一笔、查看明细和按月统计。
```

```text
使用 $app-creator-workshop:app-creator-workflow 创建一个手机端推箱子游戏。
用滑动手势移动，先做第一关，支持撤销和重新开始。第一关验收后再制作后续关卡。
```

### 继续已有项目

打开项目根目录，在聊天中发送下面这句话，查看当前进度和待审内容。

```text
打开当前项目的工作流。
```

查看进度后，可以说「继续上次未完成的任务」，也可以直接描述要修改的地方。

```text
把记账页的保存按钮移到底部。先检查键盘弹出时的遮挡、列表高度和底部安全区，再一起调整。
```

### 阶段 5 开启持续模式

从模块方案设计（V1）开始使用持续模式，持续到 V3 完成。在支持该模式的 Codex 客户端中，选择模型旁的 **∞**，或在聊天中发送以下指令。

```text
/persistent 从当前模块的实际进度继续。V1 完成方案后送审，等我确认。
确认后连续完成 V2 设计与生产、V3 实现与验证，修复问题并复验。
进入 V4 后提交验收，等我体验并确认。
```

### 审阅和确认

1. **打开待审卡**。在工坊总览中选择待审项，查看图片、流程图或功能设计图。在 Orca 中使用右侧工坊面板。
2. **确认方案**。模块进入 V1 时，核对功能范围和交互。提交修改意见，或确认方案让工坊自动推进 V2 和 V3。
3. **体验并定稿**。进入 V4 后，按卡片里的步骤实际操作。需要调整时，写明操作步骤、当前结果和期望结果。修改后重新体验，满意后确认。

要查看其他待审项，返回工坊总览。需要重置时，先查看重置预览，核对受影响的内容后再确认。
