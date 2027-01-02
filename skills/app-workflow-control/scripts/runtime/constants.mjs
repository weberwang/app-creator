/** 控制面唯一数据版本。 */
export const VERSION = '1.0';
/** 独立声明卡片类别，避免初始化阶段清单时反向加载交付状态和灰盒校验。 */
export const CONTENT_REVIEW = 'content-plan';
/** 独立收尾只用于末批验收后才决定结束本版的情况。 */
export const VERSION_REVIEW = 'version-scope';
/** 项目级统一阶段及名称。 */
export const STAGES = Object.freeze([
  'commercial-initiation', 'requirements-scope', 'global-baseline', 'foundation-engineering',
  'scene-production', 'cross-module-integration', 'global-integration-validation',
  'release',
]);
/** 阶段 2 游戏与应用共用的盈利模式卡片选项。 */
export const STAGE2_MONETIZATION_OPTIONS = Object.freeze([
  { id: 'iap', label: '内购' },
  { id: 'ads', label: '广告' },
  { id: 'hybrid', label: '混合' },
  { id: 'paid-download', label: '付费下载' },
  { id: 'none', label: '本版暂无商业化' },
]);
/** 阶段 8 复用独立授权的 RELEASE 工作项和既有状态。 */
export const WORK_STAGES = STAGES;
/** 工作项类型覆盖游戏场景、应用页面及瞬态显示层。 */
export const WORK_ITEM_TYPES = Object.freeze([
  'PROJECT', 'FOUNDATION', 'MODULE', 'SCENE', 'PAGE', 'DISPLAY_LAYER',
  'INTEGRATION', 'RELEASE',
]);
/** 共享状态迁移图；BLOCKED 与 RETURN 只能通过显式 transition 恢复。 */
export const TRANSITIONS = Object.freeze({
  INTAKE: ['BASELINE', 'BLOCKED'], BASELINE: ['PROPOSAL', 'BLOCKED'],
  PROPOSAL: ['REVIEW', 'BLOCKED', 'RETURN'],
  REVIEW: ['IMPLEMENTING', 'VALIDATING', 'BLOCKED', 'RETURN'],
  IMPLEMENTING: ['VALIDATING', 'BLOCKED', 'RETURN'],
  VALIDATING: ['PASSED', 'BLOCKED', 'RETURN'],
  PASSED: ['INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'COMPLETE', 'BLOCKED', 'RETURN'],
  INTEGRATING: ['COMPLETE', 'RELEASE_APPROVAL_REQUIRED', 'BLOCKED', 'RETURN'],
  RELEASE_APPROVAL_REQUIRED: ['RELEASING', 'BLOCKED', 'RETURN'],
  RELEASING: ['COMPLETE', 'BLOCKED'],
  RETURN: ['BASELINE', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING'],
  BLOCKED: ['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING', 'RETURN'], COMPLETE: [],
});
/** 技术栈名称保持稳定，项目配置不得自行创建新栈分支。 */
export const STACKS = Object.freeze(['unity', 'cocos', 'phaser', 'threejs', 'flutter', 'expo', 'esp32', 'nodejs', 'roblox', 'taro']);
/** 使用游戏专属项目阶段与基础工程证据的技术栈。 */
export const GAME_STACKS = Object.freeze(['unity', 'cocos', 'phaser', 'threejs', 'roblox']);
/** 可使用应用视觉方向卡的技术栈，设备项目只在有界面时启用。 */
export const APP_STYLE_STACKS = Object.freeze(['flutter', 'expo', 'esp32', 'taro']);
/** 从产品流程到逐页出稿共用同一导航约束，避免把不同标签的选中状态拆成多套页面框架。 */
export const APP_NAVIGATION_RULE = '先区分并列的一级入口、下级页面和页内操作。采用底部导航时，各一级入口共用一套导航框架，切换标签只切换内容与选中状态，不为每个标签另建独立导航页。';
/** 定调与模块设计都从当前任务决定密度，不把代表页布局推广到所有页面。 */
export const APP_TASK_RULE = '按 skills/app-asset-workflow/references/interface-intent.md#app-task-design 结合平台和任务频率，确定同屏信息、常用入口与结果反馈。' + APP_NAVIGATION_RULE;
/** 仅用于新制应用整屏图，避免将流程说明画入当态或改变已确认的拆件。 */
export const APP_FRAME_RULE = '把当前任务的同屏信息、分组和状态线索写进实际提示词。阅读保证行宽和节奏，比较对齐数值与单位，录入保留标签与就近反馈，设备区分读数与设置值。只采用本页适用的取舍。'
  + '按内容关系使用列表、分隔或独立卡片，避免层层套卡和装饰挤占常用入口。复用品牌字阶、图标和功能色，状态不只靠颜色区分。';
/** 应用返修按反馈中的操作步骤定位，避免套用游戏构图检查。 */
export const APP_ART_REPAIR_RULE = '仅在反馈范围内定位受阻步骤，核对入口、同屏信息、操作反馈与恢复路径。保留必要条件和已确认的其他布局，不默认加卡片或删信息。';
/** 画法推荐、出稿和模块实现共用同一限制，工具类应用不继承游戏界面风格。 */
export const GAME_STYLE_RULE = '游戏 App 禁用 SaaS 风格。按题材、玩法和玩家视线设计大厅、HUD、弹窗与结算，保留可玩空间，禁止套用网页、产品介绍页、操作手册、管理后台、指标卡片矩阵和通用仪表盘。';
/** 游戏草图和模块整屏稿共用观看条件，单件还原不重新决定整屏构图。 */
export const GAME_FOCUS_RULE = '把本帧的玩法焦点、关键轮廓和低干扰区域写进实际提示词。按目标显示尺寸组织明暗和疏密，背景装饰避开操作路径、危险信号和读数。用场景布局、物体造型和状态变化表达玩法，不自行添加教学文字、悬浮标签、手指或成排箭头。';
/** 正式画面沿用项目特征，避免把拆件说明或其他状态直接画进效果图。 */
export const GAME_FRAME_RULE = GAME_FOCUS_RULE
  + '沿用项目的形状、功能色和光源，按材质控制反光，克制常驻高光。可操作对象与装饰要易于区分。为可变文字、独立运动和遮挡后的背景留出空间，不画分层说明。';
/** 只用于游戏设计返修，保持用户限定范围，不改变已冻结素材的还原目标。 */
export const GAME_ART_REPAIR_RULE = '美术返修限于反馈范围。先查构图、比例、轮廓和遮挡，再查明度、配色和材质，不默认增加装饰、高光或特效。';
/** 限制正式美术的来源，不改变运行时装配、原生文字和交互行为。 */
export const ART_SOURCE_RULE = '程序仅可绘制均匀纯色基础填充。渐变、纹理、图标、装饰轮廓、描边和光影等须复用或制作正式美术资源，固定组合可一起制作，不得用色块拼画。';
/** 审阅续作和从工作项恢复时都要先看全部状态，不能只按主稿当前可见内容切图。 */
export const ASSET_LAYERING_RULE = '按 skills/app-workflow-control/references/visual-target.md#asset-layering 对照 V1 全部状态判断拆图。'
  + '可分层的视觉对象在根组件登记 layering。仅当局部需要独立复用或运行时调整时才分层，固定组合保留整图，动态数量用原生文字。';
/** 背景与独立装饰并列装配，避免按控件拆图规则把玩法挂在缩放底图下。 */
export const GAME_BACKGROUND_RULE = '按 skills/app-workflow-control/references/visual-target.md#background-decomposition 判断背景合并、拆分和遮挡补全。满幅底图按 #background-adaptation 填 production.background 的保护区与支持画幅，独立装饰用 production.backgroundLayer，与玩法、HUD 分开定位。';
/** 状态图只能验证连通性，方案与出稿还须核对游戏中的实际触发条件。 */
export const GAME_VISIBLE_STATE_RULE = '只设计程序正常、资源有效、数据合法时玩家可见且实际可达的状态。保留玩法规则允许的失败结算、重试与恢复。存档损坏、读档失败、本地场景加载失败、资源或配置缺失等工程故障，即使可重试也只做工程防错与测试。只有产品需求明确要求玩家处理时才单独设计恢复交互，并引用需求原文。崩溃、卡死、非法生成等致命错误不列入多状态方案或出稿。';
/** 执行中副作用较高的动作必须显式停止等待人工决定。 */
export const PROTECTED_ACTIONS = new Set([
  'external-write', 'device', 'sign', 'upload', 'publish', 'payment', 'destructive',
]);
/** 单次工作项中可记录的工程质量门。 */
export const GATES = Object.freeze(['F0', 'F1', 'F2', 'F3', 'F4']);
/** 全局阶段标签仅供稳定诊断输出。 */
export const STAGE_LABELS = Object.freeze({
  'commercial-initiation': '商业立项', 'requirements-scope': '产品定义与版本规划', 'global-baseline': '制作技术方案',
  'foundation-engineering': '基础工程与架构实现', 'scene-production': '模块实现与体验整合',
  'cross-module-integration': '跨模块集成', 'global-integration-validation': '模块集成与整体验收', release: '接入平台',
});
/** 视觉阶段按用户可见交付顺序推进。 */
export const VISUAL_STAGES = Object.freeze(['V1', 'V2', 'V3', 'V4']);
/** 类型到领域类别映射，供技术报告区分游戏与应用验收。 */
export function workCategory(type) {
  return type === 'PAGE' ? 'app' : ['SCENE', 'DISPLAY_LAYER'].includes(type) ? 'game' : 'project';
}

/** 专用原生工件的失效顺序，布局与资产只是 V2 内的两种资料，不是可推进的阶段。 */
export const NATIVE_ARTIFACT_ORDER = Object.freeze(['V1', 'V2', 'LAYOUT', 'ASSETS', 'V3']);
