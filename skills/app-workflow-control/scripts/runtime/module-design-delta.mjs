import { WorkflowError } from './io.mjs';
import { assertGameProjectBinding } from './game-project.mjs';
import { assertProductProjectReady } from './product-stage-gates.mjs';

/** 已绑定项目须先核验正式需求和技术方案，失效时不能降级成独立项目重新询问。 */
export function moduleBaseline(repo, work) {
  const baseline = work.gameProjectRef ?? work.productProjectRef;
  if (!baseline) return;
  if (work.gameProjectRef) assertGameProjectBinding(repo, work);
  else assertProductProjectReady(repo, work);
  return baseline;
}

/** 模块差异直接说明正式需求或模块规则，三类建议共用同一套依据字段。 */
export function validateModuleDelta(delta, { fields, concrete }) {
  if (!delta || !['new', 'deepen', 'conflict'].includes(delta.kind)) {
    throw new WorkflowError('模块建议须用 delta 区分新增 new、深化 deepen、冲突 conflict');
  }
  fields(delta, ['kind', 'reason']);
  concrete(delta.reason, '模块差异依据');
}

/** 模块复核不重新征集产品方案。已确认存在冲突时，保留处理入口并阻止按旧方案继续生产。 */
export function moduleDeltaGuidance(view) {
  if (view.project.error) return '先核对正式需求和技术方案。' + view.project.error;
  if (view.conflicts?.length) return 'V0 存在已确认的需求冲突，先对 conflicts 执行 assess-change。复核原决定、更新绑定或由用户明确撤回冲突项后再推进 V1。';
  if (!view.module) return '按阶段 3 技术方案建立或恢复正式模块，从 explore-requirements --scope module 开始 V0。';
  if (view.module.error) return 'V0 模块分析记录无效，请核对。' + view.module.error;
  if (view.module.analysis) return '沿用已确认的 GDD 或 PRD 和阶段 3 模块分工，按 handoff 执行已采纳差异。';
  return 'V0 仅深化当前模块。按 skills/app-workflow-control/references/requirement-exploration.md 核对已确认的 GDD 或 PRD 和阶段 3 模块分工，不重复分析全局需求。'
    + '围绕操作、状态、触发、数值、异常、接口和验收画模块流程图。用 explore-requirements --scope module 记录 flow、analysis、recommendation、assistantMessageRef。'
    + '无新增取舍用 analyze，直接继续生产分析。有差异用 propose，逐项填 delta.kind 区分 new、deepen、conflict，用 delta.reason 说明所依据的正式需求或模块规则。'
    + '仅有需要时补玩法、运营或盈利专项。只把模块差异送审 review=v0_review，等用户勾选修改，冲突先评估影响。';
}
