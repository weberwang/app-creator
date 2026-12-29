import { getLevelPlan } from './level-production.mjs';
import { WorkflowError } from './io.mjs';
import { newStepDirectory, readTargetJson, requireEqual, saveTargetJson } from './target-records.mjs';
import { verifiedMasterPng } from './target-design-size.mjs';

/** 从既有首关验收门冻结的直接依赖取母稿。每个宿主取一次，不随关卡和数据条数增长。 */
export function levelTemplateTarget(repo, work) {
  if (work.visual || !work.productionScopeRef || !work.productionDependencies?.length) return;
  const plan = getLevelPlan(repo, work);
  if (plan?.kind !== 'content') return;
  const templates = [];
  for (const { sceneId, sourceBatchId } of plan.scenes) {
    const dependency = work.productionDependencies.find(row => row.batchId === sourceBatchId);
    const source = readTargetJson(repo, dependency?.workItemRef, '扩关的已验收前置场景');
    if (source.globalState !== 'COMPLETE' || source.projectId !== work.projectId || source.stack !== work.stack
        || source.productionBatchId !== sourceBatchId) throw new WorkflowError('扩关视觉模板不属于当前项目的已验收场景 ' + sceneId);
    if (!source.visual || source.visual.designRoute === 'world-3d') continue;
    if (source.visual.stage !== 'V4' || source.visual.objectId !== sceneId || !source.moduleAcceptanceRef) {
      throw new WorkflowError('扩关视觉模板须定位到同一宿主 V4 验收记录 ' + sceneId);
    }
    const data = readTargetJson(repo, source.productionGroupsRef, '扩关原场景生产分组');
    // 纯扩关可以省去本轮制图，首关的批准和生产收据仍须存在。
    if (!data.visualTarget?.designDecisionRef || !source.visual.targetProgressRef) {
      throw new WorkflowError('扩关来源缺少首关已确认的完整视觉目标 ' + sceneId);
    }
    const { masterRef, layoutRef } = data.visualTarget ?? {};
    verifiedMasterPng(repo, masterRef, '扩关复用主稿', data.visualTarget);
    readTargetJson(repo, layoutRef, '扩关复用布局');
    templates.push({ sceneId, sourceBatchId, sourceGroupsRef: source.productionGroupsRef, masterRef, layoutRef });
  }
  if (templates.length) return { mode: 'reuse', scope: 'template', templates };
}

/** 纯扩关不走二维制图和还原流程，控制器为其已有的 data 组自动附上各场景的正式视觉来源。 */
export async function bindLevelTemplates(repo, work) {
  const target = levelTemplateTarget(repo, work);
  if (!target) return;
  const data = readTargetJson(repo, work.productionGroupsRef, '扩关生产组');
  if (data.visualTarget !== undefined) requireEqual(data.visualTarget, target, '扩关模板引用');
  const path = newStepDirectory(work) + '/production-groups.json';
  work.productionGroupsRef = await saveTargetJson(repo, path, { ...data, visualTarget: target });
}
