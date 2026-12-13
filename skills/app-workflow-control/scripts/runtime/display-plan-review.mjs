import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { repoPath, requireFile, WorkflowError } from './io.mjs';
import { samePlanRef } from './module-plan.mjs';
import { productionIdentity } from './production-scope.mjs';
import { requireText } from './validation.mjs';
import { assertGameSketchStates } from './game-visible-states.mjs';

/** 根据当前草图中不同的可见状态决定是否需要人工审阅。 */
export function needsDisplayPlanReview(repo, work, { requiresDraft = true } = {}) {
  const draft = work.visual.displayPlanDraftRef;
  if (!draft && !requiresDraft) return false;
  if (!draft) throw new WorkflowError('V2 需要先登记状态草图，以判断是否需要多状态审阅', 'V2_DISPLAY_PLAN_REVIEW_REQUIRED');
  const { ref, plan } = readDisplayPlanForReview(repo, work, draft.path);
  if (!samePlanRef(repo, ref, draft)) throw new WorkflowError('V2 状态草图已变化，请重新登记');
  // 单状态原本可以继续，但已登记修改意见时必须校验审阅决定，避免跳过返工。
  return Boolean(work.visual.displayPlanReviewRef) || new Set(plan.sketches.map(({ state }) => state.trim())).size > 1;
}

/** 校验清单标识互不重复，显示属性允许与业务数据使用不同的结构。 */
function assertRows(rows, label, details) {
  if (!Array.isArray(rows)) throw new WorkflowError(`${label}必须是数组`);
  const ids = new Set();
  for (const row of rows) {
    requireText(row?.id, `${label}.id`);
    requireText(row.name, `${label}.name`);
    if (ids.has(row.id)) throw new WorkflowError(`${label}标识重复：${row.id}`);
    ids.add(row.id);
    details(row);
  }
}

/** 草图使用相对画布的百分比，防止位置缺失或超出用户实际审阅的画布。 */
function assertSketches(sketches) {
  if (!Array.isArray(sketches) || !sketches.length || sketches.length > 20) {
    throw new WorkflowError('V2 方案必须登记 1 到 20 张草图');
  }
  assertRows(sketches, 'V2 草图', ({ id, state, regions, viewport }) => {
    requireText(state, `草图 ${id} 的状态`);
    if (viewport !== undefined && ![viewport?.width, viewport?.height].every((size) => Number.isSafeInteger(size) && size > 0 && size <= 8192)) {
      throw new WorkflowError(`草图 ${id} 的视口宽高必须为 1 到 8192 的整数`);
    }
    if (!Array.isArray(regions) || !regions.length || regions.length > 80) {
      throw new WorkflowError(`草图 ${id} 必须登记 1 到 80 个布局区域`);
    }
    for (const region of regions) {
      requireText(region?.label, `草图 ${id} 的区域名称`);
      if (region.showLabel !== undefined && typeof region.showLabel !== 'boolean') {
        throw new WorkflowError(`草图 ${id} 的数字标签显示标记必须为布尔值`);
      }
      const { x, y, width, height } = region;
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0
        || width <= 0 || height <= 0 || x + width > 100 || y + height > 100) {
        throw new WorkflowError(`草图 ${id} 的区域 ${region.label} 超出画布百分比范围`);
      }
    }
  });
}

/** 参考说明属于用户可见的草图内容，限制数量和长度以便审阅并绑定原方案摘要。 */
function assertReferenceNotes(notes) {
  if (notes === undefined) return;
  if (!Array.isArray(notes) || notes.length > 12) throw new WorkflowError('V2 参考说明须为不超过 12 项的数组');
  for (const note of notes) {
    if (!note || typeof note !== 'object' || Array.isArray(note)
      || Object.keys(note).some((key) => !['label', 'summary', 'source'].includes(key))
      || typeof note.label !== 'string' || !note.label.trim() || note.label.length > 120
      || typeof note.summary !== 'string' || !note.summary.trim() || note.summary.length > 2000
      || (note.source !== undefined && (typeof note.source !== 'string' || !note.source.trim() || note.source.length > 1000))
      || [note.label, note.summary, note.source].some((value) => typeof value === 'string' && /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value))) {
      throw new WorkflowError('V2 参考说明须包含有效名称、摘要及可选来源');
    }
  }
}

/** 同一份内容用于预览和摘要，确认只覆盖用户实际看到的方案。 */
export function readDisplayPlanForReview(repo, work, file, { requireSketches = true } = {}) {
  const { visual, globalVisualBaselineRef, workItemId } = work;
  const path = requireFile(repo, file, 'V2 文字设计方案');
  const bytes = readFileSync(repoPath(repo, path).absolute);
  let plan;
  try {
    plan = JSON.parse(bytes);
  } catch {
    throw new WorkflowError('V2 文字设计方案不是有效 JSON');
  }
  if (plan?.schemaVersion !== '1.0'
    || plan.workItemId !== workItemId || plan.objectId !== visual.objectId
    || !samePlanRef(repo, plan.modulePlanRef, visual.modulePlanRef)
    || !samePlanRef(repo, plan.globalVisualBaselineRef, globalVisualBaselineRef)) {
    throw new WorkflowError('V2 显示清单或人工确认未绑定当前模块方案及全局视觉基线');
  }
  requireText(plan.designSummary, 'V2 文字设计方案.designSummary');
  assertReferenceNotes(plan.referenceNotes);
  assertRows(plan.entities, 'V2 显示实体', (entity) => {
    assertRows(entity.fields, `显示实体 ${entity.id} 的属性`, (field) => {
      requireText(field.type, `显示属性 ${field.id}.type`);
      requireText(field.meaning, `显示属性 ${field.id}.meaning`);
    });
  });
  if (!plan.entities.length) requireText(plan.noDisplayEntitiesReason, 'V2 无显示实体原因');
  if (requireSketches || plan.sketches !== undefined) {
    assertSketches(plan.sketches);
    if (visual.stage === 'V2') assertGameSketchStates(repo, work, plan.sketches);
  }
  if (requireSketches) {
    productionIdentity(repo, visual.modulePlanRef, 'V1 模块方案');
    productionIdentity(repo, globalVisualBaselineRef, '全局视觉基线');
  }
  return { ref: { path, sha256: createHash('sha256').update(bytes).digest('hex') }, plan };
}

/** 出稿许可同时锁定人工决定、当前草图版本及 V1 与全局设计依据。 */
export function assertDisplayPlanReview(repo, work, validateHumanReview) {
  const { visual, workItemId } = work;
  const ref = visual.displayPlanReviewRef;
  if (!ref) throw new WorkflowError('V2 须先审阅草图及显示清单，并取得本轮无需修改的人工确认', 'V2_DISPLAY_PLAN_REVIEW_REQUIRED');
  productionIdentity(repo, ref, 'V2 显示清单确认');
  const review = validateHumanReview(repo, ref, {
    objectId: visual.objectId, stage: 'V2', purpose: 'display-plan', requireTarget: true,
  });
  const target = { path: review.targetRef, sha256: review.targetSha256 };
  if (review.workItemId !== workItemId || (visual.displayPlanDraftRef && !samePlanRef(repo, target, visual.displayPlanDraftRef))) {
    throw new WorkflowError('V2 人工确认未绑定当前工作项及草图版本');
  }
  const { ref: actual } = readDisplayPlanForReview(repo, work, target.path, { requireSketches: Boolean(visual.displayPlanDraftRef) });
  if (!samePlanRef(repo, target, actual)) throw new WorkflowError('V2 已确认的文字设计方案内容已变化，必须重新审阅');
}
