import { recheckTool } from './workshop-recheck.mjs';
import { STAGES } from './constants.mjs';
import { localPendingReview } from './workshop-entry.mjs';
import { v0ReviewRecord, v0ReviewSnapshot, V0_REVIEW_UI } from './v0-review.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { readJson, WorkflowError } from './io.mjs';
import { readWorkshopReviewTarget } from './app-workshop-state.mjs';
import { findEntityPanelToken } from './module-entity-panel-links.mjs';
import { callEntityPanelTool, ENTITY_PANEL_UI } from './module-entity-panel-tools.mjs';
import { reopenStage5Review, stage5ReviewResource } from './stage5-review-tools.mjs';
import { EVIDENCE_SELECTIONS } from './stage5-review-validation.mjs';
import { reopenV2SketchReview, V2_SKETCH_REVIEW_UI } from './v2-sketch-review-tools.mjs';
import { findExistingReviewToken, readMemoryReviewToken } from './workshop-review-tokens.mjs';
import { existingWorkshopReviewTabs } from './workshop-review-tabs.mjs';

/** 专项制作清单的重开和改稿共用同一入口，避免把专项校验降为普通模块送审。 */
const productionTools = { decomposition: 'show_production_decomposition_review', layout: 'show_production_layout_review',
  'asset-review': 'show_production_asset_review', 'frame-animation': 'show_production_frame_animation_review' };

/** 仅返回原审阅的公开用途，不携带旧材料、签名或领取凭据。冻结记录没有直接入口时按阶段重建。 */
export function resubmissionReview(work, row) {
  if (row.recheckSource) return recheckTool(work, row)?.slice(5);
  if (row.kind === 'display-plan') return 'production_sketch_review';
  if (row.kind === 'entity-review') return 'v1_entity';
  if (row.kind === 'foundation-data') return 'stage4_global_entities';
  if (!row.manifestRef) return;
  if (row.phaseId !== 'scene-production') return EVIDENCE_SELECTIONS.has(row.kind) ? 'art_review' : 'workflow_evidence_review';
  return productionTools[row.kind]?.slice(5) ?? 'stage5_review';
}

/** 同一代次存在原令牌时沿用其草稿和提交锁，否则使用进程内草稿。 */
function attachExistingTabs(snapshot, kind) {
  const binding = readMemoryReviewToken(snapshot.token);
  const existing = binding && findExistingReviewToken(kind, binding, (token) => {
    const tabs = existingWorkshopReviewTabs(token);
    return tabs ? 1 + (tabs.edits.length ? 1 : 0) : 0;
  });
  snapshot.tabReview = (existing && existingWorkshopReviewTabs(existing, snapshot.token))
    || { token: snapshot.token, edits: [], transient: true };
}

/** 从项目当前工作项重新核对审阅身份，禁止重开其他项目或失效卡片。 */
export async function pendingReviewSnapshot(session, args, signal, dispatch) {
  const { projectPath, workItemPath } = args;
  const { reviewId } = args;
  if (session.scope.view !== 'project-workshop.html' || projectPath !== session.scope.projectPath) {
    throw new WorkflowError('审阅不属于当前工坊');
  }
  const dashboard = readWorkshopReviewTarget(projectPath, { workItemPath });
  const owner = session.snapshot.current;
  const item = dashboard.current;
  if (!item || item.projectId !== owner?.projectId) {
    throw new WorkflowError('审阅不属于当前项目');
  }
  if (args.recheckKey !== undefined) {
    // 已完成的项目只允许通过服务端复核的重审入口回到过期阶段。
    const work = readJson(projectPath, item.path, '工作项');
    const row = listProjectWorkshopReviewResults(projectPath, item.path, work).find((entry) => entry.id === reviewId);
    const name = recheckTool(work, row);
    if (!dispatch || !name || !/^[A-Za-z0-9_-]+$/.test(args.recheckKey)) throw new WorkflowError('重审入口已失效，请刷新工坊');
    const output = await dispatch(name, { projectPath, workItemPath: item.path,
      recheck: { id: reviewId, key: args.recheckKey } }, signal);
    if (output?.structuredContent?.decision !== 'PENDING' || !output.structuredContent.token) {
      throw new WorkflowError('审阅已变化，请刷新工坊');
    }
    return { uri: output._meta.ui.resourceUri, snapshot: output.structuredContent };
  }
  if (item.staleStageIds?.length) throw new WorkflowError('上游审阅已变化，请先重新确认上游阶段');
  const work = readJson(projectPath, item.path, '工作项');
  // V0 没有 V1 清单槽，重启后也只能按两级建议的原始代次重开。
  if (reviewId.startsWith('round:') && v0ReviewRecord(projectPath, item, work)?.id === reviewId) {
    return { uri: V0_REVIEW_UI.resourceUri, snapshot: v0ReviewSnapshot(dashboard, reviewId) };
  }
  const entry = localPendingReview(projectPath, item, work, reviewId);
  if (!entry) throw new WorkflowError('审阅已变化或尚未送审，请刷新工坊');
  if (item.stageId !== 'scene-production') {
    const target = { projectPath, workItemPath: item.path };
    if (entry.manifestRef) {
      const snapshot = await reopenStage5Review(projectPath, { ...target, manifestPath: entry.manifestRef.path, generation: entry.reviewVersion }, entry.kind, signal);
      if (snapshot.decision !== 'PENDING' || !snapshot.token) throw new WorkflowError('审阅已变化，请刷新工坊');
      attachExistingTabs(snapshot, 'stage5');
      return { uri: stage5ReviewResource('show_workflow_evidence_review').resourceUri, snapshot };
    }
    if (!dispatch) throw new WorkflowError('请从原会话重新打开审阅');
    // 重开以实际工作项和审阅槽为准，不接受界面指定工具、材料路径或原文。
    const source = entry.pendingSource;
    let output;
    if (source) {
      const stage = STAGES.indexOf(item.stageId);
      const name = recheckTool(work, entry);
      const field = ['conceptPath', 'briefPath', 'architecturePath', 'proposalPath'][stage];
      output = await dispatch(name, { ...target, reopenGeneration: source.generation,
        ...(source.path && { [field]: source.path }), ...(source.prototypePath && { prototypePath: source.prototypePath }),
        ...(stage < 2 && entry.kind && { kind: entry.kind }) }, signal);
    } else if (entry.kind === 'foundation-data') {
      output = await dispatch('show_stage4_global_entities', target, signal);
    }
    if (!output?.structuredContent?.token) throw new WorkflowError('审阅已变化，请刷新工坊');
    return { uri: output._meta.ui.resourceUri, snapshot: output.structuredContent };
  }
  if (entry.manifestRef) {
    const name = productionTools[entry.kind] || 'show_stage5_review';
    const kind = productionTools[entry.kind] ? entry.kind : undefined;
    const snapshot = await reopenStage5Review(projectPath,
      { projectPath, workItemPath: item.path, manifestPath: entry.manifestRef.path, generation: entry.reviewVersion }, kind, signal);
    if (snapshot.decision !== 'PENDING' || snapshot.reviewVersion === undefined) throw new WorkflowError('审阅已变化，请刷新工坊');
    attachExistingTabs(snapshot, 'stage5');
    if (entry.kind === 'decomposition') snapshot.items = snapshot.items.filter(({ id }) => id === 'approved-v2-source');
    return { uri: stage5ReviewResource(name).resourceUri, snapshot };
  }
  if (entry.kind === 'display-plan' && Number.isSafeInteger(work.visual?.displayPlanDraftRevision)) {
    const snapshot = reopenV2SketchReview(projectPath, item.path);
    attachExistingTabs(snapshot, 'v2');
    return { uri: V2_SKETCH_REVIEW_UI.resourceUri, snapshot };
  }
  if (entry.kind === 'entity-review') {
    const linkToken = findEntityPanelToken(projectPath, item.path, work.visual?.modulePlanRef?.path);
    if (!linkToken) throw new WorkflowError('实体审阅尚未送审，请先打开原审阅卡');
    const snapshot = await callEntityPanelTool(projectPath, 'show_v1_entity', { linkToken });
    if (snapshot.finalizedAt || snapshot.workItemPath !== item.path) throw new WorkflowError('实体审阅已变化，请刷新工坊');
    return { uri: ENTITY_PANEL_UI.resourceUri, snapshot };
  }
  throw new WorkflowError('审阅已变化，请刷新工坊');
}
