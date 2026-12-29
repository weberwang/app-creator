import { isDeepStrictEqual } from 'node:util';
import { readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';

/** 方案决定只绑定业务差异，工程纠偏不能使已批准的方案失效。验收绑定实际交付的全部差异。 */
export function moduleChangeKey(work, kind) {
  if (!['module-plan', 'runtime-acceptance'].includes(kind)) return;
  const active = new Map();
  for (const row of work.moduleChanges ?? []) {
    // V3 覆盖同一对象的数值时，原 V1 票仍核对其签署时的方案。未交付过的草案不能复活。
    if (row.status === 'rejected' || (row.status === 'superseded' && !(kind === 'module-plan' && row.acceptanceRef))
      || (kind === 'module-plan' && row.phase !== 'V1')) continue;
    active.set(row.object, row);
  }
  // 同一对象的新方案通过验收时旧项才失效。仅签署内容和归档身份，状态迁移不改变签名。
  const keys = [...active.values()].map(row => [row.id, row.revision]).sort(([a], [b]) => a.localeCompare(b, 'en'));
  if (keys.length) return JSON.stringify(keys);
}

/** 已签署的上一个版本继续生效，直至新的整批验收真正完成。 */
function appendRows(rows, changes, revision, archiveRef) {
  for (const row of changes) {
    const prior = rows.find(item => item.object === row.object && item.status === 'pending');
    if (row.kind === 'withdraw') {
      if (!prior || prior.after !== row.before || prior.before !== row.after) throw new WorkflowError('只能撤回尚未生效的对应差异');
      prior.status = 'rejected';
      continue;
    }
    if (prior) prior.status = 'superseded';
    rows.push({ ...row, revision, archiveRef, status: 'pending' });
  }
}

/** 把本次评估和同一轮工作项迁移绑定。局部返修直接使用已有的修订归档。 */
export function registerChanges(work, preview, archiveRef) {
  const history = work.transitionHistory.at(-1);
  history.moduleChangeRef = archiveRef;
  appendRows(work.moduleChanges ??= [], preview.route.rows, work.revision, archiveRef);
}

/** 人工验收和工程核验分开留证，只有实际 PASSED 才能将本轮变更交付。 */
export function acceptChanges(work) {
  if (!work.moduleChanges?.some(row => row.status === 'pending')) return;
  const history = work.transitionHistory.at(-1);
  history.moduleChangeAcceptanceRef = work.moduleVerificationRef ?? work.moduleAcceptanceRef;
  promote(work.moduleChanges, history.moduleChangeAcceptanceRef);
}

/** 同对象旧版按生效顺序被替代，其他模块和其他对象的决定不受影响。 */
function promote(rows, ref) {
  if (!ref) throw new WorkflowError('模块增量须有本轮 V4 验收');
  for (const row of rows) {
    if (row.status !== 'pending') continue;
    for (const old of rows) if (old.object === row.object && old.status === 'effective') old.status = 'superseded';
    row.status = 'effective';
    row.acceptanceRef = ref;
  }
}

/** 用户显式撤销验收时，该票对应的增量重新待审，不能继续出现在有效文档中。 */
function reopen(rows, ref) {
  let changed = false;
  for (const row of rows ?? []) {
    if (row.status !== 'effective' || !isDeepStrictEqual(row.acceptanceRef, ref)) continue;
    row.status = 'pending';
    delete row.acceptanceRef;
    changed = true;
  }
  return changed;
}

/** 只有工坊重置才撤销已签署的验收；日常新增提议仍保留上一个有效版本。 */
export function reopenChanges(work, before) {
  const ref = before.moduleVerificationRef ?? before.moduleAcceptanceRef;
  if (!ref || !reopen(work.moduleChanges, ref)) return;
  (work.transitionHistory ??= []).push({ from: before.globalState, to: 'RETURN', revision: work.revision, moduleChangeReopenRef: ref });
}

/** 按冻结变更归档与真实验收重建列表，避免手填生效状态、改写差异或删除待审项。 */
export function validateModuleChanges(repo, work) {
  const events = work.transitionHistory?.filter?.(event => event?.moduleChangeRef || event?.moduleChangeAcceptanceRef || event?.moduleChangeReopenRef) ?? [];
  const lastAcceptance = events.findLast(event => event.moduleChangeAcceptanceRef || event.moduleChangeReopenRef);
  if (work.moduleVerificationRef && (work.moduleAcceptanceRef || work.moduleChanges?.some(row => row.status === 'pending')
    || !isDeepStrictEqual(work.moduleVerificationRef, lastAcceptance?.moduleChangeAcceptanceRef))) {
    throw new WorkflowError('增量工程验证未绑定本轮通过事件');
  }
  if (work.moduleIncrementRef && (work.modulePlanDecisionRef || !work.moduleChanges?.length)) throw new WorkflowError('增量方案缺少独立变更依据');
  if (!events.length && work.moduleChanges === undefined) return;
  if (!events.length || !Array.isArray(work.moduleChanges) || work.stageId !== 'scene-production') {
    throw new WorkflowError('模块增量缺少工作项变更历史');
  }
  const rows = [];
  let revision = -1;
  for (const event of events) {
    if (!Number.isInteger(event.revision) || event.revision <= revision || event.revision > work.revision) throw new WorkflowError('模块增量轮次无效');
    revision = event.revision;
    const ref = event.moduleChangeRef;
    if (ref) {
      const archive = readJson(repo, productionIdentity(repo, ref, '模块增量归档'));
      const before = archive.work;
      // 新机制只允许在自己的初始轮次登记，后续单独演进，无需依赖发起方仍停留在原轮次。
      const target = archive.preview?.route?.newModule;
      if (target && (target.id !== work.workItemId || before?.objective !== target.objective || revision !== 1
        || !archive.origin?.workItemPath || archive.origin.workItemId === work.workItemId || work.workItemType !== 'MODULE')) {
        throw new WorkflowError('独立机制归档与新模块身份不符');
      }
      if (before?.workItemId !== work.workItemId || before.projectId !== work.projectId || before.stack !== work.stack
        || before.revision + 1 !== revision || !isDeepStrictEqual(before.moduleChanges ?? [], rows)
        || archive.preview?.basisVersion !== archive.impact?.assessment?.basisVersion
        || !archive.preview?.route?.rows?.length || archive.preview.route.upstream.length) {
        throw new WorkflowError('模块增量归档未绑定当前工作项和原评估');
      }
      appendRows(rows, archive.preview.route.rows, revision, ref);
    } else if (event.moduleChangeReopenRef) {
      if (event.to !== 'RETURN' || !reopen(rows, event.moduleChangeReopenRef)) throw new WorkflowError('撤回的模块增量验收不匹配');
    } else {
      const accepted = event.moduleChangeAcceptanceRef;
      const decision = readJson(repo, productionIdentity(repo, accepted, '模块增量验收'));
      if (decision.kind === 'module-verification') {
        const runtime = readJson(repo, productionIdentity(repo, decision.moduleRunRef, '增量工程运行记录'));
        if (event.to !== 'PASSED' || decision.workItemId !== work.workItemId || decision.projectId !== work.projectId
          || decision.stack !== work.stack || runtime.workItemId !== work.workItemId) {
          throw new WorkflowError('增量工程证据与工作项或项目不一致');
        }
        // 核验运行记录实际采用的设计和证据路径，附带说明不参与身份判断。
        if (!runtime.designRef?.path || runtime.designRef.path !== decision.productionGroupsRef?.path) {
          throw new WorkflowError('增量工程证据与生产分组路径不一致');
        }
        if (!decision.evidenceRef?.path || !runtime.evidence?.some(ref => ref.path === decision.evidenceRef.path)) {
          throw new WorkflowError('增量工程证据与运行清单路径不一致');
        }
        if (decision.moduleChangeKey !== moduleChangeKey({ moduleChanges: rows }, 'runtime-acceptance')) {
          throw new WorkflowError('增量工程证据与变更范围不一致');
        }
        promote(rows, accepted);
        continue;
      }
      if (event.to !== 'PASSED' || decision.workItemId !== work.workItemId || decision.stage !== 'V4'
        || decision.kind !== 'runtime-acceptance' || decision.decision !== 'APPROVED' || !isReviewDecisionIdentity(decision)
        || decision.moduleChangeKey !== moduleChangeKey({ moduleChanges: rows }, decision.kind)) {
        throw new WorkflowError('模块增量没有匹配的 V4 人工验收');
      }
      promote(rows, accepted);
    }
  }
  if (!isDeepStrictEqual(rows, work.moduleChanges)) throw new WorkflowError('模块增量与冻结归档或实际验收不一致');
}
