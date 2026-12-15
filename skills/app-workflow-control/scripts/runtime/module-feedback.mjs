import { GAME_STACKS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { requireText } from './validation.mjs';

/** 分组只记录事件的责任方，HUD 等其他消费者沿用组依赖，不按关卡、状态或表现通道复制同一事件。 */
export function assertGameFeedback(work, plan, data) {
  const game = GAME_STACKS.includes(work.stack);
  const functions = new Set(plan.entries.filter(entry => entry.kind === 'function').map(entry => entry.id));
  const events = new Set();
  for (const group of data.groups) {
    if (group.feedbackEvents === undefined) continue;
    if (!game || !['world', 'hud', 'ui', 'logic'].includes(group.kind)) {
      throw new WorkflowError('游戏手感和表现反馈须归属玩法、HUD、界面或逻辑组');
    }
    if (!Array.isArray(group.feedbackEvents) || !group.feedbackEvents.length) throw new WorkflowError('feedbackEvents 须为非空的游戏事件清单');
    for (const row of group.feedbackEvents) {
      for (const name of ['event', 'functionId', 'gameFeel', 'juice', 'fallback']) {
        requireText(row?.[name], group.id + ' 反馈事件 ' + name);
      }
      if (!functions.has(row.functionId)) throw new WorkflowError('反馈事件未绑定 V1 功能 ' + row.functionId);
      if (events.has(row.event)) throw new WorkflowError('一个反馈事件只能归属一个生产组 ' + row.event);
      events.add(row.event);
    }
  }
  if (data.noFeedbackReason !== undefined) {
    if (!game || events.size) throw new WorkflowError('已交接游戏反馈事件或非游戏模块不能填 noFeedbackReason');
    requireText(data.noFeedbackReason, '沿用或无需新增游戏反馈的依据');
  } else if (game && work.workItemType === 'SCENE' && !events.size) {
    throw new WorkflowError('V2 游戏场景须按关键事件交接 Game Feel 与 Juice，纯静态或完全沿用时填写 noFeedbackReason');
  }
}

/** V3 在现有组观察上核对事件。跨状态可重复触发，但只需在实际消费的状态下提供一次有效观察。 */
export function assertFeedbackObservations(plan, observations) {
  const owners = new Map();
  for (const group of plan.groups) {
    for (const { event } of group.feedbackEvents ?? []) owners.set(event, group.id);
  }
  const remaining = new Set(owners.keys());
  for (const row of observations) {
    if (row.feedbackEvents === undefined) continue;
    if (!Array.isArray(row.feedbackEvents) || new Set(row.feedbackEvents).size !== row.feedbackEvents.length) {
      throw new WorkflowError('V3 观察中的 feedbackEvents 须为不重复的事件名数组');
    }
    for (const event of row.feedbackEvents) {
      if (owners.get(event) !== row.groupId) throw new WorkflowError('V3 反馈事件与生产组不匹配 ' + event);
      remaining.delete(event);
    }
  }
  if (remaining.size) throw new WorkflowError('V3 缺少反馈事件的实际运行观察 ' + [...remaining].join('、'));
}

/** 只为实际游戏场景主动安排手感和反馈，已有数据批次复用事件，仅在密度和节奏变化时回归。 */
export function feedbackGuidance(work, stage, level) {
  if (!GAME_STACKS.includes(work.stack) || work.visual?.designIntent === 'proposal') return;
  if (level?.kind === 'content') {
    if (stage === 'V2' || stage === 'V3') return '扩关复用既有操作手感与表现反馈。节奏或事件密度变化时，回归高频响应、遮挡和清理。';
    return;
  }
  // 独立显示层仅为自己新增的交互交接反馈，宿主已处理的事件不再创建一套。
  if (work.workItemType === 'DISPLAY_LAYER') {
    return {
      V2: '按 skills/app-feedback/SKILL.md 为新增交互制作 Game Feel 和 Juice，在本层 ui 或 hud 组交接 feedbackEvents。宿主已有的事件直接复用。',
      V3: '在实际宿主验证显示层反馈、输入穿透、关闭和恢复，观察中关联本层新增的反馈事件。',
    }[stage];
  }
  if (work.workItemType !== 'SCENE') return;
  return {
    V1: '在 design.feedback 定义关键动作的输入响应、规则确认、拒绝和恢复，写清玩家要感知的结果。',
    V2: '主动按 skills/app-feedback/SKILL.md 为关键事件制作 Game Feel（操作手感）与 Juice（表现反馈），在所属组 feedbackEvents 记录响应与节奏、可调效果及降级。共享事件只做一次，静态或完全复用时填 noFeedbackReason，无需逐项确认。',
    V3: '在正式玩法调试响应、判定和表现时序，验证高频、取消、重试与切场清理。在 module-runtime 的 observations[].feedbackEvents 关联已验证事件和真实输出。',
    V4: '提供可重复操作的试玩入口，让用户感受响应、节奏和反馈强度。按反馈定位事件与受影响组，修改后复验。',
  }[stage];
}
