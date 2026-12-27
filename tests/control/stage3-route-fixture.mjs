import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { advanceGameStage, gameArchitectureTemplate, isGameProject } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, projectGrillingFixture, put, putJson } from './controller-fixture.mjs';
import { confirmExpansion, confirmIdeas } from './product-expansion-fixture.mjs';
import { approveGdd, approveMonetization, gddText, miningChoice, prdSections, prototypeHtml, scopeFixture } from './stage2-gdd-fixture.mjs';

/** 两种实际实现可在不同目标下复用局部 ID，验证按目标独立保存。 */
export function routeGoal(id = 'delivery', affectedSections = []) {
  return {
    id, title: '内容交付 ' + id, description: '确定离线能力和更新方式', affectedSections,
    recommendedId: 'local', recommendationReason: '首次运行没有网络也能使用',
    options: [
      { id: 'local', title: '随包交付', description: '本地读取随包资源',
        advantages: ['可离线使用'], disadvantages: ['安装包较大'],
        impact: { production: '打包时生成索引', performance: '直接读盘', maintenance: '随版本更新', experience: '立即可用' } },
      { id: 'remote', title: '按需下载', description: '运行时获取资源并校验摘要',
        advantages: ['安装包小'], disadvantages: ['首次使用需要网络'],
        impact: { production: '生成增量包', performance: '增加校验耗时', maintenance: '维护下载服务', experience: '按需等待' } },
    ],
  };
}

/** 通过真实审阅链到达阶段 3，令牌、标签、历史与续作状态只保存在临时项目中。 */
export async function routeFixture(t, stack = 'flutter', { ideas, beforeIdeas = false } = {}) {
  const { repo, workPath } = await createFixture({ stack, type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const key of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR',
    'WORKSHOP_REVIEW_TABS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR', 'V1_ENTITY_REVIEW_LINKS_DIR']) {
    const previous = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const scope = { workItemPath: workPath };
  const project = loadWork(repo, workPath);
  const game = isGameProject(project);
  /** 游戏绑定阶段规格，非游戏使用同一次审核的决定引用。 */
  async function finish(stage, card, spec = {}) {
    if (!game) return advanceProjectReviewStage(repo, { ...scope, decisionRef: card.decisionRef, ...spec });
    const specPath = await putJson(repo, 'stages/' + stage + '.json', { schemaVersion: '1.0', stage, stack,
      workItemId: project.workItemId, projectId: project.projectId, approval: card.approval, ...spec });
    return advanceGameStage({ repo, workItem: workPath, specPath, loadWork });
  }
  /** 使用送审时的真实令牌，只有调用方明确提供的答案才随确认提交。 */
  async function approve(stage, fields, answers) {
    const tool = stage === 1 ? callStage1ConceptReviewTool : callStage2ReviewTool;
    const name = stage === 1 ? 'stage1_concept_review' : 'stage2_review';
    const card = await tool(repo, 'show_' + name, { ...scope, ...fields });
    return tool(repo, 'submit_' + name, { token: card.token, decision: 'APPROVED', ...answers });
  }
  const concept = await approve(1, { conceptText: game ? '采矿' : '待办' });
  await finish(1, concept, { ...(game && { conceptRef: concept.approval.targetRef }), ...await projectGrillingFixture(repo, workPath, concept) });
  const monetizationReview = await approveMonetization(repo, workPath, await put(repo, 'docs/business.md', '免费'));
  if (game) {
    const briefPath = await put(repo, 'docs/product.md', gddText());
    if (beforeIdeas) {
      await approve(2, { kind: 'gdd-positioning', briefPath }, miningChoice);
      return { repo, workPath, scope, briefPath, approve, finish, monetizationReview };
    }
    const gddReviews = await approveGdd(repo, workPath, briefPath, ideas);
    const prototypePath = await put(repo, 'prototype.html', prototypeHtml);
    const loop = await approve(2, { kind: 'core-loop', briefText: '试玩采矿', prototypePath });
    await finish(2, loop, { productRef: await frozenReview(repo, briefPath), prototypeRef: await frozenReview(repo, prototypePath),
      monetizationReview, gddReviews, gameLoop: { start: '进场', action: '采矿', resolution: '撤离', feedback: '提示', result: '结算', next: '重玩' } });
  } else {
    const briefPath = await put(repo, 'docs/product.md', [...prdSections.map(([kind, title]) => '## ' + title + '\n' + (kind === 'prd-release-scope' ? scopeFixture() : '具体设计')),
      '## 用户问题与产品价值\n处理待办'].join('\n\n'));
    await approve(2, { kind: 'prd-positioning', briefPath });
    if (beforeIdeas) return { repo, workPath, scope, briefPath, approve, finish };
    if (ideas?.length) await confirmIdeas(repo, workPath, ideas);
    else await confirmExpansion(repo, workPath);
    await approve(2, { kind: 'prd-user-journey', briefPath });
    await finish(2, await approve(2, { kind: 'prd-release-scope', briefPath }));
  }
  /** 只引用工坊返回的最终正文摘要，严禁根据当前磁盘文件重新构造批准。 */
  async function advance(card) {
    if (!game) return finish(3, card);
    const { template, sha256 } = gameArchitectureTemplate(repo, stack);
    return finish(3, card, { architectureRef: card.reviewRef, templateVersion: template.templateVersion, templateSha256: sha256 });
  }
  return { repo, workPath, scope, advance };
}
