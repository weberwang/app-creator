import assert from 'node:assert/strict';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { collectResetFiles } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-files.mjs';
import { completeUnit, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { bindImplementation, createFixture, putJson, readWork, submitPassingUnits } from './controller-fixture.mjs';

/** 在隔离项目内创建测试文件。 */
async function put(repo, path, content) {
  const file = join(repo, ...path.split('/'));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
}

/** 准备同一工作项的实施包、已交付文件、实施前基线与清理候选。 */
async function setup(t, { unreported = false } = {}) {
  const fixture = await createFixture();
  const { repo } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const workItemPath = fixture.workPath;
  let work = await readWork(repo, workItemPath);
  work.allowedPaths = ['lib/**'];
  work.forbiddenPaths = [];
  const evidenceRoot = work.evidenceRoot;
  const files = { 'lib/new.dart': '新建业务文件', 'lib/old.dart': '原有文件',
    [`${evidenceRoot}/drafts/layout.txt`]: '临时草图' };
  await put(repo, 'lib/old.dart', files['lib/old.dart']);
  const { packPath, units } = await bindImplementation({ repo, work, workPath: workItemPath, stage: 'V4', unitPaths: ['lib/**'] });
  // 不预报路径，验证清理只依据实施前快照、实际结果与清理登记。
  const pack = await readWork(repo, packPath);
  delete pack.executionUnits[0].paths;
  await putJson(repo, packPath, pack);
  work = await readWork(repo, workItemPath);
  work.globalState = 'REVIEW';
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' };
  await putJson(repo, workItemPath, work);
  await transitionWork({ repo, workItem: workItemPath, to: 'IMPLEMENTING', args: {} });
  work = await readWork(repo, workItemPath);
  await submitPassingUnits({ repo, work, workPath: workItemPath, packPath, units,
    declaredPaths: [unreported ? ['lib/old.dart'] : ['lib/new.dart', 'lib/old.dart']] });
  for (const [path, content] of Object.entries(files)) await put(repo, path, content);
  await completeUnit({ repo, workItem: workItemPath, resultPath: units[0].resultPath });
  work = await readWork(repo, workItemPath);
  const entries = [
    { path: 'lib/new.dart', category: 'engineering', stage: work.stageId, unitId: units[0].unitId, consumerReview: '已检查当前模块和其调用方。' },
    { path: 'lib/old.dart', category: 'engineering', stage: work.stageId, unitId: units[0].unitId, consumerReview: '已检查当前模块和其调用方。' },
    { path: `${evidenceRoot}/drafts/layout.txt`, category: 'workflow', stage: work.stageId, kind: 'draft' },
  ];
  const manifestPath = `${evidenceRoot}/stage-reset-cleanup.json`;
  await put(repo, manifestPath, { schemaVersion: '1.0', workItemId: work.workItemId, entries });
  const args = { workItemPath, work, nextWork: { ...work }, affectedStages: [work.stageId],
    deleteWorkflowFiles: false, deleteEngineeringFiles: false };
  return { repo, args, entries, manifestPath, evidenceRoot, work, units, packPath };
}

test('自动发现的未归属文件即使被清理清单点名也须保留', async t => {
  const { repo, args } = await setup(t, { unreported: true });
  const result = collectResetFiles(repo, { ...args, deleteEngineeringFiles: true });
  const row = result.files.find(item => item.path === 'lib/new.dart');
  assert.equal(row.action, 'keep');
  assert.match(row.reason, /归属尚未确认/);
});

test('预览独立组合两种清理选项，并保留实施前已有文件', async (t) => {
  const { repo, args, evidenceRoot } = await setup(t);
  const find = (result, path) => result.files.find((row) => row.path === path);
  const workflowPath = `${evidenceRoot}/drafts/layout.txt`;
  for (const [deleteWorkflowFiles, deleteEngineeringFiles] of [[false, false], [true, false], [false, true], [true, true]]) {
    const result = collectResetFiles(repo, { ...args, deleteWorkflowFiles, deleteEngineeringFiles });
    assert.equal(find(result, workflowPath).action, deleteWorkflowFiles ? 'delete' : 'keep');
    assert.equal(find(result, 'lib/new.dart').action, deleteEngineeringFiles ? 'delete' : 'keep');
    assert.equal(find(result, 'lib/old.dart').action, 'keep');
    assert.match(find(result, 'lib/old.dart').reason, /实施前已存在/);
    assert.equal(await readFile(join(repo, 'lib/new.dart'), 'utf8'), '新建业务文件');
    if (deleteEngineeringFiles) assert.ok(find(result, 'lib/new.dart').fileState);
  }
});

test('内容变化、冻结引用、并行所有权和错误阶段均保留', async (t) => {
  const { repo, args, work, evidenceRoot } = await setup(t);
  const options = { ...args, deleteWorkflowFiles: true, deleteEngineeringFiles: true };
  await put(repo, 'lib/new.dart', '用户修改过的内容');
  let result = collectResetFiles(repo, options);
  assert.match(result.files.find((row) => row.path === 'lib/new.dart').reason, /内容.*变化/);
  await put(repo, 'lib/new.dart', '新建业务文件');
  await put(repo, '.workflow-control/work-items/other.json', { allowedPaths: ['lib/**'], forbiddenPaths: [] });
  result = collectResetFiles(repo, options);
  assert.match(result.files.find((row) => row.path === 'lib/new.dart').reason, /其他工作项/);
  await put(repo, '.workflow-control/work-items/other.json', { allowedPaths: ['shared/**'], forbiddenPaths: [],
    sourceRef: { path: `${evidenceRoot}/drafts/layout.txt` } });
  result = collectResetFiles(repo, options);
  assert.match(result.files.find((row) => row.category === 'workflow').reason, /引用/);
  result = collectResetFiles(repo, { ...options, work: { ...work, visual: { stage: 'V3' } }, affectedStages: ['V2'] });
  assert.ok(result.files.every((row) => row.action === 'keep'));
});

test('缺少候选清单时，只读列出实施结果并保留', async (t) => {
  const { repo, args, manifestPath } = await setup(t);
  await rm(join(repo, ...manifestPath.split('/')));
  const result = collectResetFiles(repo, { ...args, deleteEngineeringFiles: true });
  assert.equal(result.files.length, 2);
  assert.ok(result.files.every((row) => row.action === 'keep'));
  assert.match(result.warnings[0], /缺少阶段清理候选清单/);
});

test('并行单元与硬链接候选不允许删除', async (t) => {
  const { repo, args, work } = await setup(t);
  const options = { ...args, deleteEngineeringFiles: true };
  const packPath = work.implementationPackageRef.path;
  const pack = JSON.parse(await readFile(join(repo, ...packPath.split('/')), 'utf8'));
  pack.executionUnits.push({ unitId: 'parallel', paths: ['lib/new.dart'], resultPath: 'other.json' });
  await put(repo, 'other.json', { files: [] });
  await put(repo, packPath, pack);
  let result = collectResetFiles(repo, options);
  assert.equal(result.files.find((row) => row.path === 'lib/new.dart').action, 'keep');
  pack.executionUnits.pop();
  await put(repo, packPath, pack);
  await link(join(repo, 'lib/new.dart'), join(repo, 'lib/alias.dart'));
  result = collectResetFiles(repo, options);
  assert.match(result.files.find((row) => row.path === 'lib/new.dart').reason, /包含链接/);
});

test('跨层冻结记录和其他工作项的结果保护引用，当前单元交付仍可清理', async (t) => {
  const { repo, args, work, evidenceRoot } = await setup(t);
  const options = { ...args, deleteWorkflowFiles: true, deleteEngineeringFiles: true };
  const indirect = 'history/approved.json';
  const reference = 'history/nested.json';
  await put(repo, indirect, { records: [{ path: reference }] });
  await put(repo, reference, { sources: [{ path: `${evidenceRoot}/drafts/layout.txt` }] });
  const nextWork = { ...work, finalReviewRef: { path: indirect } };
  let result = collectResetFiles(repo, { ...options, nextWork });
  assert.match(result.files.find((row) => row.category === 'workflow').reason, /引用/);
  assert.equal(result.files.find((row) => row.path === 'lib/new.dart').action, 'delete');
  await put(repo, '.workflow-control/work-items/other.json', {
    allowedPaths: ['elsewhere/**'], forbiddenPaths: [], evidenceRef: { path: 'history/result.json' },
  });
  await put(repo, 'history/result.json', { files: ['lib/new.dart'] });
  result = collectResetFiles(repo, options);
  assert.match(result.files.find((row) => row.path === 'lib/new.dart').reason, /引用/);
});

test('无法读取的引用和危险路径别名均阻止删除', async (t) => {
  const { repo, args, entries, manifestPath } = await setup(t);
  const options = { ...args, deleteWorkflowFiles: true, deleteEngineeringFiles: true };
  const nextWork = { ...args.work, finalReviewRef: { path: 'history/missing.json' } };
  const result = collectResetFiles(repo, { ...options, nextWork });
  assert.ok(result.files.every((row) => row.action === 'keep'));
  assert.match(result.warnings.join(' '), /工作项引用无法读取/);
  entries.push({ path: 'lib/file.txt:secret', category: 'engineering', stage: 'V4' },
    { path: 'lib/name. /file', category: 'engineering', stage: 'V4' });
  await put(repo, manifestPath, { schemaVersion: '1.0', workItemId: args.work.workItemId, entries });
  const aliases = collectResetFiles(repo, options);
  assert.equal(aliases.files.some(({ path }) => path.includes(':')), false);
  assert.equal(aliases.warnings.filter((warning) => warning.includes('候选路径无效')).length, 2);
});

test('密钥、用户数据和项目配置即使列入候选也保留', async (t) => {
  const { repo, args, entries, manifestPath, work, units } = await setup(t);
  const paths = ['lib/.env.local', 'lib/client.pem', 'lib/account.sqlite', 'lib/package.json'];
  for (const path of paths) {
    await put(repo, path, '保留');
    entries.push({ path, category: 'engineering', stage: work.stageId, unitId: units[0].unitId, consumerReview: '已核对。' });
  }
  const resultPath = units[0].resultPath;
  const executionResult = JSON.parse(await readFile(join(repo, ...resultPath.split('/')), 'utf8'));
  executionResult.files.push(...paths);
  await put(repo, resultPath, executionResult);
  await put(repo, manifestPath, { schemaVersion: '1.0', workItemId: work.workItemId, entries });
  const result = collectResetFiles(repo, { ...args, deleteEngineeringFiles: true });
  for (const path of paths) assert.match(result.files.find((row) => row.path === path).reason, /需要保留/);
  const visual = collectResetFiles(repo, { ...args, work: { ...work, visual: { stage: 'V4' } }, affectedStages: ['V3', 'V4'] });
  assert.match(visual.warnings.join(' '), /较早视觉阶段/);
});

test('执行记录错绑或活动批次使清理候选保留', async (t) => {
  const { repo, args, work, evidenceRoot } = await setup(t);
  const statePath = `${evidenceRoot}/execution-state.json`;
  const state = JSON.parse(await readFile(join(repo, ...statePath.split('/')), 'utf8'));
  const inactive = { ...work, globalState: 'PASSED' };
  await put(repo, statePath, { ...state, workItemId: '其他任务', deletionBaselines: {} });
  let result = collectResetFiles(repo, { ...args, work: inactive, deleteWorkflowFiles: true, deleteEngineeringFiles: true });
  assert.match(result.files.find((row) => row.path === 'lib/new.dart').reason, /控制器核验/);
  assert.equal(result.files.find((row) => row.category === 'workflow').action, 'delete');
  result = collectResetFiles(repo, { ...args, deleteWorkflowFiles: true, deleteEngineeringFiles: true });
  assert.ok(result.files.every(({ action }) => action === 'keep'));
  assert.match(result.warnings.join(' '), /活跃批次或执行状态无法核验/);
  await put(repo, statePath, { ...state, activeBatch: ['unit-1'] });
  result = collectResetFiles(repo, { ...args, deleteWorkflowFiles: true, deleteEngineeringFiles: true });
  assert.ok(result.files.every(({ action }) => action === 'keep'));
});

test('其他冻结快照 files 和字符串引用保持保护', async (t) => {
  const { repo, args, evidenceRoot } = await setup(t);
  const path = `${evidenceRoot}/drafts/layout.txt`;
  await put(repo, 'history/snapshot.json', { files: [path], targetRef: 'history/target.json',
    foundationWorkItemPath: 'history/foundation.json' });
  await put(repo, 'history/target.json', { files: ['lib/new.dart'] });
  await put(repo, 'history/foundation.json', { data: '保留引用' });
  const nextWork = { ...args.work, snapshotRef: { path: 'history/snapshot.json' } };
  const result = collectResetFiles(repo, { ...args, nextWork, deleteWorkflowFiles: true, deleteEngineeringFiles: true });
  assert.match(result.files.find((row) => row.path === path).reason, /引用/);
  assert.match(result.files.find((row) => row.path === 'lib/new.dart').reason, /引用/);
});

test('自定义证据目录和证据目录里的敏感文件都不删除', async (t) => {
  const { repo, args, entries, manifestPath, evidenceRoot } = await setup(t);
  const protectedPath = `${evidenceRoot}/drafts/.env.local`;
  await put(repo, protectedPath, '密钥');
  entries.push({ path: protectedPath, category: 'workflow', stage: args.work.stageId, kind: 'draft' });
  await put(repo, manifestPath, { schemaVersion: '1.0', workItemId: args.work.workItemId, entries });
  let result = collectResetFiles(repo, { ...args, deleteWorkflowFiles: true });
  assert.match(result.files.find((row) => row.path === protectedPath).reason, /需要保留/);
  const customRoot = 'lib/custom-evidence';
  const customPath = `${customRoot}/drafts/layout.txt`;
  await put(repo, customPath, '自定义证据目录');
  await put(repo, `${customRoot}/stage-reset-cleanup.json`, { schemaVersion: '1.0', workItemId: args.work.workItemId,
    entries: [{ path: customPath, category: 'workflow', stage: args.work.stageId, kind: 'draft' }] });
  result = collectResetFiles(repo, { ...args, work: { ...args.work, evidenceRoot: customRoot, globalState: 'PASSED' },
    deleteWorkflowFiles: true });
  assert.equal(result.files.find((row) => row.path === customPath).action, 'keep');
});

test('相邻引擎资源标识旁文件存在时保留工程候选', async (t) => {
  const { repo, args } = await setup(t);
  for (const suffix of ['.meta', '.import', '.uid']) {
    const sidecar = `lib/new.dart${suffix}`;
    await put(repo, sidecar, '引擎身份');
    const result = collectResetFiles(repo, { ...args, deleteEngineeringFiles: true });
    assert.match(result.files.find(({ path }) => path === 'lib/new.dart').reason, /引擎资源标识/);
    await rm(join(repo, ...sidecar.split('/')));
  }
});

test('其他工作项的证据目录覆盖候选时保留', async (t) => {
  const { repo, args, evidenceRoot } = await setup(t);
  await put(repo, '.workflow-control/work-items/other.json', {
    allowedPaths: ['elsewhere/**'], forbiddenPaths: [], evidenceRoot,
  });
  const result = collectResetFiles(repo, { ...args, deleteWorkflowFiles: true });
  const item = result.files.find((row) => row.category === 'workflow');
  assert.equal(item.action, 'keep');
  assert.match(item.reason, /其他工作项的证据目录/);
});
