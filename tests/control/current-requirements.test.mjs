import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { currentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements.mjs';
import { gameArchitectureTemplate } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { advanceVisual, assessChange, completeUnit, initializeWork, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { commitWorkshopReset, planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { bindEvidence, bindImplementation, createFixture, frozenReview, prepareGlobalVisualFixture, put, putFoundationDataFixture,
  putJson, readWork, runEngineeringStage, submitPassingUnits } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { miningPlan } from './stage2-gdd-fixture.mjs';
import { routeFixture } from './stage3-route-fixture.mjs';

/** 用签署的原稿和实际基础工程进入正式阶段 5，游戏另需固定入口及显示挂载的回读。 */
async function registeredModule(t, stack) {
  const { repo, scope, advance } = await routeFixture(t, stack);
  const game = stack === 'phaser';
  const body = '订单状态由业务模块独立维护。\n\n' + (game ? miningPlan : '## 接口\n本地读取订单');
  const architecturePath = await put(repo, 'docs/architecture.md', body);
  const review = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  await advance(await callStage3ReviewTool(repo, 'submit_stage3_review', { token: review.token, decision: 'APPROVED' }));
  const initialized = await initializeWork({ repo, args: { id: 'foundation', stack, type: 'FOUNDATION', objective: '建立公共宿主' } });
  const workPath = initialized.metadata.workItemPath;
  const foundation = loadWork(repo, workPath);
  await putFoundationDataFixture(repo, foundation);
  const ref = await prepareGlobalVisualFixture(repo, { ...foundation, visual: {} });
  foundation.foundationVisualRef = await frozenReview(repo, await putJson(repo, 'docs/visual.json', {
    schemaVersion: '1.0', projectId: foundation.projectId, stack, foundationWorkItemPath: workPath,
    baselines: [{ route: game ? 'image' : 'figma-app', ref }],
  }));
  Object.assign(foundation.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, foundation);
  const binding = { repo, workItem: workPath, args: {} };
  for (const to of ['BASELINE', 'PROPOSAL', 'REVIEW']) await transitionWork({ ...binding, to });
  const template = game && gameArchitectureTemplate(repo, stack).template;
  const unitPaths = game ? template.project.entryPoints : ['lib/foundation.dart'];
  const { packPath, units } = await bindImplementation({ repo, workPath, work: loadWork(repo, workPath), stage: 'foundation', unitPaths });
  const pack = await readWork(repo, packPath);
  pack.systemCoverage.modules[0].designRefs.push(foundation.foundationVisualRef);
  await putJson(repo, packPath, pack);
  await transitionWork({ ...binding, to: 'IMPLEMENTING' });
  await submitPassingUnits({ repo, workPath, work: loadWork(repo, workPath), packPath, units });
  await completeUnit({ repo, workItem: workPath, resultPath: units[0].resultPath });
  await bindEvidence({ repo, workPath, work: loadWork(repo, workPath), packPath, stage: 'foundation' });
  if (game) {
    const manifest = await readWork(repo, loadWork(repo, workPath).evidenceRef.path);
    await putJson(repo, manifest.items.find(row => row.category === 'architecture-structure').path, {
      schemaVersion: '1.0', workItemId: foundation.workItemId, stack, templateVersion: template.templateVersion,
      entryPoints: unitPaths, nativeSourceRef: await frozenReview(repo, await put(repo, 'src/game/ui.ts', '测试宿主')),
      layers: template.display.layers.filter(row => !row.optional).map(({ id, mount }) => ({
        id, mount, nativePath: id === 'content' ? 'Play/ContentRoot' : mount, ...(id === 'popups' && { childCount: 0 }),
      })),
    });
  }
  for (const to of ['VALIDATING', 'PASSED', 'COMPLETE']) await transitionWork({ ...binding, to });
  const module = await initializeWork({ repo, args: { id: 'orders', stack, type: 'MODULE', objective: '读取订单' } });
  return { repo, workItem: module.metadata.workItemPath, body, architecturePath };
}

for (const stack of ['flutter', 'phaser']) {
  test(stack + ' 从签署的产品和架构正文、正式基础工程生成四份当前文档，已变更原件不能降级成缺省内容', async t => {
    const { repo, workItem, body, architecturePath } = await registeredModule(t, stack);
    const product = stack === 'phaser' ? 'GDD' : 'PRD';
    const original = await readFile(join(repo, 'docs/product.md'), 'utf8');
    const snapshot = currentRequirements(repo, workItem, loadWork, verifyFoundation);
    assert.equal(snapshot.changed, false);
    const { markdown } = snapshot.metadata;
    assert.deepEqual(Object.keys(markdown), [product, 'architecture', 'dataDictionary', 'design']);
    assert.ok(markdown[product].includes(original));
    assert.ok(markdown[product].includes(stack === 'phaser' ? '采矿' : '待办'));
    assert.ok(markdown.architecture.includes(body));
    assert.match(markdown.dataDictionary, /测试场景无需单独共享实体/);
    assert.match(markdown.design, /合成美术参考观察/);
    assert.match(markdown.design, /direction-a/);
    assert.doesNotMatch(markdown.design, /direction-b|direction-c/);
    // 真实项目从原模块发起新机制，项目批准链和基础工程不得因新需求而被重新写入。
    const { projectRef, foundation } = snapshot.metadata.baseline;
    const frozen = [projectRef.path, foundation.path, workItem];
    /** 按字节比较原件，连轮次和审批时间也应保持不变。 */
    const originals = () => Promise.all(frozen.map(path => readFile(join(repo, path))));
    const before = await originals();
    const plan = { reason: '独立任务不改变原承诺', newModule: { id: 'quests', objective: '维护任务进度' },
      paths: [stack === 'phaser' ? 'src/quests.ts' : 'lib/quests.dart'],
      changes: [{ id: 'tracking', kind: 'new-module', object: '任务', before: '未登记', after: '追踪任务进度',
        source: '本批需求', verification: ['验证完成条件'] }] };
    const spec = await putJson(repo, 'new-module.json', plan);
    const { impact } = assessChange({ repo, workItem, spec }).metadata;
    plan.assessment = { basisSha256: impact.basisSha256, noDisplayReason: '仅登记独立逻辑' };
    await putJson(repo, spec, plan);
    const created = await reviseModule({ repo, workItem, spec });
    const next = currentRequirements(repo, created.metadata.workItemPath, loadWork, verifyFoundation);
    assert.deepEqual(next.metadata.baseline, snapshot.metadata.baseline);
    assert.deepEqual(next.metadata.markdown, markdown);
    assert.deepEqual(await originals(), before);
    assert.equal(await readFile(join(repo, 'docs/product.md'), 'utf8'), original);
    await put(repo, architecturePath, body + '\n未经批准的修订');
    assert.throws(() => currentRequirements(repo, workItem, loadWork, verifyFoundation), /阶段 3 的确认依据已变化|项目架构方案.*SHA-256 不符/);
  });
}

/** 通过实际影响评估和修订入口登记，待审及撤销均须由控制器生成。 */
async function propose(repo, workItem) {
  const changes = [['feature', '按订单分组'], ['private-data', '记录分页游标'], ['fix', '重试时只写入一次']].map(([kind, after]) => ({
    id: kind, kind, object: '订单/' + kind, source: '需求 R1', before: '尚未支持', after, verification: ['验证回读'],
  }));
  const plan = { reason: '细化订单规则', paths: ['lib/new.dart'], changes };
  const spec = await putJson(repo, 'changes.json', plan);
  const { impact } = assessChange({ repo, workItem, spec }).metadata;
  plan.assessment = { basisSha256: impact.basisSha256, decisions: [], noDisplayReason: '仅涉及逻辑模块',
    relatedWorkItems: impact.relatedWorkItems.map(row => ({ workItemPath: row.workItemPath, action: 'verify', reason: '复核关联入口' })) };
  await putJson(repo, spec, plan);
  await reviseModule({ repo, workItem, spec });
}

test('独立项目按真实 V4 验收合并增量，隔离跨项目模块，撤回后立即移除，导出不改原件', async t => {
  const { repo, workPath: workItem } = await createFixture({ type: 'MODULE', id: 'orders', objective: '订单查询' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  const other = await initializeWork({ repo, args: { type: 'MODULE', stack: 'flutter', id: 'other', objective: '独立项目的收款逻辑', 'project-id': 'other' } });
  await prepareImplementation(repo, other.metadata.workItemPath);
  await propose(repo, workItem);
  const work = await prepareImplementation(repo, workItem);
  /** 复用正式 CLI 的依赖，禁止用空函数跳过数据或验收门。 */
  const current = () => currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
  assert.doesNotMatch(Object.values(current().markdown).join('\n'), /按订单分组|记录分页游标|重试时只写入一次|独立项目的收款逻辑/);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  const approved = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: approved.path } });
  const { markdown } = current();
  assert.match(markdown.PRD, /未登记项目基线/);
  assert.match(markdown.PRD, /按订单分组/);
  assert.match(markdown.architecture, /重试时只写入一次/);
  assert.match(markdown.dataDictionary, /记录分页游标/);
  assert.doesNotMatch(Object.values(markdown).join('\n'), /独立项目的收款逻辑/);
  const original = await frozenReview(repo, work.modulePlanRef.path);
  const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [cli, 'current-requirements', '--repo', repo, '--work-item', workItem, '--write']));
  for (const [key, text] of Object.entries(markdown)) {
    assert.equal(await readFile(join(repo, result.metadata.files[key]), 'utf8'), text);
  }
  assert.deepEqual(await frozenReview(repo, original.path), original);
  const before = loadWork(repo, workItem);
  await commitWorkshopReset(repo, workItem, planWorkshopReset(repo, workItem, before, 'V4', '撤回本批验收'));
  assert.doesNotMatch(Object.values(current().markdown).join('\n'), /按订单分组|记录分页游标|重试时只写入一次/);
});
