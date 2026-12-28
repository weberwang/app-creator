import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { createReviewReader, currentDecision, currentSlot, reviewStageRoot, slotKey } from './stage5-review-records.mjs';
import { EVIDENCE_STAGES, isCurrentReviewBatch, KINDS } from './stage5-review-validation.mjs';
import { getWorkSource } from './work-source.mjs';
import { STAGES, VERSION_REVIEW } from './constants.mjs';
import { moduleChangeHash } from './module-change-history.mjs';
import { isGameFinal } from './game-final-acceptance.mjs';

/** 游戏整体验收不能因从未送审、目录缺失或仅存在其他阶段的槽而跳过。 */
function requireFinalCard() {
  throw new WorkflowError('游戏阶段 7 须提交 7.1 至 7.7 整体验收卡 final-acceptance 并由用户确认', 'ENGINEERING_REVIEW_REQUIRED');
}

/** 同一阶段可以分批送审，逐槽核对当前决定。只读活动槽，带随机后缀的历史决定不参与放行。 */
export function assertStageReviews(repo, work, stage, applicableKinds) {
  const workItemPath = getWorkSource(work);
  const final = stage === '7' && isGameFinal(work);
  if (final && (!workItemPath || !work.evidenceRoot)) requireFinalCard();
  if (!workItemPath || !work.evidenceRoot) return;
  const evidenceRoot = repoPath(repo, reviewStageRoot(work, stage), '审阅证据目录').relative;
  const directory = repoPath(repo, evidenceRoot + '/stage5-card-reviews', '工程审阅目录');
  if (!existsSync(directory.absolute)) {
    if (final) requireFinalCard();
    return;
  }
  if (!lstatSync(directory.absolute).isDirectory()) throw new WorkflowError('工程审阅目录无效');
  const read = createReviewReader();
  // 多批次可以并存，逐份核对批准的草图和专项是否都已被后续卡片采用。
  const artInputs = new Set();
  const artOutputs = new Set();
  let accepted = false;
  for (const name of readdirSync(directory.absolute)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const slot = readJson(repo, directory.relative + '/' + name, '工程审阅槽');
    // V2 和 V3 等阶段可共用目录。在读取会被覆盖或删除的清单前，先按槽身份识别本轮批次。
    const binding = { repo, workItemPath, workItemId: work.workItemId, evidenceRoot, stage: slot?.reviewStage,
      kind: slot?.reviewKind, reviewId: slot?.reviewId, manifestRef: slot?.manifestRef, decompositionDecisionRef: slot?.decompositionDecisionRef };
    const kinds = EVIDENCE_STAGES[binding.stage]?.kinds ?? KINDS[binding.stage];
    if (!Array.isArray(kinds) || !kinds.includes(binding.kind) || typeof binding.reviewId !== 'string' || !binding.reviewId.trim()
      || slot.slotKey !== slotKey(binding) || slot.slotKey + '.json' !== name) {
      throw new WorkflowError('工程审阅槽缺少有效的阶段、类别或批次身份');
    }
    // 本版收尾决定约束最终集成，不能因用户继续扩展或退回清单撤销已经通过的 V4。
    if (binding.kind === VERSION_REVIEW || binding.stage !== stage || (applicableKinds && !applicableKinds.has(binding.kind))) continue;
    // 审阅槽只记录当时的差异，仍须由当前工作项独立计算本轮适用范围。
    binding.moduleChangeHash = moduleChangeHash(work, binding.kind);
    const manifest = JSON.parse(read(repo, slot.manifestRef, '工程审阅清单', 1024 * 1024).bytes);
    if (manifest?.kind !== binding.kind || manifest.workItemId !== work.workItemId || manifest.stage !== stage
      || manifest.reviewId !== binding.reviewId) throw new WorkflowError('工程审阅清单与本轮送审范围不一致');
    const decision = currentDecision(binding, currentSlot(binding));
    if (decision?.decision !== 'APPROVED') {
      const reason = decision?.decision === 'REJECTED' ? '已退回，请修改后重新送审'
        : slot.resetStage === stage ? '重置后须重新确认' : '待用户确认';
      throw new WorkflowError(`「${manifest.title}」${reason}`, 'ENGINEERING_REVIEW_REQUIRED');
    }
    // 局部授权只说明用户希望查看这一段，状态查询和通用迁移都要继续留在 V1。
    if (binding.kind === 'module-plan' && manifest.graybox?.mode === 'partial') {
      throw new WorkflowError('局部验证已授权，请补齐完整灰盒并用原 reviewId 复验送审', 'GRAYBOX_REWORK');
    }
    // 回读仍核对当前附件和上游决定。已关闭的工作项不再符合开卡状态，不能用开卡限制误拦复验。
    if (decision.reviewId !== binding.reviewId || !isCurrentReviewBatch(binding, work, slot, manifest, read, { historical: true })) {
      throw new WorkflowError(`「${manifest.title}」审阅依据已变化，请重新送审`, 'ENGINEERING_REVIEW_REQUIRED');
    }
    if (final && binding.kind === 'final-acceptance' && binding.reviewId === 'final-acceptance') accepted = true;
    if (stage === '4') {
      if (['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design'].includes(binding.kind)) {
        artOutputs.add(slot.decisionRef.sha256);
      }
      if (binding.kind === 'global-art-boards') artInputs.add(manifest.sketchDecisionRef.sha256);
      if (binding.kind === 'global-visual-baseline' && manifest.uiStandardsDecisionRef) artInputs.add(manifest.uiStandardsDecisionRef.sha256);
      if (['global-ui-standards', 'global-character-design', 'global-visual-baseline'].includes(binding.kind) && manifest.artDecisionRef) {
        artInputs.add(manifest.artDecisionRef.sha256);
      }
    }
    // 图集随决定导出，不在送审清单的 items 内。按已确认导出记录逐一复核正式文件。
    if (binding.kind === 'frame-animation') {
      const record = JSON.parse(read(repo, decision.exportRef, '动画导出记录', 128 * 1024 * 1024).bytes);
      read(repo, manifest.animation.source, '帧动画来源');
      if (manifest.animation.sheet) read(repo, manifest.animation.sheet, '帧动画图集');
      for (const ref of record.files) read(repo, ref, '动画导出文件');
    }
  }
  if (final && !accepted) requireFinalCard();
  // 单独来源的视觉基线没有图片选稿链；部分范围核验也不要求范围外的决定。
  if ((!applicableKinds || applicableKinds.has('global-visual-baseline')) && [...artOutputs].some(hash => !artInputs.has(hash))) {
    throw new WorkflowError('整体画风选稿后须依次确认专项设定和完整画面合成定稿', 'ENGINEERING_REVIEW_REQUIRED');
  }
}

/** 无视觉模块在同一执行轮次内经历方案和运行验收，其余工作项只核对当前阶段。 */
export function assertEngineeringReviews(repo, work) {
  const stage = work.visual?.stage ?? work.moduleStage;
  if (stage === 'V2' || stage === 'V3') return;
  assertStageReviews(repo, work, stage ?? String(STAGES.indexOf(work.stageId) + 1));
}
