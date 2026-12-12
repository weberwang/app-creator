/** 导出路由盲测输入，并对外部代理返回的选择进行离线评分。 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const casesUrl = new URL('../fixtures/task-routing-cases.json', import.meta.url);
const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const allowedKeys = new Set(['id', 'stack', 'mode', 'primary', 'collaborators', 'reason']);

/** 用任务内容生成匿名标识，避免原始用例名泄露技术栈或主责。 */
function blindId({ id, stacks, evidence, prompt }) {
  return createHash('sha256').update(JSON.stringify([id, stacks, evidence, prompt])).digest('hex').slice(0, 16);
}

/** 删除答案和分类，避免向执行盲测的代理泄露预期。 */
export function blindInputs(cases) {
  return cases.map((item) => ({ id: blindId(item), stacks: item.stacks, evidence: item.evidence, prompt: item.prompt }));
}

/** 校验每个样例恰有一份格式完整的预测，避免缺失结果被当作通过。 */
export function validatePredictions(cases, predictions) {
  if (!Array.isArray(predictions)) throw new Error('预测结果必须是 JSON 数组');
  const casesById = new Map(cases.map((item) => [item.id, item]));
  const knownStacks = new Set(cases.flatMap((item) => item.stacks));
  const seen = new Set();
  for (const prediction of predictions) {
    if (!prediction || typeof prediction !== 'object' || Array.isArray(prediction)) throw new Error('预测项必须是对象');
    const { id, stack, mode, primary, collaborators, reason } = prediction;
    if (Object.keys(prediction).some((key) => !allowedKeys.has(key))) throw new Error(`预测包含未知字段 ${id ?? ''}`);
    if (typeof id !== 'string' || !casesById.has(id)) throw new Error(`未知样例 ${String(id)}`);
    if (seen.has(id)) throw new Error(`样例重复 ${id}`);
    seen.add(id);
    if (stack !== null && (typeof stack !== 'string' || !knownStacks.has(stack))) throw new Error(`${id} 的技术栈无效`);
    if (!['direct', 'light', 'standard'].includes(mode)) throw new Error(`${id} 的模式无效`);
    if (primary !== null && (typeof primary !== 'string' || !namePattern.test(primary))) throw new Error(`${id} 的主责无效`);
    if (!Array.isArray(collaborators) || collaborators.some((name) => typeof name !== 'string' || !namePattern.test(name))) {
      throw new Error(`${id} 的协作技能必须是有效名称数组`);
    }
    if (new Set(collaborators).size !== collaborators.length || collaborators.includes(primary)) throw new Error(`${id} 的技能重复`);
    if (reason !== undefined && typeof reason !== 'string') throw new Error(`${id} 的依据必须是字符串`);
  }
  const missing = cases.filter(({ id }) => !seen.has(id)).map(({ id }) => id);
  if (missing.length) throw new Error(`缺少样例 ${missing.join(', ')}`);
}

/** 比较各项结果，允许不在排除清单中的额外协作技能。 */
export function scorePredictions(cases, predictions) {
  validatePredictions(cases, predictions);
  const byId = new Map(predictions.map((prediction) => [prediction.id, prediction]));
  const results = cases.map(({ id, kind, expected }) => {
    const actual = byId.get(id);
    const selected = new Set([actual.primary, ...actual.collaborators].filter(Boolean));
    const missing = expected.required.filter((name) => !selected.has(name));
    // 纯问答不应加载任何技能，其余任务允许额外的合理协作。
    const excluded = kind === 'none' ? [...selected] : expected.excluded.filter((name) => selected.has(name));
    const dimensions = {
      stack: actual.stack === expected.stack,
      mode: actual.mode === expected.mode,
      primary: actual.primary === expected.primary,
      required: missing.length === 0,
      excluded: excluded.length === 0,
    };
    return {
      id, kind, passed: Object.values(dimensions).every(Boolean), dimensions, missing, excluded,
      expected: { stack: expected.stack, mode: expected.mode, primary: expected.primary },
      actual: { stack: actual.stack, mode: actual.mode, primary: actual.primary, collaborators: actual.collaborators },
    };
  });
  const dimensions = Object.fromEntries(['stack', 'mode', 'primary', 'required', 'excluded'].map((key) => [key, {
    passed: results.filter((result) => result.dimensions[key]).length,
    total: results.length,
  }]));
  const groups = Object.fromEntries([...new Set(results.map(({ kind }) => kind))].map((kind) => {
    const group = results.filter((result) => result.kind === kind);
    return [kind, { passed: group.filter((result) => result.passed).length, total: group.length }];
  }));
  const passed = results.filter((result) => result.passed).length;
  return { passed, total: results.length, passRate: results.length ? passed / results.length : 0, dimensions, groups, results };
}

/** 命令只读样例与预测文件，输出机器可读 JSON。 */
function main(args) {
  const cases = JSON.parse(readFileSync(casesUrl, 'utf8'));
  if (args.length === 1 && args[0] === 'export') {
    process.stdout.write(`${JSON.stringify(blindInputs(cases), null, 2)}\n`);
    return;
  }
  if (args.length === 2 && args[0] === 'score') {
    const predictions = JSON.parse(readFileSync(args[1], 'utf8'));
    const report = scorePredictions(cases.map((item) => ({ ...item, id: blindId(item) })), predictions);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (report.passed !== report.total) process.exitCode = 1;
    return;
  }
  throw new Error('用法：node tests/helpers/route-eval.mjs export | score <预测 JSON 路径>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
