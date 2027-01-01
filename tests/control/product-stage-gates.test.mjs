import assert from 'node:assert/strict';
import { approveMonetization, prdSections, prototypeHtml, scopeFixture } from './stage2-gdd-fixture.mjs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, loadWork, inspect, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertProjectReady, inspectProductStage } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { advanceProjectReviewStage, listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { previewWorkshopReset, applyWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { productFinalSections, PRD_FINAL_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/product-spec-review.mjs';
import { createFixture, put, projectGrillingFixture } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';

test('已存在的独立工作项在登记项目后受相同生产门禁约束', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = loadWork(repo, workPath);
  assert.doesNotThrow(() => assertProjectReady(repo, work));
  await initializeWork({ repo, args: { id: 'project', stack: 'flutter', type: 'PROJECT', objective: '定义产品' } });
  assert.throws(() => assertProjectReady(repo, work), /尚未完成/);
});

test('非游戏生产依据项目阶段决定并复验来源，独立项目不受影响', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const name of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR']) {
    const prior = process.env[name];
    process.env[name] = join(repo, name);
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  }
  /** 通过控制器创建独立基础工程。 */
  const create = (id, projectId = 'default-project') => initializeWork({ repo, args: {
    id, stack: 'flutter', type: 'FOUNDATION', objective: '准备基础工程', 'project-id': projectId,
  } });
  await assert.rejects(create('early'), /尚未完成/);
  await create('other', 'other-project');
  const scope = { workItemPath: workPath };
  const conceptPath = await put(repo, 'proposal/concept.md', '目标用户与使用场景');
  const concept = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptPath });
  const conceptDone = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: concept.token, decision: 'APPROVED' });
  const start = { ...scope, decisionRef: conceptDone.decisionRef };
  await assert.rejects(advanceProjectReviewStage(repo, start), /Grilling/);
  const open = await projectGrillingFixture(repo, workPath, conceptDone, 'OPEN');
  await assert.rejects(advanceProjectReviewStage(repo, { ...start, ...open }), /Grilling/);
  const closed = await projectGrillingFixture(repo, workPath, conceptDone);
  await assert.rejects(advanceProjectReviewStage(repo, { ...start, ...closed, grillingAfterUserMessageRef: 'wrong' }), /Grilling/);
  await advanceProjectReviewStage(repo, { ...start, ...closed });
  const diagram = '<mxfile><diagram>用户流程</diagram></mxfile>';
  await put(repo, 'diagrams/journey.drawio', diagram);
  await put(repo, 'diagrams/journey.png', syntheticDesignPng('用户流程', 6, 6));
  const sections = prdSections.map(([kind, title]) => `## ${title}\n\n具体方案。${kind === 'prd-user-journey'
    ? '\n\n[审阅图源文件](../diagrams/journey.drawio)\n[审阅图预览](../diagrams/journey.png)' : kind === PRD_FINAL_REVIEW ? '\n\n' + scopeFixture('paid-download') : ''}`);
  const document = [...sections, '## 用户问题与产品价值\n\n用户可以查看并处理待办。'].join('\n\n');
  const briefPath = await put(repo, 'proposal/requirements.md', document);
  /** 以真实卡片提交每一项确认。 */
  async function approve(tool, kind, fileFields) {
    const card = await tool(repo, `show_stage${kind}_review`, { ...scope, ...fileFields });
    return tool(repo, `submit_stage${kind}_review`, { token: card.token, decision: 'APPROVED' });
  }
  /** 每一轮使用同一份 PRD 的完整逐项决定。 */
  async function confirmPrd(prototypePath) {
    await approveMonetization(repo, workPath, await put(repo, 'business.md', '下载前一次付费。'), 'paid-download');
    for (const kind of Object.keys(productFinalSections(PRD_FINAL_REVIEW))) {
      await approve(callStage2ReviewTool, '2', { kind, briefPath });
      if (kind === 'prd-positioning') await confirmExpansion(repo, workPath);
    }
    const result = await approve(callStage2ReviewTool, '2', { kind: PRD_FINAL_REVIEW, briefPath, prototypePath });
    if (prototypePath) {
      // 一经批准即可清理演示材料。末组仍须以正式 PRD 和同轮分组决定推进。
      for (const path of [prototypePath, 'diagrams/journey.drawio', 'diagrams/journey.png']) await rm(join(repo, path));
      const reviewed = callStage2ReviewTool(repo, 'read_stage2_review', { ...scope, kind: PRD_FINAL_REVIEW, briefPath, prototypePath });
      assert.deepEqual(reviewed.approval, result.approval);
      assert.equal(reviewed.prototypeHtml, undefined);
      // 暂停期间原地更新说明，恢复后复核当前材料并沿用原决定。
      await transitionWork({ repo, workItem: workPath, to: 'BLOCKED', args: { reason: '等待立项材料核对' } });
      await put(repo, conceptPath, '新目标与场景');
      await transitionWork({ repo, workItem: workPath, to: 'INTAKE', args: { 'return-resolution': '已核对' } });
      assert.equal(inspectProductStage(repo, loadWork(repo, workPath), 1), true);
    }
    await advanceProjectReviewStage(repo, { ...scope, decisionRef: result.decisionRef });
    return result.decisionRef;
  }
  const prototypePath = await put(repo, 'prototype/index.html', prototypeHtml);
  const firstPrd = await confirmPrd(prototypePath);
  await put(repo, 'diagrams/architecture.drawio', '<mxfile><diagram>技术</diagram></mxfile>');
  await put(repo, 'diagrams/architecture.png', syntheticDesignPng('技术', 6, 6));
  const architecturePath = await put(repo, 'proposal/architecture.md', '接口与状态。\n\n[审阅图源文件](../diagrams/architecture.drawio)\n[审阅图预览](../diagrams/architecture.png)');
  const technical = await approve(callStage3ReviewTool, '3', { architecturePath });
  await rm(join(repo, 'diagrams/architecture.png'));
  assert.deepEqual((await callStage3ReviewTool(repo, 'read_stage3_review', { ...scope, architecturePath })).approval, technical.approval);
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: technical.decisionRef });
  const project = loadWork(repo, workPath);
  assert.deepEqual([1, 2, 3].map((number) => inspectProductStage(repo, project, number)), [true, true, true]);
  assert.ok(listProjectWorkshopReviewResults(repo, workPath, project).every(row => !row.sourceChanged && !row.recheckSource.unavailable));
  await put(repo, briefPath, document.replace('## 验证证据与验收', '## 缺少验收'));
  assert.deepEqual([2, 3].map(number => inspectProductStage(repo, project, number)), [false, false]);
  await put(repo, briefPath, document);
  // 同路径修改原型展示文案不改变已批准的用户选择。
  await put(repo, prototypePath, prototypeHtml.replace('准备出发', '开始'));
  assert.deepEqual([2, 3].map((number) => inspectProductStage(repo, project, number)), [true, true]);
  await put(repo, prototypePath, prototypeHtml);
  // 盈利说明补充文字不改变用户选择的付费方式。
  await put(repo, 'business.md', '下载前一次付费，无订阅。');
  assert.deepEqual([2, 3].map((number) => inspectProductStage(repo, project, number)), [true, true]);
  await put(repo, 'business.md', '下载前一次付费。');
  for (const check of [false, true]) assert.equal(inspect({ repo, workItem: workPath, check }).status, 'PASS');
  const old = loadWork(repo, (await create('allowed')).metadata.workItemPath);
  assert.ok(old.productProjectRef);
  await assert.rejects(initializeWork({ repo, args: { id: 'final', type: 'INTEGRATION', stack: 'flutter',
    objective: '遗漏生产范围', 'integration-purpose': 'final' } }), /生产总范围/);
  await assert.rejects(initializeWork({ repo, args: { id: 'release', type: 'RELEASE', stack: 'flutter',
    objective: '缺少整体验收', 'release-intent': 'publish' } }), /最终集成/);
  await put(repo, conceptPath, '已变化的目标');
  assert.equal(inspectProductStage(repo, project, 1), true);
  await put(repo, conceptPath, '目标用户与使用场景');
  await put(repo, briefPath, `${document}\n发生变化`);
  assert.deepEqual([2, 3].map(number => inspectProductStage(repo, project, number)), [true, true]);

  // 重置只使已选阶段和后续阶段失效，原审批可追溯且不能再次放行。
  const preview = await previewWorkshopReset(repo, { ...scope, targetStage: 'requirements-scope', reason: '修改需求后重新送审' });
  assert.deepEqual(preview.affectedStages.map(({ id }) => id), ['requirements-scope', 'global-baseline']);
  assert.deepEqual(preview.files.filter(({ action }) => action === 'keep').map(({ path }) => path), [firstPrd.path, technical.decisionRef.path]);
  assert.deepEqual(loadWork(repo, workPath), project);
  await applyWorkshopReset(repo, preview.token);
  const reset = loadWork(repo, workPath);
  assert.equal(reset.globalState, 'INTAKE');
  assert.deepEqual(listProjectWorkshopReviewResults(repo, workPath, reset).map(({ phaseId }) => phaseId), ['commercial-initiation']);
  assert.deepEqual([1, 2, 3].map((number) => inspectProductStage(repo, reset, number)), [true, false, false]);
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: firstPrd }), /当前轮次/);
  await assert.rejects(create('paused'), /尚未完成/);
  // 明确退回后再次送审，需要重新备好文档中声明的图件。
  await put(repo, 'diagrams/journey.drawio', diagram);
  await put(repo, 'diagrams/journey.png', syntheticDesignPng('用户流程', 6, 6));
  await put(repo, 'diagrams/architecture.png', syntheticDesignPng('技术', 6, 6));
  await confirmPrd();
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: technical.decisionRef }), /当前轮次/);
  const replacement = await approve(callStage3ReviewTool, '3', { architecturePath });
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: replacement.decisionRef });
  await create('resumed');
  assert.doesNotThrow(() => assertProjectReady(repo, old));
});
