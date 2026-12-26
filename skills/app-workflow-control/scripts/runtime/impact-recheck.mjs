import { createHash } from 'node:crypto';
import { readJson, fileIdentityKey } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { readRevisionImpact } from './change-assessment.mjs';
import { changeImpactPlan, impactPlan } from './impact-plan.mjs';
import { repairStep } from './target-repair.mjs';

/** 保留判断只适用于评估时的关联项，来源变化不能继续显示为无需处理。 */
function currentAssessment(repo, preview, assessment) {
  const byPath = new Map(preview.relatedWorkItems.map(peer => [fileIdentityKey(repo, peer.workItemPath), peer]));
  const relatedWorkItems = assessment.relatedWorkItems.filter(decision => {
    if (decision.action === 'modify') return true;
    const peer = byPath.get(fileIdentityKey(repo, decision.workItemPath));
    try {
      const current = readJson(repo, peer.workItemPath, '关联工作项');
      return peer.sha256 === createHash('sha256').update(JSON.stringify(current)).digest('hex');
    } catch {
      // 只撤回这条保留或复验建议。其他对象的已签署决定仍可独立回看。
      return false;
    }
  });
  return { ...assessment, relatedWorkItems };
}

/** 仅依据本轮仍生效的差异重建待办，不能采用计划文件或归档中自报的批准状态。 */
export function currentImpactPlan(repo, work, stage) {
  const pending = (work.moduleChanges ?? []).filter(row => row.status === 'pending');
  const refs = new Map(pending.map(row => [row.archiveRef.sha256, row.archiveRef]));
  if (work.moduleRevision && !work.moduleAcceptanceRef && !work.moduleVerificationRef && !work.invalidatedRefs?.some(row => row.path === work.moduleRevision.archiveRef.path)) {
    const revision = readRevisionImpact(repo, work);
    if (revision && !work.transitionHistory?.some(event => event.moduleChangeRef?.sha256 === revision.archiveRef.sha256)) {
      refs.set(revision.archiveRef.sha256, revision.archiveRef);
    }
  }
  if (!refs.size) return;
  const rows = [];
  for (const ref of refs.values()) {
    const archive = readJson(repo, productionIdentity(repo, ref, '变更影响归档'));
    const { preview, impact } = archive;
    if (work.workItemId !== archive.work.workItemId || work.projectId !== archive.work.projectId
        || preview.basisSha256 !== impact.assessment.basisSha256 || !preview.groups) continue;
    if (preview.route) {
      const active = new Set(pending.filter(row => row.archiveRef.sha256 === ref.sha256).map(row => row.id));
      preview.route.rows = preview.route.rows.filter(row => active.has(row.id));
      if (!preview.route.rows.length) continue;
      preview.route.phase = preview.route.rows.map(row => row.phase).sort()[0];
    }
    const assessment = currentAssessment(repo, preview, impact.assessment);
    const plan = changeImpactPlan(repo, archive.work, preview, { ...impact, assessment });
    for (const row of plan.rows) {
      // 后续环节只展示尚待处理的决定，已确认的方案无需在每次验收时重签。
      if (row.action === 'review' && stage > row.target.slice(0, 2) && /^V[12] /u.test(row.target)) continue;
      rows.push(row);
    }
  }
  if (!rows.length) return;
  const pendingInput = rows.some(row => row.action === 'pending');
  if (!pendingInput && stage === 'V2' && repairStep(work)) return impactPlan(rows, '按原批准稿修正偏差，重新冻结受影响的生产资料并复验。');
  return impactPlan(rows, pendingInput ? '先重新核对变化或缺失的关联输入，保留无关进度。'
    : ({ V1: '补齐变化的模块方案并同步当前文档。', V2: '先确认新增或修改的显示设计，再进入实现。', V3: '按已确认范围实施并复验。', V4: '核对实际交付与验收证据，已确认的方案无需重复批准。' })[stage]);
}
