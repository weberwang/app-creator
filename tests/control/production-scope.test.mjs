/** 覆盖多状态生产范围的冻结、批次依赖与当前版本整体验证。 */
import assert from 'node:assert/strict';
import fs, { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { bindProductionScope, freezeProductionDependencies, assertProductionDependencies, validateProductionPackage, validateProductionScope } from '../../skills/app-workflow-control/scripts/runtime/production-scope.mjs';
import { validateProductionBatchEvidence } from '../../skills/app-workflow-control/scripts/runtime/production-coverage.mjs';
import { bindWorkSource } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { validateFinalIntegration, validateIntegrationScope } from '../../skills/app-workflow-control/scripts/runtime/final-integration.mjs';
import { initializeWork, inspect, inspectProductionDependencySource } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { coverageMappings, putCoverageExecution, putCoveragePackage } from './integration-coverage-fixture.mjs';
import { collectIntegrationSystemSources } from '../../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs';

/** 创建独占系统临时项目，只允许清理经过核对的测试目录。 */
function fixture(t, { app = false, levels = false } = {}) {
  const root = realpathSync(tmpdir());
  const repo = mkdtempSync(join(root, 'production-scope-'));
  t.after(() => {
    const actual = realpathSync(repo);
    assert.equal(dirname(actual), root);
    assert.ok(basename(actual).startsWith('production-scope-'));
    rmSync(actual, { recursive: true, force: true });
  });
  /** 写入合成文件并返回项目路径，所有用户确认和运行材料均为测试数据。 */
  function write(path, value) {
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), bytes);
    return { path };
  }
  const objectId = app ? 'home' : 'world';
  const stack = app ? 'expo' : 'cocos';
  const workItemType = app ? 'PAGE' : 'SCENE';
  const scope = {
    schemaVersion: '1.0', scopeId: 'scope-a', projectId: 'project-a', stack,
    objects: [{ objectId, workItemType, ...(app ? {} : { targetIds: ['entrance', 'battle'] }) }],
    ...(app ? {} : { regions: [{ regionId: 'area-a', objectId, description: '入口区域' }] }),
    states: [
      { stateId: 'ready', objectId, description: '准备', ...(app ? {} : { regionIds: ['area-a'] }) },
      { stateId: 'progress', objectId, description: '进行' },
      { stateId: 'failed', objectId, description: '失败' },
      { stateId: 'done', objectId, description: '完成' },
    ],
    steps: [
      { stepId: 'start', objectIds: [objectId], stateIds: ['ready', 'progress'], precondition: '准备完成', action: '开始', expectedResult: '进入进行状态', caseId: 'case-start' },
      { stepId: 'fail', objectIds: [objectId], stateIds: ['progress', 'failed'], precondition: '进行中', action: '触发失败', expectedResult: '进入失败状态', caseId: 'case-fail' },
      { stepId: 'retry', objectIds: [objectId], stateIds: ['failed', 'ready'], precondition: '失败', action: '重试', expectedResult: '回到准备状态', caseId: 'case-retry' },
      { stepId: 'finish', objectIds: [objectId], stateIds: ['progress', 'done'], precondition: '进行中', action: '完成', expectedResult: '进入完成状态', caseId: 'case-finish' },
    ],
    transitions: [
      { transitionId: 'begin', fromStateId: 'ready', toStateId: 'progress', trigger: '开始', expectedResult: '进行', caseId: 'case-start' },
      { transitionId: 'failure', fromStateId: 'progress', toStateId: 'failed', trigger: '失败', expectedResult: '失败', caseId: 'case-fail' },
      { transitionId: 'retry', fromStateId: 'failed', toStateId: 'ready', trigger: '重试', expectedResult: '准备', caseId: 'case-retry' },
      { transitionId: 'finish', fromStateId: 'progress', toStateId: 'done', trigger: '完成', expectedResult: '完成', caseId: 'case-finish' },
    ],
    paths: [{ pathId: 'retry-path', stepIds: ['start', 'fail', 'retry', 'start', 'finish'], caseId: 'case-retry-path' }],
    batches: [
      { batchId: 'first', objectIds: [objectId], stepIds: ['start'], transitionIds: ['begin'] },
      { batchId: 'second', objectIds: [objectId], stepIds: ['start', 'fail', 'retry', 'finish'], transitionIds: ['failure', 'retry', 'finish'], pathIds: ['retry-path'], dependsOn: ['first'] },
    ],
  };
  // 两批可共用同一玩法和验证路径，关卡身份独立于步骤、视觉目标及用例编号。
  if (levels) {
    scope.batches[0].levelContent = { kind: 'first', mode: 'configured', caseId: 'case-start', levelIds: ['01'] };
    scope.batches[1].levelContent = { kind: 'content', mode: 'configured', caseId: 'case-start', levelIds: ['02', '03', '04'] };
  }
  const ref = write('spec/scope.json', scope);
  const work = { schemaVersion: '1.0', projectId: scope.projectId, stack, workItemId: 'first-work', workItemType, globalState: 'IMPLEMENTING', productionBatchId: 'first', productionScopeRef: ref, evidenceRoot: 'evidence/first', implementationPackageRef: { path: 'packages/first.json' }, visual: { objectId, stage: 'V1' } };
  const pack = { productionScopeRef: ref, productionBatchId: 'first' };
  const output = write('evidence/first/run.log', '合成的真实文件输出');
  const caseA = { caseId: 'case-start', objectIds: [objectId], stepIds: ['start'], stateIds: ['ready', 'progress'], transitions: [{ transitionId: 'begin', fromStateId: 'ready', toStateId: 'progress' }], evidenceRef: output };
  const coverage = { schemaVersion: '1.0', scopeId: scope.scopeId, workItemId: work.workItemId, projectId: scope.projectId, stack, productionBatchId: work.productionBatchId, implementationPackageRef: work.implementationPackageRef.path, visualStage: 'V1', status: 'PASS', cases: [caseA] };
  const manifest = { items: [{ category: 'production-coverage', status: 'PASS', path: 'evidence/first/coverage.json' }, { category: 'tests', status: 'PASS', path: output.path }] };
  /** 保存当前合成批次覆盖记录。 */
  function saveCoverage() { write('evidence/first/coverage.json', coverage); }
  saveCoverage();
  return { repo, write, scope, ref, work, pack, manifest, coverage, saveCoverage, objectId, stack };
}

test('静态集合按批次绑定真实用例，最终集成核对总量，重复编号和遗漏证据均被拒绝', t => {
  const f = fixture(t, { app: true });
  const [a, b] = f.scope.batches;
  const row = { category: '滤镜', minimum: 3, mode: 'expandable', source: '设计资源', itemIds: ['warm'], caseId: 'case-start' };
  a.collections = [row];
  b.collections = [{ ...row, itemIds: ['cool'] }];
  /** 使用同一路径逐项验证范围规则。 */
  function bind() { f.work.productionScopeRef = f.write('collection.json', f.scope); }
  bind();
  assert.equal(validateProductionScope(f.repo, f.work).collections[0].count, 2);
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /contentIds/);
  f.coverage.cases[0].contentIds = ['warm'];
  f.saveCoverage();
  validateProductionBatchEvidence(f.repo, f.work, f.manifest);
  const final = { ...f.work, workItemType: 'INTEGRATION', integrationPurpose: 'final', productionBatchId: undefined };
  assert.throws(() => validateProductionScope(f.repo, final), /最低交付/);
  b.collections[0].itemIds.push('warm');
  bind();
  assert.throws(() => validateProductionScope(f.repo, f.work), /重复分配/);
  b.collections[0].itemIds = ['cool', 'sky'];
  bind();
  assert.equal(validateProductionScope(f.repo, { ...final, productionScopeRef: f.work.productionScopeRef }).collections[0].count, 3);
  row.caseId = 'unknown';
  bind();
  assert.throws(() => validateProductionScope(f.repo, f.work), /本批验收用例/);
});

test('SCENE 与 App 页面可冻结总范围，首批只完成自己的步骤', (t) => {
  for (const app of [false, true]) {
    const f = fixture(t, { app });
    assert.equal(validateProductionScope(f.repo, f.work).batch.batchId, 'first');
    assert.doesNotThrow(() => validateProductionPackage(f.repo, f.work, f.pack));
    assert.doesNotThrow(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest));
    const second = { ...f.work, workItemId: 'second-work', productionBatchId: 'second', productionDependencies: [{ batchId: 'first', workItemRef: { path: 'first.json' } }] };
    const inspect = () => ({ status: 'PASS', blocking: [] });
    f.write('first.json', { ...f.work, globalState: 'IMPLEMENTING' });
    assert.throws(() => freezeProductionDependencies(f.repo, second, inspect), /已完成的前置批次/);
    f.write('first.json', { ...f.work, globalState: 'COMPLETE', visual: { ...f.work.visual, stage: 'V2', designIntent: 'proposal' } });
    assert.throws(() => freezeProductionDependencies(f.repo, second, inspect), /不能采用仅设计提案/);
    // 真正完成的视觉生产前置必须到 V4，V2 设计提案的 COMPLETE 不足以放行。
    f.write('first.json', { ...f.work, globalState: 'COMPLETE', visual: { ...f.work.visual, stage: 'V4' } });
    freezeProductionDependencies(f.repo, second, inspect);
    assert.doesNotThrow(() => assertProductionDependencies(f.repo, second, inspect));
    assert.throws(() => assertProductionDependencies(f.repo, second, () => ({ status: 'BLOCKED' })), /历史完成材料未通过/);
    assert.throws(() => assertProductionDependencies(f.repo, second), /必须提供实际完成材料检查器/);
    f.write('first.json', { ...f.work, globalState: 'RETURN' });
    assert.throws(() => assertProductionDependencies(f.repo, second, inspect), /已完成的前置批次/);
  }
});

test('同批用例只扫描一次实施包，后续用例仍须独立核对来源路径', (t) => {
  const f = fixture(t);
  f.scope.batches[0].stepIds.push('fail');
  f.scope.batches[0].transitionIds.push('failure');
  f.work.productionScopeRef = f.write(f.ref.path, f.scope);
  const pack = f.work.implementationPackageRef.path;
  f.write(pack, { executionUnits: [] });
  const second = {
    caseId: 'case-fail', objectIds: [f.objectId], stepIds: ['fail'], stateIds: ['progress', 'failed'],
    transitions: [{ transitionId: 'failure', fromStateId: 'progress', toStateId: 'failed' }],
    evidenceRef: { ...f.coverage.cases[0].evidenceRef },
  };
  f.coverage.cases.push(second);
  f.saveCoverage();
  const original = fs.readFileSync;
  let reads = 0;
  // 用实际读取次数验证性能，避免不同机器的磁盘速度影响断言。
  fs.readFileSync = function countPackageReads(path, ...args) {
    if (path === join(f.repo, pack)) reads += 1;
    return original.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  try { validateProductionBatchEvidence(f.repo, f.work, f.manifest); }
  finally { fs.readFileSync = original; syncBuiltinESMExports(); }
  assert.equal(reads, 1);
  second.evidenceRef.path = 'missing-file.json';
  f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /不存在|未列入|清单|证据/);
});

test('跨页面前置批次不能由单个页面冒充，须使用完整功能汇总来源', (t) => {
  const f = fixture(t, { app: true });
  f.scope.objects.push({ objectId: 'detail', workItemType: 'PAGE' });
  f.scope.states.push({ stateId: 'detail-ready', objectId: 'detail', description: '详情就绪' });
  f.scope.steps.push({ stepId: 'open-detail', objectIds: [f.objectId, 'detail'], stateIds: ['progress', 'detail-ready'], precondition: '列表可用', action: '进入详情', expectedResult: '详情就绪', caseId: 'case-detail' });
  f.scope.batches[0].objectIds.push('detail'); f.scope.batches[0].stepIds.push('open-detail');
  const ref = f.write('spec/cross-scope.json', f.scope);
  const source = { ...f.work, globalState: 'COMPLETE', productionScopeRef: ref };
  f.write('first.json', source);
  const next = { ...f.work, workItemId: 'next', productionScopeRef: ref, productionBatchId: 'second', productionDependencies: [{ batchId: 'first', workItemRef: { path: 'first.json' } }] };
  const inspect = () => ({ status: 'PASS', blocking: [] });
  assert.throws(() => freezeProductionDependencies(f.repo, next, inspect), /单个视觉对象不能代表整个批次/);
  delete source.visual; source.workItemType = 'MODULE';
  f.write('first.json', source);
  assert.doesNotThrow(() => freezeProductionDependencies(f.repo, next, inspect));
});

test('显示层批次必须绑定实际宿主及类型，场景目标不能越出总范围', (t) => {
  const f = fixture(t, { app: true });
  f.scope.objects.push({ objectId: 'dialog', workItemType: 'DISPLAY_LAYER', hostId: f.objectId, layerType: 'modal' });
  f.scope.states.push({ stateId: 'dialog-open', objectId: 'dialog', description: '弹窗打开' });
  f.scope.steps.push({ stepId: 'open-dialog', objectIds: [f.objectId, 'dialog'], stateIds: ['ready', 'dialog-open'], precondition: '首页就绪', action: '打开', expectedResult: '显示弹窗', caseId: 'case-dialog' });
  f.scope.batches[0].objectIds.push('dialog'); f.scope.batches[0].stepIds.push('open-dialog');
  const ref = f.write('spec/layer-scope.json', f.scope);
  const layer = { ...f.work, productionScopeRef: ref, workItemType: 'DISPLAY_LAYER', visual: { objectId: 'dialog', hostId: f.objectId, layerType: 'modal', stage: 'V1' } };
  assert.doesNotThrow(() => validateProductionScope(f.repo, layer));
  layer.visual.hostId = 'other';
  assert.throws(() => validateProductionScope(f.repo, layer), /显示层宿主或类型/);
  const scene = fixture(t);
  scene.work.visual.targets = [{ targetId: 'unknown' }];
  assert.throws(() => validateProductionScope(scene.repo, scene.work), /场景目标超出生产总范围/);
});

test('真实控制器拒绝仅声明 COMPLETE 而缺少执行材料的前置工作项', async (t) => {
  const f = fixture(t, { app: true });
  const initialized = await initializeWork({ repo: f.repo, args: { id: 'fake-source', type: 'MODULE', stack: f.stack, 'project-id': f.scope.projectId, objective: '模拟前置批次', 'production-scope': 'spec/scope.json', 'production-batch': 'first' } });
  const path = initialized.metadata.workItemPath;
  const source = JSON.parse(readFileSync(join(f.repo, path), 'utf8'));
  source.globalState = 'COMPLETE';
  for (const gate of ['F0', 'F1', 'F2', 'F3']) source.gateStatus[gate] = 'PASS';
  f.write(path, source);
  const next = { ...f.work, workItemId: 'second-work', productionBatchId: 'second', productionDependencies: [{ batchId: 'first', workItemRef: { path } }] };
  assert.throws(() => freezeProductionDependencies(f.repo, next, inspectProductionDependencySource), /历史完成材料未通过检查/);
});

test('业务范围拒绝未知状态、错误对象、遗漏状态与循环批次', (t) => {
  const f = fixture(t);
  assert.throws(() => validateProductionScope(f.repo, { ...f.work, productionDependencies: null }), /生产批次依赖/);
  const cases = [
    [(scope) => { scope.transitions[0].toStateId = 'missing'; }, /未知状态/],
    [(scope) => { scope.steps[0].objectIds = ['other']; }, /未知对象/],
    [(scope) => { scope.states.push({ stateId: 'orphan', objectId: f.objectId, description: '未覆盖' }); }, /未被任何步骤或转移覆盖/],
    [(scope) => { scope.batches[0].dependsOn = ['second']; }, /依赖存在循环/],
    [(scope) => { scope.batches[1].stepIds = ['missing']; }, /步骤 missing/],
    [(scope) => { scope.regions = [{ regionId: 'north', objectId: f.objectId, description: '北' }, { regionId: 'south', objectId: f.objectId, description: '南' }]; scope.states[0].regionIds = ['north']; }, /生产区域 south 未被任何业务状态覆盖/],
  ];
  for (const [change, expected] of cases) {
    const scope = structuredClone(f.scope); change(scope);
    const work = { ...f.work, productionScopeRef: f.write('spec/changed.json', scope) };
    assert.throws(() => validateProductionScope(f.repo, work), expected);
  }
});

test('证据目录内的自定义工作项及其硬链接不能冒充运行输出', (t) => {
  const f = fixture(t);
  const source = f.write('evidence/first/custom-work.json', f.work);
  bindWorkSource(f.work, source.path);
  f.coverage.cases[0].evidenceRef = source; f.saveCoverage();
  f.manifest.items.push({ category: 'tests', status: 'PASS', path: source.path });
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /独立于控制记录/);
  linkSync(join(f.repo, source.path), join(f.repo, 'evidence/first/custom-alias.log'));
  f.coverage.cases[0].evidenceRef = { path: 'evidence/first/custom-alias.log' }; f.saveCoverage();
  f.manifest.items.push({ category: 'tests', status: 'PASS', path: 'evidence/first/custom-alias.log' });
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /独立于控制记录/);
});

test('强结构控制 JSON 不能冒充输出，普通应用 JSON 仍可用', (t) => {
  const f = fixture(t);
  const records = [
    { schemaVersion: '1.0', workItemId: 'x', globalState: 'COMPLETE', workItemType: 'PAGE', projectId: 'p' },
    { schemaVersion: '1.0', workItemId: 'x', stack: 'expo', implementationPackageRef: 'pack', items: [] },
    { schemaVersion: '1.0', workItemId: 'x', implementationPackageRef: 'pack', executionPlan: {}, units: [] },
    { schemaVersion: '1.0', workItemId: 'x', implementationPackageRef: 'pack', unitId: 'u', sequence: 1, files: [], commandOutputs: [] },
  ];
  for (const value of records) {
    const ref = f.write('evidence/first/other.log', value);
    f.coverage.cases[0].evidenceRef = ref; f.saveCoverage();
    f.manifest.items.push({ category: 'tests', status: 'PASS', path: ref.path });
    assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /独立于控制记录/);
  }
  const ref = f.write('evidence/first/app.json', { schemaVersion: '1.0', workItemId: 'x', status: 'PASS', message: '正常应用输出' });
  f.coverage.cases[0].evidenceRef = ref; f.saveCoverage();
  f.manifest.items.push({ category: 'tests', status: 'PASS', path: ref.path });
  assert.doesNotThrow(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest));
});

test('批次证据拒绝漏步骤、错状态转移、冒用旧实施包或缺失原始输出', (t) => {
  const f = fixture(t);
  f.coverage.cases[0].stepIds = []; f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /步骤或状态覆盖/);
  f.coverage.cases[0].stepIds = ['start']; f.coverage.cases[0].transitions[0].toStateId = 'failed'; f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /状态转移身份/);
  f.coverage.cases[0].transitions[0].toStateId = 'progress'; f.coverage.implementationPackageRef = 'packages/old.json'; f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /当前实施包/);
  f.coverage.implementationPackageRef = f.work.implementationPackageRef.path; f.saveCoverage();
  f.write('evidence/first/run.log', '补充本次运行输出');
  assert.doesNotThrow(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest));
  fs.unlinkSync(join(f.repo, 'evidence/first/run.log'));
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /不存在.*run\.log/);
});

test('二维与三维审批记录即使改用 record 后缀也不能冒充运行输出', (t) => {
  for (const designRoute of ['world-2d', 'world-3d']) {
    const f = fixture(t);
    const approval = f.write(`evidence/first/${designRoute}.record`, {
      schemaVersion: '1.0', workItemId: f.work.workItemId, projectId: f.work.projectId,
      stack: f.work.stack, objectId: f.work.visual.objectId,
      stage: 'V2', purpose: 'space-baseline', decision: 'APPROVED', userMessageRef: 'test-only://human',
      subjectRef: { path: 'spec/space.json' }, basisRefs: [],
    });
    f.coverage.cases[0].evidenceRef = approval;
    f.saveCoverage();
    f.manifest.items.push({ category: 'tests', status: 'PASS', path: approval.path });
    assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /独立于控制记录/, designRoute);
  }
});

test('批次不能以清单、计划或总范围等控制文件冒充运行原始输出', (t) => {
  const f = fixture(t);
  const fake = f.write('evidence/first/manifest.json', { status: 'PASS' });
  f.coverage.cases[0].evidenceRef = fake; f.saveCoverage();
  f.manifest.items.push({ category: 'tests', status: 'PASS', path: fake.path });
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /独立于控制记录/);
});

test('生产证据不能通过硬链接别名冒充独立运行输出', (t) => {
  const f = fixture(t);
  const control = f.write('evidence/first/manifest.json', { status: 'PASS' });
  const alias = 'evidence/first/alias.log';
  linkSync(join(f.repo, control.path), join(f.repo, alias));
  f.coverage.cases[0].evidenceRef = { path: alias }; f.saveCoverage();
  f.manifest.items.push({ category: 'tests', status: 'PASS', path: alias });
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /独立于控制记录/);
});

test('V2 不要求未来运行记录，V4 不能冒用 V1 的覆盖', (t) => {
  const f = fixture(t);
  for (const stage of ['V2']) {
    f.work.visual.stage = stage;
    assert.doesNotThrow(() => validateProductionBatchEvidence(f.repo, f.work, { items: [] }));
  }
  f.work.visual.stage = 'V4';
  assert.throws(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest), /视觉阶段不匹配/);
  f.coverage.visualStage = 'V3'; f.saveCoverage();
  assert.doesNotThrow(() => validateProductionBatchEvidence(f.repo, f.work, f.manifest));
});

/** 按实际装配入口产生单场景运行记录，几个关卡共享同一份目录及同一条业务用例。 */
function writeLevelRun(f, work, path, levelIds) {
  const sourceRef = f.write('assets/levels.json', { levels: levelIds });
  return f.write(path, {
    schemaVersion: '1.0', workItemId: work.workItemId, caseId: 'case-start', status: 'PASS',
    scenes: [{ sceneId: f.objectId, sourceRef, levels: levelIds.map(levelId => ({
      levelId, status: 'PASS', result: '已从目录加载关卡 ' + levelId + ' 并进入游戏',
    })) }],
  });
}

test('首关由正式场景交付，后续纯数据批次使用无视觉模块且依赖真实 V4', async (t) => {
  const f = fixture(t, { levels: true });
  const { repo, work, scope, write } = f;
  const opening = await initializeWork({ repo, args: {
    id: 'level-opening', type: 'SCENE', stack: f.stack, 'project-id': scope.projectId, 'object-id': f.objectId,
    objective: '实现首关', 'production-scope': 'spec/scope.json', 'production-batch': 'first',
  } });
  assert.equal(opening.metadata.workflowView.visualStage, 'V1');
  assert.match(opening.next.join(' '), /V1–V4/);
  assert.match(opening.next.join(' '), /首关/);
  assert.equal(validateProductionScope(repo, work).batch.levelContent.kind, 'first');
  assert.throws(() => validateProductionScope(repo, { ...work, visual: { ...work.visual, designIntent: 'proposal' } }), /关卡/);
  assert.throws(() => validateProductionScope(repo, { ...work, workItemType: 'MODULE', visual: undefined }), /关卡/);
  work.visual.stage = 'V4'; f.coverage.visualStage = 'V3';
  f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(repo, work, f.manifest), /关卡/);
  // 只汇报编号无法证明关卡实际加载。提供逐关输出后不必重复填编号摘要。
  f.coverage.cases[0].levelIds = ['01'];
  f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(repo, work, f.manifest), /关卡/);
  // 即使摘要只写首关，实际加载报告也不能出现尚未获准制作的第二关。
  f.coverage.cases[0].evidenceRef = writeLevelRun(f, work, f.coverage.cases[0].evidenceRef.path, ['01', '02']);
  f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(repo, work, f.manifest), /关卡 world\/02 不在本批范围/);
  f.coverage.cases[0].evidenceRef = writeLevelRun(f, work, f.coverage.cases[0].evidenceRef.path, ['01']);
  delete f.coverage.cases[0].levelIds;
  f.saveCoverage();
  assert.doesNotThrow(() => validateProductionBatchEvidence(repo, work, f.manifest));
  f.coverage.cases[0].levelIds = ['01'];
  f.saveCoverage();
  assert.doesNotThrow(() => validateProductionBatchEvidence(repo, work, f.manifest));
  f.coverage.cases[0].levelIds = ['01', '03'];
  f.saveCoverage();
  assert.throws(() => validateProductionBatchEvidence(repo, work, f.manifest), /关卡/);

  write('spec/dependencies.json', [{ batchId: 'first', workItemRef: { path: 'first.json' } }]);
  const result = await initializeWork({ repo, args: {
    id: 'level-expansion', type: 'MODULE', stack: f.stack, 'project-id': scope.projectId, objective: '复用既有场景新增三关',
    'production-scope': 'spec/scope.json', 'production-batch': 'second', 'production-dependencies': 'spec/dependencies.json',
  } });
  const next = JSON.parse(readFileSync(join(repo, result.metadata.workItemPath), 'utf8'));
  assert.equal(next.visual, undefined);
  assert.equal(next.stageId, 'scene-production');
  assert.match(result.next.join(' '), /首关.*V4/);
  assert.equal(result.metadata.sceneDesignTask, undefined);
  // 登记后续范围不等于准许提前制作，中途接手仍须提醒等待首关验收。
  const resumed = inspect({ repo, workItem: result.metadata.workItemPath });
  assert.match(resumed.next.join(' '), /首关.*V4/);
  assert.doesNotMatch(resumed.next.join(' '), /#v1-display-requirements|场景／关卡设计/);
  assert.equal(validateProductionScope(repo, next).batch.levelContent.kind, 'content');
  // 单单元也须保留本批人工决定，标准路径的运行覆盖记录仍不可省略。
  const light = { ...next, workflowMode: 'light' };
  assert.throws(() => validateProductionScope(repo, light), /标准模式.*灰盒/);
  assert.throws(() => validateProductionBatchEvidence(repo, next, { items: [] }), /production-coverage/);
  assert.throws(() => validateProductionScope(repo, { ...next, workItemType: 'SCENE', visual: work.visual }), /关卡/);
  // 即使历史检查器接受了合成来源，普通模块或仅有 V2 的场景也不能充当首批。
  const acceptSyntheticSource = () => ({ status: 'PASS', blocking: [] });
  for (const source of [
    { ...work, workItemType: 'MODULE', visual: undefined },
    { ...work, visual: { ...work.visual, stage: 'V2' } },
  ]) {
    write('first.json', { ...source, globalState: 'COMPLETE' });
    assert.throws(() => freezeProductionDependencies(repo, structuredClone(next), acceptSyntheticSource), /关卡|实际 V4/);
  }
  write('first.json', { ...work, globalState: 'COMPLETE' });
  assert.doesNotThrow(() => freezeProductionDependencies(repo, next, acceptSyntheticSource));
});

test('关卡批次拒绝错配、重复、无依赖或冒用其他批次的验收用例', (t) => {
  const f = fixture(t, { levels: true });
  for (const change of [
    ([first]) => { first.levelContent.levelIds = []; },
    ([first]) => { first.levelContent.levelIds.push('05'); },
    ([first]) => { first.levelContent.caseId = 'case-finish'; },
    ([first]) => { delete first.levelContent; },
    ([, second]) => { second.levelContent.kind = 'first'; },
    ([, second]) => { second.levelContent.mode = 'bespoke'; },
    ([, second]) => { second.levelContent.mode = 'generated'; },
    ([, second]) => { second.levelContent.editor = { kind: 'none', reason: '重复选型' }; },
    ([, second]) => { second.levelContent.levelIds = ['01', '03']; },
    ([, second]) => { delete second.dependsOn; },
  ]) {
    const scope = structuredClone(f.scope);
    change(scope.batches);
    const productionScopeRef = f.write('spec/invalid-levels.json', scope);
    assert.throws(() => validateProductionScope(f.repo, { ...f.work, productionScopeRef }), /关卡/);
  }
  const app = fixture(t, { app: true, levels: true });
  assert.throws(() => validateProductionScope(app.repo, app.work), /关卡/);
});

test('新增独立场景表现可经内容批次间接依赖首批，后续扩关须直接绑定正式场景', (t) => {
  const f = fixture(t, { levels: true });
  const scene = { ...f.scope.batches[1], batchId: 'new-theme', dependsOn: ['second'],
    levelContent: { kind: 'scene', mode: 'bespoke', levelIds: ['05'], caseId: 'case-retry-path' } };
  f.scope.batches.push(scene);
  const work = { ...f.work, productionBatchId: scene.batchId, productionScopeRef: f.write('spec/theme.json', f.scope),
    productionDependencies: [{ batchId: 'second', workItemRef: { path: 'second.json' } }] };
  assert.doesNotThrow(() => validateProductionScope(f.repo, work));
  assert.throws(() => validateProductionScope(f.repo, { ...work, workItemType: 'MODULE', visual: undefined }), /关卡/);
  scene.levelContent = { ...scene.levelContent, kind: 'content', mode: 'mixed' };
  work.productionScopeRef = f.write('spec/indirect-content.json', f.scope);
  assert.throws(() => validateProductionScope(f.repo, { ...work, workItemType: 'MODULE', visual: undefined }), /关卡/);
});

test('核对范围路径、当前项目与批次，普通工作项不引入生产范围', (t) => {
  const f = fixture(t);
  assert.equal(validateProductionScope(f.repo, { stack: 'nodejs' }), null);
  assert.doesNotThrow(() => validateProductionPackage(f.repo, {}, {}));
  assert.throws(() => validateProductionPackage(f.repo, f.work, { ...f.pack, productionBatchId: 'second' }), /范围或批次/);
  const alternate = f.write('spec/alternate.json', f.scope);
  assert.throws(() => validateProductionPackage(f.repo, f.work, { ...f.pack, productionScopeRef: alternate }), /范围或批次/);
  f.write(f.ref.path, { ...f.scope, projectId: 'other' });
  assert.throws(() => validateProductionScope(f.repo, f.work), /项目或技术栈不匹配/);
  f.scope.steps[0].expectedResult = '进入当前关卡';
  f.write(f.ref.path, f.scope);
  assert.doesNotThrow(() => validateProductionScope(f.repo, f.work));
  const newWork = { projectId: f.scope.projectId, stack: f.scope.stack, workItemType: f.work.workItemType, visual: f.work.visual };
  bindProductionScope(f.repo, newWork, { scopePath: 'spec/scope.json', batchId: 'first' });
  assert.equal(newWork.productionScopeRef.path, 'spec/scope.json');
});

/** 构造绑定总范围及当前累计对象的合成最终集成，原始输出不冒充实际运行。 */
function finalFixture(t, options) {
  const f = fixture(t, options);
  if (options?.cross) {
    f.scope.objects.push({ objectId: 'detail', workItemType: 'PAGE' });
    f.scope.states.push({ stateId: 'detail-ready', objectId: 'detail', description: '详情就绪' });
    f.scope.steps.push({ stepId: 'open-detail', objectIds: [f.objectId, 'detail'], stateIds: ['progress', 'detail-ready'], precondition: '列表可用', action: '进入详情', expectedResult: '详情就绪', caseId: 'case-detail' });
    f.scope.paths.push({ pathId: 'cross-page', stepIds: ['start', 'open-detail'], caseId: 'case-cross-page' });
    f.scope.batches[0].objectIds.push('detail');
    f.scope.batches[0].stepIds.push('open-detail');
    f.scope.batches[0].pathIds = ['cross-page'];
    f.ref = f.write('spec/scope.json', f.scope);
    f.work.productionScopeRef = f.ref;
  }
  const baseline = f.write('final/baseline.json', { objectId: f.objectId });
  const source = { ...f.work, workItemId: 'current-work', globalState: 'COMPLETE', visual: { objectId: f.objectId, stage: 'V4', functionBaselineRef: baseline, ...(options?.app ? {} : { designRoute: 'game-ui', targets: [{ targetId: 'entrance' }, { targetId: 'battle' }] }) } };
  const sourcePack = 'final/source-pack.json';
  putCoveragePackage(f.repo, source, { path: sourcePack, resultPath: 'evidence/current-work/unit.json', ownedPath: 'src/source.ts' });
  source.implementationPackageRef = { path: sourcePack };
  const sources = [{ objectId: f.objectId, packPath: sourcePack }];
  const sourceRef = f.write('final/source.json', source);
  const entry = { objectId: f.objectId, workItemRef: sourceRef, functionBaselineRef: baseline };
  // 最新对象只代表首批；第二批由独立已完成模块提供历史系统来源。
  const previousPack = 'final/previous-pack.json';
  const previous = { schemaVersion: '1.0', projectId: f.scope.projectId, stack: f.stack, workItemId: 'previous-work', workItemType: 'MODULE', globalState: 'COMPLETE', productionScopeRef: f.ref, productionBatchId: 'second', productionDependencies: [{ batchId: 'first', workItemRef: sourceRef }], implementationPackageRef: { path: previousPack } };
  putCoveragePackage(f.repo, previous, { path: previousPack, resultPath: 'evidence/previous-work/unit.json', ownedPath: 'src/previous.ts' });
  const previousRef = f.write('final/previous-source.json', previous);
  sources.push({ objectId: f.objectId, packPath: previousPack });
  const objects = [entry];
  if (options?.cross) {
    const detailBaseline = f.write('final/detail-baseline.json', { objectId: 'detail' });
    const detailSource = { ...source, workItemId: 'detail-work', visual: { objectId: 'detail', stage: 'V4', functionBaselineRef: detailBaseline } };
    const detailPack = 'final/detail-pack.json';
    putCoveragePackage(f.repo, detailSource, { path: detailPack, resultPath: 'evidence/detail-work/unit.json', ownedPath: 'src/detail.ts' });
    detailSource.implementationPackageRef = { path: detailPack };
    sources.push({ objectId: 'detail', packPath: detailPack });
    objects.push({ objectId: 'detail', workItemRef: f.write('final/detail-source.json', detailSource), functionBaselineRef: detailBaseline });
  }
  const work = { schemaVersion: '1.0', workItemId: 'final', projectId: f.scope.projectId, stack: f.stack, workItemType: 'INTEGRATION', integrationPurpose: 'final', productionScopeRef: f.ref, evidenceRoot: 'evidence/final', implementationPackageRef: { path: 'final/final-pack.json' }, evidenceRef: { path: 'evidence/final/manifest.json' } };
  const cases = [
    { caseId: 'case-start', objectIds: [f.objectId], stepIds: ['start'], stateIds: ['ready', 'progress'], transitions: [{ transitionId: 'begin', fromStateId: 'ready', toStateId: 'progress' }] },
    { caseId: 'case-fail', objectIds: [f.objectId], stepIds: ['fail'], stateIds: ['progress', 'failed'], transitions: [{ transitionId: 'failure', fromStateId: 'progress', toStateId: 'failed' }] },
    { caseId: 'case-retry', objectIds: [f.objectId], stepIds: ['retry'], stateIds: ['failed', 'ready'], transitions: [{ transitionId: 'retry', fromStateId: 'failed', toStateId: 'ready' }] },
    { caseId: 'case-finish', objectIds: [f.objectId], stepIds: ['finish'], stateIds: ['progress', 'done'], transitions: [{ transitionId: 'finish', fromStateId: 'progress', toStateId: 'done' }] },
    { caseId: 'case-retry-path', objectIds: [f.objectId], stepIds: ['start', 'fail', 'retry', 'finish'], stateIds: ['ready', 'progress', 'failed', 'done'], transitions: [], paths: [{ pathId: 'retry-path', stepIds: ['start', 'fail', 'retry', 'start', 'finish'] }] },
  ];
  if (options?.cross) {
    cases.push({ caseId: 'case-detail', objectIds: [f.objectId, 'detail'], stepIds: ['open-detail'], stateIds: ['progress', 'detail-ready'], transitions: [] });
    cases.push({ caseId: 'case-cross-page', objectIds: [f.objectId, 'detail'], stepIds: ['start', 'open-detail'], stateIds: ['ready', 'progress', 'detail-ready'], transitions: [], paths: [{ pathId: 'cross-page', stepIds: ['start', 'open-detail'] }] });
  }
  const integrationScope = { schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, workItemId: work.workItemId, productionScopeRef: f.ref, objects, productionSources: [{ workItemRef: previousRef, objectIds: [f.objectId] }], cases: cases.map(({ caseId, objectIds }) => ({ caseId, objectIds })) };
  const { unit } = putCoveragePackage(f.repo, work, { path: work.implementationPackageRef.path, resultPath: 'evidence/final/unit.json', ownedPath: 'src/integration.ts' });
  const execution = putCoverageExecution(f.repo, work, unit, { outputPath: 'evidence/final/command.log' });
  integrationScope.systemCoverageMappings = coverageMappings(f.repo, integrationScope, sources);
  work.integrationScopeRef = f.write('final/scope.json', integrationScope);
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack, items: [{ status: 'PASS', path: 'evidence/final/result.json' }] };
  const evidence = { schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, workItemId: work.workItemId, status: 'PASS', objects, cases: [] };
  for (const item of cases) {
    const log = f.write(`evidence/final/${item.caseId}.log`, '合成运行轨迹');
    const actual = { schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, workItemId: work.workItemId, status: 'PASS', caseId: item.caseId, objectIds: item.objectIds, ...execution, production: { stepIds: item.stepIds, stateIds: item.stateIds, transitions: item.transitions, ...(item.paths ? { paths: item.paths } : {}), evidenceRef: log } };
    const caseRef = f.write(`evidence/final/${item.caseId}.json`, actual);
    evidence.cases.push({ caseId: item.caseId, objectIds: item.objectIds, evidenceRef: caseRef });
    manifest.items.push({ status: 'PASS', path: caseRef.path }, { status: 'PASS', path: log.path });
  }
  work.integrationEvidenceRef = f.write('evidence/final/result.json', evidence);
  f.write(work.evidenceRef.path, manifest);
  return { ...f, work, source, sourceRef, integrationScope, evidence, manifest, cases, inspect: () => ({ status: 'PASS', blocking: [] }) };
}

test('无视觉扩关只交付本批关卡，阶段 7 对同一用例合并各批验证范围', (t) => {
  const f = finalFixture(t, { levels: true });
  const work = JSON.parse(readFileSync(join(f.repo, 'final/previous-source.json'), 'utf8'));
  work.evidenceRoot = 'evidence/previous-work';
  const log = writeLevelRun(f, work, work.evidenceRoot + '/levels.json', ['02', '03', '04']);
  const path = `${work.evidenceRoot}/coverage.json`;
  const coverage = {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, scopeId: f.scope.scopeId,
    productionBatchId: work.productionBatchId, implementationPackageRef: work.implementationPackageRef.path, status: 'PASS',
    // 首批已单独覆盖 begin，后批复用 start 步骤，测试的关卡集合与最终集成不同。
    cases: f.cases.map((item) => ({ ...item, transitions: item.transitions.filter((entry) => entry.transitionId !== 'begin'), evidenceRef: log })),
  };
  const manifest = { items: [{ category: 'production-coverage', status: 'PASS', path }, { category: 'tests', status: 'PASS', path: log.path }] };
  const start = coverage.cases.find((entry) => entry.caseId === 'case-start');
  start.levelIds = ['04', '03', '02'];
  f.write(path, coverage);
  assert.doesNotThrow(() => validateProductionBatchEvidence(f.repo, work, manifest));
  for (const ids of [['01', '02', '03'], ['03', '04'], ['03', '03', '04'], ['03', '04', '05']]) {
    start.levelIds = ids;
    f.write(path, coverage);
    assert.throws(() => validateProductionBatchEvidence(f.repo, work, manifest), /关卡/);
  }

  const entry = f.evidence.cases.find((item) => item.caseId === 'case-start');
  const actual = JSON.parse(readFileSync(join(f.repo, entry.evidenceRef.path), 'utf8'));
  // 逐次改写同路径运行记录，确认仍会发现漏验的关卡。
  for (const ids of [undefined, ['01'], ['02', '03', '04'], ['04', '03', '01', '02'], null]) {
    // 未填摘要也必须实际回归旧关。末轮删除摘要，同时提供全部真实运行记录。
    actual.production.evidenceRef = writeLevelRun(f, f.work, actual.production.evidenceRef.path,
      ids === undefined ? ['02', '03', '04'] : ['01', '02', '03', '04']);
    actual.production.levelIds = ids ?? undefined;
    entry.evidenceRef = f.write(entry.evidenceRef.path, actual);
    f.work.integrationEvidenceRef = f.write('evidence/final/result.json', f.evidence);
    if (ids === null || ids?.length === 4) assert.doesNotThrow(() => validateFinalIntegration(f.repo, f.work, f.inspect));
    else assert.throws(() => validateFinalIntegration(f.repo, f.work, f.inspect), /关卡/);
  }
});

test('临时追加关卡不改已验收场景，最终集成仍要求新旧全部批次的来源与实际结果', t => {
  const f = finalFixture(t, { levels: true });
  const { repo, write, sourceRef, work, objectId, integrationScope } = f;
  const nextScope = {
    schemaVersion: '1.0', extendsLevelScopeRef: f.ref,
    batches: [{ batchId: 'third', objectIds: [objectId], stepIds: ['start'], transitionIds: [], dependsOn: ['first'],
      levelContent: { kind: 'content', mode: 'configured', levelIds: ['05', '06'], caseId: 'case-start' } }],
  };
  work.productionScopeRef = integrationScope.productionScopeRef = write('spec/third.json', nextScope);
  work.integrationScopeRef = write('final/extended.json', integrationScope);
  assert.throws(() => validateIntegrationScope(repo, work, { inspectSource: f.inspect }), /缺少生产批次系统来源：third/);
  const packPath = 'final/third-pack.json';
  const added = {
    schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, workItemId: 'new-data', workItemType: 'MODULE',
    globalState: 'COMPLETE', productionScopeRef: work.productionScopeRef, productionBatchId: 'third',
    productionDependencies: [{ batchId: 'first', workItemRef: { path: sourceRef.path } }], implementationPackageRef: { path: packPath },
  };
  freezeProductionDependencies(repo, added, f.inspect);
  assert.deepEqual(added.productionDependencies[0].workItemRef, sourceRef);
  putCoveragePackage(repo, added, { path: packPath, resultPath: 'evidence/third/unit.json', ownedPath: 'assets/third.json' });
  integrationScope.productionSources.push({ workItemRef: write('final/third.json', added), objectIds: [objectId] });
  integrationScope.systemCoverageMappings.push(...coverageMappings(repo, integrationScope, [{ packPath, objectId }]));
  work.integrationScopeRef = write('final/extended.json', integrationScope);
  assert.doesNotThrow(() => validateIntegrationScope(repo, work, { inspectSource: f.inspect }));
  const entry = f.evidence.cases.find(item => item.caseId === 'case-start');
  const actual = JSON.parse(readFileSync(join(repo, entry.evidenceRef.path), 'utf8'));
  /** 整体复验以新冻结范围为准，不能只复测本次追加的关卡。 */
  function verify(ids) {
    actual.production.evidenceRef = writeLevelRun(f, work, actual.production.evidenceRef.path, ids);
    entry.evidenceRef = write(entry.evidenceRef.path, actual);
    work.integrationEvidenceRef = write('evidence/final/result.json', f.evidence);
    validateFinalIntegration(repo, work, f.inspect);
  }
  assert.throws(() => verify(['05', '06']), /遗漏/);
  assert.doesNotThrow(() => verify(['01', '02', '03', '04', '05', '06']));
  // 不能把相同字节的另一份范围副本当作已确认的前置来源。
  const other = { ...f.source, productionScopeRef: write('spec/copy.json', f.scope) };
  added.productionDependencies[0].workItemRef = write('final/unrelated.json', other);
  assert.throws(() => assertProductionDependencies(repo, added, f.inspect), /同一冻结总范围/);
});

test('最终游戏场景与 App 页面必须覆盖完整总范围及当前版本用例', (t) => {
  for (const app of [false, true]) {
    const f = finalFixture(t, { app });
    assert.doesNotThrow(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.inspect }));
    assert.doesNotThrow(() => validateFinalIntegration(f.repo, f.work, f.inspect));
    const changed = structuredClone(f.integrationScope); changed.cases = changed.cases.filter((item) => item.caseId !== 'case-fail');
    f.work.integrationScopeRef = f.write('final/short-scope.json', changed);
    assert.throws(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.inspect }), /缺少生产行为 case-fail/);
  }
});

test('完整用例不能掩盖最终集成遗漏独立生产批次的系统来源', (t) => {
  for (const app of [false, true]) {
    const f = finalFixture(t, { app });
    assert.doesNotThrow(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.inspect }));
    const changed = structuredClone(f.integrationScope);
    const omitted = changed.systemCoverageMappings.find((item) => item.sourcePackageRef.path === 'final/previous-pack.json');
    changed.productionSources = [];
    changed.systemCoverageMappings = changed.systemCoverageMappings.filter((item) => item !== omitted);
    f.work.integrationScopeRef = f.write('final/missing-previous-scope.json', changed);
    assert.throws(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.inspect }), /缺少生产批次系统来源/);
  }
});

test('多对象批次不能由单一视觉来源或其下游消费者冒充整批完成', (t) => {
  const f = finalFixture(t, { app: true, cross: true });
  const scope = structuredClone(f.integrationScope);
  const detail = JSON.parse(readFileSync(join(f.repo, 'final/detail-source.json'), 'utf8'));
  // 详情页依旧是有效消费对象，但不再声明首批完成证据。
  delete detail.productionScopeRef;
  delete detail.productionBatchId;
  detail.visual.functionDependencies = [{ workItemRef: f.sourceRef }];
  scope.objects.find((entry) => entry.objectId === 'detail').workItemRef = f.write('final/detail-without-batch.json', detail);
  scope.productionSources.push({ workItemRef: f.sourceRef, objectIds: [f.objectId, 'detail'] });
  assert.throws(() => collectIntegrationSystemSources(f.repo, f.work, scope, f.inspect), /单个视觉来源不能代表同一批次的其他对象/);
  // 仅把来源放进详情页依赖，也不能把消费关系当作详情页已完成首批。
  scope.productionSources.pop();
  assert.throws(() => collectIntegrationSystemSources(f.repo, f.work, scope, f.inspect), /缺少生产批次系统来源：first \/ detail/);
});

test('最终场景不能缺少累计目标、篡改状态转移或引用不在清单的输出', (t) => {
  const missingTarget = finalFixture(t, { app: false });
  missingTarget.source.visual.targets.pop();
  missingTarget.integrationScope.objects[0].workItemRef = missingTarget.write('final/short-source.json', missingTarget.source);
  missingTarget.work.integrationScopeRef = missingTarget.write('final/short-scope.json', missingTarget.integrationScope);
  assert.throws(() => validateIntegrationScope(missingTarget.repo, missingTarget.work, { inspectSource: missingTarget.inspect }), /累计目标未覆盖/);

  const changed = finalFixture(t, { app: false });
  const actualPath = 'evidence/final/case-fail.json';
  const actual = JSON.parse(readFileSync(join(changed.repo, actualPath), 'utf8'));
  actual.production.transitions[0].toStateId = 'done';
  changed.evidence.cases.find((item) => item.caseId === 'case-fail').evidenceRef = changed.write(actualPath, actual);
  changed.work.integrationEvidenceRef = changed.write('evidence/final/result.json', changed.evidence);
  assert.throws(() => validateFinalIntegration(changed.repo, changed.work, changed.inspect), /状态转移身份/);

  const noLog = finalFixture(t, { app: true });
  noLog.manifest.items = noLog.manifest.items.filter((item) => item.path !== 'evidence/final/case-fail.log');
  noLog.write(noLog.work.evidenceRef.path, noLog.manifest);
  assert.throws(() => validateFinalIntegration(noLog.repo, noLog.work, noLog.inspect), /原始输出必须列入/);
});

test('最终集成不能省略其范围或参与对象绑定的生产总范围', (t) => {
  const f = finalFixture(t, { app: true });
  const bypass = { ...f.work }; delete bypass.productionScopeRef;
  assert.throws(() => validateIntegrationScope(f.repo, bypass, { inspectSource: f.inspect }), /遗漏了已声明的生产总范围/);
  delete f.integrationScope.productionScopeRef;
  bypass.integrationScopeRef = f.write('final/unscoped.json', f.integrationScope);
  assert.throws(() => validateIntegrationScope(f.repo, bypass, { inspectSource: f.inspect }), /已绑定生产总范围/);
});

test('最终组合不能换绑已冻结的显示层宿主', (t) => {
  const f = finalFixture(t, { app: true });
  f.scope.objects.push({ objectId: 'dialog', workItemType: 'DISPLAY_LAYER', hostId: f.objectId, layerType: 'modal' });
  f.scope.states.push({ stateId: 'dialog-open', objectId: 'dialog', description: '弹窗打开' });
  f.scope.steps.push({ stepId: 'show-dialog', objectIds: ['dialog'], stateIds: ['dialog-open'], precondition: '入口可用', action: '打开', expectedResult: '弹窗可见', caseId: 'case-dialog' });
  f.scope.batches[0].objectIds.push('dialog'); f.scope.batches[0].stepIds.push('show-dialog');
  const ref = f.write('spec/final-layer-scope.json', f.scope);
  f.work.productionScopeRef = ref; f.integrationScope.productionScopeRef = ref;
  f.source.productionScopeRef = ref;
  f.integrationScope.objects[0].workItemRef = f.write('final/current-source.json', f.source);
  const baseline = f.write('final/dialog-baseline.json', { objectId: 'dialog' });
  const layer = { ...f.source, workItemId: 'dialog-work', workItemType: 'DISPLAY_LAYER', visual: { objectId: 'dialog', hostId: 'other', layerType: 'modal', stage: 'V4', functionBaselineRef: baseline } };
  f.integrationScope.objects.push({ objectId: 'dialog', workItemRef: f.write('final/dialog-source.json', layer), functionBaselineRef: baseline });
  f.integrationScope.cases.push({ caseId: 'case-dialog', objectIds: ['dialog'] });
  f.work.integrationScopeRef = f.write('final/layer-scope.json', f.integrationScope);
  assert.throws(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.inspect }), /宿主或类型与总范围不一致/);
});

test('完整路径必须按冻结顺序执行，不能漏步、倒序或改变重试次数', (t) => {
  for (const steps of [
    ['start', 'retry', 'fail', 'start', 'finish'],
    ['start', 'fail', 'retry', 'finish'],
    ['start', 'fail', 'retry', 'start', 'start', 'finish'],
  ]) {
    const f = finalFixture(t, { app: false });
    const path = 'evidence/final/case-retry-path.json';
    const actual = JSON.parse(readFileSync(join(f.repo, path), 'utf8'));
    actual.production.paths[0].stepIds = steps;
    f.evidence.cases.find((item) => item.caseId === 'case-retry-path').evidenceRef = f.write(path, actual);
    f.work.integrationEvidenceRef = f.write('evidence/final/result.json', f.evidence);
    assert.throws(() => validateFinalIntegration(f.repo, f.work, f.inspect), /路径步骤顺序或重复次数/);
  }
});

test('跨页面顺序路径由当前组合的完整证据验证', (t) => {
  const f = finalFixture(t, { app: true, cross: true });
  assert.doesNotThrow(() => validateFinalIntegration(f.repo, f.work, f.inspect));
  const path = 'evidence/final/case-cross-page.json';
  const actual = JSON.parse(readFileSync(join(f.repo, path), 'utf8'));
  actual.production.paths[0].stepIds.reverse();
  f.evidence.cases.find((item) => item.caseId === 'case-cross-page').evidenceRef = f.write(path, actual);
  f.work.integrationEvidenceRef = f.write('evidence/final/result.json', f.evidence);
  assert.throws(() => validateFinalIntegration(f.repo, f.work, f.inspect), /路径步骤顺序或重复次数/);
});

test('公开 schema 认可实际范围与批次覆盖，拒绝未知字段', (t) => {
  const f = fixture(t, { app: true });
  const root = '../../skills/app-workflow-control/schemas/';
  const ajv = new Ajv2020({ strict: false });
  const scope = ajv.compile(JSON.parse(readFileSync(new URL(`${root}production-scope.schema.json`, import.meta.url), 'utf8')));
  const coverage = ajv.compile(JSON.parse(readFileSync(new URL(`${root}production-coverage.schema.json`, import.meta.url), 'utf8')));
  assert.equal(scope(f.scope), true, JSON.stringify(scope.errors));
  assert.equal(coverage(f.coverage), true, JSON.stringify(coverage.errors));
  assert.equal(scope({ ...f.scope, misspelled: true }), false);
  const game = fixture(t, { levels: true });
  game.coverage.cases[0].levelIds = ['01'];
  assert.equal(scope(game.scope), true, JSON.stringify(scope.errors));
  assert.equal(coverage(game.coverage), true, JSON.stringify(coverage.errors));
  game.scope.batches[0].levelContent.levelIds.push('05');
  assert.equal(scope(game.scope), false);
  game.scope.batches[0].levelContent.levelIds = [];
  game.coverage.cases[0].levelIds.push('01');
  assert.equal(scope(game.scope), false);
  assert.equal(coverage(game.coverage), false);
});
