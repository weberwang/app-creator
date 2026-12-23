import { APP_FRAME_RULE, GAME_FOCUS_RULE, GAME_STYLE_RULE } from './constants.mjs';

/** 整组续作和单图请求共用同一轮构思，避免按编号预设美术倾向。 */
const sketchPlan = '先读取本轮视觉 brief 和生成记录，复用本轮已有构思。首次出图前按 A、B、C 各记一句，再分发单图任务。'
  + '编号不限定色相、光源类型或情绪。实际生图提示词只写当前稿的画面。';

/** 游戏保留场景和玩法状态，通过画面用色及用光探索不同氛围。 */
export const sketchComparison = GAME_STYLE_RULE + '保持已确认的画法、代表场景、镜头、主体和玩法状态一致。'
  + '根据题材、世界观、目标受众和体验目标，在用户约束内自主构思三组适合本游戏的方案，配色、光影和氛围组合应明显不同。'
  + GAME_FOCUS_RULE + sketchPlan;

/** 应用三稿固定核心任务，避免用不同页面、状态或操作流程代替视觉方案对比。 */
export const appSketchComparison = '为同一核心任务独立绘制 A、B、C 三张完整代表页草图，保持页面、数据状态、关键信息和主要操作一致。'
  + '保持已确认的视觉风格、界面策略、核心任务承载方式、角色身份和目标视口一致，遵守用户明确指定的色值、布局等约束。'
  + '根据受众和使用场景构思三组方案，让构图、配色、光影和氛围明显不同，探索控件造型、材质和视觉层级。每张都要看清信息层级、真实文案、控件和反馈状态。'
  + APP_FRAME_RULE + sketchPlan;

/** 初次设计、返修和实施共用同一边界，避免把 SDK 的内部就绪状态画成等待层。 */
export const silentAdPreparation = '广告在后台静默准备，即使已点击也不显示等待层、进度或按钮加载态，不阻断输入。';

/** 跳转期间全屏仅用于定位与输入隔离，加载服务不绘制任何底层。 */
export const navigationForeground = '全屏跳转加载必须透明无背景，只显示前景图片、Logo、动效或进度提示。禁用底色、背景图、截图、渐变、遮罩和模糊。保留稳定的宿主画面并拦截输入，目标可显示后再切换。';

/** 全局视觉确认和中途接手共用一份构思要求，已选定的方案无需重新发散。 */
export const loadingIdeation = silentAdPreparation + navigationForeground + '出稿前按 skills/app-domain-toolkit/references/reference-domain-display-ownership.md#loading-ideation 从本项目的核心动作、标志物或下一幕脑暴至少两种不同的加载创意。'
  + '分别推演短等待循环与跳转进度如何联动真实事件，比较辨识度、遮挡和资源开销，推荐一组并说明取舍。只为推荐方向出稿，复用本轮有效构思。';
