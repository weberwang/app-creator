import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { changesDisplay } from './change-display.mjs';
import { moduleChangeHash } from './module-change-history.mjs';
import { changeFileIdentity } from './change-peers.mjs';
import { PROTECTED_ACTIONS } from './constants.mjs';
import { needsGraybox } from './game-graybox.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';

/** 只有原始变更归档可证明本轮来源，不能从当前方案的说明文字推断已获得批准。 */
function changeArchive(repo, ref) {
  return readJson(repo, productionIdentity(repo, ref, '增量来源归档'), '增量来源归档');
}

/** 只接受由控制器生成的独立扩展，或直接取自上一份已冻结方案的续作。 */
function eligibleSource(archive, work) {
  const source = archive.work;
  if (source?.workItemId !== work.workItemId || source.projectId !== work.projectId || source.stack !== work.stack) return false;
  if (archive.preview.route.newModule?.id === work.workItemId && archive.origin) return work.workItemType === 'MODULE';
  return Boolean(source.modulePlanDecisionRef || source.moduleIncrementRef);
}

/** 保存实际具备续作资格的变更来源，避免混合变更时误用最后一行的草稿。 */
export function incrementSource(repo, work) {
  // 玩法增量即使沿用全部资源，也不能自动继承上一轮的试玩或跳过授权。
  if (needsGraybox(repo, work)) return;
  for (const row of work.moduleChanges ?? []) {
    if (row.status !== 'pending') continue;
    // 同一条规则可能在制作前多次调整，最后一稿仍沿用最初登记时的已确认来源。
    let cursor = row;
    while (cursor) {
      const archive = changeArchive(repo, cursor.archiveRef);
      if (eligibleSource(archive, work)) return cursor.archiveRef;
      cursor = archive.work.moduleChanges?.find(item => item.status === 'pending' && item.revision < cursor.revision);
    }
  }
}

/** 仅在本批尚未实施且所有待办都已撤回时恢复原进度。实际文件已变则保留复验要求。 */
export function withdrawnBaseline(repo, work, rows) {
  if (work.globalState !== 'PROPOSAL' || work.implementationPackageRef || !rows.every(row => row.kind === 'withdraw')) return;
  const withdrawn = new Set(rows.map(row => row.object));
  const pending = work.moduleChanges?.filter(row => row.status === 'pending');
  if (!pending?.length || pending.some(row => !withdrawn.has(row.object))) return;
  let source = work;
  while (source.moduleChanges?.some(row => row.status === 'pending')) {
    const first = source.moduleChanges.find(row => row.status === 'pending');
    const archive = changeArchive(repo, first.archiveRef);
    if (archive.origin || archive.work.revision >= source.revision ||
      archive.preview.files.some(file => !isDeepStrictEqual(file, changeFileIdentity(repo, file.path)))) return;
    source = archive.work;
  }
  if (!(source.modulePlanDecisionRef || source.moduleIncrementRef)) return;
  // 只取回原阶段状态，最新的撤回记录和单调递增轮次仍用于历史重放。
  return bindWorkSource({ ...source, moduleChanges: structuredClone(work.moduleChanges),
    transitionHistory: structuredClone(work.transitionHistory), revision: work.revision + 1 }, getWorkSource(work));
}

/** 工作项提示与推进逻辑共用同一份资格判断。 */
export function canFreezeIncrement(repo, work) {
  return Boolean(incrementSource(repo, work));
}

/** 自动冻结只表示本次计划已经核验，不返回 APPROVED 或模拟人工凭据。 */
export function assertIncrementPlan(repo, work) {
  if (needsGraybox(repo, work)) throw new WorkflowError('游戏增量须在本批 V1 人工确认灰盒体验或明确同意跳过');
  const ref = work.moduleIncrementRef;
  const plan = readJson(repo, productionIdentity(repo, ref, '增量方案'));
  const event = work.transitionHistory?.findLast(item => item.to?.endsWith('/V2') && item.moduleIncrementRef);
  if (!isDeepStrictEqual(ref, work.visual?.modulePlanRef ?? work.modulePlanRef)
    || !isDeepStrictEqual(ref, event?.moduleIncrementRef) || plan.workItemId !== work.workItemId
    || !eligibleSource(changeArchive(repo, event.incrementSourceRef), work)
    || !work.moduleChanges?.some(row => row.revision < event.revision && row.status !== 'rejected'
      && isDeepStrictEqual(row.archiveRef, event.incrementSourceRef))) {
    throw new WorkflowError('V1 增量方案与冻结记录或变更来源不一致');
  }
  return { kind: 'module-increment', planRef: ref };
}

/** 可见模块只有复用已人工验收的原显示版本时，才可仅验收非视觉业务差异。 */
export function engineeringIncrement(repo, work) {
  const pending = work.moduleChanges?.filter(row => row.status === 'pending');
  if (!pending?.length || work.action?.effects?.some(effect => PROTECTED_ACTIONS.has(effect)) || work.moduleAcceptanceRef) return false;
  // 即使只改规则或关卡数据，已触发灰盒确认的玩法仍要让玩家验收正式版本。
  if (needsGraybox(repo, work)) return false;
  if (!work.visual) return work.workItemType === 'MODULE';
  if (work.visual.designIntent === 'proposal' || pending.some(row => row.kind === 'content')) return false;
  let prior;
  for (const row of pending) {
    if (row.kind === 'design') return false;
    const archive = changeArchive(repo, row.archiveRef);
    if (!archive.impact?.assessment?.display || changesDisplay(archive.impact.assessment)) return false;
    prior ??= archive.work;
  }
  if (!prior || !['PASSED', 'COMPLETE'].includes(prior.globalState) || !prior.productionGroupsRef) return false;
  if (!isDeepStrictEqual(prior.productionGroupsRef, work.productionGroupsRef)) {
    // V2 的原样复用还须通过原控件、布局、素材和冻结分组核验。新稿绝不在此自动验收。
    const groups = readJson(repo, productionIdentity(repo, work.productionGroupsRef, '增量生产组'));
    if (groups.visualTarget?.mode !== 'reuse' || !isDeepStrictEqual(groups.visualTarget.sourceGroupsRef, prior.productionGroupsRef)) return false;
  } else if (!isDeepStrictEqual(prior.visual?.modulePlanRef, work.visual.modulePlanRef)) return false;
  if (prior.moduleAcceptanceRef) {
    const decision = readJson(repo, productionIdentity(repo, prior.moduleAcceptanceRef, '原显示验收'));
    return decision.decision === 'APPROVED' && decision.kind === 'runtime-acceptance' && decision.workItemId === work.workItemId;
  }
  if (!prior.moduleVerificationRef) return false;
  const verified = readJson(repo, productionIdentity(repo, prior.moduleVerificationRef, '前批工程验证'));
  return verified.kind === 'module-verification' && verified.workItemId === work.workItemId
    && isDeepStrictEqual(verified.productionGroupsRef, prior.productionGroupsRef);
}

/** 证据绑定当前运行快照、实施包和差异集合，不能挪给另一个批次或另一组变更。 */
function verification(repo, work) {
  return {
    kind: 'module-verification', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack,
    moduleRunRef: work.moduleRunRef, productionGroupsRef: work.productionGroupsRef,
    implementationPackageRef: changeFileIdentity(repo, work.implementationPackageRef.path),
    evidenceRef: changeFileIdentity(repo, work.evidenceRef.path),
    moduleChangeHash: moduleChangeHash(work, 'runtime-acceptance'),
  };
}

/** 到达 V4 后才能准备验收记录，只有 PASSED 成功写入的历史事件能使增量生效。 */
export async function prepareIncrementVerification(repo, work, fileDigest) {
  if (!engineeringIncrement(repo, work)) return;
  const path = work.evidenceRoot + '/module-verification-r' + (work.revision + 1) + '.json';
  await atomicWriteJson(repo, path, verification(repo, work));
  work.moduleVerificationRef = fileDigest(repo, path);
}

/** 复验当前交付，拒绝借用旧轮次的验证结果。 */
export function assertIncrementVerification(repo, work) {
  const record = readJson(repo, productionIdentity(repo, work.moduleVerificationRef, '模块工程验证'));
  if (!work.moduleRunRef || !work.evidenceRef || !work.productionGroupsRef || !work.implementationPackageRef
    || !isDeepStrictEqual(record, verification(repo, work))) throw new WorkflowError('模块工程验证与本轮运行或增量不一致');
  return record;
}
