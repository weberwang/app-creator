import { isDeepStrictEqual } from 'node:util';
import { assertDisplayAssessment, changesDisplay } from './change-display.mjs';
import { buildChangeScope, checkActionScope, checkImpactFields, impactActions, impactList } from './change-scope.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { changeInstruction } from './module-change-policy.mjs';
import { verifyRepair } from './target-repair.mjs';

/** 适用于新结论和已冻结的归档。仅修复实现偏差时，原布局目标继续有效。 */
function checkAssessment(repo, work, revision, preview, data) {
  const { assessment, scope, groupIds, stateIds, reason } = revision;
  if ((!['production', 'implementation'].includes(scope) && preview.route?.phase !== 'V1') || typeof reason !== 'string' || !reason.trim()) {
    throw new WorkflowError('修改计划须有 scope 和 reason');
  }
  checkImpactFields(assessment, ['basisVersion', 'directGroupIds', 'decisions', 'relatedWorkItems', 'display', 'noDisplayReason'], '影响评估');
  if (typeof assessment.basisVersion !== 'string' || !assessment.basisVersion) throw new WorkflowError('影响评估缺少有效的 basisVersion');
  impactList(stateIds, '影响状态');
  const requireGroups = !preview.route || Boolean(preview.directGroupIds.length);
  impactList(groupIds, '影响组', requireGroups);
  impactList(assessment.directGroupIds, '直接修改组', requireGroups);
  if (!Array.isArray(assessment.decisions) || !Array.isArray(assessment.relatedWorkItems)) {
    throw new WorkflowError('须用 decisions 和 relatedWorkItems 列出关联判断');
  }
  checkActionScope(repo, preview, data, impactActions(repo, assessment), true);
  assertDisplayAssessment(assessment, Boolean(work.visual || preview.displayRequired));
  if (!changesDisplay(assessment)) return;
  const visible = ['PAGE', 'DISPLAY_LAYER', 'SCENE'];
  if (work.visual || visible.includes(work.workItemType)) {
    if (scope === 'implementation') throw new WorkflowError('新增或修改显示物体须以 production 返回 V2，先出设计稿并确认。使用 changes 时登记 design');
    return;
  }
  // 后台服务只改变数据时，实际布局由受影响的客户端负责，不能把后台工作项退回去制作 UI。
  const clients = new Set(preview.relatedWorkItems.filter(row => visible.includes(row.workItemType))
    .map(row => fileIdentityKey(repo, row.workItemPath)));
  if (!assessment.relatedWorkItems.some(row => row.action === 'modify' && clients.has(fileIdentityKey(repo, row.workItemPath)))) {
    throw new WorkflowError('显示目标需要调整，须将负责调整的关联显示工作项列为同步修改');
  }
}

/** 锁内按照最新来源重算候选，不让过期的影响判断进入写入流程。 */
export function confirmRevisionImpact(repo, workItem, work, spec, data) {
  if (!spec?.assessment) throw new WorkflowError('修改前须先执行 assess-change 并填写 assessment');
  checkImpactFields(spec.assessment, ['basisVersion', 'decisions', 'relatedWorkItems', 'display', 'noDisplayReason'], 'assessment');
  const preview = buildChangeScope(repo, workItem, work, spec, data);
  if (preview.route && !['merge', 'return', 'revise', 'new-module', 'new-batch', 'continue'].includes(preview.route.action)) throw new WorkflowError(changeInstruction(preview.route));
  if (!preview.directGroupIds.length && !preview.route) throw new WorkflowError('模块修订须指定实际生产组 groupIds');
  if (spec.assessment.basisVersion !== preview.basisVersion) {
    throw new WorkflowError('修改依据已变化或影响范围扩大，请重新执行 assess-change 并核对新增影响');
  }
  const impact = {
    reason: spec.reason, scope: preview.scope ?? spec.scope ?? preview.route?.scope, groupIds: preview.groupIds, stateIds: preview.stateIds,
    ...(preview.repairCause && { repairCause: preview.repairCause }),
    previousGroupsRef: preview.route?.newModule ? undefined : work.productionGroupsRef,
    assessment: { decisions: [], relatedWorkItems: [], ...spec.assessment, directGroupIds: preview.directGroupIds },
  };
  checkAssessment(repo, preview.route?.newModule ? { workItemType: 'MODULE' } : work, impact, preview, data);
  return { impact, preview };
}

/** 复验和保留组只允许读取。显示在影响清单中并不会自动取得修改权限。 */
export function revisionEditIds(revision) {
  return new Set([...revision.assessment.directGroupIds,
    ...revision.assessment.decisions.filter(row => row.action === 'modify').flatMap(row => row.groupIds)]);
}

/** 在后续生产、复验和工坊展示时核对原判断，不以修改后的文件重新推断历史范围。 */
export function readRevisionImpact(repo, work) {
  const revision = work.moduleRevision;
  // 局部修订从 V3 或 V4 开启，删除整个 moduleRevision 或返修归档指针也不能跳过修改边界。
  const recent = work.transitionHistory?.findLast?.(row => /\/V[34]$/.test(row.from) && /^PROPOSAL\/V[23]$/.test(row.to));
  if (revision === undefined) {
    if (recent && new RegExp('-return-' + Number(recent.revision) + '(?:-V3-r[0-9]+)?$').test(work.evidenceRoot)) {
      throw new WorkflowError('当前修订缺少已冻结的修改影响评估');
    }
    return;
  }
  checkImpactFields(revision, ['reason', 'scope', 'groupIds', 'stateIds', 'previousGroupsRef', 'archiveRef', 'assessment', 'repairCause'], '模块修改');
  const { archiveRef, ...impact } = revision;
  const archive = readJson(repo, productionIdentity(repo, archiveRef, '修改影响归档'), '修改影响归档');
  const before = archive?.work;
  const preview = archive?.preview;
  if (!preview || !Array.isArray(archive.retainedSources) || typeof preview.displayRequired !== 'boolean' || !Array.isArray(preview.relatedWorkItems)
    || preview.basisVersion !== revision.assessment?.basisVersion
    || !isDeepStrictEqual(preview.directGroupIds, revision.assessment?.directGroupIds)
    || !isDeepStrictEqual(preview.groupIds, revision.groupIds) || !isDeepStrictEqual(preview.stateIds, revision.stateIds)) {
    throw new WorkflowError('修改影响归档缺少匹配的评估依据');
  }
  const root = before?.evidenceRoot + '-return-' + (before?.revision + 1);
  const allowedRoot = work.evidenceRoot === root || (revision.scope === 'production'
    && work.evidenceRoot?.startsWith(root) && /^-V3-r[0-9]+$/.test(work.evidenceRoot.slice(root.length)));
  if (!before || !allowedRoot || work.invalidatedRefs?.some(row => row.path === archiveRef.path)
    || ['workItemId', 'projectId', 'stack', 'workItemType'].some(field => before[field] !== work[field])
    || ['objectId', 'hostId', 'layerType'].some(field => before.visual?.[field] !== work.visual?.[field])
    || (revision.repairCause === undefined && ((before.visual?.stage ?? before.moduleStage) !== 'V4' || before.globalState !== 'VALIDATING'))
    || !Number.isInteger(before.revision) || before.revision >= work.revision
    || archiveRef.path !== before.evidenceRoot + '/revision-' + (before.revision + 1) + '.json'
    || (revision.scope === 'implementation' && !isDeepStrictEqual(work.productionGroupsRef, revision.previousGroupsRef))
    || !isDeepStrictEqual(before.productionGroupsRef, revision.previousGroupsRef)
    || !isDeepStrictEqual(before.modulePlanDecisionRef, work.modulePlanDecisionRef)
    || !isDeepStrictEqual(before.moduleIncrementRef, work.moduleIncrementRef)
    || !isDeepStrictEqual(archive.impact, impact)) {
    throw new WorkflowError('修改影响归档与当前工作项、原方案或评估结论不一致');
  }
  const original = readJson(repo, productionIdentity(repo, revision.previousGroupsRef, '原生产分组'), '原生产分组');
  const known = new Set(original?.groups?.map(group => group.id));
  const states = new Set(original?.states?.map(state => state.stateId));
  checkAssessment(repo, work, revision, preview, original);
  verifyRepair(repo, work, archive);
  if (original.workItemId !== work.workItemId || revision.groupIds.some(id => !known.has(id))
    || revision.stateIds.some(id => !states.has(id))) throw new WorkflowError('修改影响归档超出原分组或状态范围');
  return revision;
}
