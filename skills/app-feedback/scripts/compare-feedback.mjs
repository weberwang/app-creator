#!/usr/bin/env node
/** 对同条件、同输入的两组反馈轨迹进行只读比较。 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTrace, readTrace } from './analyze-feedback.mjs';

/** 校验可比条件并计算指标变化，缺失样本保留空值。 */
export function compareTraces(first, second) {
  const before = analyzeTrace(first);
  const after = analyzeTrace(second);
  if (before.scenario !== after.scenario || before.environment !== after.environment) throw new Error('场景或环境不同，不能比较');
  if (JSON.stringify(before.inputs) !== JSON.stringify(after.inputs)) throw new Error('输入事件、顺序或相对时间不同，不能比较');
  const change = {};
  for (const key of ['latencyMs', 'audioVisualDeltaMs', 'frameMs']) {
    const a = before.metrics[key].p95;
    const b = after.metrics[key].p95;
    change[key] = { before: a, after: b, delta: a === null || b === null ? null : b - a,
      beforeCount: before.metrics[key].count, afterCount: after.metrics[key].count };
  }
  for (const key of ['missingCount', 'duplicateCount']) {
    change[key] = { before: before.metrics[key], after: after.metrics[key], delta: after.metrics[key] - before.metrics[key] };
  }
  return { scenario: before.scenario, environment: before.environment, change, before, after,
    passed: before.passed && after.passed };
}

/** 预算失败或轨迹异常返回非零，比较结果不代替人工体验判断。 */
function main() {
  try {
    if (process.argv.length !== 4) throw new Error('用法：node compare-feedback.mjs <a.json> <b.json>');
    const report = compareTraces(readTrace(process.argv[2]), readTrace(process.argv[3]));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
