/** 验证路由盲测输入和离线评分对有效及错误结果的处理。 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { blindInputs, scorePredictions } from './helpers/route-eval.mjs';

const fixtures = [
  { id: 'visual', kind: 'combo', stacks: ['unity'], evidence: '项目线索', prompt: '增加反馈', expected: {
    stack: 'unity', mode: 'standard', primary: 'app-feedback', required: ['app-audio'], excluded: ['app-gameplay-development'],
  } },
  { id: 'question', kind: 'none', stacks: ['unity'], evidence: '提问', prompt: '什么是状态', expected: {
    stack: null, mode: 'direct', primary: null, required: [], excluded: [],
  } },
];
const correct = [
  { id: 'visual', stack: 'unity', mode: 'standard', primary: 'app-feedback', collaborators: ['app-audio'] },
  { id: 'question', stack: null, mode: 'direct', primary: null, collaborators: [] },
];

test('盲测输入保留任务线索但不暴露答案和分类', () => {
  const inputs = blindInputs(fixtures);
  assert.notEqual(inputs[0].id, fixtures[0].id);
  assert.deepEqual(inputs.map(({ id, ...rest }) => rest), [
    { stacks: ['unity'], evidence: '项目线索', prompt: '增加反馈' },
    { stacks: ['unity'], evidence: '提问', prompt: '什么是状态' },
  ]);
});

test('按维度、类型、遗漏和排除项统计实际选择', () => {
  const success = scorePredictions(fixtures, correct);
  assert.equal(success.passRate, 1);
  assert.deepEqual(success.groups.combo, { passed: 1, total: 1 });
  const incorrect = structuredClone(correct);
  incorrect[0].collaborators = ['app-gameplay-development'];
  incorrect[0].mode = 'light';
  const report = scorePredictions(fixtures, incorrect);
  assert.equal(report.passRate, 0.5);
  assert.deepEqual(report.results[0].missing, ['app-audio']);
  assert.deepEqual(report.results[0].excluded, ['app-gameplay-development']);
  assert.deepEqual(report.dimensions.mode, { passed: 1, total: 2 });
  assert.deepEqual(report.dimensions.stack, { passed: 2, total: 2 });
  incorrect[1].collaborators = ['app-feedback'];
  assert.equal(scorePredictions(fixtures, incorrect).passed, 0);
});

test('拒绝重复、未知、缺失及格式错误的预测', () => {
  assert.throws(() => scorePredictions(fixtures, [correct[0], correct[0]]), /重复/);
  assert.throws(() => scorePredictions(fixtures, [correct[0]]), /缺少样例/);
  assert.throws(() => scorePredictions(fixtures, [{ ...correct[0], id: 'unknown' }, correct[1]]), /未知样例/);
  assert.throws(() => scorePredictions(fixtures, [{ ...correct[0], collaborators: 'app-audio' }, correct[1]]), /协作技能/);
  assert.throws(() => scorePredictions(fixtures, [{ ...correct[0], stack: 'unknown' }, correct[1]]), /技术栈/);
  assert.throws(() => scorePredictions(fixtures, [{ ...correct[0], extra: true }, correct[1]]), /未知字段/);
});

test('命令导出真实样例并对外部预测返回准确退出码', (t) => {
  const script = fileURLToPath(new URL('./helpers/route-eval.mjs', import.meta.url));
  const cases = JSON.parse(readFileSync(new URL('./fixtures/task-routing-cases.json', import.meta.url), 'utf8'));
  const exported = spawnSync(process.execPath, [script, 'export'], { encoding: 'utf8' });
  assert.equal(exported.status, 0, exported.stderr);
  assert.deepEqual(JSON.parse(exported.stdout), blindInputs(cases));
  const temp = mkdtempSync(join(tmpdir(), 'route-eval-'));
  // 临时目录由当前测试创建且未共享，只清理该目录。
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const inputs = JSON.parse(exported.stdout);
  const predictions = cases.map(({ expected }, index) => ({
    id: inputs[index].id, stack: expected.stack, mode: expected.mode, primary: expected.primary, collaborators: expected.required,
  }));
  const file = join(temp, 'predictions.json');
  writeFileSync(file, JSON.stringify(predictions));
  let run = spawnSync(process.execPath, [script, 'score', file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).passRate, 1);
  predictions[0].mode = predictions[0].mode === 'light' ? 'standard' : 'light';
  writeFileSync(file, JSON.stringify(predictions));
  run = spawnSync(process.execPath, [script, 'score', file], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).passed, cases.length - 1);
  writeFileSync(file, 'invalid json');
  run = spawnSync(process.execPath, [script, 'score', file], { encoding: 'utf8' });
  assert.equal(run.status, 2);
});
