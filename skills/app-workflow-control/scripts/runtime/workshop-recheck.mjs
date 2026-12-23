import { retainedReviewStages } from './project-review-revision.mjs';
import { createHash } from 'node:crypto';
import { GAME_STACKS, STAGES, STAGE_LABELS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { inspectStageHistory } from './app-workshop-state.mjs';
import { planWorkshopReset } from './workshop-reset-state.mjs';
import { GDD_FINAL_REVIEW, PRODUCT_REVIEW_TITLES, productFinalSections } from './product-spec-review.mjs';

/** 只在项目原有的阶段审阅入口内重审，浏览器不能指定送审工具或材料路径。 */
const tools = [
  ['show_stage1_concept_review', 'conceptPath'],
  ['show_stage2_review', 'briefPath'],
  ['show_stage3_review', 'architecturePath'],
  ['show_stage4_app_style_review', 'proposalPath'],
];

/** 回退后仍要让后续旧卡指向正在处理的阶段，不能按其原决定直接继续。 */
function upstreamBlock(work, stageId, staleStageIds) {
  const first = staleStageIds[0] ?? work.stageId;
  if (STAGES.indexOf(first) >= STAGES.indexOf(stageId)) return;
  return { upstreamStageId: first, message: '请先重新确认「' + STAGE_LABELS[first] + '」，再审阅本阶段。' };
}

/** 优先定位真正改动的前置卡。返回冻结阶段时未变的前置批准可在锁内恢复。 */
function dependencyBlock(row, siblings, returning) {
  const dependencies = [];
  if (Object.hasOwn(PRODUCT_REVIEW_TITLES, row.kind)) {
    dependencies.push('monetization', ...Object.keys(productFinalSections(row.kind) ?? {}));
  }
  if (row.kind === 'core-loop') dependencies.push(GDD_FINAL_REVIEW);
  if (row.kind === 'game-camera' || row.kind === 'gdd-game-loop') {
    dependencies.push('gdd-positioning');
    if (row.kind === 'gdd-game-loop' && !siblings.find(item => item.kind === 'gdd-positioning')?.cameraExemption) {
      dependencies.push('game-camera');
    }
  }
  for (const kind of dependencies) {
    const prior = siblings.find((item) => item.kind === kind);
    const valid = returning ? !prior?.sourceChanged && (!prior?.productPath || !row.productPath || prior.productPath === row.productPath)
      : kind === 'monetization' ? prior?.monetizationCurrent
      : kind === 'game-camera' ? prior?.currentDecision
      : prior?.productCurrent && (kind === GDD_FINAL_REVIEW || row.kind === 'game-camera' || prior.productPath === row.productPath);
    if (valid && prior?.decision === 'APPROVED') continue;
    const title = prior?.title ?? PRODUCT_REVIEW_TITLES[kind] ?? (kind === 'game-camera' ? '游戏视角' : '盈利模式');
    return { message: '请先确认「' + title + '」，再审阅本项。', ...(prior && { upstreamReviewId: prior.id }) };
  }
}

/** 展示与点击均按当前工作项、原槽、材料摘要和前置决定计算，过期按钮不能创建下一轮。 */
export function reviewRecheck(root, work, path, row, siblings, staleStageIds = []) {
  if (!row.recheckSource) return;
  const returning = staleStageIds.includes(row.phaseId);
  const current = work.stageId === row.phaseId && work.globalState !== 'COMPLETE';
  if (!returning && !row.sourceChanged && !(current && staleStageIds.length)) return;
  const blocked = upstreamBlock(work, row.phaseId, staleStageIds);
  if (blocked) return blocked;
  // 已冻结的基础视觉被其他工作项引用，不能在原槽中直接替换。
  if (row.phaseId === STAGES[3] && (!current || work.globalVisualBaselineRef || work.foundationVisualRef)) {
    return { message: '全局视觉已冻结，请先通过基础工程回退处理关联工作项，再刷新工坊。' };
  }
  if (!returning && !current) return;
  if (row.recheckSource.unavailable) return { message: '审阅材料缺失或无法读取，请补齐材料后刷新，或修改后重新送审。' };
  // 其他章节改动时不为原样的同级分组提供重复重审入口。
  if (returning && row.decision === 'APPROVED' && !row.recheckSource.materialChanged
    && siblings.some(item => item.recheckSource?.materialChanged)) {
    const changed = siblings.find(item => item.recheckSource?.materialChanged);
    return { message: '请先确认「' + changed.title + '」，未变内容将沿用原确认。', upstreamReviewId: changed.id };
  }
  const dependency = dependencyBlock(row, siblings, returning);
  if (dependency) return dependency;
  if (returning && row.kind === 'monetization' && !row.sourceChanged && row.decision === 'APPROVED') return;
  const key = createHash('sha256').update(JSON.stringify([
    root, path, work.projectId, work.workItemId, work.revision, work.stageId, work.globalState, row.id,
    siblings.map((item) => [item.fingerprint, item.recheckSource.currentRefs]),
  ])).digest('hex');
  return { key, ...(returning && { returnRequired: true }),
    message: row.recheckSource.materialChanged ? '审阅材料已变化，请核对当前版本。'
      : '原确认依据已变化。材料仍适用时，可直接重新审阅。' };
}

/** 决定文件丢失等情况下没有可恢复的槽，也要说明如何处理。 */
export function stageRecheckNotice(work, stageId, staleStageIds = [], waiting = []) {
  if (!staleStageIds.includes(stageId) && !waiting.includes(stageId)) return;
  return upstreamBlock(work, stageId, staleStageIds) ?? { message: '找不到可复用的审阅记录，请补齐材料并重新送审。' };
}

/** 按真实槽路由。锁内还会重新解析并复核同一入口，不信任先前取回的卡片状态。 */
export function recheckTool(work, row) {
  if (row?.phaseId === STAGES[3] && GAME_STACKS.includes(work.stack)) return 'show_stage4_style_review';
  return tools[STAGES.indexOf(row?.phaseId)]?.[0];
}

/** 仅计算回退后的目标工作项，实际写入由原送审流程在材料验证成功后完成。 */
export function prepareRecheck(root, path, work, { id, key }, list, show) {
  const rows = list(root, path, work);
  const row = rows.find((item) => item.id === id);
  const stale = inspectStageHistory(root, work).staleStageIds;
  const eligible = row && reviewRecheck(root, work, path, row, rows.filter((item) => item.phaseId === row.phaseId), stale);
  if (!eligible?.key || eligible.key !== key || show !== recheckTool(work, row)) {
    throw new WorkflowError('审阅或前置依据已变化，请刷新工坊后重试');
  }
  const { path: source, prototypePath } = row.recheckSource;
  const [, field] = tools[STAGES.indexOf(row.phaseId)];
  const args = { ...(row.kind && { kind: row.kind }), ...(source && { [field]: source }), ...(prototypePath && { prototypePath }) };
  if (!eligible.returnRequired) return { args };
  const reason = '重新审阅「' + row.title + '」，保留原稿和审阅历史';
  const { nextWork, affectedStages } = planWorkshopReset(root, path, work, row.phaseId, reason);
  // 重用回退的阶段失效规则，不执行重置的文件清理。游戏回退不自带历史条目。
  nextWork.transitionHistory ??= [];
  if (nextWork.globalState === 'RETURN' && nextWork.transitionHistory.at(-1)?.revision !== nextWork.revision) {
    nextWork.transitionHistory.push({ from: work.globalState, to: 'RETURN', revision: nextWork.revision,
      resetProductStages: affectedStages, reason });
  }
  const transition = nextWork.transitionHistory.at(-1);
  transition.recheckStage = row.phaseId;
  // 刚进入、尚未送审的下一阶段没有旧决定，不能把它标成「需重新确认」。
  transition.resetProductStages = affectedStages.filter((stage) =>
    stale.includes(stage) || rows.some((item) => item.phaseId === stage));
  transition.retainedReviewStages = retainedReviewStages(transition, rows);
  return { args, nextWork, rows };
}
