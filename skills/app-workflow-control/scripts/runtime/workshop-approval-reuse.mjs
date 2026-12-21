import { loadWork } from './workflow.mjs';
import { callStage5ReviewTool } from './stage5-review-tools.mjs';
import { consumesReview, readReferenced, readReviewSlotFiles, reviewStageRoot, slotPath } from './stage5-review-records.mjs';

/** 集中审阅只在主决定保存成员清单。重开主卡时不会再带出附项，须逐项核对原事务和现在的材料。 */
function approvedDeliveryMember(panel, member, submissionId) {
  const { projectPath, stage, kind } = panel;
  const { workItemPath, reviewId, generation, batchId } = member;
  const work = loadWork(projectPath, workItemPath);
  if (work.productionBatchId !== batchId) return false;
  const path = slotPath({ workItemPath, workItemId: work.workItemId, evidenceRoot: reviewStageRoot(work, stage), stage, kind, reviewId });
  const { slot, manifest } = readReviewSlotFiles(projectPath, path);
  if (slot.generation !== generation || !slot.decisionRef || manifest.stage !== stage || manifest.kind !== kind
    || manifest.reviewId !== reviewId || consumesReview(manifest, slot.invalidInputs ?? [])) return false;
  // 集中交付仅有 V1 方案、V2 正式稿和 V4 验收，按原工具完整回读附件、实体与运行证据。
  const current = callStage5ReviewTool(projectPath, 'read_stage5_review', { workItemPath, manifestPath: slot.manifestRef.path });
  if (current.decision !== 'APPROVED' || current.reviewVersion !== generation) return false;
  const decision = JSON.parse(readReferenced(projectPath, current.decisionRef, '集中审阅成员决定', 1024 * 1024).bytes);
  return decision.deliverySubmissionId === submissionId;
}

/** 工程和生产卡使用同一入口，平台候选与任何未全部确认的集中交付均保留原展示流程。 */
export function canReuseProductionApproval(panel) {
  if (!['4', '6', '7', 'V1', 'V2', 'V3', 'V4'].includes(panel.stage) || panel.delivery?.peers?.length) return false;
  if (!['module-plan', 'formal-design', 'runtime-acceptance'].includes(panel.kind)) return true;
  const record = JSON.parse(readReferenced(panel.projectPath, panel.decisionRef, '生产审阅决定', 1024 * 1024).bytes);
  if (!record.deliveryMembers) return true;
  const [lead, ...peers] = record.deliveryMembers;
  if (!record.deliverySubmissionId || lead?.workItemPath !== panel.workItemPath || lead.reviewId !== panel.reviewId
    || lead.generation !== panel.reviewVersion || !peers.length) return false;
  try {
    return peers.every(member => approvedDeliveryMember(panel, member, record.deliverySubmissionId));
  } catch {
    // 附项可能已经重置、退修或换稿。允许查阅原卡，但不能依据主卡宣告整组免审。
    return false;
  }
}
