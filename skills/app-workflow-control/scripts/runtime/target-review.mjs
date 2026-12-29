import { statSync } from 'node:fs';
import { needsRemeasure } from './target-repair.mjs';
import { visualSettings } from './visual-settings.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { getWorkSource } from './work-source.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, reviewSlotWrite, reviewStageRoot } from './stage5-review-records.mjs';
import { targetPng, readTargetJson, readTargetSteps, requireEqual, saveTargetJson } from './target-records.mjs';

/** 保留审阅号只用于控制器签发的完整设计稿，普通材料卡不能替代这次确认。 */
export function isTargetReview(value) {
  return value?.stage === 'V2' && value.kind === 'formal-design' && value.reviewId === 'visual-target';
}

/** 随真实人工决定保留所审对象和每个状态的图页，防止批准后在原路径调换状态或宿主。 */
export function targetDecisionScope(manifest) {
  const { projectId, stack, workItemPath, objectId, hostId, layerType, briefRef, recordRef, sourceGroupsRef, items } = manifest;
  // 目录枚举和续作定位只提供审阅号以计算槽名。正式卡片须通过完整清单校验才可生成决定。
  if (!Array.isArray(items)) return;
  return { projectId, stack, workItemPath, objectId, hostId: hostId ?? null, layerType: layerType ?? null,
    briefRef, source: recordRef ?? sourceGroupsRef, items: items.map(({ id, stateId, image, description, designMapping }) =>
      ({ id, stateId, image, description, ...(designMapping && { designMapping }) })) };
}

/** 内容图集只确认新增对象，不能充当页面母稿的放行依据。 */
export function isContentDesign(value) {
  return value?.stage === 'V2' && value.kind === 'formal-design' && value.reviewId === 'content-design';
}

/** 主稿和必要的差异图共用一次决定，编号与业务状态名分离，避免相同名称遮盖条目。 */
function reviewItems({ stateId, stateLabels, viewport }, design) {
  // 映射和原图在同一份审阅清单中冻结，批准后不允许悄悄变更留边或缩放方式。
  const items = [{ id: 'master', title: '完整设计稿', stateId, image: design.masterRef, designMapping: design.designMapping,
    description: (stateLabels?.[stateId] || stateId) + ' · 目标视口 ' + viewport.width + ' × ' + viewport.height }];
  for (const [index, variant] of design.variants.entries()) {
    items.push({ id: 'variant-' + (index + 1), title: '差异 ' + (index + 1) + ' · ' + (stateLabels?.[variant.stateId] || variant.stateId),
      stateId: variant.stateId, description: variant.difference, image: variant.imageRef });
  }
  if (items.length > 100 || items.some(item => item.title.length > 300 || item.description.length > 4000)) {
    throw new WorkflowError('V2.1 整批最多 100 张设计图，标题和差异说明须分别控制在 300 与 4000 字以内');
  }
  return items;
}

/** 同一图片再次交稿也属于新批次。显式绑定简报和交稿记录，不能从旧卡找回批准。 */
function designManifest(repo, work, workItemPath, brief, briefRef, design) {
  const items = reviewItems(brief, design);
  if (design.recordRef) {
    // 主稿和各张差异稿的推荐分别来自已冻结的交稿记录，不能由送审方临时替换。
    const record = readTargetJson(repo, design.recordRef, '精调建议来源');
    const sources = [record, ...(record.variants ?? [])];
    for (const [index, item] of items.entries()) {
      const { tuningRef, tuningRecommendations, visualSettings, visualCategory } = sources[index];
      if (tuningRef) item.tuningRef = tuningRef;
      if (tuningRecommendations) item.tuningRecommendations = tuningRecommendations;
      // 连空值也原样传至审阅校验，避免无效设置被静默忽略后误签。
      if (visualSettings !== undefined) item.visualSettings = visualSettings;
      if (visualCategory !== undefined) item.visualCategory = visualCategory;
    }
  }
  return { schemaVersion: '1.0', stage: 'V2', kind: 'formal-design', reviewId: 'visual-target', mode: 'all',
    title: 'V2.1 设计稿确认', workItemPath, workItemId: work.workItemId, evidenceRoot: reviewStageRoot(work, 'V2'),
    projectId: work.projectId, stack: work.stack, objectId: work.visual.objectId, briefRef,
    ...(work.visual.hostId && { hostId: work.visual.hostId }), ...(work.visual.layerType && { layerType: work.visual.layerType }),
    ...(brief.artReferences && { artReferences: brief.artReferences }),
    ...(design.recordRef ? { recordRef: design.recordRef } : { sourceGroupsRef: design.sourceGroupsRef }),
    items };
}

/** 原样复用沿用原卡；新制主稿由控制器直接生成唯一可送审的整批清单。 */
export async function prepareTargetReview(repo, work, brief, briefRef, design, directory) {
  if (brief.mode === 'reuse') {
    const source = readTargetJson(repo, brief.sourceGroupsRef, '已确认原稿生产组').visualTarget;
    if (source.reviewManifestRef || source.designDecisionRef) {
      const reused = { ...design, reviewManifestRef: source.reviewManifestRef };
      requireDesignApproval(readTargetReview(repo, work, brief, briefRef, reused));
      return reused;
    }
    // 只有从未送审的原件允许补审。已有决定失效时不能丢弃其身份并静默转为新批准。
  }
  const manifest = designManifest(repo, work, getWorkSource(work), brief, briefRef, design);
  // 先核对参数、图页与简报身份，避免提交无效设置后替换现有的待审槽。
  for (const item of manifest.items) visualSettings(repo, work, manifest, item);
  if (Buffer.byteLength(JSON.stringify(manifest, null, 2)) >= 1024 * 1024) throw new WorkflowError('V2.1 设计稿审阅清单过大');
  const reviewManifestRef = await saveTargetJson(repo, directory + '/design/review.json', manifest);
  return { ...design, reviewManifestRef };
}

/** 交稿链头和待审槽一起提交，避免登记失败后用户找不到新稿、旧批准却已作废。 */
export function targetReviewWrite(repo, work, design) {
  const manifest = readTargetJson(repo, design.reviewManifestRef, 'V2.1 设计稿审阅清单');
  const binding = bindingFor(repo, getWorkSource(work), work, design.reviewManifestRef, manifest);
  return reviewSlotWrite(binding, { manifest });
}

/** 即使原清单和旧令牌仍在，换稿、重签简报或切换工作项后也不能读图或提交决定。 */
export function assertTargetCard(repo, work, ref, manifest) {
  if (manifest?.stage !== 'V2' || manifest.kind !== 'formal-design') return;
  if (isContentDesign(manifest)) {
    if (manifest.mode !== 'all' || !Array.isArray(manifest.items) || !manifest.items.length
      || manifest.items.some(item => !item?.image || typeof item.description !== 'string' || !item.description.trim())) {
      throw new WorkflowError('内容图集须按对象提供图片和差异说明，使用整卡审阅');
    }
    // 有页面交稿链时先检查有效母稿，独立内容不能绕开仍在等待确认的界面设计。
    if (work.visual?.targetProgressRef) {
      const steps = readTargetSteps(repo, work);
      if (!steps.master) throw new WorkflowError('请先确认当前界面母稿或核实复用来源');
      const { briefRef } = steps.brief.result;
      requireDesignApproval(readTargetReview(repo, work, readTargetJson(repo, briefRef, '界面简报'), briefRef, steps.master.result));
    }
    return;
  }
  if (!isTargetReview(manifest) && !work.visual?.targetProgressRef) return;
  const steps = work.visual && readTargetSteps(repo, work);
  const design = steps?.master?.result;
  if (!isTargetReview(manifest) || !design?.reviewManifestRef) throw new WorkflowError('请打开本轮 V2.1 设计稿审阅清单');
  requireEqual(ref, design.reviewManifestRef, 'V2.1 设计稿审阅清单');
  const { briefRef } = steps.brief.result;
  const brief = readTargetJson(repo, briefRef, 'V2.1 审阅简报');
  requireEqual(manifest, designManifest(repo, work, getWorkSource(work) ?? manifest.workItemPath, brief, briefRef, design), 'V2.1 当前整批设计稿');
}

/** 原样复用核对整批依据，不能添图、换图、改标注或套用别的宿主的决定。 */
function reusedBinding(repo, work, brief, design, manifest) {
  const source = readTargetJson(repo, brief.sourceGroupsRef, '原稿生产组').visualTarget;
  requireEqual(design.sourceGroupsRef, brief.sourceGroupsRef, '复用原稿来源');
  requireEqual(design.reviewManifestRef, source.reviewManifestRef, '复用原稿审阅清单');
  if (!isTargetReview(manifest) || manifest.mode !== 'all' || manifest.projectId !== work.projectId
      || manifest.stack !== work.stack || manifest.objectId !== work.visual.objectId || !source.designDecisionRef
      || manifest.hostId !== work.visual.hostId || manifest.layerType !== work.visual.layerType) {
    throw new WorkflowError('复用前须具备同一对象的 V2.1 人工确认，请重新制作设计稿');
  }
  const owner = readTargetJson(repo, manifest.briefRef, '原始批准简报');
  requireEqual(owner.workItemId, manifest.workItemId, '复用原稿工作项');
  requireEqual(owner.objectId, manifest.objectId, '复用原稿对象');
  requireEqual(owner.stateId, brief.stateId, '复用原稿代表状态');
  const expectedItems = reviewItems(brief, design);
  requireEqual(manifest.items?.length, expectedItems.length, '复用已确认设计稿整批状态');
  for (const [index, item] of expectedItems.entries()) {
    for (const key of Object.keys(item)) requireEqual(manifest.items[index]?.[key], item[key], '复用已确认设计稿 ' + key);
  }
  const binding = bindingFor(repo, manifest.workItemPath, manifest, design.reviewManifestRef, manifest);
  return { binding, expected: source.designDecisionRef };
}

/** 工坊副本被改写时，回到独立交稿原件逐字节核对。同图恢复可继续沿用批准，尺寸相同的换图不可。 */
function assertSubmittedImages(repo, manifest, record) {
  const submitted = Date.parse(record.submittedAt);
  for (const item of manifest.items) {
    const file = statSync(repoPath(repo, item.image.path).absolute);
    if (Math.floor(file.mtimeMs) <= submitted && Math.floor(file.ctimeMs) <= submitted) continue;
    const original = manifest.recordRef && readTargetJson(repo, manifest.recordRef, 'V2.1 原始交稿');
    const row = original?.stateId === item.stateId ? original : original?.variants?.find(value => value.stateId === item.stateId);
    if (!row?.imageRef || !targetPng(repo, item.image, 'V2.1 审阅图片').equals(targetPng(repo, row.imageRef, 'V2.1 交稿原图'))) {
      throw new WorkflowError('V2.1 已确认的设计稿发生变化，须恢复原图或对变更重新送审 ' + item.stateId);
    }
  }
}

/** 从实际卡槽复核人工决定，不采信命令参数、文件名、历史决定副本或 AI 自报状态。 */
export function readTargetReview(repo, work, brief, briefRef, design) {
  const { reviewManifestRef } = design;
  if (!reviewManifestRef) throw new WorkflowError('缺少 V2.1 设计稿人工确认依据，请重新交稿送审');
  const manifest = readTargetJson(repo, reviewManifestRef, 'V2.1 设计稿审阅清单');
  const workItemPath = getWorkSource(work) ?? manifest.workItemPath;
  let binding, expected;
  if (brief.mode === 'reuse' && manifest.briefRef?.path !== briefRef.path) {
    ({ binding, expected } = reusedBinding(repo, work, brief, design, manifest));
  } else {
    requireEqual(manifest, designManifest(repo, work, workItemPath, brief, briefRef, design), 'V2.1 整批设计稿');
    binding = bindingFor(repo, workItemPath, work, reviewManifestRef, manifest);
  }
  const slot = currentSlot(binding);
  const record = currentDecision(binding, slot);
  if (record) {
    const prefix = binding.evidenceRoot + '/stage5-card-reviews/' + slot.slotKey + '-';
    const path = slot.decisionRef.path;
    if (slot.reviewStage !== binding.stage || slot.reviewKind !== binding.kind || slot.reviewId !== binding.reviewId
        || !path.startsWith(prefix) || !/^[a-f0-9-]{36}\.json$/u.test(path.slice(prefix.length))
        || !Number.isFinite(Date.parse(record.submittedAt))) throw new WorkflowError('V2.1 人工决定未绑定本轮审阅槽');
    if (record.decision === 'APPROVED') assertSubmittedImages(repo, manifest, record);
  }
  if ((record && record.reviewId !== manifest.reviewId) || consumesReview(manifest, slot?.invalidInputs ?? [])) {
    throw new WorkflowError('V2.1 设计稿的审阅批次或上游依据已失效');
  }
  if (expected) requireEqual(slot?.decisionRef, expected, '复用原稿的有效人工确认');
  return { reviewManifestRef, decision: record?.decision ?? 'PENDING',
    ...(expected && { inherited: true }),
    ...(record?.feedback && { feedback: record.feedback }),
    ...(record?.decision === 'APPROVED' && { designDecisionRef: slot.decisionRef }) };
}

/** 仅在 V2.2 前等待。后续步骤逐次检查实际批准版本，重置后无法用旧收据继续。 */
export function requireDesignApproval(review) {
  if (review?.decision !== 'APPROVED' || !review.designDecisionRef) {
    const message = review?.decision === 'REJECTED' ? '设计稿已退回，请按意见修改并重新送审' : '设计稿须经人工确认后才能拆解与生产';
    throw new WorkflowError('V2.1 ' + message, 'DESIGN_APPROVAL_REQUIRED');
  }
  return review.designDecisionRef;
}

/** 只在交稿与拆解之间显示审阅状态。已确认稿继续布局，退回稿先评估影响再重交。 */
export function targetReviewProgress(repo, work, steps = readTargetSteps(repo, work)) {
  if (!steps.master || steps.layout) return;
  const { briefRef } = steps.brief.result;
  const brief = readTargetJson(repo, briefRef, 'V2.1 设计简报');
  const review = readTargetReview(repo, work, brief, briefRef, steps.master.result);
  const next = { PENDING: 'review', APPROVED: 'layout', REJECTED: 'master' }[review.decision];
  if (next === 'layout' && needsRemeasure(repo, work, steps.master.result)) return { next: 'remeasure', ...review };
  return { next, ...review };
}
