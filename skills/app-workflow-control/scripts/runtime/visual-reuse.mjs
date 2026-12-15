import { assertNoOpenGrilling, verifyFoundation } from './artifacts.mjs';
import { assertProjectReady } from './product-stage-gates.mjs';
import { fileIdentityKey, WorkflowError } from './io.mjs';
import { requireText } from './validation.mjs';
import { inspectVisualReuseSource, loadWork, response, assertFunctionBaseline } from './workflow.mjs';
import { readProduction } from './module-production.mjs';
import { productionIdentity } from './production-scope.mjs';

/** 复用实际组件及依赖，不复制来源的决定、宿主状态或已完成标记。 */
export function selectProductionGroups(data, groupIds) {
  const index = new Map(data.groups.map(group => [group.id, group]));
  const requested = groupIds ?? [...index.keys()];
  if (!requested.length || new Set(requested).size !== requested.length) throw new WorkflowError('复用组为空或重复');
  const selected = new Set(requested);
  for (const id of selected) {
    if (!index.has(id)) throw new WorkflowError('来源缺少组件组 ' + id);
    for (const child of index.get(id).dependsOn) selected.add(child);
  }
  return data.groups.filter(group => selected.has(group.id));
}

/** 只读返回可复用的生产输入，由本轮分组清单重新绑定消费者、状态与验收。 */
export async function reuseVisualReviews({ repo, workItem, sourceWorkItem, reason, groupIds }) {
  requireText(reason, '--reason');
  if (fileIdentityKey(repo, workItem) === fileIdentityKey(repo, sourceWorkItem)) throw new WorkflowError('不可复用自身');
  const work = loadWork(repo, workItem);
  const source = loadWork(repo, sourceWorkItem);
  assertProjectReady(repo, work, verifyFoundation);
  assertNoOpenGrilling(repo, work);
  if (!work.visual || !source.visual || work.stack !== source.stack || work.projectId !== source.projectId
    || work.visual.designRoute !== source.visual.designRoute) throw new WorkflowError('复用须同一项目、技术栈和设计路线');
  if (work.visual.stage !== 'V2' || !['PROPOSAL', 'REVIEW'].includes(work.globalState)) throw new WorkflowError('请先完成 V1 模块方案，再从 V2 复用组件组');
  assertFunctionBaseline(repo, work);
  const result = inspectVisualReuseSource(repo, source);
  if (result.status !== 'PASS') throw new WorkflowError('来源历史验证失效 ' + result.blocking.join('、'));
  const { data } = readProduction(repo, source, { historical: true });
  const groups = selectProductionGroups(data, groupIds);
  for (const group of groups) productionIdentity(repo, group.sourceRef, '当前可复用组件');
  return response({ repo, work, status: 'PASS', changed: false,
    metadata: { source: source.productionGroupsRef, reason, groups } });
}
