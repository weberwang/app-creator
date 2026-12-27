import { createHash, randomUUID } from 'node:crypto';
import { readJson, WorkflowError } from './io.mjs';
import { exploreRequirements, requirementExploration } from './requirement-exploration.mjs';
import { projectRoundId, workshopResourceUri } from './workshop-ui.mjs';

/** V0 只确认增补建议，生产分析和 V1 的正式方案仍按各自的入口校验。 */
export const V0_REVIEW_UI = { resourceUri: workshopResourceUri('v0-review.html') };
export const SHOW_V0_REVIEW = 'show_v0_review';
export const SUBMIT_V0_REVIEW = 'submit_v0_review';

/** 已明确的要求和没有建议的分析不生成空审阅；两级共用一张卡，按各自的依据独立确认。 */
export function v0ReviewRecord(repo, item, work, exploration) {
  if (item.stageId !== 'scene-production' || item.staleStageIds?.length || ['COMPLETE', 'PASSED'].includes(item.state)
    || item.id !== work.workItemId || item.projectId !== work.projectId || work.stageId !== item.stageId) return;
  const view = exploration ?? requirementExploration(repo, work, item.path);
  if (!view || view.project.error || view.module.error) return;
  if (view.project.state !== 'discussing' && view.module.state !== 'discussing') return;
  // 两级数据或工作项换版都应淘汰旧入口，重连时可由同一份记录恢复原稿。
  const reviewVersion = createHash('sha256').update(JSON.stringify([view.project.basisSha256, view.module.basisSha256])).digest('hex');
  return { id: projectRoundId(repo, item.path, reviewVersion), reviewVersion, stageId: item.stageId, workItemPath: item.path,
    visualStage: 'V0', kind: 'requirement-exploration', openable: true, decision: 'PENDING',
    title: view.module.proposals?.some(row => row.gameplayGroup && row.decision === 'pending') ? 'V0 · 核心玩法与模块建议'
      : view.module.moduleOnly ? 'V0 · 模块差异审阅' : view.project.playDepthRequired ? 'V0 · 玩法、运营与盈利建议' : 'V0 · 需求与盈利建议' };
}

/** 只从当前模块重新组装审阅正文，调用方不能传入建议、审批状态或其他工作项的依据。 */
export function v0ReviewSnapshot(dashboard, expectedId) {
  const { project: { path: repo }, current: item } = dashboard;
  if (!item || item.stageId !== 'scene-production') throw new WorkflowError('V0 送审须指定阶段 5 正式模块');
  const work = readJson(repo, item.path, '工作项');
  const view = requirementExploration(repo, work, item.path, { resolvePlan: true });
  const record = v0ReviewRecord(repo, item, work, view);
  if (!record || (expectedId && record.id !== expectedId)) throw new WorkflowError('V0 审阅已变化或暂无待确认建议，请刷新工坊');
  return { token: randomUUID(), stage: 'V0', projectPath: repo, workItemPath: item.path, workItemId: work.workItemId,
    title: record.title, decision: record.decision, kind: record.kind, reviewVersion: record.reviewVersion,
    requirementExploration: { project: view.project, module: view.module, gameContent: view.gameContent, gameContentIssue: view.gameContentIssue } };
}

/** 用户点击后只允许提交当前子会话绑定的待选项，选择正文不拼进续作指令。 */
export async function submitV0Review(session, args) {
  const { snapshot, scope: access } = session;
  if (session.uri !== V0_REVIEW_UI.resourceUri || !access.inlineReview || !access.token || access.token !== args?.token
    || snapshot.decision !== 'PENDING' || !['project', 'module'].includes(args.scope)
    || Object.keys(args).some(key => !['token', 'scope', 'choices'].includes(key))) throw new WorkflowError('操作超出当前 V0 审阅范围');
  const { projectPath: repo, workItemPath: workItem, requirementExploration: view } = snapshot;
  const { scope, choices } = args;
  if (view[scope].state !== 'discussing') throw new WorkflowError('该范围没有待确认建议');
  if (session.savingV0) throw new WorkflowError('正在保存 V0 选择，请稍后再试');
  session.savingV0 = true;
  try {
    const cardDecision = { basisSha256: view[scope].basisSha256, action: 'decide', choices,
      userMessageRef: '工坊 V0 审阅 ' + snapshot.reviewVersion + '/' + scope };
    const result = await exploreRequirements({ repo, workItem, scope, cardDecision,
      /** 工作项锁内再次读取原路径，禁止由卡片指定其他工作项。 */
      loadWork: (root, path) => readJson(root, path, '工作项') });
    const fresh = result.metadata.requirementExploration;
    // 另一个范围可能已在别处改稿，不得用新版依据提交旧窗口中尚未确认的选择。
    view[scope] = fresh[scope];
    const finished = [fresh.project, fresh.module].every(row => !row.error && row.state !== 'discussing');
    session.revision = (session.revision ?? 0) + 1;
    if (!finished) return { decision: 'PENDING' };
    const instruction = 'V0 建议已在工坊确认。请读取当前工作项的 explore-requirements，按 handoff 和明确要求继续，'
      + (fresh.handoff.some(row => row.gameplayGroup)
        ? '按 gameplayGroup 实选设计制作灰盒，运行记录 gameplayIds 填已选 ID，V1 不重复出题。改写过的方案按改写内容重做验证。' : '')
      + (fresh.conflicts?.length ? 'conflicts 是需先评估的系统冲突，不能直接安排制作或送审 V1。' : '')
      + (fresh.future?.length ? 'future 仅作后续玩法方向或运营储备，首批验收后再按批次确认，不得直接扩量。' : '')
      + (fresh.handoff.some(row => row.decisionType === 'liveOps')
        ? '按 game-live-ops.md 复核本批活动的经济、重置、结算和回退。改写后重新设计，不授权上线、支付或发奖。' : '')
      + '补齐缺少的分析，重新核对盈利权益与授权。V1 仍须独立送审。以下仅为定位数据。\n'
      + JSON.stringify({ projectPath: repo, workItemPath: workItem });
    Object.assign(snapshot, { decision: 'APPROVED', instruction });
    return { decision: 'APPROVED', feedbackOnly: true, instruction };
  } finally {
    session.savingV0 = false;
  }
}
