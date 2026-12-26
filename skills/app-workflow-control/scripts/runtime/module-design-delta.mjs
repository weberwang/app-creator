import { WorkflowError } from './io.mjs';
import { assertGameProjectBinding } from './game-project.mjs';
import { assertProductProjectReady } from './product-stage-gates.mjs';
import { boundExpansion } from './product-expansion-record.mjs';
import { designKey } from './product-system-flow.mjs';

/** 关联项目的正式模块必须有可核验的系统决定。失效记录不能降级成独立项目重新询问。 */
export function moduleBaseline(repo, work) {
  if (!work.gameProjectRef && !work.productProjectRef) return;
  if (!boundExpansion(work)) {
    if (work.gameProjectRef) assertGameProjectBinding(repo, work);
    else assertProductProjectReady(repo, work);
  }
  const baseline = boundExpansion(work);
  if (!baseline) throw new WorkflowError('无法核对阶段 2.5 系统设计，请先核对上游绑定');
  return baseline;
}

/** 仅投影关联当前模块的首版设计。一个系统可横跨多个模块，储备与预留不能变成本批需求。 */
export function moduleDesigns(baseline, moduleId) {
  return ['required', 'optional'].flatMap(scope => baseline[scope].filter(item => item.moduleIds.includes(moduleId))
    .map(item => ({ ...item, scope })));
}

/** 不用设计名称模糊匹配。稳定 ID 确认所属对象，文字只用于识别改号后原样重提。 */
function normalized(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s\p{Cf}]/gu, '');
}

/** 未展开详情的列表只读讨论状态，不为校验候选预取每个模块的项目文件。写入和 V1 放行必传已核验的范围。 */
export function validateModuleDelta(row, baseline, inherited, { fields, concrete }) {
  const delta = row.delta;
  if (!delta || !['new', 'deepen', 'conflict'].includes(delta.kind)) {
    throw new WorkflowError('模块建议须用 delta 区分新增 new、深化 deepen、冲突 conflict');
  }
  const linked = delta.kind !== 'new';
  fields(delta, linked ? ['kind', 'designId', 'reason'] : ['kind', 'reason']);
  concrete(delta.reason, '模块差异依据');
  designKey(row.id, '模块建议 ID');
  if (linked) designKey(delta.designId, '关联设计 ID');
  if (!baseline) return;
  if (linked && !inherited.some(item => item.id === delta.designId)) {
    throw new WorkflowError('深化和冲突只能关联本模块已继承的首版设计 ID');
  }
  const original = normalized(row.design);
  const duplicate = ['required', 'optional', 'later', 'reserve'].some(scope => baseline[scope].some(item =>
    item.id === row.id || (original && normalized(item.design) === original)));
  if (duplicate || baseline.excludedIds.includes(row.id) || baseline.systems.some(system => system.id === row.id)) {
    throw new WorkflowError('不要重复提议阶段 2.5 的设计或复用系统编号，请用独立建议 ID 只描述本模块差异');
  }
}

/** 模块复核不重新征集产品方案。已确认存在冲突时，保留处理入口并阻止按旧方案继续生产。 */
export function moduleDeltaGuidance(view) {
  if (view.productExpansionIssue) return '先核对阶段 2.5 系统设计依据。' + view.productExpansionIssue;
  if (view.conflicts?.length) return 'V0 存在已确认的系统设计冲突，先对 conflicts 执行 assess-change。复核原决定、更新绑定或由用户明确撤回冲突项后再推进 V1。';
  if (!view.module) return '阶段 2.5 系统设计已确认。建立或恢复正式模块，从 explore-requirements --scope module 开始 V0。';
  if (view.module.error) return 'V0 模块分析记录无效，请核对。' + view.module.error;
  if (view.module.analysis) return '沿用阶段 2.5 系统设计及 module.inherited 的本模块范围，按 handoff 执行已采纳差异。首版可选不自动制作，预留和后续储备均不进本批。';
  return 'V0 仅深化当前模块。按 skills/app-workflow-control/references/requirement-exploration.md 核对 module.inherited 继承的设计 ID，不重复系统取舍或全局分析。'
    + '围绕操作、状态、触发、数值、异常、接口和验收画模块流程图。用 explore-requirements --scope module 记录 flow、analysis、recommendation、assistantMessageRef。'
    + '无新增取舍用 analyze，直接继续生产分析。有差异用 propose，逐项填 delta.kind、reason，区分 new、deepen、conflict，后两类关联 designId。'
    + '仅有需要时补玩法、运营或盈利专项。只把模块差异送审 review=v0_review，等用户勾选修改，冲突先评估影响。';
}
