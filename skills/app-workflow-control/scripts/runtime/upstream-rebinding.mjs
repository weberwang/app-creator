import { isDeepStrictEqual } from 'node:util';
import { GATES } from './constants.mjs';
import { bindGameArchitecture } from './game-project.mjs';
import { WorkflowError } from './io.mjs';
import { assertProductProjectReady, bindProductProject } from './product-stage-gates.mjs';
import { bindProductionScope, validateProductionScope } from './production-scope.mjs';
import { assertReleaseIntegration, bindReleaseIntegration } from './release-integration.mjs';
import { response } from './responses.mjs';
import { requireText } from './validation.mjs';
import { withWorkLock } from './work-lock.mjs';
import { inspectFunctionSource, loadWork } from './workflow.mjs';
import { commitReturn, planReturn } from './workflow-return.mjs';
import { canRebindUpstream, rebindInstruction, recoveryInstruction } from './workflow-steps.mjs';

/** 只将上游身份和依赖写入变更记录，不复制用户批准或执行内容。 */
function bindings(work) {
  const keys = ['productProjectRef', 'gameProjectRef', 'finalIntegrationRef', 'productionScopeRef', 'productionBatchId', 'productionDependencies'];
  return Object.fromEntries(keys.filter((key) => work[key] !== undefined).map((key) => [key, structuredClone(work[key])]));
}

/** 原项目与技术栈保持不变。复用初始化的准入规则，并对发布所依赖的集成再做完整验收。 */
function refreshBindings(repo, work, { finalIntegration, scopePath, batchId, dependenciesPath }) {
  bindGameArchitecture(repo, work, { source: work.gameProjectRef?.path, mount: work.gameMount });
  bindProductProject(repo, work);
  assertProductProjectReady(repo, work);
  const previous = work.finalIntegrationRef ?? work.returnRecord?.previousFinalIntegrationRef;
  bindReleaseIntegration(repo, work, finalIntegration ?? previous?.path);
  if (work.workItemType === 'RELEASE') {
    if (!work.finalIntegrationRef) throw new WorkflowError('重新绑定发布任务须指定已完成的 --final-integration');
    assertReleaseIntegration(repo, work, inspectFunctionSource);
  }
  if (scopePath !== undefined) {
    // 新范围必须完整声明其批次和依赖，不能让上一版的同名批次静默补齐。
    delete work.productionBatchId;
    delete work.productionDependencies;
  }
  if (!work.productionScopeRef || scopePath !== undefined || batchId !== undefined || dependenciesPath !== undefined) {
    bindProductionScope(repo, work, { scopePath, batchId, dependenciesPath });
  } else if (work.gameProjectRef) {
    // 仅更换项目基线时，保留的生产范围也必须符合重新确认的技术方案。
    validateProductionScope(repo, work);
  }
}

/** 上游变更后从范围调查重新开始，保留旧证据和变更记录，禁止复用上版的批准与执行结论。 */
export async function rebindUpstream({ repo, workItem, reason, ...sources }) {
  requireText(reason, '--reason');
  return withWorkLock(repo, workItem, async () => {
    const work = loadWork(repo, workItem);
    if (work.workItemType === 'PROJECT' || work.releaseIntent === 'prepare') {
      throw new WorkflowError('仅生产工作项和实际发布任务可重新绑定上游');
    }
    if (!canRebindUpstream(work)) throw new WorkflowError(rebindInstruction(work));
    const previous = bindings(work);
    const candidate = structuredClone(work);
    refreshBindings(repo, candidate, sources);
    if (isDeepStrictEqual(previous, bindings(candidate))) throw new WorkflowError('上游绑定未变化，无需重复返工');
    if (work.returnRecord?.previousFinalIntegrationRef) previous.finalIntegrationRef = work.returnRecord.previousFinalIntegrationRef;
    // 先以原有来源计算失效范围，避免将上一轮资料误归为新上游产物。
    const plan = planReturn({ repo, workItem, work, from: work.globalState, args: { reason, 'affected-scope': 'global-baseline' } });
    const next = plan.nextWork;
    for (const key of ['productionBatchId', 'productionDependencies', 'foundationVisualRef', 'foundationStyleReviewRoot',
      'gameGrillingRef', 'integrationScopeRef', 'integrationEvidenceRef', 'reviewStageRoots']) delete next[key];
    // 原依赖保留路径，重做计划时重新复核并冻结各批次，不能沿用旧依赖摘要。
    if (sources.scopePath === undefined) {
      for (const dependency of candidate.productionDependencies ?? []) delete dependency.workItemRef.sha256;
    }
    const current = bindings(candidate);
    Object.assign(next, current);
    if (candidate.gameMount) next.gameMount = candidate.gameMount;
    next.globalVisualBaselineRef = null;
    next.assetReviewRef = null;
    if (next.action) delete next.action.approval;
    for (const gate of GATES) next.gateStatus[gate] = 'NOT_RUN';
    const reset = work.globalState === 'RETURN' ? { resetReason: work.returnRecord.reason, resetScope: work.returnRecord.affectedScope } : {};
    (next.transitionHistory ??= []).push({ from: work.globalState, to: 'RETURN', revision: next.revision,
      operation: 'rebind-upstream', reason, ...reset, previous, current });
    await commitReturn(repo, workItem, plan);
    return response({ status: 'PASS', work: next, changed: true, metadata: { previous, current }, next: [recoveryInstruction(next)] });
  });
}
