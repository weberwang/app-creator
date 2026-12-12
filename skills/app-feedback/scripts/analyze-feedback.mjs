#!/usr/bin/env node
/** 汇总同一单调时钟采集的反馈轨迹，保留异常和预算证据。 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 检查必填字符串并返回原值。 */
function stringValue(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} 必须是非空字符串`);
  return value;
}

/** 检查同一时钟下的非负时间值。 */
function timeValue(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} 必须是非负有限数值`);
  return value;
}

/** 最近秩百分位保留原始采样数量，空样本表示没有证据。 */
function summarize(samples) {
  if (!samples.length) return { count: 0, p50: null, p95: null, max: null };
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(sorted.length * p) - 1];
  return { count: sorted.length, p50: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) };
}

/** 对比效果前后同一对象的快照。调用方只在没有其他时间控制者切换的区间取样。 */
function checkRecovery(samples, anomalies) {
  if (!Array.isArray(samples)) throw Error('recovery 应为数组');
  const ids = new Set();
  for (const sample of samples) {
    const id = stringValue(sample?.id, 'recovery.id');
    if (ids.has(id)) throw Error('重复的恢复检查 ' + id);
    ids.add(id);
    for (const key of ['beforeScale', 'afterScale']) timeValue(sample[key], id + '.' + key);
    if (!Number.isSafeInteger(sample.liveEffects) || sample.liveEffects < 0) throw Error('liveEffects 必须为非负整数');
    if (sample.beforeScale !== sample.afterScale) anomalies.push({ id, type: 'clock-not-restored' });
    if (sample.liveEffects) anomalies.push({ id, type: 'unreleased-effects', count: sample.liveEffects });
    if (!Array.isArray(sample.disabled) || !Array.isArray(sample.fired)) throw Error('缺少 disabled 或 fired 通道数组');
    for (const channel of [...sample.disabled, ...sample.fired]) stringValue(channel, '通道名');
    for (const channel of new Set(sample.disabled)) {
      if (sample.fired.includes(channel)) anomalies.push({ id, type: 'disabled-channel-fired', channel });
    }
  }
  return samples.length;
}

/** 对轨迹进行结构和时间校验，并计算实测指标。 */
export function analyzeTrace(trace) {
  if (!trace || typeof trace !== 'object' || Array.isArray(trace)) throw new Error('轨迹必须是对象');
  const scenario = stringValue(trace.scenario, 'scenario');
  const environment = stringValue(trace.environment, 'environment');
  const profile = stringValue(trace.profile, 'profile');
  if (!Array.isArray(trace.events) || !trace.events.length) throw new Error('events 必须是非空数组');
  if (!Array.isArray(trace.frameMs)) throw new Error('frameMs 必须是数组');
  const frames = trace.frameMs.map((value, i) => {
    timeValue(value, `frameMs[${i}]`);
    if (value === 0) throw new Error(`frameMs[${i}] 必须大于零`);
    return value;
  });
  const seen = new Set();
  const latency = [];
  const audioVisual = [];
  const anomalies = [];
  const inputs = [];
  for (const [i, item] of trace.events.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`events[${i}] 必须是对象`);
    const id = stringValue(item.id, `events[${i}].id`);
    const event = stringValue(item.event, `events[${i}].event`);
    if (seen.has(id)) throw new Error(`事件 id 重复 ${id}`);
    seen.add(id);
    const input = timeValue(item.inputMs, `${id}.inputMs`);
    const confirmed = timeValue(item.confirmedMs, `${id}.confirmedMs`);
    if (confirmed < input) throw new Error(`${id}.confirmedMs 早于输入`);
    if (!Array.isArray(item.feedbackMs)) throw new Error(`${id}.feedbackMs 必须是数组`);
    const times = item.feedbackMs.map((value, index) => {
      timeValue(value, `${id}.feedbackMs[${index}]`);
      if (value < input) throw new Error(`${id}.feedbackMs 早于输入`);
      if (index && value < item.feedbackMs[index - 1]) throw new Error(`${id}.feedbackMs 顺序无效`);
      return value;
    });
    if (!times.length) anomalies.push({ id, type: 'missing-feedback' });
    else {
      latency.push(times[0] - input);
      if (times.length > 1) anomalies.push({ id, type: 'duplicate-feedback', count: times.length - 1 });
    }
    for (const key of ['audioMs', 'visualMs']) {
      if (item[key] !== undefined) {
        timeValue(item[key], `${id}.${key}`);
        if (item[key] < input) throw new Error(`${id}.${key} 早于输入`);
      }
    }
    if (item.audioMs !== undefined && item.visualMs !== undefined) audioVisual.push(Math.abs(item.audioMs - item.visualMs));
    inputs.push({ id, event, inputMs: input });
  }
  const metrics = {
    recoverySamples: checkRecovery(trace.recovery === undefined ? [] : trace.recovery, anomalies),
    latencyMs: summarize(latency),
    audioVisualDeltaMs: summarize(audioVisual),
    frameMs: summarize(frames),
    missingCount: anomalies.filter(({ type }) => type === 'missing-feedback').length,
    duplicateCount: anomalies.filter(({ type }) => type === 'duplicate-feedback').reduce((sum, item) => sum + item.count, 0),
  };
  const budgets = trace.budgets === undefined ? {} : trace.budgets;
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets)) throw new Error('budgets 必须是对象');
  const limits = { maxP95LatencyMs: metrics.latencyMs.p95, maxP95AudioVisualDeltaMs: metrics.audioVisualDeltaMs.p95,
    maxP95FrameMs: metrics.frameMs.p95, maxMissing: metrics.missingCount, maxDuplicate: metrics.duplicateCount };
  const checks = [];
  for (const [name, value] of Object.entries(budgets)) {
    if (!Object.hasOwn(limits, name)) throw new Error(`未知预算 ${name}`);
    timeValue(value, `budgets.${name}`);
    if ((name === 'maxMissing' || name === 'maxDuplicate') && !Number.isInteger(value)) throw new Error(`${name} 必须是整数`);
    const actual = limits[name];
    checks.push({ name, limit: value, actual, passed: actual !== null && actual <= value });
  }
  // 即使未配置预算，漏发和重复也不能被当成验证通过。
  return { scenario, environment, profile, inputs, metrics, anomalies, budgets: checks,
    passed: anomalies.length === 0 && checks.every((item) => item.passed) };
}

/** 从文件读取 JSON，失败时由调用方报告。 */
export function readTrace(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 提供只读命令行入口，实测失败与输入错误均返回非零。 */
function main() {
  try {
    if (process.argv.length !== 3) throw new Error('用法：node analyze-feedback.mjs <trace.json>');
    const report = analyzeTrace(readTrace(process.argv[2]));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
