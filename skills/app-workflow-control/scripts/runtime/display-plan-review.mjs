import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { samePlanRef } from './module-plan.mjs';
import { productionIdentity } from './production-scope.mjs';
import { requireText } from './validation.mjs';
import { assertGameSketchStates } from './game-visible-states.mjs';
import { needsSketchReview } from './v2-sketch-labels.mjs';

/** 根据当前草图中不同的可见状态决定是否需要人工审阅。 */
export function needsDisplayPlanReview(repo, work, { requiresDraft = true } = {}) {
  const draft = work.visual.displayPlanDraftRef;
  if (!draft && !requiresDraft) return false;
  if (!draft) throw new WorkflowError('V2 需要先登记状态草图，以判断是否需要多状态审阅', 'V2_DISPLAY_PLAN_REVIEW_REQUIRED');
  const { ref, plan } = readDisplayPlanForReview(repo, work, draft.path);
  if (!samePlanRef(repo, ref, draft)) throw new WorkflowError('V2 状态草图已变化，请重新登记');
  // 单状态原本可以继续，但已登记修改意见时必须校验审阅决定，避免跳过返工。
  return Boolean(work.visual.displayPlanReviewRef) || needsSketchReview(plan);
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

/** 草图仅交接文字与布局，禁止借扩展字段把设计稿、底图或上一版带给下游。 */
function onlyFields(record, allowed, label) {
  const field = Object.keys(record).find((key) => !allowed.includes(key));
  if (field) throw new WorkflowError(`${label} 不允许字段 ${field}。请只从 V1 模块方案推导草图，设计稿不能作为输入`);
}

/** 文字资料可以帮助核对规则，图稿和全局基线不参与草图布局。 */
function assertTextSource(text, baseline) {
  if (typeof text !== 'string' || !text) return;
  // 链接可包含转义的扩展名，普通文案中的百分号仍按原文处理。
  let value = text;
  try { value = decodeURIComponent(text); } catch { /* 非 URL 文案 */ }
  const normalized = value.replaceAll('\\', '/').toLowerCase();
  const path = baseline?.path?.replaceAll('\\', '/').toLowerCase();
  const hasBaseline = path && (normalized.includes(path) || posix.normalize(normalized).endsWith('/' + path)
    || posix.normalize(normalized) === path);
  const image = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|psd|fig|pen|sketch|drawio)(?![a-z0-9_])/u;
  if (hasBaseline || image.test(normalized) || /data:image\/|(?:^|[/.])figma\.com\/|!\[[^\]]*\]\(|<img\b/u.test(normalized)) {
    throw new WorkflowError('V2 草图只从 V1 模块方案推导，请移除图片、设计稿或全局基线引用');
  }
}

/** 每张草图追溯到实际的 V1 状态，防止相同标签合并不同业务状态并绕过多状态审阅。 */
function assertSketches(sketches, modulePlan, baseline, designRoute) {
  if (!Array.isArray(modulePlan?.entries)) throw new WorkflowError('V1 模块方案缺少状态条目');
  const states = new Set(modulePlan.entries.filter(({ kind }) => kind === 'state').map(({ id }) => id));
  const labels = new Map();
  if (!Array.isArray(sketches) || !sketches.length || sketches.length > 20) {
    throw new WorkflowError('V2 方案必须登记 1 到 20 张草图');
  }
  assertRows(sketches, 'V2 草图', (sketch) => {
    onlyFields(sketch, ['id', 'name', 'stateId', 'state', 'regions', 'viewport', 'recoveryRequirement', 'variants'], 'V2 草图');
    const { id, regions, viewport, variants = [] } = sketch;
    assertTextSource(sketch.name, baseline);
    if (!Array.isArray(variants) || (sketch.variants !== undefined && !variants.length)) {
      throw new WorkflowError(`草图 ${id} 的 variants 必须是非空数组`);
    }
    // 每个差异项单独追溯和反馈，同一状态仍可出现在不同视图中。
    const group = new Set();
    for (const row of [sketch, ...variants]) {
      requireText(row?.state, `草图 ${id} 的状态`);
      const { stateId, state, difference, recoveryRequirement } = row;
      if (row !== sketch) {
        onlyFields(row, ['stateId', 'state', 'difference', 'recoveryRequirement'], 'V2 共用草图状态');
        requireText(difference, `草图 ${id} 的状态差异 difference`);
        assertTextSource(difference, baseline);
      }
      if (recoveryRequirement !== undefined) requireText(recoveryRequirement, '恢复需求原文');
      assertTextSource(recoveryRequirement, baseline);
      assertTextSource(state, baseline);
      if (!states.has(stateId) || (labels.has(state.trim()) && labels.get(state.trim()) !== stateId)) {
        throw new WorkflowError(`草图 ${id} 的 stateId 必须来自 V1 模块方案，且同一显示标签只能对应一个业务状态`);
      }
      if (group.has(stateId)) throw new WorkflowError(`草图 ${id} 重复登记状态 ${stateId}`);
      group.add(stateId);
      labels.set(state.trim(), stateId);
    }
    if (viewport) onlyFields(viewport, ['width', 'height'], 'V2 视口');
    if (viewport !== undefined && ![viewport?.width, viewport?.height].every((size) => Number.isSafeInteger(size) && size > 0 && size <= 8192)) {
      throw new WorkflowError(`草图 ${id} 的视口宽高必须为 1 到 8192 的整数`);
    }
    if (!Array.isArray(regions) || !regions.length || regions.length > 80) {
      throw new WorkflowError(`草图 ${id} 必须登记 1 到 80 个布局区域`);
    }
    for (const region of regions) {
      requireText(region?.label, `草图 ${id} 的区域名称`);
      onlyFields(region, ['label', 'x', 'y', 'width', 'height', 'showLabel'], 'V2 布局区域');
      assertTextSource(region.label, baseline);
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
  // 三维场景可能只有部分状态使用 HUD，其余状态由空间合同和正式稿清单逐项核对。
  if (designRoute !== 'world-3d') {
    const covered = new Set(labels.values());
    const missing = [...states].filter((id) => !covered.has(id));
    if (missing.length) throw new WorkflowError(`V2 草图遗漏 V1 状态：${missing.join('、')}。请补充主体或共用状态 variants`);
  }
}

/** 参考说明属于用户可见的草图内容，限制数量和长度以便审阅并绑定原方案摘要。 */
function assertReferenceNotes(notes, baseline) {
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
    for (const value of [note.label, note.summary, note.source]) assertTextSource(value, baseline);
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
    || !samePlanRef(repo, plan.modulePlanRef, visual.modulePlanRef)) {
    throw new WorkflowError('V2 显示清单未绑定当前 V1 模块方案');
  }
  onlyFields(plan, ['schemaVersion', 'workItemId', 'objectId', 'modulePlanRef', 'designSummary',
    'referenceNotes', 'entities', 'noDisplayEntitiesReason', 'sketches'], 'V2 显示清单');
  onlyFields(plan.modulePlanRef, ['path', 'sha256'], 'V1 模块方案引用');
  requireText(plan.designSummary, 'V2 文字设计方案.designSummary');
  assertTextSource(plan.designSummary, globalVisualBaselineRef);
  assertReferenceNotes(plan.referenceNotes, globalVisualBaselineRef);
  assertRows(plan.entities, 'V2 显示实体', (entity) => {
    onlyFields(entity, ['id', 'name', 'fields'], 'V2 显示实体');
    assertTextSource(entity.name, globalVisualBaselineRef);
    assertRows(entity.fields, `显示实体 ${entity.id} 的属性`, (field) => {
      onlyFields(field, ['id', 'name', 'type', 'meaning'], 'V2 显示属性');
      requireText(field.type, `显示属性 ${field.id}.type`);
      requireText(field.meaning, `显示属性 ${field.id}.meaning`);
      for (const value of [field.name, field.type, field.meaning]) assertTextSource(value, globalVisualBaselineRef);
    });
  });
  if (!plan.entities.length) requireText(plan.noDisplayEntitiesReason, 'V2 无显示实体原因');
  assertTextSource(plan.noDisplayEntitiesReason, globalVisualBaselineRef);
  if (requireSketches || plan.sketches !== undefined) {
    const modulePath = productionIdentity(repo, visual.modulePlanRef, 'V1 模块方案');
    const modulePlan = readJson(repo, modulePath, 'V1 模块方案');
    assertSketches(plan.sketches, modulePlan, globalVisualBaselineRef, visual.designRoute);
    if (visual.stage === 'V2') assertGameSketchStates(repo, work, plan.sketches);
  }
  return { ref: { path, sha256: createHash('sha256').update(bytes).digest('hex') }, plan };
}

/** 出稿许可锁定人工决定、当前草图版本及 V1 来源，正式稿另行核对全局风格。 */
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
