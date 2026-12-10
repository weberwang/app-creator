/** 验证付费任务发生中断时不会再次提交，以及实际产物可核对。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callWorkshopImageTool, workshopImageTools } from '../../skills/app-workflow-control/scripts/runtime/workshop-image-tools.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { preflightCgShotList } from '../../skills/app-workflow-control/scripts/runtime/cg-shot-list.mjs';

/** 为每个用例建立项目内工作项和独立输入。 */
async function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'generation-receipt-test-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(repo)), realpathSync(tmpdir()));
    assert.ok(basename(realpathSync(repo)).startsWith('generation-receipt-test-'));
    rmSync(repo, { recursive: true, force: true });
  });
  const result = await initializeWork({ repo, args: { id: 'world', stack: 'threejs', type: 'SCENE', objective: '生成模型', 'design-route': 'world-3d' } });
  const workItemPath = result.metadata.workItemPath;
  const path = join(repo, workItemPath);
  const work = JSON.parse(readFileSync(path, 'utf8'));
  work.visual.stage = 'V4';
  work.visual.candidateId = 'candidate-1';
  work.globalState = 'IMPLEMENTING';
  writeFileSync(path, JSON.stringify(work));
  mkdirSync(join(repo, 'assets'), { recursive: true });
  writeFileSync(join(repo, 'assets/input.png'), '参考');
  const inputSha256 = createHash('sha256').update(readFileSync(join(repo, 'assets/input.png'))).digest('hex');
  const base = { workItemPath, assetId: 'tree', candidateId: 'candidate-1', provider: 'meshy', configVersion: 'v1',
    inputPath: 'assets/input.png', inputSha256 };
  const call = (action, changes = {}) => callWorkshopImageTool(repo, 'generation_receipt', { ...base, action, ...changes });
  /** 切换工作项状态，模拟提交前审阅与实施后的恢复。 */
  const setState = state => {
    const current = JSON.parse(readFileSync(path, 'utf8'));
    current.globalState = state;
    writeFileSync(path, JSON.stringify(current));
  };
  return { repo, base, call, setState };
}

test('首次提交仅在 V4 实施中放行，审阅阶段保留可恢复状态', async t => {
  const f = await fixture(t);
  for (const state of ['PROPOSAL', 'REVIEW']) {
    f.setState(state);
    await assert.rejects(f.call('start'), /V4 实施中/);
    assert.equal((await f.call('inspect')).next, 'missing');
  }
  f.setState('IMPLEMENTING');
  assert.equal((await f.call('start')).next, 'submit');
  await f.call('task', { taskId: 'task-123' });
  f.setState('REVIEW');
  assert.equal((await f.call('inspect')).next, 'query');
  assert.equal((await f.call('start')).next, 'query');
  assert.equal((await f.call('result', { resultId: 'task-123' })).next, 'fetch');
});

test('工坊入口暴露恢复工具，丢失提交响应不重复调用供应商', async t => {
  const f = await fixture(t);
  assert.ok(workshopImageTools.some(tool => tool.name === 'generation_receipt'));
  let submissions = 0;
  const fakeVendor = async () => { submissions++; throw new Error('回复丢失'); };
  assert.equal((await f.call('start')).next, 'submit');
  await assert.rejects(fakeVendor(), /回复丢失/);
  assert.equal((await f.call('start')).next, 'unknown');
  assert.equal((await callAppWorkshopTool('generation_receipt', { ...f.base, projectPath: f.repo, action: 'inspect' })).next, 'unknown');
  assert.equal(submissions, 1);
  await assert.rejects(f.call('start', { inputSha256: 'a'.repeat(64) }), /不能沿用/);
  await assert.rejects(f.call('start', { provider: 'other' }), /不能沿用/);
});

test('任务、结果和本地产物跨调用恢复且内容变化会被拒绝', async t => {
  const f = await fixture(t);
  assert.equal((await f.call('start')).next, 'submit');
  assert.equal((await f.call('task', { taskId: 'task-123' })).next, 'query');
  assert.equal((await f.call('start')).next, 'query');
  assert.equal((await f.call('result', { resultId: 'task-123' })).next, 'fetch');
  assert.equal((await f.call('inspect')).next, 'fetch');
  writeFileSync(join(f.repo, 'assets/model.glb'), '模型文件');
  const artifactSha256 = createHash('sha256').update(readFileSync(join(f.repo, 'assets/model.glb'))).digest('hex');
  assert.equal((await f.call('artifact', { artifactPath: 'assets/model.glb', artifactSha256 })).next, 'completed');
  assert.equal((await f.call('inspect')).next, 'completed');
  writeFileSync(join(f.repo, 'assets/model.glb'), '篡改');
  await assert.rejects(f.call('inspect'), /内容发生变化/);
});

test('并发开始只有一次获得提交资格，异常标识和越界路径被拒绝', async t => {
  const f = await fixture(t);
  const outcomes = await Promise.allSettled([f.call('start'), f.call('start')]);
  assert.equal(outcomes.filter(item => item.status === 'fulfilled' && item.value.next === 'submit').length, 1);
  assert.equal((await f.call('start')).next, 'unknown');
  await assert.rejects(f.call('task', { taskId: 'https://secret.example/key' }), /非秘密/);
  await assert.rejects(f.call('task', { taskId: 'sk-secret123' }), /非秘密/);
  await assert.rejects(f.call('start', { candidateId: 'new', inputPath: '../private' }), /不能包含/);
  writeFileSync(join(f.repo, 'assets/input.png'), '改动参考');
  await assert.rejects(f.call('inspect'), /输入内容已变化/);
  await assert.rejects(f.call('start'), /输入内容已变化/);
});

test('同一工作项和输入的路径别名不能获得第二次提交资格', async t => {
  const f = await fixture(t);
  assert.equal((await f.call('start')).next, 'submit');
  // Windows 使用实际大小写别名，其他系统使用重复斜杠验证路径规范化。
  const alias = process.platform === 'win32'
    ? { workItemPath: f.base.workItemPath.toUpperCase(), inputPath: f.base.inputPath.toUpperCase() }
    : { workItemPath: f.base.workItemPath.replace('/', '//'), inputPath: f.base.inputPath.replace('/', '//') };
  assert.equal((await f.call('start', alias)).next, 'unknown');
  assert.equal((await f.call('task', { ...alias, taskId: 'task-alias' })).next, 'query');
  assert.equal((await f.call('inspect')).next, 'query');
});

/** 生成引用真实项目文件的两镜头 CG 输入。 */
function cgFixture(repo) {
  const material = Buffer.alloc(140000, 'A');
  writeFileSync(join(repo, 'assets/reference.png'), material);
  const data = {
    schemaVersion: 'cg-shot-list-v1', durationMs: 4000, speakers: ['hero'],
    references: [{ id: 'look', path: 'assets/reference.png', sha256: createHash('sha256').update(material).digest('hex') }],
    shots: [
      { id: 'approach', startMs: 0, description: '主角走到入口', referenceIds: ['look'] },
      { id: 'enter', startMs: 2500, description: '主角推门', dialogue: [{ speakerId: 'hero', text: '到了。' }] },
    ],
  };
  /** 按实际 JSON 字节刷新摘要，模拟冻结新输入。 */
  const freeze = () => {
    const inputPath = 'assets/opening.json';
    writeFileSync(join(repo, inputPath), JSON.stringify(data));
    return { inputPath, inputKind: 'cg-shot-list', inputSha256: createHash('sha256').update(readFileSync(join(repo, inputPath))).digest('hex') };
  };
  return { data, freeze, material };
}

test('CG 镜头单通过工坊入口在付费提交前检查时间，对已提交任务保持恢复能力', async t => {
  const f = await fixture(t);
  const { data, freeze } = cgFixture(f.repo);
  let submissions = 0;
  /** 用计数器替代供应商，确保无效输入拿不到提交资格。 */
  const request = async args => {
    const result = await callAppWorkshopTool('generation_receipt', {
      ...f.base, ...args, projectPath: f.repo, action: 'start',
    });
    if (result.next === 'submit') submissions++;
    return result;
  };
  data.shots[1].startMs = data.durationMs;
  const invalid = freeze();
  await assert.rejects(request(invalid), /startMs/);
  assert.equal((await f.call('inspect', invalid)).next, 'missing');
  assert.equal(submissions, 0);
  data.shots[1].startMs = 2500;
  const valid = freeze();
  const checked = preflightCgShotList(f.repo, valid.inputPath, valid.inputSha256);
  assert.equal(checked.shotCount, 2);
  assert.equal(checked.referenceCount, 1);
  assert.equal((await request(valid)).next, 'submit');
  await assert.rejects(request({ ...valid, inputKind: undefined }), /不能沿用/);
  writeFileSync(join(f.repo, 'assets/reference.png'), '之后改动的源图');
  assert.equal((await f.call('task', { ...valid, taskId: 'cg-task' })).next, 'query');
  assert.equal((await request(valid)).next, 'query');
  assert.equal(submissions, 1);
});

test('CG 预检拒绝未登记的说话人、无效引用、路径逃逸和修改后的素材', async t => {
  const f = await fixture(t);
  const { data, freeze, material } = cgFixture(f.repo);
  const checked = () => preflightCgShotList(f.repo, freeze().inputPath);
  data.shots[1].dialogue[0].speakerId = 'missing';
  assert.throws(checked, /已登记的说话人/);
  data.shots[1].dialogue[0].speakerId = 'hero';
  data.shots[0].referenceIds.push('look');
  assert.throws(checked, /参考重复/);
  data.shots[0].referenceIds = ['unknown'];
  assert.throws(checked, /参考重复或未登记/);
  data.shots[0].referenceIds = ['look'];
  data.references[0].path = '../reference.png';
  assert.throws(checked, /不能包含/);
  data.references[0].path = 'assets/reference.png';
  material[material.length - 1] = 0;
  writeFileSync(join(f.repo, 'assets/reference.png'), material);
  await assert.rejects(f.call('start', freeze()), /文件摘要不匹配/);
  assert.equal((await f.call('inspect', freeze())).next, 'missing');
});
