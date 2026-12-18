/** 控制面唯一数据版本。 */
export const VERSION = '1.0';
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
/** 画法推荐、出稿和模块实现共用同一限制，工具类应用不继承游戏界面风格。 */
export const GAME_STYLE_RULE = '游戏 App 禁用 SaaS 风格。按题材、玩法和玩家视线设计大厅、HUD、弹窗与结算，避免套用管理后台、指标卡片矩阵和通用仪表盘。';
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
