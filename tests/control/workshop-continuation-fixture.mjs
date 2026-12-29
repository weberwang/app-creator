import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { frozenReview, prepareReviewAnalysis, put, putJson, readWork } from './controller-fixture.mjs';

/** 用真实审阅槽生成可核实的决定，账本和路由测试复用同一送审路径。 */
export async function continuationCards(repo, workPath) {
  const work = await readWork(repo, workPath);
  await putJson(repo, workPath, { ...work, globalState: 'PROPOSAL' });
  await prepareReviewAnalysis(repo, workPath);
  /** 修改清单时保持原批次和附件身份。 */
  async function show(reviewId, title = reviewId, fileId = reviewId) {
    const artifact = await put(repo, 'review/' + reviewId + '.md', '稿件' + reviewId);
    const manifestPath = await putJson(repo, 'review/' + fileId + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'display-requirements', reviewId, title, mode: 'all',
      items: [{ id: 'draft', title, artifacts: [await frozenReview(repo, artifact)] }],
    });
    return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
  }
  /** 只通过卡片令牌写入人工决定。 */
  function decide(card, decision = 'APPROVED') {
    return callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision,
      ...(decision === 'REJECTED' && { feedback: '调整层级' }) });
  }
  return { show, decide };
}
