/** 验证工坊按工作项展示冻结的关卡计划，与运行结果及人工决定分离。 */
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { loadManifest } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { acceptFirstLevel, prepareFirstLevel } from './accepted-first-level-fixture.mjs';

/** 同一场景的两批共用玩法和编辑工具，扩关数量不含首关。 */
async function levelFixture(t) {
  const { repo, workPath } = await createFixture({ type: 'SCENE', stack: 'phaser', id: 'forest', designRoute: 'world-2d' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const scene = await readWork(repo, workPath);
  const next = await initializeWork({ repo, args: {
    id: 'extra', stack: scene.stack, type: 'MODULE', objective: '追加森林关卡',
  } });
  const contentPath = next.metadata.workItemPath;
  const content = await readWork(repo, contentPath);
  const objectId = scene.visual.objectId;
  const entryPath = await put(repo, 'tools/forest-editor.mjs', '// 合成编辑入口');
  const editor = { kind: 'extension', reason: '扩展项目已有的关卡编辑工具', entryPath };
  const batch = { objectIds: [objectId], stepIds: ['enter'], transitionIds: [] };
  const common = { mode: 'configured', caseId: 'case-enter' };
  const scopePath = await putJson(repo, 'spec/production-scope.json', {
    schemaVersion: '1.0', scopeId: 'forest-scope', projectId: scene.projectId, stack: scene.stack,
    objects: [{ objectId, workItemType: 'SCENE', targetIds: ['playing'] }],
    states: [{ objectId, stateId: 'ready', description: '就绪' }],
    steps: [{ stepId: 'enter', objectIds: [objectId], stateIds: ['ready'], precondition: '选关完成',
      action: '进入关卡', expectedResult: '场景就绪', caseId: common.caseId }],
    transitions: [],
    batches: [
      { ...batch, batchId: 'base', levelContent: { ...common, kind: 'first', levelIds: ['private-start'], editor } },
      { ...batch, batchId: 'more', dependsOn: ['base'], levelContent: { ...common, kind: 'content',
        levelIds: Array.from({ length: 120 }, (_, index) => `private-${index}`) } },
    ],
  });
  scene.productionScopeRef = await frozenReview(repo, scopePath);
  scene.productionBatchId = 'base';
  await putJson(repo, workPath, scene);
  content.productionScopeRef = scene.productionScopeRef;
  content.productionBatchId = 'more';
  content.productionDependencies = [{ batchId: 'base', workItemRef: await frozenReview(repo, workPath) }];
  content.moduleStage = 'V4';
  await putJson(repo, contentPath, content);
  /** 复用工坊真实入口，检查总览和详情采用同一批次。 */
  function preview(workItemPath, options) {
    return callAppWorkshopTool('read_app_workshop_stage', {
      projectPath: repo, stageId: 'scene-production', workItemPath, ...options,
    });
  }
  return { repo, workPath, contentPath, scopePath, scene, preview };
}

test('关卡计划按工作项展示，扩关继承原场景和工具，不产生逐关审阅或通过结论', async (t) => {
  const { workPath, contentPath, scene, preview } = await levelFixture(t);
  const { moduleOverview } = preview(workPath, { moduleOverview: true });
  assert.equal(moduleOverview.length, 2);
  const first = moduleOverview.find((item) => item.workItemPath === workPath);
  const extra = moduleOverview.find((item) => item.workItemPath === contentPath);
  assert.equal(first.title, scene.objective);
  assert.match(first.levelPlan, /1 个关卡.*首关完成 V4 人工验收后才可扩关/u);
  assert.doesNotMatch(first.levelPlan, /more|120/u);
  const initial = await preview(workPath, { visualStage: 'V1' });
  assert.ok(initial.summaries.some(({ title, text }) => title === '关卡计划' && text === first.levelPlan));
  assert.match(extra.levelPlan, /more/u);
  assert.match(extra.levelPlan, /120 个关卡/u);
  assert.match(extra.levelPlan, /无需重做场景/u);
  for (const item of moduleOverview) {
    assert.match(item.levelPlan, /forest/u);
    assert.match(item.levelPlan, /base/u);
    assert.match(item.levelPlan, /配置/u);
    assert.match(item.levelPlan, /扩展现有工具/u);
    assert.doesNotMatch(item.levelPlan, /private-|tools\/|\.json|通过|验收完成/u);
    assert.deepEqual(item.reviews, []);
  }
  for (const visualStage of ['V1', 'V2', 'V3', 'V4']) {
    const detail = await preview(contentPath, { visualStage });
    assert.deepEqual(detail.summaries.filter(({ title }) => title === '关卡计划'), [
      { title: '关卡计划', text: extra.levelPlan },
    ]);
    assert.deepEqual(detail.reviews, []);
    assert.deepEqual(detail.records, []);
  }
  const future = await preview(workPath, { visualStage: 'V2' });
  assert.equal(future.summaries, undefined);
});

test('跨场景扩关列出各自的来源与编辑方式，同一批关卡只统计一次', async (t) => {
  const { repo, workPath, contentPath, scopePath, scene, preview } = await levelFixture(t);
  const scope = await readWork(repo, scopePath);
  scope.objects.push({ objectId: 'river', workItemType: 'SCENE', targetIds: ['crossing'] });
  scope.states.push({ objectId: 'river', stateId: 'crossing', description: '渡河' });
  scope.steps.push({ stepId: 'cross', objectIds: ['river'], stateIds: ['crossing'], precondition: '抵达河边',
    action: '渡河', expectedResult: '到达对岸', caseId: 'case-cross' });
  scope.transitions.push({ transitionId: 'connect', fromStateId: 'ready', toStateId: 'crossing',
    trigger: '离开森林', expectedResult: '抵达河边', caseId: 'case-enter' });
  scope.batches.push({ batchId: 'water', objectIds: ['river'], stepIds: ['cross'], transitionIds: [],
    levelContent: { mode: 'configured', kind: 'first', caseId: 'case-cross', levelIds: ['private-start'] } });
  const extra = scope.batches[1];
  extra.objectIds.push('river');
  extra.transitionIds.push('connect');
  extra.dependsOn.push('water');
  await putJson(repo, scopePath, scope);
  scene.productionScopeRef = await frozenReview(repo, scopePath);
  await putJson(repo, workPath, scene);
  const riverPath = await putJson(repo, 'spec/river-work.json', {
    ...scene, workItemId: 'river', productionBatchId: 'water', visual: { ...scene.visual, objectId: 'river' },
  });
  const content = await readWork(repo, contentPath);
  content.productionScopeRef = scene.productionScopeRef;
  content.productionDependencies = [
    { batchId: 'base', workItemRef: await frozenReview(repo, workPath) },
    { batchId: 'water', workItemRef: await frozenReview(repo, riverPath) },
  ];
  await putJson(repo, contentPath, content);
  const detail = await preview(contentPath, { visualStage: 'V3' });
  const plan = detail.summaries.find(({ title }) => title === '关卡计划');
  assert.match(plan.text, /120 个关卡.*forest.*扩展现有工具.*base.*river.*直接编辑数据.*water/u);
  assert.match(plan.text, /首关共 2 个场景，全部完成 V4 人工验收后才可扩关/u);
  assert.doesNotMatch(plan.text, /240|private-|\.json/u);
});

test('失效或被改写的冻结范围不再显示关卡计划，也不妨碍打开工作项', async (t) => {
  const { repo, workPath, scopePath, scene, preview } = await levelFixture(t);
  scene.invalidatedRefs = [{ path: scopePath, state: 'V1' }];
  await putJson(repo, workPath, scene);
  /** 概览和详情跳过失效范围，同时保留当前模块信息。 */
  async function checkHidden() {
    const { moduleOverview } = preview(workPath, { moduleOverview: true });
    const item = moduleOverview.find((row) => row.workItemPath === workPath);
    assert.equal(item.levelPlan, undefined);
    assert.equal(item.title, scene.objective);
    assert.equal(item.unavailable, undefined);
    const detail = await preview(workPath, { visualStage: 'V1' });
    assert.deepEqual(detail.summaries, [{ title: '模块范围', text: scene.objective }]);
  }
  await checkHidden();
  delete scene.invalidatedRefs;
  await putJson(repo, workPath, scene);
  await putJson(repo, scopePath, { changed: true });
  await checkHidden();
});

test('概览将关卡计划作为工作项内的纯文本显示', async () => {
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-stage-overview.html', import.meta.url), 'utf8');
  assert.match(source, /card\.append\(makeElement\('p', 'workshop-review-text', [^\n]+item\.levelPlan/u);
});

test('扩关 V4 原卡只补充本批关卡，用流式核验大分组且不接受改写的文件', async t => {
  // 预览可以查看尚在规划的批次，正式开卡必须来自已完成的首关，不能复用待验收的占位来源。
  const context = await prepareFirstLevel(t);
  const { repo, workPath } = context;
  const first = await acceptFirstLevel(context);
  const expansion = await putJson(repo, 'spec/forest.json', {
    schemaVersion: '1.0', extendsLevelScopeRef: first.productionScopeRef,
    batches: [{ batchId: 'forest', objectIds: ['board'], stepIds: ['enter'], transitionIds: [], dependsOn: ['first'],
      levelContent: { kind: 'content', mode: 'configured', caseId: 'play',
        levelIds: Array.from({ length: 120 }, (_, index) => 'private-' + index) } }],
  });
  const work = {
    projectId: first.projectId, stack: first.stack, workItemId: 'forest-data', workItemType: 'MODULE',
    stageId: 'scene-production', moduleStage: 'V4', globalState: 'VALIDATING',
    productionScopeRef: await frozenReview(repo, expansion), productionBatchId: 'forest',
    productionDependencies: [{ batchId: 'first', workItemRef: await frozenReview(repo, workPath) }],
  };
  // 大数据批次不应为了自动摘录反馈而要求缩小清单。
  const groups = { schemaVersion: '1.0', workItemId: work.workItemId, groups: [{ kind: 'data', name: '关'.repeat(100000) }] };
  work.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'spec/forest-groups.json', groups));
  for (const name of ['moduleRunRef', 'evidenceRef']) {
    work[name] = await frozenReview(repo, await putJson(repo, name + '.json', { name }));
  }
  const path = await putJson(repo, 'final.json', { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V4',
    kind: 'runtime-acceptance', reviewId: 'play', title: '森林扩关', mode: 'all',
    items: [{ id: 'trial', title: '试玩入口', description: '从森林的选关页进入。' }],
    evidenceRef: work.evidenceRef, productionGroupsRef: work.productionGroupsRef });
  /** 对照同一份送审清单检查摘要和冻结文件身份。 */
  const open = () => loadManifest(repo, work, path, 'runtime-acceptance');
  const { items, manifest } = open();
  assert.equal(manifest.items[0].description, '从森林的选关页进入。');
  assert.equal(items.length, 1);
  assert.match(items[0].description, /本批关卡计划.*120 个关卡.*仅扩充数据/u);
  assert.doesNotMatch(items[0].description, /试玩关注点|private-|通过/u);
  await putJson(repo, work.productionGroupsRef.path, { ...groups, groups: [] });
  assert.throws(open, /内容已变化/);
});
