import { GAME_STYLE_RULE } from './constants.mjs';

/** A、B、C 只标识候选。整组续作和单图请求共用同一轮构思，避免按编号预设美术倾向。 */
export const sketchComparison = GAME_STYLE_RULE + '保持已确认的画法、代表场景、镜头、主体和玩法状态一致。'
  + '根据题材、世界观、目标受众和体验目标，在用户约束内自主构思三组适合本游戏的方案，配色、光影和氛围组合应明显不同。'
  + '先读取本轮视觉 brief 和生成记录，复用本轮已有构思。首次出图前按 A、B、C 各记一句，再分发单图任务。'
  + '编号不限定色相、光源类型或情绪。实际生图提示词只写当前稿的画面。';

/** 全局视觉确认和中途接手共用一份构思要求，已选定的方案无需重新发散。 */
export const loadingIdeation = '出稿前按 skills/app-domain-toolkit/references/reference-domain-display-ownership.md#loading-ideation 从本项目的核心动作、标志物或下一幕脑暴至少两种不同的加载创意。'
  + '分别推演短等待循环与跳转进度如何联动真实事件，比较辨识度、遮挡和资源开销，推荐一组并说明取舍。只为推荐方向出稿，复用本轮有效构思。';
