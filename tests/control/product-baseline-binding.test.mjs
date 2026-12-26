import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, inspect, inspectWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { commitWorkshopReset, planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { reassessWork } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { rebindUpstream } from '../../skills/app-workflow-control/scripts/runtime/upstream-rebinding.mjs';
import { assertProductProjectReady, assertProjectReady, bindProductProject } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset, listWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { projectBindingHash } from '../../skills/app-workflow-control/scripts/runtime/project-baseline-reuse.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { chineseOnly, prdSections, scopeFixture } from './stage2-gdd-fixture.mjs';
import { getWorkChannels } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { collectIntegrationSystemSources } from '../../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs';
import { productFinalSections, PRD_FINAL_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/product-spec-review.mjs';
import { createFixture, put, putJson, projectGrillingFixture } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';

test('产品基线绑定当前阶段决定及 Grilling，方案重审后旧工作项失效', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const name of ['WORKSHOP_RESET_PREVIEWS_DIR', 'STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR']) {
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
    ? '\n\n[审阅图源文件](journey.drawio)\n[审阅图预览](journey.png)' : kind === PRD_FINAL_REVIEW ? '\n\n' + scopeFixture('hybrid') : ''}`);
  const briefPath = await put(repo, 'requirements.md', [...sections, '## 用户问题与产品价值\n\n产品价值。'].join('\n\n'));
  /** 通过正式卡片完成真实决定。 */
  async function approve(stage, tool, fields) {
    const card = await tool(repo, `show_stage${stage}_review`, { ...scope, ...fields });
    return tool(repo, `submit_stage${stage}_review`, { token: card.token, decision: 'APPROVED' });
  }
  const mode = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind: 'monetization', briefText: '本版暂无商业化。' });
  // 用户实际选择与推荐不同，V1 应读取已冻结的选择。
  await callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: mode.token, decision: 'APPROVED', selectedId: 'hybrid', selectionDetails: chineseOnly,
  });
  for (const kind of [...Object.keys(productFinalSections(PRD_FINAL_REVIEW)), PRD_FINAL_REVIEW]) {
    // 只变更末组中的实际承诺，已确认的前两组不受影响。
    if (kind === PRD_FINAL_REVIEW) {
      const original = [...sections, '## 用户问题与产品价值\n\n产品价值。'].join('\n\n');
      await put(repo, briefPath, original.replace('新增独立任务结束页后复核', '待定'));
      await assert.rejects(approve(2, callStage2ReviewTool, { kind, briefPath }), /首版 Web.*插页.*恢复条件/u);
      await put(repo, briefPath, original);
    }
    const result = await approve(2, callStage2ReviewTool, { kind, briefPath });
    if (kind === 'prd-positioning') await confirmExpansion(repo, workPath);
    if (kind === PRD_FINAL_REVIEW) await advanceProjectReviewStage(repo, { ...scope, decisionRef: result.decisionRef });
  }
  const architecturePath = await put(repo, 'architecture.md', '接口与状态');
  const technical = await approve(3, callStage3ReviewTool, { architecturePath });
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: technical.decisionRef });
  bindProductProject(repo, draft);
  assert.equal(getWorkChannels(draft).get('首版 Web').formats.get('interstitial'), 'deferred');
  assert.equal(getWorkChannels(draft).get('首版 Web').opportunities.get('extra').owner, 'result');
  assert.match(draft.productProjectRef.sha256, /^[a-f0-9]{64}$/);
  assert.doesNotThrow(() => assertProductProjectReady(repo, draft));
  // 续作从磁盘读取的引用没有进程内缓存，仍须按真实 PRD 检出未交付的机会。
  const final = { ...structuredClone(draft), workItemType: 'INTEGRATION', integrationPurpose: 'final' };
  assert.throws(() => collectIntegrationSystemSources(repo, final, { objects: [] }, () => ({})), /最终集成.*盈利评估.*extra.*result/u);
  assert.throws(() => assertProductProjectReady(repo, { ...draft, productProjectRef: undefined }), /未绑定/);
  assert.throws(() => assertProductProjectReady(repo, { ...draft, productProjectRef: { ...draft.productProjectRef, sha256: '0'.repeat(64) } }), /未绑定/);
  // 同一个模块必须能接续重审后的基线，不能靠新建同名任务、替换摘要或继承旧结论恢复。
  const module = await initializeWork({ repo, args: { type: 'MODULE', stack: 'flutter', id: 'original', objective: '原模块' } });
  const workItem = module.metadata.workItemPath;
  for (const result of [module, inspect({ repo, workItem })]) {
    assert.match(result.next.join(' '), /混合模式.*内购和广告.*触发点.*盈利功能点/u);
    assert.match(result.next.join(' '), /monetizationAssessment/u);
  }
  const input = { repo, workItem, reason: '按新技术方案重验模块' };
  const original = loadWork(repo, workItem);
  // 技术稿原文未变时仍尊重用户发起的重审；新确认完成后不向已绑定模块传播轮次变化。
  const before = await readFile(join(repo, workItem));
  const [card] = listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'global-baseline');
  const preview = await previewWorkshopReviewReset(repo, { ...scope, reviewId: card.id, reason: '重新核对技术方案' });
  assert.deepEqual(preview.affectedStages.map(row => row.workItemPath), [workPath]);
  assert.match(preview.warnings.join(' '), /保留.*original.*绑定/);
  await applyWorkshopReviewReset(repo, preview.token);
  assert.deepEqual(await readFile(join(repo, workItem)), before);
  const waiting = inspectWork(repo, loadWork(repo, workItem));
  assert.equal(waiting.status, 'BLOCKED');
  assert.match(waiting.next.join(' '), /先完成项目审阅/);
  assert.doesNotMatch(waiting.next.join(' '), /重置|rebind-upstream/);
  assert.throws(() => assertProductProjectReady(repo, original), /尚未完成/);
  const repeated = await approve(3, callStage3ReviewTool, { architecturePath });
  assert.notEqual(repeated.userMessageRef, technical.userMessageRef);
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: repeated.decisionRef });
  const inherited = loadWork(repo, workPath).transitionHistory.at(-1).baselineReuse;
  assert.equal(inherited.bindingHash, original.productProjectRef.sha256);
  assert.notEqual(inherited.approvalHash, inherited.previousApprovalHash);
  const damaged = loadWork(repo, workPath);
  damaged.transitionHistory.at(-1).baselineReuse.bindingHash = 'a'.repeat(64);
  assert.equal(projectBindingHash(damaged), inherited.approvalHash);
  assert.doesNotThrow(() => assertProductProjectReady(repo, original));
  assert.deepEqual(loadWork(repo, workItem), original);
  const consumer = { ...draft };
  bindProductProject(repo, consumer);
  assert.deepEqual(consumer.productProjectRef, original.productProjectRef);
  assert.throws(() => assertProductProjectReady(repo, { ...original, workItemType: 'RELEASE' }), /重新绑定/);
  await assert.rejects(rebindUpstream(input), /未变化/);
  await commitWorkshopReset(repo, workPath, planWorkshopReset(repo, workPath, loadWork(repo, workPath), 'global-baseline', '调整接口'));
  await assert.rejects(rebindUpstream(input), /尚未完成/);
  assert.deepEqual(loadWork(repo, workItem), original);
  await put(repo, architecturePath, '接口与状态，更新边界及所有权');
  const replacement = await approve(3, callStage3ReviewTool, { architecturePath });
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: replacement.decisionRef });
  await commitWorkshopReset(repo, workItem, planWorkshopReset(repo, workItem, original, 'V1', '重审模块'));
  const stale = loadWork(repo, workItem);
  assert.match(inspectWork(repo, stale).blocking.join(' '), /rebind-upstream/);
  await assert.rejects(rebindUpstream({ ...input, finalIntegration: workPath }), /仅适用于/);
  assert.deepEqual(loadWork(repo, workItem), stale);
  const result = await rebindUpstream(input);
  const current = loadWork(repo, workItem);
  assert.equal(current.workItemId, 'original');
  assert.equal(current.globalState, 'RETURN');
  assert.equal(current.returnRecord.returnState, 'BASELINE');
  assert.match(result.next.join(' '), /reassess.*F0.*BASELINE/);
  assert.notDeepEqual(current.productProjectRef, original.productProjectRef);
  assert.deepEqual(current.transitionHistory.at(-1).previous.productProjectRef, original.productProjectRef);
  assert.deepEqual(current.transitionHistory.at(-1).current.productProjectRef, current.productProjectRef);
  assert.doesNotThrow(() => assertProductProjectReady(repo, current));
  assert.throws(() => assertProjectReady(repo, current), /阶段 4 基础工程/);
  const recovery = { repo, workItem, to: 'BASELINE', args: { 'return-resolution': '重核边界' } };
  await assert.rejects(transitionWork(recovery), /F0/);
  const specPath = await putJson(repo, 'renew.json', { gateAssessments: { F0: { status: 'PASS', reason: '重新核对接口边界' } } });
  await reassessWork({ repo, workItem, specPath });
  await transitionWork(recovery);
  assert.equal(loadWork(repo, workItem).globalState, 'BASELINE');
  await assert.rejects(rebindUpstream(input), /重置/);
  const project = loadWork(repo, workPath);
  project.transitionHistory.find((entry) => entry.projectReviewStage === 'commercial-initiation').grillingRef =
    { path: 'new-grilling.json', sha256: 'a'.repeat(64) };
  await put(repo, workPath, JSON.stringify(project));
  assert.throws(() => assertProductProjectReady(repo, draft), /阶段 1/);
  const other = { ...draft, projectId: 'independent', productProjectRef: undefined };
  assert.doesNotThrow(() => bindProductProject(repo, other));
  assert.equal(other.productProjectRef, undefined);
  assert.equal(getWorkChannels(other), undefined);
  await assert.rejects(initializeWork({ repo, args: { id: 'duplicate', stack: 'flutter', type: 'PROJECT', objective: '重复项目' } }), /已有 PROJECT/);
});
