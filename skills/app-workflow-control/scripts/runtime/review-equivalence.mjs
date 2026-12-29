import { isDeepStrictEqual } from 'node:util';
import { createReviewReader } from './stage5-review-records.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { WorkflowError } from './io.mjs';
import { VERSION } from './constants.mjs';

/** 节点沿用只比较该卡展示的材料。新旧上游决定都要能验签，旧稿文件允许已被用户修改。 */
export function sameReviewMaterials(target, previousBasis) {
  const { root, variant, projectId, workItemId, stack } = target;
  const read = createReviewReader();
  /** 原稿变更和原票遗失不同。前者重新绑定当前决定，后者缺少可追溯的批准来源。 */
  function parent(ref, kind) {
    const record = JSON.parse(read(root, ref, '联动审阅依据', 1024 * 1024).bytes);
    if (record.schemaVersion !== VERSION || record.projectId !== projectId || record.workItemId !== workItemId
      || record.stack !== stack || record.decision !== 'APPROVED' || record.kind !== kind
      || record.stage !== (kind ? 2 : 1) || !record.generation || !isReviewDecisionIdentity(record)) {
      throw new WorkflowError('无法核对联动审阅依据');
    }
    // 原型间接依赖定位。用户改选时，即使说明和原型字节未变，也不能继承另一种玩法的试玩确认。
    if (kind === 'gdd-release-scope') return parent(record.basis.sectionDecisions['gdd-positioning'], 'gdd-positioning');
    if (kind === 'gdd-positioning') return [kind, record.userText];
    // 同一盈利说明可改写，实际签署的模式和语言属于产品分组的适用范围。
    return kind === 'monetization' ? [record.selectedId, record.selectionDetails] : kind;
  }
  /** 仅替换已知的上游签署身份。图件、参数、路线、实体、架构模板等本项输入全部保留。 */
  function local(basis) {
    const result = { ...basis };
    const sources = { initialDecisionRef: undefined, monetizationRef: 'monetization', prdDecisionRef: 'prd-release-scope',
      gddDecisionRef: 'gdd-release-scope', positioningRef: 'gdd-positioning', cameraDecisionRef: 'game-camera' };
    for (const [key, kind] of Object.entries(sources)) {
      if (Object.hasOwn(result, key)) result[key] = parent(result[key], kind);
    }
    if (result.sectionDecisions) result.sectionDecisions = Object.fromEntries(Object.entries(result.sectionDecisions)
      .map(([kind, ref]) => [kind, parent(ref, kind)]));
    return result;
  }
  return isDeepStrictEqual(local(previousBasis), local(variant.basis));
}
