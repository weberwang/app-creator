import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { assessChange, completeUnit, initializeWork, inspectWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareWorkRecords, recordWorkResult } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { loadPackage } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { assertCreatorResources } from '../../skills/app-workflow-control/scripts/runtime/creator-resource-gate.mjs';
import { putFoundationDataFixture } from './controller-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { planResource, resourceProject } from './creator-resource-fixture.mjs';

test('Cocos 三关加载与失败重试从需求和实测归集交付，不填写单元路径或文件清单', async t => {
  const { root: repo, put } = resourceProject(t);
  const { metadata: { workItemPath: workItem } } = await initializeWork({ repo, args: {
    id: 'rescue', stack: 'cocos', type: 'FOUNDATION', objective: '关卡加载、阻止重复进入、失败重试' } });
  const work = loadWork(repo, workItem);
  await putFoundationDataFixture(repo, work);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  put(workItem, work);
  const mode = 'profiles/v2/packages/scene.json';
  put(mode, { camera: 1 });
  const coverage = createSystemCoverage(repo, work, [{ unitId: 'load', acceptanceCommands: ['node --test tests/loader.test.mjs'] }]);
  const planPath = put('docs/feature.json', { systemCoverage: coverage }).path;
  await prepareWorkRecords({ repo, workItem, planPath });
  await transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} });
  put(mode, { camera: 2 });
  const references = [];
  for (const level of ['Hotel', 'Construction', 'Rooftop']) {
    const uuid = randomUUID();
    const file = 'assets/prefabs/' + level + '.prefab';
    put(file, [{ __type__: 'cc.Prefab', name: level }]);
    if (level === 'Hotel') {
      const preview = assessChange({ repo, workItem }).metadata.changePreview;
      assert.deepEqual(preview.paths, [file]);
      assert.match(preview.issues[0].reason, /缺少配套 .meta/);
    }
    put(file + '.meta', { uuid, importer: 'prefab' });
    references.push({ __uuid__: uuid });
  }
  const pending = assessChange({ repo, workItem }).metadata.changePreview;
  assert.ok(pending.issues.some(issue => /UUID 序列化绑定/.test(issue.reason)));
  put('assets/rescue.scene', references);
  const linked = assessChange({ repo, workItem }).metadata.changePreview;
  assert.ok(!linked.issues.some(issue => /UUID 序列化绑定/.test(issue.reason)));
  assert.deepEqual(linked.issues.map(issue => issue.path), ['assets/rescue.scene']);
  // 使用可在 Node 中独立运行的加载逻辑验证状态恢复，Creator 导入与实际画面仍由引擎核验。
  put('assets/scripts/loader.mjs', `let loading = false;
/** 加载中拒绝重复进入，失败后释放状态允许重试。 */
export async function enter(level, load) {
  if (loading) return false;
  loading = true;
  try { return await load(level); } finally { loading = false; }
}`);
  put('tests/loader.test.mjs', `import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { enter } from '../assets/scripts/loader.mjs';
/** 从测试项目读取对应的关卡样本。 */
async function load(name) { return JSON.parse(await readFile('assets/prefabs/' + name + '.prefab'))[0].name; }
const first = enter('Hotel', load);
assert.equal(await enter('Hotel', load), false);
assert.equal(await first, 'Hotel');
await assert.rejects(enter('Missing', load));
for (const name of ['Construction', 'Rooftop']) assert.equal(await enter(name, load), name);`);
  const capture = spawnSync(process.execPath, [resolve('skills/app-workflow-control/scripts/capture-command.mjs'),
    '--repo', repo, '--work-item', workItem, '--unit', 'load', '--index', '1'], { encoding: 'utf8', windowsHide: true });
  assert.equal(capture.status, 0, capture.stderr);
  assert.match(capture.stderr, /登记前.*缺少配套 \.meta.*rescue\.scene/);
  const result = await recordWorkResult({ repo, workItem });
  assert.equal(result.metadata.deliverySummary.files, 9);
  await completeUnit({ repo, workItem });
  const active = loadWork(repo, workItem);
  assert.doesNotThrow(() => assertCreatorResources(repo, active, loadPackage(repo, active), 'verify'));
  put('assets/scripts/loader.mjs', 'throw new Error("stale");');
  assert.match(inspectWork(repo, active).blocking.join(' '), /验证后工程内容已变化.*loader/);
});

/** 从真实初始化入口开始，防止调用方伪造一个单独的审计结果替代实施计划冻结。 */
test('Cocos 动态资源必须先有决策，审计按原路径复核当前决策和依据', async t => {
  const { root: repo, put } = resourceProject(t);
  const initialized = await initializeWork({ repo, args: { id: 'creator-resources', type: 'FOUNDATION',
    stack: 'cocos', objective: '验证动态资源规划的工程门' } });
  const workItem = initialized.metadata.workItemPath;
  const work = loadWork(repo, workItem);
  await putFoundationDataFixture(repo, work);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  put(workItem, work);
  const file = 'assets/resources/chapter.prefab';
  const executionUnits = [{ unitId: 'chapter', owner: 'test', paths: ['assets/scripts/Entry.ts', file], acceptanceCommands: ['node --version'] }];
  const systemCoverage = createSystemCoverage(repo, work, executionUnits);
  const planPath = 'docs/implementation.json';
  const input = { repo, workItem, planPath };
  put(planPath, { executionUnits, systemCoverage });
  await assert.rejects(prepareWorkRecords(input), /未决策文件/);
  assert.equal(existsSync(join(repo, 'assets/resources')), false);
  const { ref, requirements, group } = planResource(repo, file, 'chapter', 'Prefab');
  await assert.rejects(prepareWorkRecords(input), /依据未绑定本模块/);
  systemCoverage.modules[0].designRefs.push(ref, requirements);
  put(planPath, { executionUnits, systemCoverage });
  const result = await prepareWorkRecords(input);
  assert.equal(result.status, 'PASS');
  const frozen = loadWork(repo, workItem);
  /** 实施包只登记设计引用，资源决策的内容由计划阶段的资源审计复核。 */
  const audit = () => assertCreatorResources(repo, frozen, loadPackage(repo, frozen), 'plan');
  put(requirements.path, `新增章节说明\n${group.basis.quote}`);
  assert.doesNotThrow(audit);
  put(requirements.path, '不包含决策引用的需求原文');
  assert.throws(audit, /需求依据原文不符/);
  put(requirements.path, group.basis.quote);
  put(ref.path, { schemaVersion: '1.0', groups: [] });
  assert.throws(audit, /未决策文件/);
});

test('Cocos 未预报的 Prefab 和单独修改的元数据仍须有真实的场景引用', t => {
  const { root: repo, put } = resourceProject(t);
  const work = { stack: 'cocos', workItemId: 'chapter', evidenceRoot: 'evidence', implementationPackageRef: { path: 'pack.json' } };
  const unit = { unitId: 'entry', sequence: 1, resultPath: 'evidence/entry.json' };
  const file = 'assets/chapters/one.prefab';
  const uuid = '391aae24-bb95-4693-9129-fad66d57815f';
  put(file, []);
  put(file + '.meta', { uuid, importer: 'prefab' });
  put('assets/resources.meta', { importer: 'directory' });
  const result = { schemaVersion: '1.0', status: 'PASS', exitCode: 0, workItemId: work.workItemId, stack: work.stack,
    implementationPackageRef: work.implementationPackageRef.path, unitId: unit.unitId, sequence: 1 };
  /** 仅对实际交付的文件检查绑定，不用计划补齐资源路径。 */
  const audit = () => assertCreatorResources(repo, work, { executionUnits: [unit] }, 'verify');
  put(unit.resultPath, { ...result, files: [file, file + '.meta', 'assets/resources.meta'] });
  assert.throws(audit, /UUID 序列化绑定/);
  put('assets/main.scene', [{ __uuid__: uuid }]);
  assert.doesNotThrow(audit);
  put(file + '.meta', { uuid: 'e4bab610-84cf-4dcd-b3b8-d9244e481ef3', importer: 'prefab' });
  put(unit.resultPath, { ...result, files: [file + '.meta'], unattributedFiles: [file + '.meta'] });
  assert.throws(audit, /UUID 序列化绑定/);
});
