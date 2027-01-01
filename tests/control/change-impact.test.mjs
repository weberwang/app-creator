/** 修改前按影响范围决定动作。只核验控制器、文件与阶段，不以截图推断视觉结论。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { freezeTarget } from './target-fixture.mjs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { assessChange, advanceVisual, initializeWork, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { buildChangeScope } from '../../skills/app-workflow-control/scripts/runtime/change-scope.mjs';
import { recordReferenceLocations } from '../../skills/app-workflow-control/scripts/runtime/change-peers.mjs';
import { groupChangeScope } from '../../skills/app-workflow-control/scripts/runtime/change-groups.mjs';
import { assertDisplayAssessment, DISPLAY_CHECKS } from '../../skills/app-workflow-control/scripts/runtime/change-display.mjs';
import { assertRetainedSources, assertRevisionDelivery, assertRevisionGroups, assertRevisionOwnership } from '../../skills/app-workflow-control/scripts/runtime/change-boundary.mjs';
import { confirmRevisionImpact, readRevisionImpact, revisionEditIds } from '../../skills/app-workflow-control/scripts/runtime/change-assessment.mjs';
import { checkGroupCoverage } from '../../skills/app-workflow-control/scripts/runtime/module-production.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { approvePlan, moduleDecision } from './module-phase-fixture.mjs';

/** 参与本测的工程和文件均位于隔离目录。 */
async function fixture(t, type = 'PAGE') {
  const result = await createFixture({ id: 'host', type });
  t.after(() => rm(result.repo, { recursive: true, force: true }));
  const { repo, workPath } = result;
  return { ...result, binding: { repo, workItem: workPath }, work: await readWork(repo, workPath) };
}

/** 分开维护每个文件，只有明确测试共享来源时才覆盖默认值。 */
function group(id, states = ['ready'], dependsOn = [], fields = {}) {
  return { id, stateIds: states, name: '分组 ' + id, kind: 'ui', dependsOn,
    sourceRef: { path: 'lib/' + id + '.dart' }, ...fields };
}

/** 从声明反推状态组合，使测试只需关心真实发生变化的约束。 */
function grouped(groups) {
  const states = new Set(groups.flatMap(row => row.stateIds));
  return { groups, states: [...states].map(stateId => ({
    stateId, groupIds: groups.filter(row => row.stateIds.includes(stateId)).map(row => row.id),
  })) };
}

/** 视觉调整与复验项目互补，空调整清单表示保留全部布局目标。 */
function display(...adjust) {
  return { adjust, verify: DISPLAY_CHECKS.filter(item => !adjust.includes(item)), reason: '窄屏验证最长文案、底栏和宿主间距' };
}

test('替换美术文件能跨互斥状态追踪共享消费者，且不因替换字节改变依赖范围', async t => {
  const { repo, workPath, work } = await fixture(t);
  const path = await put(repo, 'assets/star.png', '第一版');
  const art = [{ kind: 'asset', target: '星星', assetRef: await frozenReview(repo, path) }];
  const data = grouped([group('lobby', ['home'], [], { art }), group('award', ['end'], [], { art }), group('other', ['options'])]);
  const spec = { paths: [path], reason: '替换星星图片，检查两个入口的比例' };
  const preview = buildChangeScope(repo, workPath, work, spec, data);
  assert.deepEqual(preview.directGroupIds, ['lobby', 'award']);
  assert.deepEqual(preview.displayChecks, DISPLAY_CHECKS);
  const byGroup = { groupIds: ['lobby'], reason: spec.reason };
  const inferred = buildChangeScope(repo, workPath, work, byGroup, data);
  assert.deepEqual(inferred.groupIds, ['lobby', 'award']);
  assert.deepEqual(inferred.groups[1].relations, ['shared-source']);
  assert.ok(inferred.files.some(file => file.path === path));
  await put(repo, path, '第二版');
  assert.equal(buildChangeScope(repo, workPath, work, byGroup, data).basisVersion, inferred.basisVersion);
});

test('百步流程的局部修改只检查同屏邻居和父级，父级确需联动时追到全部消费者', async t => {
  const { repo } = await fixture(t);
  const steps = Array.from({ length: 100 }, (_, index) => 'step-' + index);
  const data = grouped([group('shell', steps), ...steps.map(id => group(id, [id], ['shell'])),
    group('tips', ['step-9']), group('bar', ['step-4'], [], { layoutPeers: ['step-9'] })]);
  const partial = groupChangeScope(repo, data, ['step-9']);
  assert.deepEqual(partial.groupIds, ['shell', 'step-9', 'tips', 'bar']);
  assert.deepEqual(partial.stateIds, ['step-9']);
  assert.ok(partial.groups[0].relations.includes('dependency'));
  assert.ok(partial.groups[3].relations.includes('layout-peer'));
  const all = groupChangeScope(repo, data, ['step-9'], ['shell']);
  assert.equal(all.groupIds.length, 103);
  assert.deepEqual(all.stateIds, steps);
  assert.throws(() => groupChangeScope(repo, data, ['step-9'], ['step-5']), /超出/);
  assert.throws(() => groupChangeScope(repo, data, ['missing']), /未知修改组/);
  const proposed = groupChangeScope(repo, data, ['step-9'], [], ['step-5']);
  assert.deepEqual(proposed.groups.find(item => item.id === 'step-5').relations, ['declared']);
});

test('跨状态双向锚点不引入生产环路，禁止自身、未知、重复或非显示组', () => {
  const data = grouped([group('start', ['first'], [], { layoutPeers: ['end'] }),
    group('end', ['last'], ['start'], { layoutPeers: ['start'] }), group('rules', [], [], { kind: 'logic' })]);
  const plan = { entries: data.states.map(row => ({ kind: 'state', id: row.stateId })) };
  assert.deepEqual(checkGroupCoverage(plan, data), [['start', 'rules'], ['end']]);
  for (const peers of [['start'], ['unknown'], ['rules'], ['end', 'end'], [], 'end']) {
    data.groups[0].layoutPeers = peers;
    assert.throws(() => checkGroupCoverage(plan, data), /layoutPeers/);
  }
});

test('多场景数据、玩法、HUD 与共用事件按实际关系联动，保留无关关卡', async t => {
  const { repo } = await fixture(t);
  const data = grouped([
    group('level-a', [], [], { kind: 'data', sceneIds: ['island'] }),
    group('spawn', [], [], { kind: 'data', sceneIds: ['island'] }),
    group('world', ['play'], ['level-a'], { kind: 'world', targetIds: ['board'], feedbackEvents: [{ functionId: 'award' }] }),
    group('hud', ['play'], [], { kind: 'hud' }),
    group('result', ['won'], [], { feedbackEvents: [{ functionId: 'award' }] }),
    group('alternate', ['replay'], [], { kind: 'world', targetIds: ['board'] }),
    group('level-b', [], [], { kind: 'data', sceneIds: ['tower'] }),
  ]);
  const impact = groupChangeScope(repo, data, ['level-a']);
  assert.deepEqual(impact.groupIds, ['level-a', 'spawn', 'world', 'hud', 'result', 'alternate']);
  assert.deepEqual(impact.stateIds, ['play']);
  assert.deepEqual(impact.groups.slice(1).map(row => row.relations[0]), ['same-scene', 'consumer', 'same-state', 'same-function', 'same-target']);
});

test('明确复验在消费者处停止，保留同场景旁支仍锁定来源，生产时重查新增依赖', async t => {
  const { repo, workPath, work } = await fixture(t);
  const data = { workItemId: work.workItemId, ...grouped([
    group('source', ['start'], [], { sceneIds: ['home'] }), group('adapter', ['load'], ['source']),
    group('leaf', ['done'], ['adapter']), group('side', ['help'], [], { sceneIds: ['home'] }),
  ]) };
  for (const row of data.groups) row.sourceRef = await frozenReview(repo, await put(repo, row.sourceRef.path));
  work.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'groups.json', data));
  await putJson(repo, '.workflow-control/work-items/peer.json', {
    workItemId: 'peer', workItemType: 'MODULE', projectId: work.projectId, stack: work.stack, allowedPaths: ['lib/side.dart'],
  });
  const spec = { scope: 'production', reason: '调整加载数据', groupIds: ['source'] };
  /** 模拟锁内按当前文件和当前判断重新定位所有消费方。 */
  const preview = () => buildChangeScope(repo, workPath, work, spec, data);
  /** 仅确认影响范围，不写入任何工作项。 */
  const confirm = () => confirmRevisionImpact(repo, workPath, work, spec, data);
  const initial = preview();
  assert.deepEqual(initial.groupIds, ['source', 'adapter', 'leaf', 'side']);
  assert.deepEqual(initial.relatedWorkItems.map(peer => peer.workItemId), ['peer']);
  const verify = { action: 'verify', groupIds: ['adapter'], reason: '复验转换结果，输出结构未变' };
  const keep = { action: 'keep', groupIds: ['side'], reason: '只共用场景，帮助面板不读取加载结果' };
  spec.assessment = { basisVersion: initial.basisVersion, decisions: [verify, keep], display: display() };
  const limited = preview();
  assert.deepEqual(limited.groupIds, ['source', 'adapter', 'side']);
  assert.deepEqual(limited.stateIds, ['start', 'load']);
  assert.deepEqual(limited.relatedWorkItems, []);
  assert.throws(confirm, /重新执行 assess-change/);
  spec.assessment.basisVersion = limited.basisVersion;
  const { impact } = confirm();
  assert.deepEqual([...revisionEditIds(impact)], ['source']);
  impact.archiveRef = await frozenReview(repo, await putJson(repo, 'archive.json', {
    retainedSources: data.groups.slice(1).map(row => row.sourceRef),
  }));
  assert.doesNotThrow(() => assertRevisionGroups(repo, impact, data));
  const next = structuredClone(data);
  next.groups[0].layoutPeers = ['side'];
  assert.throws(() => assertRevisionGroups(repo, impact, next), /keep.*side/);
  next.groups[0] = { ...data.groups[0], sourceRef: data.groups[3].sourceRef };
  assert.throws(() => assertRevisionGroups(repo, impact, next), /keep.*side/);
  verify.action = 'modify';
  assert.deepEqual(preview().groupIds, initial.groupIds);
  verify.action = 'keep';
  assert.throws(preview, /keep.*adapter/);
  verify.action = 'verify';
  keep.reason = ' ';
  assert.throws(preview, /说明原因/);
  keep.reason = '帮助页面仅共用场景';
  await put(repo, 'lib/side.dart', '预览后变化');
  assert.doesNotThrow(confirm);
  await rm(join(repo, 'lib/side.dart'));
  assert.throws(preview, /keep.*生产源/);
});

test('显示六项须逐项判断，禁止只写一句无影响或漏掉尺寸和命中', () => {
  assert.doesNotThrow(() => assertDisplayAssessment({ display: display('size', 'position') }, true));
  assert.doesNotThrow(() => assertDisplayAssessment({ noDisplayReason: '内部计数，调用协议不变' }, false));
  for (const value of [undefined, {}, { noDisplayReason: '无' }, { display: { ...display(), verify: ['layout'] } },
    { display: { ...display(), adjust: ['input'] } }, { display: { ...display(), reason: ' ' } },
    { display: display(), noDisplayReason: '冲突' }]) assert.throws(() => assertDisplayAssessment(value, true), /display/);
});

test('显示层改动可从 CLI 只读识别宿主和同宿主层，忽略无关项目和未绑定的其他页面', async t => {
  const { repo, work } = await fixture(t);
  let path;
  for (const id of ['confirm', 'tips', 'other']) {
    const result = await initializeWork({ repo, args: { id, type: 'DISPLAY_LAYER', stack: work.stack, objective: '核对弹层宿主',
      'host-id': id === 'other' ? 'unused' : work.visual.objectId, 'layer-type': 'modal', 'project-id': work.projectId } });
    if (id === 'confirm') path = result.metadata.workItemPath;
  }
  await putJson(repo, '.workflow-control/work-items/unrelated.json', { ...work, projectId: 'unrelated' });
  const spec = await putJson(repo, 'change.json', { reason: '增加弹层标题，检查底部操作区', paths: ['lib/dialog.dart'] });
  const file = join(repo, path);
  const before = await readFile(file, 'utf8');
  const command = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [command, 'assess-change', '--repo', repo, '--work-item', path, '--spec', spec], { encoding: 'utf8' }));
  assert.equal(result.status, 'PASS');
  assert.equal(result.changed, false);
  assert.equal(await readFile(file, 'utf8'), before);
  const { impact } = result.metadata;
  assert.equal(impact.hostId, work.visual.objectId);
  assert.deepEqual(impact.displayChecks, DISPLAY_CHECKS);
  assert.deepEqual(impact.relatedWorkItems.map(item => item.relations), [['host'], ['same-host']]);
  assert.deepEqual(impact.files, [{ path: 'lib/dialog.dart', exists: false }]);
  assert.match(result.next.join(' '), /宿主.*尺寸.*位置/);
  assert.equal(result.next.join(' ').match(/沿用阶段 1–4/gu)?.length, 1);
  assert.match(result.next.join(' '), /模块 V1.*V2.*V3/);
});

test('普通模块可按工程路径预览执行单元和跨模块消费关系，尚未建立生产分组也可使用', async t => {
  const { repo, work, workPath, binding } = await fixture(t, 'MODULE');
  work.implementationPackageRef = { path: await putJson(repo, 'implementation.json', {
    workItemId: work.workItemId,
    executionUnits: [{ unitId: 'data', type: 'MODULE', paths: ['lib/data/**'] }, { unitId: 'ui', type: 'PAGE', paths: ['lib/view.dart'] }],
    systemCoverage: { modules: [
      { moduleId: 'view', implementationUnitIds: ['ui'], dependsOn: ['store'], verifications: [{ unitId: 'ui', command: '检查状态' }] },
      { moduleId: 'store', implementationUnitIds: ['data'], dependsOn: [], verifications: [] },
    ] },
  }) };
  await putJson(repo, workPath, work);
  const spec = await putJson(repo, 'change.json', { reason: '更新持久化字段', paths: ['lib/data/model.dart'] });
  const { impact } = assessChange({ ...binding, spec }).metadata;
  assert.deepEqual(impact.unitIds, ['data']);
  assert.deepEqual(impact.modules.map(row => row.relation), ['consumer', 'direct']);
  assert.equal(impact.displayRequired, true);
  assert.deepEqual(impact.groupIds, []);
  const pack = await readWork(repo, work.implementationPackageRef.path);
  delete pack.executionUnits[0].paths;
  pack.executionUnits[0].sequence = 1;
  pack.executionUnits[0].resultPath = await putJson(repo, 'result.json', { schemaVersion: '1.0', status: 'PASS', exitCode: 0,
    unitId: 'data', sequence: 1, workItemId: work.workItemId, stack: work.stack, implementationPackageRef: work.implementationPackageRef.path,
    files: ['lib/shared/session.dart'], deletedFiles: ['lib/data/model.dart'] });
  await putJson(repo, work.implementationPackageRef.path, pack);
  for (const path of ['lib/shared/session.dart', 'lib/data/model.dart']) {
    await putJson(repo, spec, { reason: '核对共享状态调用方', paths: [path] });
    const actual = assessChange({ ...binding, spec }).metadata.impact;
    assert.deepEqual(actual.unitIds, ['data']);
    assert.deepEqual(actual.modules.map(row => row.relation), ['consumer', 'direct']);
  }
  for (const paths of [[], ['../outside'], ['lib//test.dart', 'lib/test.dart']]) {
    await putJson(repo, spec, { reason: '核对路径', paths });
    assert.throws(() => assessChange({ ...binding, spec }), /groupIds|项目根|不能包含|不重复/);
  }
});

test('记录反查列全重复引用，跨文件环只展开一次，正文提到同名文件不算引用', async t => {
  const { repo } = await fixture(t, 'MODULE');
  const source = '.workflow-control/records/rules.json';
  const records = new Map([
    ['a.json', { '规则/重试~次数': { path: source }, items: [{ sourceRef: { path: source } }], workItemPath: 'b.json' }],
    ['b.json', { linkedRefs: ['a.json'] }],
    ['other.json', { description: source, pointer: { path: 'rules.json' } }],
  ]);
  assert.deepEqual(recordReferenceLocations(repo, [source], records), [
    { path: 'a.json', field: '/规则~1重试~0次数/path', sourcePath: source },
    { path: 'a.json', field: '/items/0/sourceRef/path', sourcePath: source },
    { path: 'b.json', field: '/linkedRefs/0', sourcePath: 'a.json' },
    { path: 'a.json', field: '/workItemPath', sourcePath: 'b.json' },
  ]);
  assert.deepEqual(recordReferenceLocations(repo, ['docs/no-consumers.md'], records), []);
});

test('规则路径反查直接模块、间接消费者和共用文档的工作项，纯文档同步不生成修订', async t => {
  const { repo, work, workPath, binding } = await fixture(t, 'MODULE');
  const path = await put(repo, 'docs/retry.md', '最多三次');
  const pack = {
    workItemId: work.workItemId,
    executionUnits: ['store', 'api', 'other'].map(unitId => ({ unitId, paths: ['lib/' + unitId + '.dart'] })),
    systemCoverage: { modules: ['store', 'api', 'other'].map(moduleId => ({
      moduleId, status: 'implement', implementationUnitIds: [moduleId], dependsOn: moduleId === 'api' ? ['store'] : [],
      verifications: [], designRefs: moduleId === 'store' ? [{ path }] : [],
    })) },
  };
  work.implementationPackageRef = { path: await putJson(repo, 'pack.json', pack) };
  await putJson(repo, workPath, work);
  await putJson(repo, '.workflow-control/work-items/peer.json', {
    projectId: work.projectId, stack: work.stack, workItemId: 'peer', workItemType: 'MODULE',
    implementationPackageRef: { path: await putJson(repo, 'peer.json', { ...pack, workItemId: 'peer' }) },
  });
  const spec = await putJson(repo, 'change.json', { paths: [path], reason: '同步重试说明' });
  const before = await readFile(join(repo, workPath));
  const first = assessChange({ ...binding, spec });
  const impact = first.metadata.impact;
  assert.equal(impact.documentsOnly, true);
  // 同一规则被多个实施包消费时，改前须同时定位各包中的字段和继续引用这些包的工作项。
  assert.deepEqual(impact.recordReferences, [
    { path: 'pack.json', field: '/systemCoverage/modules/0/designRefs/0/path', sourcePath: path },
    { path: 'peer.json', field: '/systemCoverage/modules/0/designRefs/0/path', sourcePath: path },
    { path: workPath, field: '/implementationPackageRef/path', sourcePath: 'pack.json' },
    { path: '.workflow-control/work-items/peer.json', field: '/implementationPackageRef/path', sourcePath: 'peer.json' },
  ]);
  assert.match(first.next.join(' '), /写入前列全.*同步相关文件后回查/);
  assert.deepEqual(impact.modules.map(row => [row.moduleId, row.relation, row.paths]),
    [['store', 'direct', ['lib/store.dart']], ['api', 'consumer', ['lib/api.dart']]]);
  assert.deepEqual(impact.relatedWorkItems.map(row => row.relations), [['shared-document']]);
  assert.ok(impact.impactPlan.rows.every(row => ['sync', 'verify'].includes(row.action)));
  assert.match(first.next.join(' '), /无需登记新轮次/);
  await put(repo, path, '允许重试三次');
  assert.equal(assessChange({ ...binding, spec }).metadata.impact.basisVersion, impact.basisVersion);
  assert.deepEqual(await readFile(join(repo, workPath)), before);
  assert.deepEqual(await readWork(repo, 'pack.json'), pack);
  await putJson(repo, spec, { paths: [path, 'lib/store.dart'], reason: '同时修改实现' });
  assert.equal(assessChange({ ...binding, spec }).metadata.impact.documentsOnly, undefined);
  // 另一工作项把同一材料当作证据时，不能再建议直接覆盖。
  pack.systemCoverage.modules[0].evidenceRefs = [{ path }];
  await putJson(repo, 'peer.json', { ...pack, workItemId: 'peer' });
  await putJson(repo, spec, { paths: [path], reason: '核对关联依据' });
  const conflict = assessChange({ ...binding, spec }).metadata.impact;
  assert.equal(conflict.documentsOnly, undefined);
  assert.deepEqual(conflict.relatedWorkItems[0].relations, ['frozen-document']);
  assert.ok(conflict.impactPlan.rows.some(row => row.action === 'pending' && row.reason.includes('冻结依据')));
});

test('扩大联动必须重新评估，遗漏或重复判断、修改未关联组、依据过期均不能登记', async t => {
  const { repo, work, workPath } = await fixture(t);
  const data = grouped([group('parent', ['a', 'b']), group('a', ['a'], ['parent']), group('b', ['b'], ['parent'])]);
  const spec = { scope: 'production', reason: '文案加长', groupIds: ['a'] };
  /** 每次使用相同工作项模拟锁内重算，检查修改前后的摘要边界。 */
  const preview = () => buildChangeScope(repo, workPath, work, spec, data);
  /** 只做候选校验，失败不写入任何工作记录。 */
  const confirm = () => confirmRevisionImpact(repo, workPath, work, spec, data);
  const sync = { groupIds: ['parent'], action: 'modify', reason: '需要增高父级' };
  const verify = { groupIds: ['b'], action: 'verify', reason: '第二步内容较短，复验父级撑高后的间距' };
  spec.assessment = { basisVersion: preview().basisVersion, display: display('size') };
  assert.throws(confirm, /尚未判断关联组/);
  spec.assessment.decisions = [sync];
  assert.throws(confirm, /重新执行 assess-change/);
  spec.assessment.basisVersion = preview().basisVersion;
  assert.throws(confirm, /尚未判断关联组.*b/);
  spec.assessment.decisions.push(verify);
  assert.deepEqual(confirm().impact.groupIds, ['parent', 'a', 'b']);
  for (const extra of [verify, { ...verify, groupIds: ['a'] }, { ...verify, groupIds: ['absent'] }]) {
    spec.assessment.decisions.push(extra);
    assert.throws(confirm, /重复、越界/);
    spec.assessment.decisions.pop();
  }
  await put(repo, 'lib/a.dart', '源文件内容改变');
  assert.throws(confirm, /重新执行 assess-change/);
  spec.assessment.basisVersion = preview().basisVersion;
  work.revision++;
  assert.throws(confirm, /重新执行 assess-change/);
});

test('跨工作项引用按两个方向核对，显示消费者不能用纯后台理由跳过，手工补充项必须同项目', async t => {
  const { repo, work, workPath } = await fixture(t, 'MODULE');
  const data = grouped([group('loader', [], [], { kind: 'logic' })]);
  const spec = { scope: 'implementation', reason: '调整数据返回', groupIds: ['loader'] };
  const consumer = { workItemId: 'view', stack: work.stack, projectId: work.projectId, workItemType: 'PAGE',
    visual: { objectId: 'view', functionDependencies: [{ workItemRef: { path: workPath } }] } };
  const path = await putJson(repo, '.workflow-control/work-items/view.json', consumer);
  const source = await putJson(repo, 'shared/service.json', { ...consumer, visual: undefined, stack: 'nodejs', workItemType: 'MODULE', workItemId: 'source' });
  spec.relatedWorkItemPaths = [source];
  /** 当前业务经由界面消费，跨栈工作项只登记影响，不从本工作项写入。 */
  const preview = () => buildChangeScope(repo, workPath, work, spec, data);
  /** 校验同一份计划对新消费方或更新版本是否仍然有效。 */
  const confirm = () => confirmRevisionImpact(repo, workPath, work, spec, data);
  assert.deepEqual(preview().relatedWorkItems.map(item => item.workItemId), ['view', 'source']);
  spec.assessment = { basisVersion: preview().basisVersion, noDisplayReason: '后台变化' };
  assert.throws(confirm, /尚未判断关联工作项/);
  spec.assessment.relatedWorkItems = [source, path].map(workItemPath => ({ workItemPath, action: 'verify', reason: '检查已有字段映射' }));
  assert.throws(confirm, /涉及显示/);
  delete spec.assessment.noDisplayReason;
  spec.assessment.display = display('position');
  assert.throws(confirm, /关联显示工作项列为同步修改/);
  spec.assessment.relatedWorkItems[1].action = 'modify';
  assert.equal(confirm().impact.scope, 'implementation');
  spec.assessment.display = display();
  assert.doesNotThrow(confirm);
  await putJson(repo, path, { ...consumer, revision: 2 });
  assert.throws(confirm, /重新执行 assess-change/);
  await putJson(repo, source, { ...consumer, projectId: 'other' });
  assert.throws(preview, /同一项目/);
});

test('实际消费关系持续向下游传播，只有选择同步才展开邻层使用方，循环只处理一次', async t => {
  const { repo, work, workPath } = await fixture(t);
  const project = { projectId: work.projectId, stack: work.stack, workItemType: 'MODULE' };
  const layer = await putJson(repo, '.workflow-control/work-items/panel.json', {
    ...project, workItemId: 'panel', workItemType: 'DISPLAY_LAYER', visual: { hostId: work.visual.objectId, objectId: 'panel' },
  });
  const other = await putJson(repo, '.workflow-control/work-items/other.json', {
    ...project, workItemId: 'other', productionDependencies: [{ workItemRef: { path: layer } }],
  });
  const view = await putJson(repo, '.workflow-control/work-items/view.json', {
    ...project, workItemId: 'view', workItemType: 'PAGE',
    visual: { functionDependencies: [{ workItemRef: { path: './' + workPath } }] },
  });
  const report = await putJson(repo, 'scope.json', { systemSources: [{ workItemRef: { path: view } }] });
  const integration = await putJson(repo, '.workflow-control/work-items/integration.json', {
    ...project, workItemType: 'INTEGRATION', workItemId: 'integration', integrationScopeRef: await frozenReview(repo, report),
  });
  const spec = { paths: ['lib/host.dart'], reason: '调整宿主组件尺寸' };
  /** 检查预览本身的候选清单，不提前写入任何修改。 */
  const preview = () => buildChangeScope(repo, workPath, work, spec);
  const initial = preview();
  assert.deepEqual(initial.relatedWorkItems.map(row => row.workItemPath), [integration, layer, view]);
  const decision = { workItemPath: view, action: 'verify', reason: '复验显示结果，集成接口不变' };
  spec.assessment = { relatedWorkItems: [decision] };
  assert.deepEqual(preview().relatedWorkItems.map(row => row.workItemPath), [layer, view]);
  decision.action = 'keep';
  assert.throws(preview, /keep.*view/);
  decision.workItemPath = layer;
  assert.throws(preview, /keep.*panel/);
  // 复验截断的是单条路径，仍须覆盖经其他变化直接到达的集成使用方。
  decision.action = 'verify';
  decision.workItemPath = view;
  const record = await readWork(repo, integration);
  await putJson(repo, integration, { ...record, productionDependencies: [{ workItemRef: { path: workPath } }] });
  assert.deepEqual(preview().relatedWorkItems.map(row => row.workItemPath), [integration, layer, view]);
  await putJson(repo, integration, record);
  spec.assessment = { relatedWorkItems: [{ workItemPath: layer, action: 'modify', reason: '同步调整弹层位置' }] };
  const expanded = preview();
  assert.notEqual(expanded.basisVersion, initial.basisVersion);
  assert.deepEqual(expanded.relatedWorkItems.map(row => row.workItemPath), [integration, other, layer, view]);
  const old = await readWork(repo, layer);
  await putJson(repo, layer, { ...old, productionDependencies: [{ workItemRef: { path: other } }] });
  assert.equal(preview().relatedWorkItems.length, 4);
});

test('同宿主独立旁支可保留，兼为实际消费者、共享源或缺失冻结依据时不得保留', async t => {
  const { repo, work, workPath } = await fixture(t);
  const project = { projectId: work.projectId, stack: work.stack, workItemType: 'DISPLAY_LAYER' };
  const layer = { ...project, workItemId: 'dialog', visual: { objectId: 'dialog', hostId: work.visual.objectId } };
  const path = await putJson(repo, '.workflow-control/work-items/dialog.json', layer);
  const peer = { ...project, workItemId: 'tips', visual: { objectId: 'tips', hostId: work.visual.objectId } };
  const tips = await putJson(repo, '.workflow-control/work-items/tips.json', peer);
  const data = grouped([group('button')]);
  const spec = { scope: 'implementation', reason: '纠正按钮命中区域', groupIds: ['button'] };
  const preview = buildChangeScope(repo, path, layer, spec, data);
  spec.assessment = { basisVersion: preview.basisVersion, display: display(), relatedWorkItems: [
    { workItemPath: workPath, action: 'verify', reason: '复验宿主点击与键盘焦点' },
    { workItemPath: tips, action: 'keep', reason: '独立提示与对话框互斥，未共享点击区域' },
  ] };
  /** 每次在相同计划下重查当前的工作项依赖。 */
  const confirm = () => confirmRevisionImpact(repo, path, layer, spec, data);
  assert.equal(confirm().impact.assessment.relatedWorkItems[1].action, 'keep');
  await putJson(repo, tips, { ...peer, productionDependencies: [{ workItemRef: { path } }] });
  assert.throws(confirm, /keep.*tips/);
  await putJson(repo, tips, { ...peer, allowedPaths: ['lib/button.dart'] });
  assert.throws(confirm, /keep.*tips/);
  await putJson(repo, tips, { ...peer, productionGroupsRef: { path: 'missing.json' } });
  assert.throws(confirm, /关联生产分组/);
});

test('生产前出现新同屏约束要补评，不能仅通过调整状态表悄悄扩展到其他组', async t => {
  const { repo, work } = await fixture(t);
  const data = { workItemId: work.workItemId, ...grouped([group('a', ['first']), group('b', ['second'])]) };
  const previousGroupsRef = await frozenReview(repo, await putJson(repo, 'groups.json', data));
  const archiveRef = await frozenReview(repo, await putJson(repo, 'archive.json', { retainedSources: [data.groups[1].sourceRef] }));
  const revision = { scope: 'production', groupIds: ['a'], previousGroupsRef, archiveRef,
    assessment: { directGroupIds: ['a'], decisions: [] } };
  data.groups[0].stateIds.push('second');
  data.states[1].groupIds.push('a');
  assert.throws(() => assertRevisionGroups(repo, revision, data), /新增关联组尚未评估 b/);
  revision.groupIds.push('b');
  revision.assessment.decisions.push({ groupIds: ['b'], action: 'verify', reason: '保留既有布局，复验同屏组合' });
  assert.doesNotThrow(() => assertRevisionGroups(repo, revision, data));
});

test('共享文件原地修改不要求重做其他组件，复验组的独立源与叠放顺序仍受保护', async t => {
  const { repo, work } = await fixture(t);
  const shared = group('one');
  const data = { workItemId: work.workItemId, ...grouped([shared, group('two', ['ready'], [], { sourceRef: { ...shared.sourceRef } }), group('three')]) };
  const ref = await frozenReview(repo, await putJson(repo, 'previous.json', data));
  const archiveRef = await frozenReview(repo, await putJson(repo, 'archive.json', { retainedSources: [data.groups[2].sourceRef] }));
  const revision = { scope: 'production', groupIds: ['one', 'two', 'three'], previousGroupsRef: ref, archiveRef,
    assessment: { directGroupIds: ['one'], decisions: [{ action: 'verify', groupIds: ['two', 'three'] }] } };
  const next = structuredClone(data);
  assert.equal(next.groups[0].sourceRef.path, next.groups[1].sourceRef.path);
  assert.doesNotThrow(() => assertRevisionGroups(repo, revision, next));
  next.groups[1].name = '偷换组件';
  assert.throws(() => assertRevisionGroups(repo, revision, next), /超出本轮生产组范围/);
  next.groups[1].name = data.groups[1].name;
  next.states[0].groupIds.reverse();
  assert.throws(() => assertRevisionGroups(repo, revision, next), /超出本轮状态组合/);
  work.moduleRevision = revision;
  work.productionGroupsRef = ref;
  /** 模拟工程计划仅声明本轮可写路径。 */
  const check = path => assertRevisionOwnership(repo, work, { executionUnits: [{ unitId: 'u', paths: [path] }] });
  assert.doesNotThrow(() => check(shared.sourceRef.path));
  assert.throws(() => check('lib/**'), /不可修改未授权生产组 three/);
  const unit = { unitId: 'u' };
  assert.doesNotThrow(() => assertRevisionDelivery(repo, work, unit, { files: [shared.sourceRef.path] }));
  assert.throws(() => assertRevisionDelivery(repo, work, unit, { files: ['lib/three.dart'] }), /不可修改未授权生产组 three/);
  assert.throws(() => assertRevisionDelivery(repo, work, unit, { files: [], deletedFiles: ['lib/three.dart'] }), /不可修改未授权生产组 three/);
});

test('V4 修改意见先评估再落盘，按原 V1 返修、复验和确认，过期决定与归档不能串轮', async t => {
  const context = await fixture(t);
  const { repo, workPath, binding } = context;
  await prepareFormalVisualFixture(context);
  await approvePlan(repo, workPath);
  const work = await readWork(repo, workPath);
  const data = { schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual.modulePlanRef,
    noAssetsReason: '原生控件', ...grouped([group('dialog'), group('button', ['ready'], ['dialog']), group('header')]) };
  data.groups[0].entryKeys = ['step:enter'];
  for (const row of data.groups) {
    row.art = [];
    row.sourceRef = await frozenReview(repo, await put(repo, row.sourceRef.path));
  }
  await advanceVisual({ ...binding, to: 'V3', groups: await freezeTarget(binding, await putJson(repo, 'groups.json', data)) });
  // 原轮次 V3 已经合法实现标题，新一轮复验须保留这个版本，而非退回 V2 的源文件。
  const title = data.groups[2].sourceRef.path;
  data.groups[2].sourceRef = await frozenReview(repo, await put(repo, title, '已实现标题'));
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  const before = await readWork(repo, workPath);
  const old = await moduleDecision(repo, workPath, 'V4', '按钮文案变长');
  const change = { scope: 'production', reason: '增加确认按钮文案', groupIds: ['button'] };
  // 新增文件还没有生产组，只提示本模块内的处理入口，不撤回已确认的项目依据。
  const addition = await putJson(repo, 'addition.json', { reason: '补充模块异常分支', paths: ['lib/new-state.dart'] });
  const preview = assessChange({ ...binding, spec: addition });
  assert.match(preview.next.join(' '), /沿用阶段 1–4.*当前模块.*V1 或 V2/);
  assert.doesNotMatch(preview.next.join(' '), /revise-module/);
  assert.deepEqual(await readWork(repo, workPath), before);
  const spec = await putJson(repo, 'change.json', change);
  const wrongStage = { ...change, scope: 'implementation' };
  const early = await putJson(repo, 'implementation-change.json', wrongStage);
  wrongStage.assessment = { basisVersion: assessChange({ ...binding, spec: early }).metadata.impact.basisVersion,
    display: display('position'), decisions: [{ groupIds: ['dialog', 'header'], action: 'verify', reason: '保留宿主' }] };
  // 即使几何不变，单独换色、换字或更改适配目标也要先更新设计稿。
  for (const key of ['position', 'appearance', 'adaptation']) {
    wrongStage.assessment.display = display(key);
    await putJson(repo, early, wrongStage);
    await assert.rejects(reviseModule({ ...binding, spec: early }), /production 返回 V2.*设计稿/);
  }
  const proposal = assessChange({ ...binding, spec });
  assert.match(proposal.next.join(' '), /revise-module/);
  assert.deepEqual(proposal.metadata.impact.groupIds, ['dialog', 'button', 'header']);
  change.assessment = { basisVersion: proposal.metadata.impact.basisVersion, display: display('layout', 'size', 'position'),
    decisions: [{ action: 'modify', groupIds: ['dialog'], reason: '按钮换行需要撑高对话框并下移底栏' }] };
  await putJson(repo, spec, change);
  await assert.rejects(reviseModule({ ...binding, spec }), /尚未判断关联组/);
  assert.deepEqual(await readWork(repo, workPath), before);
  assert.equal(existsSync(join(repo, before.evidenceRoot, 'revision-' + (before.revision + 1) + '.json')), false);
  change.assessment.decisions.push({ action: 'keep', groupIds: ['header'], reason: '标题独立占位，与按钮和对话框没有锚定或重叠' });
  await putJson(repo, spec, change);
  await reviseModule({ ...binding, spec });
  const revised = loadWork(repo, workPath);
  assert.equal(revised.visual.stage, 'V2');
  const resumed = assessChange({ ...binding, spec });
  assert.deepEqual(resumed.metadata.impact.groupIds, proposal.metadata.impact.groupIds);
  assert.notEqual(resumed.metadata.impact.basisVersion, proposal.metadata.impact.basisVersion);
  assert.deepEqual(revised.modulePlanDecisionRef, before.modulePlanDecisionRef);
  const schema = JSON.parse(await readFile(new URL('../../skills/app-workflow-control/schemas/work-item.schema.json', import.meta.url), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.ok(validate(revised), JSON.stringify(validate.errors));
  const bad = structuredClone(revised);
  bad.moduleRevision.assessment.decisions[1].action = 'modify';
  assert.throws(() => readRevisionImpact(repo, bad), /归档/);
  bad.moduleRevision.assessment.decisions[1].action = 'keep';
  bad.moduleRevision.assessment.display.adjust = ['layout'];
  assert.equal(validate(bad), false);
  assert.throws(() => readRevisionImpact(repo, bad), /归档/);
  delete bad.moduleRevision;
  assert.throws(() => readRevisionImpact(repo, bad), /缺少已冻结/);
  assert.throws(() => readRevisionImpact(repo, { ...revised, evidenceRoot: revised.evidenceRoot + '-return-77' }), /归档/);
  for (const row of data.groups.slice(0, 2)) row.sourceRef = await frozenReview(repo, await put(repo, row.sourceRef.path, '已调整'));
  const updated = await putJson(repo, 'new-groups.json', data);
  await advanceVisual({ ...binding, to: 'V3', groups: await freezeTarget(binding, updated) });
  // 复验组不在本轮实施授权内。先验证缺失会阻断，再于实施前恢复原始来源。
  await rm(join(repo, title));
  assert.throws(() => assertRetainedSources(repo, revised.moduleRevision), /仅复验或未授权修改.*header/);
  await put(repo, title, '已实现标题');
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: { decision: old.path } }));
  const fresh = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: fresh.path } });
  const final = loadWork(repo, workPath);
  assert.deepEqual(final.moduleRevision.assessment.display, change.assessment.display);
});
