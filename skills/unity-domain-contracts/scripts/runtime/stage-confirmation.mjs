/** Unity 独立领域输入只在 stageReviews 登记 V1 与 V4。V2.1 设计稿由公共控制器核验工坊决定。 */

import { VISUAL_STAGES } from './visible-contract.mjs';
import { isValidIsoTimestamp } from './timestamp-contract.mjs';

export { VISUAL_STAGES };

const VISIBLE_TYPES = new Set(['SCENE', 'DISPLAY_LAYER']);
const REVIEW_STAGES = Object.freeze(['V1', 'V4']);
const REVIEW_FIELDS = new Set(['stage', 'confirmation']);
const CONFIRMATION_FIELDS = new Set([
  'workItemId', 'stage', 'confirmedBy', 'confirmedAt', 'userMessageRef',
]);

/** 判断值是否为不含数组的普通记录。 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 判断字符串是否包含可审计内容。 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 校验一条用户确认记录；时间戳只用于比较先后顺序，不依赖文件摘要。 */
function validateConfirmation(confirmation, label, expectedStage, errors) {
  if (!isRecord(confirmation)) {
    errors.push(`${label} 必须为对象`);
    return null;
  }
  for (const key of Object.keys(confirmation)) if (!CONFIRMATION_FIELDS.has(key)) errors.push(`${label} 含未声明字段：${key}`);
  for (const field of ['workItemId', 'confirmedBy', 'userMessageRef']) {
    if (!isNonEmptyString(confirmation[field])) errors.push(`${label}.${field} 必须为非空字符串`);
  }
  if (confirmation.stage !== expectedStage) errors.push(`${label}.stage 必须是 ${expectedStage}`);
  if (!isValidIsoTimestamp(confirmation.confirmedAt)) errors.push(`${label}.confirmedAt 必须是有效 ISO 8601 时间`);
  return confirmation;
}

/** 检查阶段确认字段的严格形状。 */
export function validateStageReviewsShape(work) {
  const errors = [];
  if (work.stageReviews === undefined) return errors;
  if (!VISIBLE_TYPES.has(work.workItemType)) return ['只有 SCENE 和 DISPLAY_LAYER Work Item 可以声明 stageReviews'];
  if (!Array.isArray(work.stageReviews)) return ['Work Item.stageReviews 必须为数组'];
  const seenStages = new Set();
  for (const [index, review] of work.stageReviews.entries()) {
    const label = `Work Item.stageReviews[${index}]`;
    if (!isRecord(review)) {
      errors.push(`${label} 必须为对象`);
      continue;
    }
    for (const key of Object.keys(review)) if (!REVIEW_FIELDS.has(key)) errors.push(`${label} 含未声明字段：${key}`);
    if (!REVIEW_STAGES.includes(review.stage)) errors.push(`${label}.stage 只能是 V1 或 V4`);
    else if (seenStages.has(review.stage)) errors.push(`Work Item.stageReviews 不能重复阶段：${review.stage}`);
    else seenStages.add(review.stage);
    validateConfirmation(review.confirmation, label, review.stage, errors);
  }
  return errors;
}

/** 计算不可绕过的前序确认和当前阶段确认阻断。 */
export function stageConfirmationBlockers(work, evidence = null, targetState = work.globalState) {
  if (!VISIBLE_TYPES.has(work.workItemType)) return [];
  const currentStage = work.workItemType === 'SCENE' ? work.scene?.stage : work.displayLayer?.stage;
  const blockers = [];
  if ((work.globalState === 'COMPLETE' || targetState === 'COMPLETE') && currentStage !== 'V4') {
    blockers.push({ code: 'STAGE_COMPLETE_REQUIRES_V4', message: '可见 Work Item 必须到达 V4 并完成全部阶段确认后才能 COMPLETE', next: '在 V4 确认最终交付' });
  }
  // 正式二维稿的批准绑定实际图稿摘要，不能用独立领域输入中的自填记录替代或要求二次确认。
  const currentStatus = work.workItemType === 'SCENE' ? work.scene?.status : work.displayLayer?.status;
  const currentNeedsConfirmation = currentStatus === 'PASS'
    || evidence?.verdict === 'PASS' && evidence?.visualStage === currentStage
    || ['PASSED', 'INTEGRATING', 'COMPLETE'].includes(work.globalState)
    || ['PASSED', 'INTEGRATING', 'COMPLETE'].includes(targetState);
  const reviews = new Map((work.stageReviews ?? []).map((review) => [review.stage, review]));
  const required = currentStage === 'V1' && !currentNeedsConfirmation ? [] : ['V1'];
  if (currentStage === 'V4' && currentNeedsConfirmation) required.push('V4');
  for (const stage of required) {
    const confirmation = reviews.get(stage)?.confirmation;
    if (!isRecord(confirmation)) {
      blockers.push({ code: 'STAGE_CONFIRMATION_PENDING', message: stage + ' 等待人工确认', next: '登记当前版本对应的真实用户决定' });
      continue;
    }
    // 迁移入口独立复查确认形状，不能只验证 workItemId 后信任自报状态。
    const errors = [];
    validateConfirmation(confirmation, stage, stage, errors);
    if (confirmation.workItemId !== work.workItemId || errors.length) {
      blockers.push({ code: 'STAGE_CONFIRMATION_STALE', message: stage + ' 确认缺失或错绑', next: '核对当前工作项和阶段' });
    }
  }
  return blockers;
}

/** 对状态迁移重做阶段确认检查，避免调用方伪造空 inspect 阻断列表绕过门禁。 */
export function assertStageConfirmationGate(work, evidence, targetState, fail) {
  const first = stageConfirmationBlockers(work, evidence, targetState)[0];
  if (first) fail(first.message, 2, { errorCode: first.code, next: first.next });
}
