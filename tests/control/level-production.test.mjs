/** 关卡生产从冻结范围到正式运行的测试，所有数据与工具均位于独立临时工程。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { GAME_STACKS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { advanceVisual, checkVisualDraft, initializeWork, inspect } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { freezeProductionDependencies, matchesProductionSource, validateProductionDefinition, validateProductionScope } from '../../skills/app-workflow-control/scripts/runtime/production-scope.mjs';
import { validateProductionBatchEvidence, validateProductionIntegration } from '../../skills/app-workflow-control/scripts/runtime/production-coverage.mjs';
import { validateLevelAssemblyPlan } from '../../skills/app-workflow-control/scripts/runtime/level-assembly.mjs';
import { assertLevelRelease, getLevelPlan, levelGuidance } from '../../skills/app-workflow-control/scripts/runtime/level-production.mjs';
import { validateScopedGroups } from '../../skills/app-workflow-control/scripts/runtime/module-production.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { acceptFirstLevel, prepareFirstLevel } from './accepted-first-level-fixture.mjs';
import { frozenReview, prepareExploration, putJson, readWork } from './controller-fixture.mjs';

/** 用正式随包样例构造多场景用例，使示例、Schema 与控制器一起演进。 */
function example(path) {
  return JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/' + path + '.json', import.meta.url), 'utf8'));
}

/** 使用实际字节摘要，改变来源后能够区分旧批历史与当前验证。 */
function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** 构造两个场景共用关卡编号的项目，保留出航和返航两次相反的转移。 */
function fixture(t, { first = false, mode = 'configured', editor } = {}) {
  const root = realpathSync(tmpdir());
  const repo = mkdtempSync(join(root, 'level-run-'));
  t.after(() => {
    const actual = realpathSync(repo);
    assert.equal(dirname(actual), root);
    assert.ok(basename(actual).startsWith('level-run-'));
    rmSync(actual, { recursive: true, force: true });
  });
  /** 生产数据和运行输出分别写入互相独立的项目路径。 */
  function write(path, value) {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), raw);
    return { path, sha256: digest(raw) };
  }
  const scope = example('templates/level-production-scope');
  const run = example('templates/level-run');
  if (editor) scope.batches[0].levelContent.editor = editor;
  for (const item of scope.batches) item.levelContent.mode = mode;
  if (first) {
    scope.objects.length = scope.states.length = scope.steps.length = scope.batches.length = run.scenes.length = 1;
    scope.transitions = scope.paths = [];
    run.workItemId = 'shore-first-work';
    run.scenes[0].levels = [{ levelId: 'L01', status: 'PASS', result: '首关可进入任务牌' }];
  }
  const batch = scope.batches.at(-1);
  const work = {
    projectId: scope.projectId, stack: scope.stack, workItemId: run.workItemId, stageId: 'scene-production',
    productionScopeRef: write('spec/scope.json', scope), productionBatchId: batch.batchId, globalState: 'VALIDATING',
    implementationPackageRef: { path: 'spec/package.json' }, evidenceRoot: 'evidence/batch',
    ...(first ? { workItemType: 'SCENE', visual: { stage: 'V3', objectId: 'shore', levelAssemblyRequired: true } }
      : { workItemType: 'MODULE', moduleStage: 'V3', productionDependencies: batch.dependsOn.map(batchId => ({
        batchId, workItemRef: { path: 'work/' + batchId + '.json' },
      })) }),
  };
  const groups = run.scenes.map(scene => {
    const sourceRef = write(scene.sourceRef.path, { id: scene.sceneId, levels: scene.levels.map(row => row.levelId) });
    scene.sourceRef = sourceRef;
    return { kind: 'data', id: scene.sceneId, sceneIds: [scene.sceneId], sourceRef };
  });
  work.productionGroupsRef = write('spec/groups.json', { workItemId: work.workItemId, groups });
  const item = {
    caseId: run.caseId, objectIds: batch.objectIds, stepIds: batch.stepIds, stateIds: scope.states.map(row => row.stateId),
    transitions: scope.transitions.map(({ transitionId, fromStateId, toStateId }) => ({ transitionId, fromStateId, toStateId })),
    paths: scope.paths.map(({ pathId, stepIds }) => ({ pathId, stepIds })),
  };
  const coverage = {
    schemaVersion: '1.0', status: 'PASS', projectId: work.projectId, workItemId: work.workItemId, stack: work.stack,
    scopeId: scope.scopeId, productionBatchId: batch.batchId, implementationPackageRef: work.implementationPackageRef.path,
    ...(first && { visualStage: 'V3' }), cases: [item],
  };
  const path = 'evidence/batch/coverage.json';
  const raw = 'evidence/batch/levels.json';
  const manifest = { items: [
    { category: 'production-coverage', path, status: 'PASS' }, { category: 'tests', path: raw, status: 'PASS' },
  ] };
  /** 重绑用例与输出，确保每种无效样本按实际原因被拒绝。 */
  function verify(report = run, options) {
    item.evidenceRef = write(raw, report);
    write(path, coverage);
    validateProductionBatchEvidence(repo, work, manifest, options);
  }
  return { repo, write, scope, run, work, groups, item, verify, manifest };
}

test('示例可被五个游戏技术栈消费，同一编号在不同场景各自验收', () => {
  const scope = example('templates/level-production-scope');
  const run = example('templates/level-run');
  const ajv = new Ajv2020({ strict: false });
  const validScope = ajv.compile(example('schemas/production-scope.schema'));
  const validRun = ajv.compile(example('schemas/level-run.schema'));
  assert.equal(validRun(run), true, JSON.stringify(validRun.errors));
  for (const stack of GAME_STACKS) {
    scope.stack = stack;
    assert.equal(validScope(scope), true, JSON.stringify(validScope.errors));
    const definition = validateProductionDefinition(scope, scope);
    const plan = definition.levelPlans.get('islands-more');
    assert.equal(plan.levelCount, 2);
    assert.deepEqual(plan.scenes.map(scene => scene.editor.kind), ['none', 'existing']);
    assert.deepEqual(plan.scenes.map(scene => scene.sourceBatchId), ['shore-first', 'reef-first']);
    assert.ok(plan.scenes.every(scene => !scene.deliverTool));
  }
  scope.batches[2].levelContent.editor = { kind: 'engine', reason: '重复选择工具' };
  assert.equal(validScope(scope), false);
  run.scenes[0].levels[0].samples = [{ seed: 0, outputSha256: digest('a'), replaySha256: digest('a') }];
  assert.equal(validRun(run), false);
  run.scenes[0].levels[0].generatorVersion = 'r1';
  assert.equal(validRun(run), true);
});

test('初始化及恢复时都沿用各宿主和已冻结方式，禁止无关或不同模式的来源', async t => {
  const { repo, write, scope, work } = fixture(t);
  const initialized = await initializeWork({ repo, args: {
    id: 'add-islands', type: 'MODULE', stack: work.stack, 'project-id': work.projectId, objective: '跨场景新增关卡',
    'production-scope': work.productionScopeRef.path, 'production-batch': work.productionBatchId,
    'production-dependencies': write('spec/deps.json', work.productionDependencies).path,
  } });
  const resumed = inspect({ repo, workItem: initialized.metadata.workItemPath });
  assert.deepEqual(resumed.metadata.levelPlan, initialized.metadata.levelPlan);
  assert.deepEqual(resumed.metadata.levelPlan.scenes.map(scene => scene.sceneId), ['shore', 'reef']);
  assert.equal(resumed.metadata.levelProductionBlocked, true);
  assert.match(resumed.next.join(' '), /首关共 2 个场景.*V4 人工验收.*只保留规划/);
  assert.doesNotMatch(resumed.next.join(' '), /仅交接 data 组|批量生成或编辑数据/);
  assert.doesNotMatch(resumed.next.join(' '), /逐关确认|场景／关卡设计|从粗略需求递归推导/);
  // 单单元轻量扩关不经过模块 V2，登记时也不能在首关之前派发实际制作。
  const light = await initializeWork({ repo, args: {
    id: 'light-more', type: 'MODULE', mode: 'light', stack: work.stack, 'project-id': work.projectId, objective: '单次更新关卡表',
    'production-scope': work.productionScopeRef.path, 'production-batch': work.productionBatchId,
    'production-dependencies': 'spec/deps.json',
  } });
  assert.equal(light.metadata.levelProductionBlocked, true);
  assert.equal(light.metadata.requirementExploration.module.state, 'suggest');
  assert.match(light.next.join(' '), /只保留规划/);
  for (const [change, expected] of [
    [s => s.batches[2].dependsOn.pop(), /正式制作批次/],
    [s => { s.batches[1].levelContent.mode = 'generated'; }, /生产模式/],
    [s => { s.batches[2].levelContent.levelIds = ['L01']; }, /重复分配关卡/],
    [s => { s.batches[0].objectIds.push('reef'); }, /一个宿主/],
    [s => { s.transitions = s.paths = s.batches[2].pathIds = s.batches[2].transitionIds = []; }, /跨场景衔接/],
  ]) {
    const invalid = structuredClone(scope);
    change(invalid);
    assert.throws(() => validateProductionDefinition(invalid, invalid), expected);
  }
});

test('后续多场景数据仅可登记，工坊和直接推进都不能跳过首关验收', async t => {
  const { repo, work, write } = fixture(t);
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  const created = await initializeWork({ repo, args: {
    id: work.workItemId, type: 'MODULE', stack: work.stack, 'project-id': work.projectId, objective: '补齐两座岛屿',
    'production-scope': work.productionScopeRef.path, 'production-batch': work.productionBatchId,
    'production-dependencies': write('spec/deps.json', work.productionDependencies).path,
  } });
  const workItemPath = created.metadata.workItemPath;
  await prepareExploration(repo, workItemPath);
  const actual = JSON.parse(readFileSync(join(repo, workItemPath), 'utf8'));
  actual.globalState = 'PROPOSAL';
  actual.gateStatus.F0 = actual.gateStatus.F1 = 'PASS';
  actual.modulePlanRef = write('spec/plan.json', {
    schemaVersion: '1.0', workItemId: actual.workItemId,
    productionAnalysis: productionAnalysisFixture('tour'),
    entries: [{ kind: 'function', id: 'tour', command: 'node tests/ports.mjs', requirementId: 'ports' }],
  });
  write(workItemPath, actual);
  const item = { id: 'level-content', title: '新增两关', description: '新增采集点，回归返航进度和解锁。', artifacts: [actual.modulePlanRef] };
  const manifest = { schemaVersion: '1.0', stage: 'V1', kind: 'module-plan', reviewId: 'module', mode: 'all',
    title: '关卡增量', workItemId: actual.workItemId, productionBatchId: work.productionBatchId, items: [item] };
  /** 先核对差异说明与范围的绑定，再验证完整的规划也不能提前进入生产。 */
  function show() {
    return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath, manifestPath: write('review/plan.json', manifest).path });
  }
  await assert.rejects(show(), /productionScopeRef/);
  item.artifacts.push(work.productionScopeRef);
  manifest.productionBatchId = 'other';
  await assert.rejects(show(), /productionBatchId/);
  manifest.productionBatchId = actual.productionBatchId;
  const original = readFileSync(join(repo, workItemPath), 'utf8');
  await assert.rejects(show(), /首关.*V4/);
  await assert.rejects(advanceVisual({ repo, workItem: workItemPath, to: 'V2' }), /首关.*V4/);
  assert.equal(readFileSync(join(repo, workItemPath), 'utf8'), original);
});

test('连续扩关只追加数据批次，防止原地改范围、借用未来批次和来源失效', t => {
  const { repo, write, work, scope } = fixture(t);
  const extension = example('templates/level-extension');
  const valid = new Ajv2020({ strict: false }).compile(example('schemas/production-scope.schema'));
  extension.extendsLevelScopeRef = work.productionScopeRef;
  const first = write('spec/more.json', extension);
  assert.equal(valid(extension), true, JSON.stringify(valid.errors));
  assert.equal(valid({ ...extension, objects: scope.objects }), false);
  assert.equal(valid({ ...extension, batches: [scope.batches[0]] }), false);
  const next = structuredClone(extension);
  next.extendsLevelScopeRef = first;
  next.batches[0].batchId = 'islands-six';
  next.batches[0].levelContent.levelIds = ['L06'];
  /** 重建最新一层的真实身份，不改变任何前批。 */
  function plan(input) {
    return getLevelPlan(repo, { ...work, productionBatchId: 'islands-six', productionScopeRef: write('spec/six.json', input) });
  }
  assert.deepEqual(plan(next).scenes.map(scene => scene.editor.kind), ['none', 'existing']);
  assert.throws(() => plan({ ...next, steps: scope.steps }), /不支持字段/);
  assert.throws(() => plan({ ...next, batches: [scope.batches[0]] }), /只允许追加/);
  assert.throws(() => plan({ ...next, extendsLevelScopeRef: { ...first, path: 'spec/six.json' } }), /形成循环/);
  const duplicate = structuredClone(next);
  duplicate.batches[0].levelContent.levelIds = ['L04'];
  assert.throws(() => plan(duplicate), /重复分配/);
  const future = structuredClone(extension);
  future.batches[0].dependsOn.push('islands-six');
  assert.throws(() => plan({ ...next, extendsLevelScopeRef: write('spec/future.json', future) }), /当时已登记/);
  write(work.productionScopeRef.path, { ...scope, scopeId: 'rewritten' });
  assert.throws(() => plan(next), /内容已变化/);
});

test('V1 选择装配来源，首关须建立正式入口且代表关属于当前批次', t => {
  const { repo, work, scope, write } = fixture(t, { first: true });
  const assembly = {
    scope: 'assembly', assemblySource: 'level-data', entryPath: 'src/load.ts', representativeLevelId: 'L01',
    parts: [{ partId: 'dock', kind: 'reusable', constraints: '可通行', purpose: '停靠' }],
  };
  /** 仅替换本轮要检查的装配字段。 */
  function check(change) {
    validateLevelAssemblyPlan(repo, work, { levelAssembly: { ...assembly, ...change } });
  }
  assert.doesNotThrow(() => check({}));
  assert.throws(() => check({ scope: 'unchanged' }), /首关/);
  assert.throws(() => check({ representativeLevelId: 'L02' }), /代表关卡/);
  assert.throws(() => check({ assemblySource: 'editor' }), /生产模式/);
  for (const mode of ['mixed', 'bespoke']) {
    scope.batches[0].levelContent.mode = mode;
    work.productionScopeRef = write('spec/scope.json', scope);
    assert.equal(getLevelPlan(repo, work).scenes[0].editor.kind, 'engine');
    assert.doesNotThrow(() => check({ assemblySource: mode === 'bespoke' ? 'editor' : 'mixed' }));
    assert.throws(() => check({ assemblySource: 'level-data' }), /生产模式/);
  }
});

test('V2 按装配方式分组，配置覆盖正式数据，纯扩关不能改玩法代码或世界目标', t => {
  const { repo, work, groups } = fixture(t);
  const logic = { kind: 'logic' };
  assert.doesNotThrow(() => validateScopedGroups(repo, work, { groups }));
  assert.throws(() => validateScopedGroups(repo, work, { groups: [logic] }), /data 组/);
  assert.throws(() => validateScopedGroups(repo, work, { groups: [groups[0]] }), /遗漏场景 reef/);
  assert.throws(() => validateScopedGroups(repo, work, { groups: [{ ...groups[0], sceneIds: undefined }, groups[1]] }), /sceneIds/);
  assert.doesNotThrow(() => validateScopedGroups(repo, work, { groups: [{ ...groups[0], sceneIds: undefined }] }));
  assert.throws(() => validateScopedGroups(repo, work, { groups: [...groups, logic] }), /纯扩关/);
  assert.throws(() => validateScopedGroups(repo, work, { groups: [{ ...groups[0], targetIds: ['dock'] }] }), /显示组/);
  assert.throws(() => validateScopedGroups(repo, work, { groups: [{ kind: 'data', sourceRef: { path: 'evidence/test.json' } }] }), /正式项目/);
  const first = fixture(t, { first: true });
  const world = { id: 'port', kind: 'world', targetIds: ['dock', 'boat'] };
  const data = { groups: [...first.groups, world] };
  assert.doesNotThrow(() => validateScopedGroups(first.repo, first.work, data));
  world.targetIds = ['reef-board'];
  assert.throws(() => validateScopedGroups(first.repo, first.work, data), /超出场景范围/);
});

test('首关数据与同场景的 UI 或 HUD 集合分开核对，显式共用时按实际宿主验收', t => {
  const { repo, work, groups, verify, run, write } = fixture(t, { first: true });
  const catalog = { id: 'tasks', kind: 'data', sourceRef: write('data/tasks.json', [{ id: 'a' }]) };
  const list = { id: 'task-list', kind: 'hud', assembly: 'dynamic-container', dynamic: { dataSource: catalog.id } };
  const data = { workItemId: work.workItemId, groups: [catalog, list] };
  for (const kind of ['ui', 'hud']) {
    list.kind = kind;
    assert.throws(() => validateScopedGroups(repo, work, data), /正式关卡 data 组/);
  }
  data.groups.push(...groups);
  assert.doesNotThrow(() => validateScopedGroups(repo, work, data));
  work.productionGroupsRef = write('spec/groups.json', data);
  verify();
  // 即使文件存在且摘要正确，纯界面集合也不能替代场景实际装配的来源。
  run.scenes[0].sourceRef = catalog.sourceRef;
  assert.throws(() => verify(), /未消费 V2 data/);
  catalog.sceneIds = ['shore'];
  work.productionGroupsRef = write('spec/groups.json', data);
  assert.doesNotThrow(() => validateScopedGroups(repo, work, data));
  verify();
});

test('V3 核对全部场景与实际来源，遗漏、重复、错误状态和旧数据均不能通过', t => {
  const { verify, run, item, write } = fixture(t);
  verify();
  for (const [change, expected] of [
    [r => { r.caseId = 'other'; }, /工作项、用例/],
    [r => { r.workItemId = 'previous'; }, /工作项、用例/],
    [r => r.scenes.pop(), /遗漏 reef/],
    [r => r.scenes[0].levels.pop(), /遗漏 shore/],
    [r => r.scenes.push(r.scenes[0]), /重复报告/],
    [r => { r.scenes[0].levels[0].result = ' '; }, /缺少实际/],
    [r => { r.scenes[0].levels[0].status = 'FAIL'; }, /缺少实际/],
    [r => { r.scenes[1].sceneId = 'unknown'; }, /有效场景/],
    [r => { r.scenes[1].sourceRef = r.scenes[0].sourceRef; }, /V2 data/],
    [r => { r.scenes[1].sourceRef = write('spec/substitute.json', { data: true }); }, /V2 data/],
    [r => { r.scenes[1].sourceRef = write('evidence/synthetic.json', { data: true }); }, /正式项目/],
  ]) {
    const report = structuredClone(run);
    change(report);
    assert.throws(() => verify(report), expected);
  }
  item.paths[0].stepIds.pop();
  assert.throws(() => verify(), /顺序或重复/);
  item.paths[0].stepIds.push('dock');
  write(run.scenes[0].sourceRef.path, '已由下批修改');
  assert.throws(() => verify(), /内容已变化/);
  assert.doesNotThrow(() => verify(run, { historical: true }));
});

test('生成规则按版本和种子复现，支持种子 0，拒绝重复、缺失和不同输出', t => {
  const { verify, run } = fixture(t, { first: true, mode: 'generated' });
  const row = run.scenes[0].levels[0];
  assert.throws(() => verify(), /生成器版本或种子/);
  row.generatorVersion = 'r2';
  /** 在同一个规则版本下重新执行种子映射，避免把随机局面当固定关卡。 */
  const generate = seed => digest(JSON.stringify({ count: (seed * 13 + 2) % 5 }));
  row.samples = [0, 1].map(seed => ({ seed, outputSha256: generate(seed), replaySha256: generate(seed) }));
  verify();
  row.samples[0].replaySha256 = generate(1);
  assert.throws(() => verify(), /无法按种子复现/);
  row.samples[0].replaySha256 = generate(0);
  row.samples[1].seed = '0';
  assert.throws(() => verify(), /种子缺失或重复/);
  row.samples[1].seed = null;
  assert.throws(() => verify(), /种子缺失或重复/);
});

test('自建和扩展工具须提供实际保存、重开和运行记录，沿用工具时无需再次证明', t => {
  for (const kind of ['extension', 'custom']) {
    const editor = { kind, reason: '现有工具无法检查进出港连接', entryPath: 'tools/ports.mjs' };
    const { verify, run, scope, write, work, repo } = fixture(t, { first: true, editor });
    const scene = run.scenes[0];
    assert.equal(getLevelPlan(repo, work).scenes[0].deliverTool, true);
    assert.throws(() => verify(), /编辑工具缺少/);
    const entryRef = write(editor.entryPath, 'export const version = 1;');
    const savedSha256 = scene.sourceRef.sha256;
    const reopenedSha256 = digest(readFileSync(join(repo, scene.sourceRef.path)));
    scene.editorRoundTrip = { entryRef, savedSha256, reopenedSha256 };
    verify();
    scene.editorRoundTrip.reopenedSha256 = digest('错误的来源');
    assert.throws(() => verify(), /保存和重开/);
    scene.editorRoundTrip.reopenedSha256 = reopenedSha256;
    scene.editorRoundTrip.entryRef = write('tools/other.mjs', 'export const version = 2;');
    assert.throws(() => verify(), /本批入口/);
    // 正式场景增加机制时可以继续使用原工具，后续数据任务也无需二次选型。
    const addition = structuredClone(scope.batches[0]);
    delete addition.levelContent.editor;
    addition.batchId = 'shore-upgrade';
    addition.dependsOn = ['shore-first'];
    addition.levelContent.kind = 'scene';
    addition.levelContent.levelIds = ['L02'];
    scope.batches.push(addition);
    const inherited = validateProductionDefinition(scope, work).levelPlans.get(addition.batchId).scenes[0];
    assert.deepEqual(inherited.editor, editor);
    assert.equal(inherited.deliverTool, false);
    for (const invalid of [undefined, '../bad', '/absolute', 'C:/bad', 'evidence/editor', '.workflow-control/output']) {
      scope.batches[0].levelContent.editor = { ...editor, entryPath: invalid };
      assert.throws(() => validateProductionDefinition(scope, work), /正式入口/);
    }
  }
});

test('阶段 7 按同一用例合并全部批次，各场景使用正式显示组覆盖目标并验证返回路径', t => {
  const { scope, write, run, item, repo, work, manifest } = fixture(t);
  const final = {
    projectId: work.projectId, stack: work.stack, workItemId: 'final', workItemType: 'INTEGRATION',
    stageId: 'global-integration-validation', integrationPurpose: 'final', productionScopeRef: work.productionScopeRef,
    evidenceRoot: work.evidenceRoot,
  };
  assert.match(levelGuidance(repo, final).instruction, /跨场景连续游玩/);
  const objects = scope.objects.map(({ objectId, targetIds }, index) => {
    const workItemId = objectId + '-work';
    const productionGroupsRef = write('spec/' + objectId + '.json', {
      workItemId, groups: [{ kind: 'world', stateIds: [scope.states[index].stateId], targetIds }],
    });
    const workItemRef = write('work/' + workItemId + '.json', {
      projectId: work.projectId, stack: work.stack, workItemId, workItemType: 'SCENE', globalState: 'COMPLETE',
      productionScopeRef: work.productionScopeRef, productionGroupsRef,
      visual: { objectId, stage: 'V4', designRoute: 'world-2d' },
    });
    return { objectId, workItemRef };
  });
  const integrationScope = { productionScopeRef: final.productionScopeRef, objects, cases: [item] };
  run.workItemId = final.workItemId;
  /** 最终集成使用当前组合的真实覆盖并集，不合并旧运行输出。 */
  function check() {
    const evidenceRef = write('evidence/batch/levels.json', run);
    const result = write('evidence/batch/final-case.json', { production: { ...item, evidenceRef } });
    final.integrationEvidenceRef = write('evidence/batch/result.json', { cases: [{ caseId: item.caseId, evidenceRef: result }] });
    validateProductionIntegration(repo, final, integrationScope, manifest);
  }
  assert.throws(check, /遗漏 shore\/L01/);
  run.scenes[0].levels.push({ levelId: 'L01', result: '港口任务牌就绪', status: 'PASS' });
  assert.throws(check, /遗漏 reef\/L01/);
  run.scenes[1].levels.push({ levelId: 'L01', result: '礁石入口就绪', status: 'PASS' });
  check();
  item.paths[0].stepIds.pop();
  assert.throws(check, /顺序或重复/);
  item.paths[0].stepIds.push('dock');
  const sourcePath = objects[0].workItemRef.path;
  const source = JSON.parse(readFileSync(join(repo, sourcePath), 'utf8'));
  source.productionGroupsRef = write('spec/shore.json', {
    workItemId: source.workItemId, groups: [{ kind: 'hud', stateIds: ['on-shore'], targetIds: ['dock'] }],
  });
  objects[0].workItemRef = write(sourcePath, source);
  assert.throws(check, /累计目标/);
});

test('首关只允许一个逻辑编号，不能在不同宿主或不同生产模式各自启动第二关', () => {
  const valid = new Ajv2020({ strict: false }).compile(example('schemas/production-scope.schema'));
  for (const mode of ['bespoke', 'configured', 'generated', 'mixed']) {
    const scope = example('templates/level-production-scope');
    // 将原本的跨场景数据用例保留为普通集成路径，测试首关连通不依赖未来扩关批次。
    delete scope.batches[2].levelContent;
    delete scope.batches[2].dependsOn;
    for (const batch of scope.batches.slice(0, 2)) {
      batch.levelContent.mode = mode;
      batch.levelContent.levelIds = ['intro'];
    }
    scope.batches.reverse();
    assert.ok(valid(scope), JSON.stringify(valid.errors));
    const first = validateProductionDefinition(scope, scope).levelPlans.get('shore-first');
    assert.equal(first.firstSceneCount, 2);
    assert.equal(first.levelCount, 1);
    assert.equal(first.requiresAssembly, true);
    // 独立制作即使共用宿主，也要为后续关卡建立本次实际场景或预制体的装配。
    if (mode === 'bespoke') {
      const later = structuredClone(scope.batches[1]);
      later.batchId = 'new-puzzle';
      later.levelContent.kind = 'scene';
      later.levelContent.levelIds = ['room-2'];
      later.dependsOn = ['shore-first', 'reef-first'];
      const updated = { ...scope, batches: [...scope.batches, later] };
      assert.equal(validateProductionDefinition(updated, updated).levelPlans.get('new-puzzle').requiresAssembly, true);
    }
    const reef = scope.batches[1].levelContent;
    reef.levelIds.push('next');
    assert.equal(valid(scope), false);
    assert.throws(() => validateProductionDefinition(scope, scope), /首关只能有一个关卡编号/);
    reef.levelIds = ['next'];
    assert.throws(() => validateProductionDefinition(scope, scope), /所有首关场景须使用同一编号/);
    reef.levelIds = ['intro'];
    scope.transitions = scope.paths = scope.batches[0].transitionIds = scope.batches[0].pathIds = [];
    assert.throws(() => validateProductionDefinition(scope, scope), /首关.*跨场景衔接/);
    for (const batch of scope.batches.slice(1)) {
      batch.levelContent.kind = 'scene';
      batch.dependsOn = ['islands-more'];
    }
    assert.equal(valid(scope), false);
    assert.throws(() => validateProductionDefinition(scope, scope), /登记一个正式首关/);
  }
});

test('首关涉及的场景必须全部纳入依赖，后续可按需要并行或间接复用', () => {
  const scope = example('templates/level-production-scope');
  const first = scope.batches[0];
  const second = { ...first, batchId: 'more-shore', dependsOn: ['shore-first'],
    levelContent: { ...first.levelContent, kind: 'content', levelIds: ['L04'] } };
  scope.batches.unshift(second);
  assert.throws(() => validateProductionDefinition(scope, scope), /全部首关场景.*reef-first/);
  second.dependsOn.push('reef-first');
  // 本批只消费港口数据，礁石区的首关证明仍是必要条件。
  const data = validateProductionDefinition(scope, scope).levelPlans.get('more-shore');
  assert.deepEqual(data.scenes.map(host => host.sceneId), ['shore']);
  const next = { ...second, batchId: 'shore-5', dependsOn: ['more-shore'],
    levelContent: { ...second.levelContent, kind: 'scene', levelIds: ['L05'] } };
  scope.batches.unshift(next);
  assert.equal(validateProductionDefinition(scope, scope).levelPlans.get('shore-5').requiresAssembly, false);
  next.levelContent.mode = 'generated';
  assert.equal(validateProductionDefinition(scope, scope).levelPlans.get('shore-5').requiresAssembly, true);
  next.dependsOn = ['reef-first'];
  assert.throws(() => validateProductionDefinition(scope, scope), /全部首关场景.*shore-first/);
});

test('冻结首关后按需追加独立场景，新宿主必须建立自己的装配，旧版范围和工作项保持有效', t => {
  const { repo, write, scope, work } = fixture(t);
  const valid = new Ajv2020({ strict: false }).compile(example('schemas/production-scope.schema'));
  const more = example('templates/level-extension');
  more.extendsLevelScopeRef = work.productionScopeRef;
  const tower = example('templates/level-scene-extension');
  tower.extendsLevelScopeRef = write('spec/more.json', more);
  assert.equal(valid(tower), true, JSON.stringify(valid.errors));
  const scene = { ...work, productionBatchId: 'tower', workItemType: 'SCENE', moduleStage: undefined,
    visual: { stage: 'V1', objectId: 'lighthouse', levelAssemblyRequired: true },
    productionScopeRef: write('spec/tower.json', tower) };
  const definition = validateProductionScope(repo, scene);
  assert.equal(definition.objects.size, 3);
  assert.equal(definition.levelPlans.size, 5);
  assert.equal(definition.levelPlans.get('tower').requiresAssembly, true);
  assert.equal(definition.levelPlans.get('tower').scenes[0].editor.kind, 'engine');
  assert.equal(matchesProductionSource(repo, scene, work, definition), true);
  assert.equal(matchesProductionSource(repo, scene, { ...work, productionBatchId: 'tower' }, definition), false);
  assert.equal(validateProductionScope(repo, work).objects.size, 2);
  const assembly = { scope: 'assembly', entryPath: 'assets/tower.scene', assemblySource: 'editor',
    representativeLevelId: 'L06', parts: [{ partId: 'lens', kind: 'unique', purpose: '旋转透镜', constraints: '对准航标' }] };
  assert.doesNotThrow(() => validateLevelAssemblyPlan(repo, scene, { levelAssembly: assembly }));
  assert.throws(() => validateLevelAssemblyPlan(repo, scene, { levelAssembly: {
    scope: 'unchanged', entryPath: 'src/shore.ts', reason: '借用港口' } }), /新关卡场景/);
  /** 各无效增量都重新冻结，避免普通摘要失效掩盖越界追加。 */
  function check(updated) {
    return getLevelPlan(repo, { ...scene, productionScopeRef: write('spec/invalid.json', updated) });
  }
  for (const [change, expected] of [
    [s => { s.batches[0].levelContent.kind = 'first'; }, /只允许追加/],
    [s => { s.batches[0].levelContent.levelIds = ['L01']; }, /首关编号/],
    [s => { s.objects.push(scope.objects[0]); }, /不得重复/],
    [s => { s.batches[0].dependsOn.pop(); }, /全部首关场景/],
    [s => { s.versionVisual = { workItemPaths: ['spec/tower.json'] }; }, /已有版本视觉范围/],
  ]) {
    const invalid = structuredClone(tower);
    change(invalid);
    assert.throws(() => check(invalid), expected);
  }
  // 前一层不能借用尚未出现的步骤，即使最终合并范围中存在同名条目。
  more.batches[0].stepIds.push('light');
  const invalid = { ...tower, extendsLevelScopeRef: write('spec/future-steps.json', more) };
  assert.throws(() => check(invalid), /步骤 light/);
});

test('启用整版视觉时，后续独立场景的 V1、V2 和出稿入口仍须核对所有首关来源', async t => {
  const { repo, write, scope, work } = fixture(t);
  scope.versionVisual = { workItemPaths: ['work/shore-first.json', 'work/reef-first.json'] };
  const original = write(work.productionScopeRef.path, scope);
  const layer = example('templates/level-scene-extension');
  layer.extendsLevelScopeRef = original;
  layer.versionVisual = { workItemPaths: ['.workflow-control/work-items/tower.json'] };
  const initialized = await initializeWork({ repo, args: {
    type: 'SCENE', id: 'tower', objective: '制作后续灯塔', stack: scope.stack, 'project-id': scope.projectId,
    'object-id': 'lighthouse', 'design-route': 'world-2d', 'production-batch': 'tower',
    'production-scope': write('spec/tower.json', layer).path,
    'production-dependencies': write('spec/tower-deps.json', work.productionDependencies).path,
  } });
  assert.equal(initialized.metadata.levelProductionBlocked, true);
  assert.equal(initialized.metadata.sceneDesignTask, undefined);
  assert.equal(initialized.metadata.sceneHandoff, undefined);
  assert.doesNotMatch(initialized.next.join(' '), /完成本批正式场景|制作正式场景|直接推进/);
  const workItem = initialized.metadata.workItemPath;
  await prepareExploration(repo, workItem);
  const scene = JSON.parse(readFileSync(join(repo, workItem), 'utf8'));
  assert.deepEqual(validateProductionScope(repo, scene).scope.versionVisual.workItemPaths, [...scope.versionVisual.workItemPaths, workItem]);
  const sources = scope.batches.slice(0, 2).map(batch => ({
    workItemId: batch.batchId, stack: scope.stack, projectId: scope.projectId, workItemType: 'SCENE',
    productionScopeRef: original, productionBatchId: batch.batchId, globalState: 'COMPLETE',
    visual: { stage: 'V4', objectId: batch.objectIds[0] },
  }));
  /** 在来源身份单测中替代历史材料读取，真实工坊验收另由实流程覆盖。 */
  const inspectSource = () => ({ status: 'PASS', blocking: [] });
  write('work/shore-first.json', sources[0]);
  for (const state of ['VALIDATING', 'PASSED', 'RETURN', 'BLOCKED']) {
    write('work/reef-first.json', { ...sources[1], globalState: state });
    for (const stage of ['V1', 'V2']) {
      const pending = { ...scene, visual: { ...scene.visual, stage } };
      assert.throws(() => freezeProductionDependencies(repo, pending, inspectSource), /已完成的前置批次/);
    }
  }
  write('work/reef-first.json', sources[1]);
  assert.doesNotThrow(() => freezeProductionDependencies(repo, scene, inspectSource));
  // 即使两份来源都手填 COMPLETE，真实检查器也不接受没有用户决定和运行证据的声明。
  assert.throws(() => assertLevelRelease(repo, scene), /首关.*V4/);
  scene.globalState = 'PROPOSAL';
  scene.gateStatus.F0 = scene.gateStatus.F1 = 'PASS';
  write(workItem, scene);
  await assert.rejects(advanceVisual({ repo, workItem, to: 'V2' }), /首关.*V4/);
  scene.visual.stage = 'V2';
  write(workItem, scene);
  assert.throws(() => checkVisualDraft({ repo, workItem }), /首关.*V4/);
  // 首关被退修后，整版视觉不能悄悄刷新原来冻结的来源摘要。
  write('work/reef-first.json', { ...sources[1], revision: 2 });
  assert.throws(() => freezeProductionDependencies(repo, scene, inspectSource), /已变化/);
});

test('首关正式验收后可追加原计划没有的新场景，沿用历史宿主且无须等待同级扩关', async t => {
  const context = await prepareFirstLevel(t);
  const { repo, workPath, args } = context;
  const first = await acceptFirstLevel(context);
  const original = await frozenReview(repo, workPath);
  const scene = example('templates/level-scene-extension');
  scene.extendsLevelScopeRef = first.productionScopeRef;
  scene.batches[0].dependsOn = ['first'];
  // 新场景分支与尚未制作的棋盘关卡没有玩法依赖，可直接从同一份首关验收出发。
  const deps = [{ batchId: 'first', workItemRef: { path: workPath } }];
  const created = await initializeWork({ repo, args: {
    ...args, type: 'SCENE', id: 'new-tower', objective: '追加可独立游玩的灯塔',
    'object-id': 'lighthouse', 'design-route': 'world-2d', 'production-batch': 'tower',
    'production-scope': await putJson(repo, 'spec/tower.json', scene),
    'production-dependencies': await putJson(repo, 'spec/tower-deps.json', deps),
  } });
  assert.equal(created.metadata.levelProductionBlocked, undefined);
  assert.equal(created.metadata.levelPlan.requiresAssembly, true);
  assert.equal(created.metadata.sceneDesignTask.objectId, 'lighthouse');
  const work = await readWork(repo, created.metadata.workItemPath);
  assertLevelRelease(repo, work, { enteringV2: true });
  assert.deepEqual(work.productionDependencies[0].workItemRef, original);
  assert.deepEqual(await frozenReview(repo, workPath), original);
  assert.deepEqual(await frozenReview(repo, first.productionScopeRef.path), first.productionScopeRef);
});
