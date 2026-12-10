#!/usr/bin/env node
/** 用两个独立浏览器上下文并发重放正式多人游戏输入。 */
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { performance } from 'node:perf_hooks';
import { PlaywrightDriver, WebPlaytestSessions, projectChromium, validateTrace } from './web-playtest.mjs';

/** 校验双端轨迹并复用单端身份、地址与输入校验。 */
export function validateTogether(trace) {
  const allowed = ['owner', 'candidate', 'url', 'channel', 'cdpUrl', 'readyTimeoutMs', 'rounds'];
  if (!trace || typeof trace !== 'object' || Array.isArray(trace) || Object.keys(trace).some(key => !allowed.includes(key))) throw new Error('双端轨迹字段无效');
  if (!Array.isArray(trace.rounds) || !trace.rounds.length || trace.rounds.length > 100) throw new Error('rounds 必须包含 1 至 100 个步骤');
  validateTrace({ ...Object.fromEntries(Object.entries(trace).filter(([key]) => key !== 'rounds')), steps: [{ type: 'assert', path: ['ready'], equals: true }] });
  let assertions = 0;
  for (const round of trace.rounds) {
    if (!round || typeof round !== 'object' || Array.isArray(round)) throw new Error('步骤无效');
    if (round.type === 'act') {
      if (Object.keys(round).some(key => !['type', 'players'].includes(key)) || !Array.isArray(round.players) || round.players.length !== 2) throw new Error('act 需要两个玩家输入');
      for (const step of round.players) if (step !== null) {
        if (!['key', 'click', 'wait'].includes(step.type)) throw new Error('玩家输入类型无效');
        validateTrace({ owner: trace.owner, candidate: trace.candidate, url: trace.url, steps: [step, { type: 'assert', path: ['ready'], equals: true }] });
      }
      if (round.players.every(step => step === null)) throw new Error('至少一个玩家需要输入');
    } else if (round.type === 'reconnect') {
      if (Object.keys(round).some(key => !['type', 'player'].includes(key)) || ![0, 1].includes(round.player)) throw new Error('重连玩家无效');
    } else if (round.type === 'assertSame') {
      if (Object.keys(round).some(key => !['type', 'path'].includes(key))) throw new Error('双端比较字段无效');
      validateTrace({ owner: trace.owner, candidate: trace.candidate, url: trace.url, steps: [{ type: 'assert', path: round.path, equals: null }] });
      assertions++;
    } else if (round.type === 'assert') {
      if (Object.keys(round).some(key => !['type', 'player', 'path', 'equals', 'timeoutMs'].includes(key)) || ![0, 1].includes(round.player)) throw new Error('断言玩家无效');
      validateTrace({ owner: trace.owner, candidate: trace.candidate, url: trace.url, steps: [{ type: 'assert', path: round.path, equals: round.equals }] });
      if (!Object.hasOwn(round, 'equals') || !Number.isSafeInteger(round.timeoutMs ?? 5000) || (round.timeoutMs ?? 5000) < 0 || (round.timeoutMs ?? 5000) > 120000) throw new Error('断言值或超时无效');
      assertions++;
    } else throw new Error('不支持的双端步骤');
  }
  if (!assertions) throw new Error('至少需要一个断言');
  return trace;
}

/** 读取 JSON 状态路径，并区分缺失字段和空值。 */
function field(snapshot, path) {
  return path.reduce((value, key) => {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) throw new Error(`快照缺少 ${path.join('.')}`);
    return value[key];
  }, snapshot);
}

/** 取消时停止等待浏览器请求，随后关闭本轮会话。 */
async function abortable(operation, signal) {
  if (!signal) return operation();
  signal.throwIfAborted();
  let onAbort;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason ?? new Error('试玩已取消'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([operation(), cancelled]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

/** 使用各自会话执行并发动作，结果记录真实开始和结束时点。 */
export async function runTogether(manager, { project, trace, signal }) {
  validateTogether(trace);
  const report = { schema: 'web-playtest-together-v1', project, candidate: trace.candidate, owner: trace.owner, url: trace.url, status: 'FAIL', players: [], rounds: [] };
  const ids = [];
  const options = { ...trace, project, readyTimeoutMs: trace.readyTimeoutMs ?? 15000 };
  const start = performance.now();
  /** 按单调时钟记录时间，避免系统时钟变化影响排序。 */
  const now = () => Math.round((performance.now() - start) * 100) / 100;
  try {
    for (let i = 0; i < 2; i++) {
      signal?.throwIfAborted();
      const opened = await abortable(() => manager.open(options, signal), signal);
      ids.push(opened.id);
      report.players.push({ sessionId: opened.id, httpStatus: opened.httpStatus });
      if (!opened.httpStatus || opened.httpStatus < 200 || opened.httpStatus >= 400) throw new Error(`预览 HTTP 状态无效：${opened.httpStatus}`);
    }
    const resources = ids.map(id => manager.resource(trace.owner, id));
    await abortable(() => Promise.all(resources.map(resource => resource.waitReady())), signal);
    const initial = await abortable(() => Promise.all(resources.map(resource => resource.snapshot())), signal);
    if (initial.some(snapshot => snapshot?.ready !== true)) throw new Error('游戏快照尚未就绪');
    report.players.forEach((player, index) => { player.initialSnapshot = initial[index]; });
    for (const round of trace.rounds) {
      signal?.throwIfAborted();
      if (round.type === 'act') {
        const inputs = await abortable(() => Promise.all(round.players.map(async (step, index) => {
          if (step === null) return null;
          const startedMs = now();
          await resources[index].act(step);
          return { step, startedMs, endedMs: now() };
        })), signal);
        const snapshots = await abortable(() => Promise.all(resources.map(async resource => ({ value: await resource.snapshot(), sampledMs: now() }))), signal);
        report.rounds.push({ type: 'act', inputs, snapshots });
      } else if (round.type === 'reconnect') {
        const resource = resources[round.player];
        const previous = await abortable(() => resource.snapshot(), signal);
        await abortable(() => resource.reconnect(), signal);
        await abortable(() => resource.waitReady(), signal);
        report.rounds.push({ ...round, previous, sampledMs: now(), snapshot: await abortable(() => resource.snapshot(), signal) });
      } else if (round.type === 'assertSame') {
        const snapshots = await abortable(() => Promise.all(resources.map(resource => resource.snapshot())), signal);
        const values = snapshots.map(snapshot => field(snapshot, round.path));
        if (!isDeepStrictEqual(values[0], values[1])) throw new Error(`双端状态不一致：${round.path.join('.')}`);
        report.rounds.push({ ...round, values, sampledMs: now() });
      } else {
        const deadline = performance.now() + (round.timeoutMs ?? 5000);
        let actual;
        do {
          signal?.throwIfAborted();
          actual = field(await abortable(() => resources[round.player].snapshot(), signal), round.path);
          if (isDeepStrictEqual(actual, round.equals)) break;
          if (performance.now() >= deadline) throw new Error(`玩家 ${round.player} 状态断言失败：${round.path.join('.')}`);
          await new Promise(done => setTimeout(done, 25));
        } while (true);
        report.rounds.push({ ...round, actual, sampledMs: now() });
      }
    }
    report.status = 'PASS';
  } catch (error) { report.error = error.message; }
  finally {
    const results = await Promise.allSettled(ids.map(id => manager.close(trace.owner, id)));
    const errors = results.filter(result => result.status === 'rejected');
    if (errors.length) { report.status = 'FAIL'; report.cleanupError = errors.map(result => result.reason.message).join('；'); }
  }
  return report;
}

/** 在既有本机预览上执行双端轨迹，输出可复验的实际记录。 */
async function main(args) {
  if (args.length !== 4 || args[0] !== '--project' || args[2] !== '--trace' || !isAbsolute(args[1])) throw new Error('用法：--project <项目绝对路径> --trace <轨迹 JSON>');
  const project = await realpath(args[1]);
  const trace = validateTogether(JSON.parse(await readFile(args[3], 'utf8')));
  const chromium = await projectChromium(project);
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error('试玩已取消'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const report = await runTogether(new WebPlaytestSessions(new PlaywrightDriver(chromium)), { project, trace, signal: controller.signal });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (report.status !== 'PASS') process.exitCode = 1;
    if (trace.cdpUrl) await new Promise(done => process.stdout.write('', done)).then(() => process.exit(process.exitCode ?? 0));
  } finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
