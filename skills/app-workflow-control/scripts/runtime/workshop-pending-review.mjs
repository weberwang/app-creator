import { recheckTool } from './workshop-recheck.mjs';
import { STAGES } from './constants.mjs';
import { localReviewId } from './workshop-entry.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { readJson, WorkflowError } from './io.mjs';
import { readAppWorkshop } from './app-workshop-state.mjs';
import { readModuleOverview } from './app-workshop-module-overview.mjs';
import { findEntityPanelToken } from './module-entity-panel-links.mjs';
import { callEntityPanelTool, ENTITY_PANEL_UI } from './module-entity-panel-tools.mjs';
import { listGenericWorkshopReviewResults, reopenStage5Review, stage5ReviewResource } from './stage5-review-tools.mjs';
import { reopenV2SketchReview, V2_SKETCH_REVIEW_UI } from './v2-sketch-review-tools.mjs';
import { listSpecialWorkshopReviewResults } from './workshop-special-review-results.mjs';
import { findExistingReviewToken, readMemoryReviewToken } from './workshop-review-tokens.mjs';
import { existingWorkshopReviewTabs } from './workshop-review-tabs.mjs';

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
  let { reviewId } = args;
  if (session.scope.view !== 'project-workshop.html' || projectPath !== session.scope.projectPath) {
    throw new WorkflowError('审阅不属于当前工坊');
  }
  const dashboard = readAppWorkshop(projectPath, { workItemPath });
  const owner = session.snapshot.current;
  const item = dashboard.current;
  if (!item || item.projectId !== owner?.projectId || (item.state === 'COMPLETE' && args.recheckKey === undefined)) {
    throw new WorkflowError('审阅不属于当前项目');
  }
  if (args.recheckKey !== undefined) {
    // 已完成的项目只允许通过服务端复核的重审入口回到过期阶段。
    const work = readJson(projectPath, item.path, '工作项');
    const row = listProjectWorkshopReviewResults(projectPath, item.path, work).find((entry) => entry.id === reviewId);
    const name = recheckTool(work, row);
    if (!dispatch || !name || !/^[a-f0-9]{64}$/.test(args.recheckKey)) throw new WorkflowError('重审入口已失效，请刷新工坊');
    const output = await dispatch(name, { projectPath, workItemPath: item.path,
      recheck: { id: reviewId, key: args.recheckKey } }, signal);
    if (output?.structuredContent?.decision !== 'PENDING' || !output.structuredContent.token) {
      throw new WorkflowError('审阅已变化，请刷新工坊');
    }
    return { uri: output._meta.ui.resourceUri, snapshot: output.structuredContent };
  }
  if (item.staleStageIds?.length) throw new WorkflowError('上游审阅已变化，请先重新确认上游阶段');
  const work = readJson(projectPath, item.path, '工作项');
  reviewId = localReviewId(projectPath, item, work, reviewId);
  if (!reviewId) throw new WorkflowError('审阅已变化，请刷新工坊');
  if (item.stageId !== 'scene-production') {
    const target = { projectPath, workItemPath: item.path };
    const valid = (row) => row.id === reviewId && row.phaseId === item.stageId && row.decision === 'PENDING';
    const generic = listGenericWorkshopReviewResults(projectPath, item.path, work, { phaseId: item.stageId }).find(valid);
    if (generic) {
      const snapshot = await reopenStage5Review(projectPath, { ...target, manifestPath: generic.manifestRef.path }, generic.kind, signal);
      if (snapshot.decision !== 'PENDING' || !snapshot.token) throw new WorkflowError('审阅已变化，请刷新工坊');
      attachExistingTabs(snapshot, 'stage5');
      return { uri: stage5ReviewResource('show_workflow_evidence_review').resourceUri, snapshot };
    }
    if (!dispatch) throw new WorkflowError('请从原会话重新打开审阅');
    // 重开以实际工作项和审阅槽为准，不接受界面指定工具、材料路径或原文。
    const entry = listProjectWorkshopReviewResults(projectPath, item.path, work).find(valid);
    const source = entry?.pendingSource;
    let output;
    if (source) {
      const stage = STAGES.indexOf(item.stageId);
      const name = recheckTool(work, entry);
      const field = ['conceptPath', 'briefPath', 'architecturePath', 'proposalPath'][stage];
      output = await dispatch(name, { ...target, reopenGeneration: source.generation,
        ...(source.path && { [field]: source.path }), ...(source.prototypePath && { prototypePath: source.prototypePath }),
        ...(stage < 2 && entry.kind && { kind: entry.kind }) }, signal);
    } else if (listSpecialWorkshopReviewResults(projectPath, item.path, work).some((row) => valid(row) && row.kind === 'foundation-data')) {
      output = await dispatch('show_stage4_global_entities', target, signal);
    }
    if (!output?.structuredContent?.token) throw new WorkflowError('审阅已变化，请刷新工坊');
    return { uri: output._meta.ui.resourceUri, snapshot: output.structuredContent };
  }
  const entry = readModuleOverview(projectPath, dashboard).find((row) => row.workItemPath === item.path);
  if (!entry?.reviews.some((row) => row.id === reviewId && row.decision === 'PENDING' && row.openable)) {
    throw new WorkflowError('该审阅已变化或尚未送审，请刷新工坊');
  }
  const generic = listGenericWorkshopReviewResults(projectPath, item.path, work,
    { phaseId: 'scene-production', visualStage: item.visualStage || undefined }).find(({ id }) => id === reviewId);
  if (generic) {
    const names = { decomposition: 'show_v3_decomposition_review', layout: 'show_v3_layout_review',
      'asset-review': 'show_v4_asset_review', 'frame-animation': 'show_v4_frame_animation_review' };
    const name = names[generic.kind] || 'show_stage5_review';
    const kind = names[generic.kind] ? generic.kind : undefined;
    const snapshot = await reopenStage5Review(projectPath,
      { projectPath, workItemPath: item.path, manifestPath: generic.manifestRef.path }, kind, signal);
    if (snapshot.decision !== 'PENDING' || snapshot.reviewVersion === undefined) throw new WorkflowError('审阅已变化，请刷新工坊');
    attachExistingTabs(snapshot, 'stage5');
    if (generic.kind === 'decomposition') snapshot.items = snapshot.items.filter(({ id }) => id === 'approved-v2-source');
    return { uri: stage5ReviewResource(name).resourceUri, snapshot };
  }
  const special = listSpecialWorkshopReviewResults(projectPath, item.path, work).find(({ id }) => id === reviewId);
  if (special?.kind === 'display-plan') {
    const snapshot = reopenV2SketchReview(projectPath, item.path);
    attachExistingTabs(snapshot, 'v2');
    return { uri: V2_SKETCH_REVIEW_UI.resourceUri, snapshot };
  }
  if (special?.kind === 'entity-review') {
    const linkToken = findEntityPanelToken(projectPath, item.path, work.visual?.modulePlanRef?.path);
    if (!linkToken) throw new WorkflowError('实体审阅尚未送审，请先打开原审阅卡');
    const snapshot = await callEntityPanelTool(projectPath, 'show_v1_entity', { linkToken });
    if (snapshot.finalizedAt || snapshot.workItemPath !== item.path) throw new WorkflowError('实体审阅已变化，请刷新工坊');
    return { uri: ENTITY_PANEL_UI.resourceUri, snapshot };
  }
  throw new WorkflowError('审阅已变化，请刷新工坊');
}
