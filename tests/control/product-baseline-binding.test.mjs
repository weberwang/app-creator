import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertProductProjectReady, bindProductProject } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { prdSections } from './stage2-gdd-fixture.mjs';
import { productFinalSections, PRD_FINAL_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/product-spec-review.mjs';
import { createFixture, put, projectGrillingFixture } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

test('产品基线绑定当前阶段决定及 Grilling，方案重审后旧工作项失效', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const name of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR']) {
    const prior = process.env[name];
    process.env[name] = join(repo, name);
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  }
  const scope = { workItemPath: workPath };
  const draft = { workItemType: 'FOUNDATION', stack: 'flutter', projectId: 'default-project' };
  assert.throws(() => bindProductProject(repo, draft), /尚未完成/);
  const concept = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptText: '目标用户与使用场景' });
  const first = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: concept.token, decision: 'APPROVED' });
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: first.decisionRef, ...await projectGrillingFixture(repo, workPath, first) });
  await put(repo, 'journey.drawio', '<mxfile><diagram>流程</diagram></mxfile>');
  await put(repo, 'journey.png', syntheticDesignPng('流程', 6, 6));
  const sections = prdSections.map(([kind, title]) => `## ${title}\n\n方案。${kind === 'prd-user-journey'
    ? '\n\n[审阅图源文件](journey.drawio)\n[审阅图预览](journey.png)' : ''}`);
  const briefPath = await put(repo, 'requirements.md', [...sections, '## 用户问题与产品价值\n\n产品价值。'].join('\n\n'));
  /** 通过正式卡片完成真实决定。 */
  async function approve(stage, tool, fields) {
    const card = await tool(repo, `show_stage${stage}_review`, { ...scope, ...fields });
    return tool(repo, `submit_stage${stage}_review`, { token: card.token, decision: 'APPROVED' });
  }
  const mode = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind: 'monetization', briefText: '本版暂无商业化。' });
  await callStage2ReviewTool(repo, 'submit_stage2_review', { token: mode.token, decision: 'APPROVED', selectedId: 'none' });
  for (const kind of [...Object.keys(productFinalSections(PRD_FINAL_REVIEW)), PRD_FINAL_REVIEW]) {
    const result = await approve(2, callStage2ReviewTool, { kind, briefPath });
    if (kind === PRD_FINAL_REVIEW) await advanceProjectReviewStage(repo, { ...scope, decisionRef: result.decisionRef });
  }
  const architecturePath = await put(repo, 'architecture.md', '接口与状态');
  const technical = await approve(3, callStage3ReviewTool, { architecturePath });
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: technical.decisionRef });
  bindProductProject(repo, draft);
  assert.match(draft.productProjectRef.sha256, /^[a-f0-9]{64}$/);
  assert.doesNotThrow(() => assertProductProjectReady(repo, draft));
  assert.throws(() => assertProductProjectReady(repo, { ...draft, productProjectRef: undefined }), /未绑定/);
  assert.throws(() => assertProductProjectReady(repo, { ...draft, productProjectRef: { ...draft.productProjectRef, sha256: '0'.repeat(64) } }), /未绑定/);
  const project = loadWork(repo, workPath);
  project.transitionHistory.find((entry) => entry.projectReviewStage === 'commercial-initiation').grillingRef =
    { path: 'new-grilling.json', sha256: 'a'.repeat(64) };
  await put(repo, workPath, JSON.stringify(project));
  assert.throws(() => assertProductProjectReady(repo, draft), /阶段 1/);
  const other = { ...draft, projectId: 'independent', productProjectRef: undefined };
  assert.doesNotThrow(() => bindProductProject(repo, other));
  assert.equal(other.productProjectRef, undefined);
  await assert.rejects(initializeWork({ repo, args: { id: 'duplicate', stack: 'flutter', type: 'PROJECT', objective: '重复项目' } }), /已有 PROJECT/);
});
