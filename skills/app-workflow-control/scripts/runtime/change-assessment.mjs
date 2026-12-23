import { isDeepStrictEqual } from 'node:util';
import { assertDisplayAssessment } from './change-display.mjs';
import { buildChangeScope, checkImpactFields, impactList } from './change-scope.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { changeInstruction } from './module-change-policy.mjs';

/** 直接目标已经隐含修改动作，其他关联对象须说明是同步修改还是仅复验。 */
function checkDecision(row, field, label) {
  checkImpactFields(row, [field, 'action', 'reason'], label);
  if (!['modify', 'verify'].includes(row.action) || typeof row.reason !== 'string' || !row.reason.trim()) {
    throw new WorkflowError(label + ' 须选择 modify 或 verify 并说明原因');
  }
}

/** 每个候选只能被判断一次；不把遗漏的消费者默认为保持不变。 */
function checkGroupDecisions(groupIds, assessment, allowPaths = false) {
  const remaining = new Set(impactList(groupIds, '影响组', !allowPaths));
  for (const id of impactList(assessment.directGroupIds, '直接修改组', !allowPaths)) {
    if (!remaining.delete(id)) throw new WorkflowError('直接修改组超出本轮范围 ' + id);
  }
  if (!Array.isArray(assessment.decisions)) throw new WorkflowError('须用 decisions 判断关联组是否同步修改');
  for (const row of assessment.decisions) {
    checkDecision(row, 'groupIds', '关联组判断');
    for (const id of impactList(row.groupIds, '关联组判断', true)) {
      if (!remaining.delete(id)) throw new WorkflowError('关联组重复、越界或已是直接修改组 ' + id);
    }
  }
  if (remaining.size) throw new WorkflowError('尚未判断关联组是否同步修改 ' + [...remaining].join('、'));
}

/** 工作项可跨技术栈，逐一核对路径，不由当前模块自动重写其他工作项。 */
function checkRelatedWork(repo, rows, candidates) {
  if (!Array.isArray(rows)) throw new WorkflowError('relatedWorkItems 须列出关联工作项的判断');
  const done = new Set();
  const remaining = candidates && new Set(candidates.map(row => fileIdentityKey(repo, row.workItemPath)));
  for (const row of rows) {
    checkDecision(row, 'workItemPath', '关联工作项判断');
    const key = fileIdentityKey(repo, row.workItemPath);
    if (done.has(key) || (remaining && !remaining.delete(key))) throw new WorkflowError('关联工作项重复或越界 ' + row.workItemPath);
    done.add(key);
  }
  if (remaining?.size) throw new WorkflowError('尚未判断关联工作项是否同步修改 ' + [...remaining].join('、'));
}

/** 适用于新结论和已冻结的归档。仅修复实现偏差时，原布局目标继续有效。 */
function checkAssessment(repo, work, revision, preview) {
  const { assessment, scope, groupIds, stateIds, reason } = revision;
  if ((!['production', 'implementation'].includes(scope) && preview.route?.phase !== 'V1') || typeof reason !== 'string' || !reason.trim()) {
    throw new WorkflowError('修改计划须有 scope 和 reason');
  }
  checkImpactFields(assessment, ['basisSha256', 'directGroupIds', 'decisions', 'relatedWorkItems', 'display', 'noDisplayReason'], '影响评估');
  if (!/^[a-f0-9]{64}$/.test(assessment.basisSha256 ?? '')) throw new WorkflowError('影响评估缺少有效的 basisSha256');
  impactList(stateIds, '影响状态');
  checkGroupDecisions(groupIds, assessment, Boolean(preview.route && !preview.directGroupIds.length));
  checkRelatedWork(repo, assessment.relatedWorkItems, preview.relatedWorkItems);
  assertDisplayAssessment(assessment, Boolean(work.visual || preview.displayRequired));
  if (!assessment.display?.adjust.some(id => ['layout', 'size', 'position'].includes(id))) return;
  const visible = ['PAGE', 'DISPLAY_LAYER', 'SCENE'];
  if (work.visual || visible.includes(work.workItemType)) {
    if (scope === 'implementation') throw new WorkflowError('布局、尺寸或位置目标需要调整，须以 production 返回 V2 同步生产');
    return;
  }
  // 后台服务只改变数据时，实际布局由受影响的客户端负责，不能把后台工作项退回去制作 UI。
  const clients = new Set(preview.relatedWorkItems.filter(row => visible.includes(row.workItemType))
    .map(row => fileIdentityKey(repo, row.workItemPath)));
  if (clients.size && !assessment.relatedWorkItems.some(row => row.action === 'modify' && clients.has(fileIdentityKey(repo, row.workItemPath)))) {
    throw new WorkflowError('显示目标需要调整，须将负责调整的关联显示工作项列为同步修改');
  }
}

/** 锁内按照最新来源重算候选，不让过期的影响判断进入写入流程。 */
export function confirmRevisionImpact(repo, workItem, work, spec, data) {
  if (!spec?.assessment) throw new WorkflowError('修改前须先执行 assess-change 并填写 assessment');
  checkImpactFields(spec.assessment, ['basisSha256', 'decisions', 'relatedWorkItems', 'display', 'noDisplayReason'], 'assessment');
  const preview = buildChangeScope(repo, workItem, work, spec, data);
  if (preview.route && !['merge', 'return', 'revise', 'new-module'].includes(preview.route.action)) throw new WorkflowError(changeInstruction(preview.route));
  if (!preview.directGroupIds.length && !preview.route) throw new WorkflowError('模块修订须指定实际生产组 groupIds');
  if (spec.assessment.basisSha256 !== preview.basisSha256) {
    throw new WorkflowError('修改依据已变化或影响范围扩大，请重新执行 assess-change 并核对新增影响');
  }
  const impact = {
    reason: spec.reason, scope: spec.scope ?? preview.route?.scope, groupIds: preview.groupIds, stateIds: preview.stateIds,
    previousGroupsRef: preview.route?.newModule ? undefined : work.productionGroupsRef,
    assessment: { decisions: [], relatedWorkItems: [], ...spec.assessment, directGroupIds: preview.directGroupIds },
  };
  checkAssessment(repo, preview.route?.newModule ? { workItemType: 'MODULE' } : work, impact, preview);
  return { impact, preview };
}

/** 复验组只允许读取。显示在影响清单中并不会自动取得修改权限。 */
export function revisionEditIds(revision) {
  return new Set([...revision.assessment.directGroupIds,
    ...revision.assessment.decisions.filter(row => row.action === 'modify').flatMap(row => row.groupIds)]);
}

/** 在后续生产、复验和工坊展示时核对原判断，不以修改后的文件重新推断历史范围。 */
export function readRevisionImpact(repo, work) {
  const revision = work.moduleRevision;
  // 当前证据轮次从 V4 局部修订开启时，删除整个 moduleRevision 也不能跳过修改边界。
  const recent = work.transitionHistory?.findLast?.(row => row.from === 'VALIDATING/V4' && /^PROPOSAL\/V[23]$/.test(row.to));
  if (revision === undefined) {
    if (recent && new RegExp('-return-' + Number(recent.revision) + '(?:-V3-r[0-9]+)?$').test(work.evidenceRoot)) {
      throw new WorkflowError('当前修订缺少已冻结的修改影响评估');
    }
    return;
  }
  checkImpactFields(revision, ['reason', 'scope', 'groupIds', 'stateIds', 'previousGroupsRef', 'archiveRef', 'assessment'], '模块修改');
  const { archiveRef, ...impact } = revision;
  const archive = readJson(repo, productionIdentity(repo, archiveRef, '修改影响归档'), '修改影响归档');
  const before = archive?.work;
  const preview = archive?.preview;
  if (!preview || !Array.isArray(archive.retainedSources) || typeof preview.displayRequired !== 'boolean' || !Array.isArray(preview.relatedWorkItems)
    || preview.basisSha256 !== revision.assessment?.basisSha256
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
    || (before.visual?.stage ?? before.moduleStage) !== 'V4' || before.globalState !== 'VALIDATING'
    || !Number.isInteger(before.revision) || before.revision >= work.revision
    || archiveRef.path !== before.evidenceRoot + '/revision-' + (before.revision + 1) + '.json'
    || (revision.scope === 'implementation' && !isDeepStrictEqual(work.productionGroupsRef, revision.previousGroupsRef))
    || !isDeepStrictEqual(before.productionGroupsRef, revision.previousGroupsRef)
    || !isDeepStrictEqual(before.modulePlanDecisionRef, work.modulePlanDecisionRef)
    || !isDeepStrictEqual(archive.impact, impact)) {
    throw new WorkflowError('修改影响归档与当前工作项、原方案或评估结论不一致');
  }
  const original = readJson(repo, productionIdentity(repo, revision.previousGroupsRef, '原生产分组'), '原生产分组');
  const known = new Set(original?.groups?.map(group => group.id));
  const states = new Set(original?.states?.map(state => state.stateId));
  checkAssessment(repo, work, revision, preview);
  if (original.workItemId !== work.workItemId || revision.groupIds.some(id => !known.has(id))
    || revision.stateIds.some(id => !states.has(id))) throw new WorkflowError('修改影响归档超出原分组或状态范围');
  return revision;
}
