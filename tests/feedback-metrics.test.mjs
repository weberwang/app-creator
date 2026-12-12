/** 验证反馈轨迹的实测统计、比较边界和命令退出状态。 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { analyzeTrace } from '../skills/app-feedback/scripts/analyze-feedback.mjs';
import { compareTraces } from '../skills/app-feedback/scripts/compare-feedback.mjs';

const root = fileURLToPath(new URL('../skills/app-feedback/', import.meta.url));
const first = JSON.parse(readFileSync(join(root, 'examples/trace-a.json'), 'utf8'));
const second = JSON.parse(readFileSync(join(root, 'examples/trace-b.json'), 'utf8'));

/** 向仅由本测试创建的临时目录写轨迹。 */
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'feedback-metrics-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('feedback-metrics-'));
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

/** 使用真实命令测试跨平台输出和状态。 */
function run(script, ...args) {
  return spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { encoding: 'utf8', windowsHide: true });
}

test('暂停恢复保留零倍率，同时发现残留实例与偏好违规', () => {
  const sample = { id: 'pause', beforeScale: 0, afterScale: 0, liveEffects: 0, disabled: ['shake'], fired: ['scale'] };
  const trace = { ...first, recovery: [sample] };
  assert.equal(analyzeTrace(first).metrics.recoverySamples, 0);
  assert.equal(analyzeTrace(trace).passed, true);
  Object.assign(sample, { afterScale: 1, liveEffects: 2, fired: ['shake'] });
  const result = analyzeTrace(trace);
  assert.equal(result.passed, false);
  assert.deepEqual(result.anomalies.map(({ type }) => type), ['clock-not-restored', 'unreleased-effects', 'disabled-channel-fired']);
  assert.throws(() => analyzeTrace({ ...trace, recovery: [sample, sample] }), /重复/);
});

test('最近秩统计、音画差与预算按真实采样计算', () => {
  const report = analyzeTrace(first);
  assert.deepEqual(report.metrics.latencyMs, { count: 2, p50: 20, p95: 26, max: 26 });
  assert.deepEqual(report.metrics.audioVisualDeltaMs, { count: 2, p50: 2, p95: 2, max: 2 });
  assert.deepEqual(report.metrics.frameMs, { count: 4, p50: 16, p95: 18, max: 18 });
  assert.equal(report.passed, true);
  assert.equal(report.budgets.length, 5);
});

test('漏发、重复、预算超限和缺少预算样本均不能误报通过', () => {
  const trace = structuredClone(first);
  trace.events[0].feedbackMs = [];
  trace.events[1].feedbackMs.push(530);
  trace.frameMs = [];
  const report = analyzeTrace(trace);
  assert.equal(report.passed, false);
  assert.equal(report.metrics.missingCount, 1);
  assert.equal(report.metrics.duplicateCount, 1);
  assert.deepEqual(report.anomalies.map(({ type }) => type), ['missing-feedback', 'duplicate-feedback']);
  assert.equal(report.budgets.find(({ name }) => name === 'maxP95FrameMs').actual, null);
  trace.events[0].feedbackMs = [120];
  trace.events[1].feedbackMs = [526];
  trace.frameMs = [21];
  assert.equal(analyzeTrace(trace).passed, false);
  trace.frameMs = [];
  delete trace.budgets.maxP95FrameMs;
  assert.equal(analyzeTrace(trace).passed, true);
});

test('拒绝不合法的事件时序、重复身份、帧时间与预算', () => {
  const changes = [
    (value) => { value.events[0].confirmedMs = 99; },
    (value) => { value.events[0].feedbackMs = [119, 118]; },
    (value) => { value.events[0].audioMs = 99; },
    (value) => { value.events[1].id = value.events[0].id; },
    (value) => { value.frameMs = [0]; },
    (value) => { value.budgets.toString = 2; },
    (value) => { value.budgets.maxMissing = 0.5; },
  ];
  for (const change of changes) {
    const trace = structuredClone(first);
    change(trace);
    assert.throws(() => analyzeTrace(trace));
  }
});

test('比较固定场景、环境与输入，报告变化和样本数', () => {
  const report = compareTraces(first, second);
  assert.deepEqual(report.change.latencyMs, { before: 26, after: 20, delta: -6, beforeCount: 2, afterCount: 2 });
  assert.equal(report.passed, true);
  const different = structuredClone(second);
  different.events[0].inputMs += 1;
  assert.throws(() => compareTraces(first, different), /输入/);
  different.events[0].inputMs -= 1;
  different.environment = '另一个设备';
  assert.throws(() => compareTraces(first, different), /环境/);
});

test('命令区分成功、轨迹异常及输入错误', (t) => {
  const dir = fixture(t);
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');
  writeFileSync(before, JSON.stringify(first));
  writeFileSync(after, JSON.stringify(second));
  assert.equal(run('analyze-feedback.mjs', before).status, 0);
  assert.equal(run('compare-feedback.mjs', before, after).status, 0);
  const invalid = structuredClone(second);
  invalid.events[0].feedbackMs = [];
  writeFileSync(after, JSON.stringify(invalid));
  const failure = run('compare-feedback.mjs', before, after);
  assert.equal(failure.status, 1);
  assert.equal(JSON.parse(failure.stdout).after.anomalies[0].type, 'missing-feedback');
  writeFileSync(after, '{');
  assert.equal(run('analyze-feedback.mjs', after).status, 2);
  assert.equal(run('compare-feedback.mjs').status, 2);
});
