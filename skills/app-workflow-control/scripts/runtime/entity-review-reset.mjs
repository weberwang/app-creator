import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { isEntityReviewDecisionRef } from './module-entity-review.mjs';

/** 实体确认记录在模块方案中，单独保存撤销标记以保留其他审阅所信赖的方案字节。 */
function resetPath({ workItemId, objectId, entityReview }) {
  const decision = entityReview?.finalizationDecisionRef;
  if (!isEntityReviewDecisionRef(decision)) return null;
  const key = createHash('sha256').update(JSON.stringify([workItemId, objectId, decision])).digest('hex');
  return `.workflow-control/entity-review-resets/${key}.json`;
}

/** 只识别明确绑定同一工作项、对象和实体终审决定的重置。 */
export function readEntityReviewReset(repo, plan) {
  const path = resetPath(plan);
  if (!path || !existsSync(repoPath(repo, path).absolute)) return null;
  const reset = readJson(repo, path, '已撤销的实体审阅');
  if (reset.workItemId !== plan.workItemId || reset.objectId !== plan.objectId
    || reset.decisionRef !== plan.entityReview.finalizationDecisionRef || typeof reset.resetAt !== 'string') {
    throw new WorkflowError('实体审阅重置记录与原决定不匹配');
  }
  return reset;
}

/** 留存原确认与修改历史，V1 后续可在相同方案上重新提交人工确认。 */
export async function saveEntityReviewReset(repo, plan, reason) {
  const path = resetPath(plan);
  if (!path || readEntityReviewReset(repo, plan)) throw new WorkflowError('实体审阅决定已变化，请重新预览');
  await atomicWriteJson(repo, path, {
    workItemId: plan.workItemId, objectId: plan.objectId, decisionRef: plan.entityReview.finalizationDecisionRef,
    previous: plan.entityReview, reason, resetAt: new Date().toISOString(),
  });
}
