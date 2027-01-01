import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { assertReportedChanges, engineeringChanges, engineeringInventory } from '../../skills/app-workflow-control/scripts/runtime/deletion-baseline.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 从实际审阅入口签发第一阶段决定，测试材料、令牌和清理任务全部隔离。 */
async function example(t, stack, diagram) {
  const repo = mkdtempSync(join(tmpdir(), 'review-only-'));
  const original = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    await waitForReviewCleanup();
    if (original === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = original;
    rmSync(repo, { recursive: true, force: true });
  });
  /** 原路径覆盖模拟用户维护文档，无需改写决定和工作项。 */
  function put(path, content) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  const { metadata: { workItemPath } } = await initializeWork({ repo, args: { id: 'rules', type: 'PROJECT', stack, objective: '修改复活次数' } });
  const project = loadWork(repo, workItemPath);
  const conceptPath = 'docs/rules.md';
  const text = '## 玩法\n每局可复活 3 次。\n\n[审阅图源文件](./flow.drawio)\n[审阅图预览](../' + diagram + ')';
  put(conceptPath, text);
  put('docs/flow.drawio', '<mxfile/>');
  put(diagram, syntheticDesignPng('复活', 6, 6));
  const card = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { workItemPath, conceptPath });
  const work = { workItemType: 'MODULE', stack, projectId: project.projectId, gameProjectRef: { path: workItemPath } };
  const pack = { executionUnits: [] };
  const state = { engineeringInventory: engineeringInventory(repo, work, pack) };
  /** 保持初审时使用的图和正式文档之间的角色区分。 */
  const approve = () => callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: card.token, decision: 'APPROVED' });
  /** 反复查询真实批准，不能依赖上次读取时的内存缓存。 */
  const decision = () => listProjectWorkshopReviewResults(repo, workItemPath, loadWork(repo, workItemPath))[0];
  return { repo, work, pack, state, put, text, conceptPath, approve, decision };
}

test('最新正式文档改变验证输入，历史流程图不触发回退、交付或证据失效', async t => {
  const image = 'docs/flow.png';
  const { repo, work, pack, state, put, text, conceptPath, approve, decision } = await example(t, 'phaser', image);
  await approve();
  const original = decision();
  const approved = readFileSync(join(repo, original.reviewRef.path));
  put(conceptPath, text.replace('3 次', '5 次'));
  state.verifiedChanges = engineeringChanges(repo, work, pack, state);
  assert.deepEqual(Object.keys(state.verifiedChanges), [conceptPath]);
  rmSync(join(repo, 'docs/flow.drawio'));
  put(image, '过时的展示文件');
  assert.doesNotThrow(() => assertReportedChanges(repo, work, pack, state));
  assert.equal(decision().sourceChanged, undefined);
  assert.equal(decision().decision, 'APPROVED');
  assert.deepEqual(readFileSync(join(repo, original.reviewRef.path)), approved);
  put(conceptPath, text.replace('3 次', '6 次'));
  assert.throws(() => assertReportedChanges(repo, work, pack, state), /rules\.md/);
  pack.systemCoverage = { modules: [{ designRefs: [{ path: image }] }] };
  assert.ok(Object.hasOwn(engineeringChanges(repo, work, pack, state), image));
  delete pack.systemCoverage;
  work.productionGroupsRef = { path: 'groups.json' };
  put('groups.json', JSON.stringify({ groups: [{ sourceRef: { path: 'src/menu.ts' }, art: [{ kind: 'asset', assetRef: { path: image } }] }] }));
  assert.ok(Object.hasOwn(engineeringChanges(repo, work, pack, state), image));
});

test('同一图件兼作生产资源时仍检查', async t => {
  const image = 'public/assets/flow.png';
  const { repo, work, pack, state, put, approve } = await example(t, 'phaser', image);
  await approve();
  put(image, '生产资源已变化');
  assert.deepEqual(Object.keys(engineeringChanges(repo, work, pack, state)), [image]);
});

test('待审批的图件不自动排除，提交前依然核对图件有效性', async t => {
  const pending = await example(t, 'phaser', 'docs/flow.png');
  pending.put('docs/flow.png', '无效预览');
  assert.deepEqual(Object.keys(engineeringChanges(pending.repo, pending.work, pending.pack, pending.state)), ['docs/flow.png']);
  await assert.rejects(pending.approve(), /PNG|变化|无效/);
});
