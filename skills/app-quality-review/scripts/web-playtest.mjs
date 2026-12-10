#!/usr/bin/env node
/** 在隔离会话中重放真实 Web 游戏输入并读取项目公开的状态快照。 */
import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

/** 校验非空的项目、候选和会话身份。 */
function nonempty(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} 必须是非空字符串`);
  return value;
}

/** 限制访问本机预览或本机调试端点，避免令牌与外部地址进入报告。 */
function localUrl(value, name, protocols) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} 不是有效 URL`); }
  if (!protocols.includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} 必须是无凭据、查询和片段的本机地址`);
  }
  return url;
}

/** 校验与重放无关的未知字段也会失败，防止调用者误以为参数已生效。 */
function keys(value, allowed, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} 必须是对象`);
  const extra = Object.keys(value).filter(key => !allowed.includes(key));
  if (extra.length) throw new Error(`${name} 包含未支持字段：${extra.join('、')}`);
}

/** 保证时间有界，避免失效项目让采集命令永久等待。 */
function duration(value, name, maximum) {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new Error(`${name} 必须是 0 到 ${maximum} 的整数毫秒`);
  }
  return value;
}

/** 校验轨迹，并确保至少一条断言真正检查正式游戏状态。 */
export function validateTrace(trace) {
  keys(trace, ['candidate', 'owner', 'url', 'cdpUrl', 'channel', 'readyTimeoutMs', 'steps'], '轨迹');
  nonempty(trace.candidate, 'candidate');
  nonempty(trace.owner, 'owner');
  localUrl(trace.url, 'url', ['http:', 'https:']);
  if (trace.cdpUrl !== undefined) localUrl(trace.cdpUrl, 'cdpUrl', ['http:', 'https:', 'ws:', 'wss:']);
  if (trace.channel !== undefined && (!['msedge', 'chrome'].includes(trace.channel) || trace.cdpUrl !== undefined)) {
    throw new Error('channel 只能指定 msedge 或 chrome，且不能与 cdpUrl 同时使用');
  }
  if (duration(trace.readyTimeoutMs ?? 15000, 'readyTimeoutMs', 120000) === 0) {
    throw new Error('readyTimeoutMs 必须大于零');
  }
  if (!Array.isArray(trace.steps) || trace.steps.length === 0 || trace.steps.length > 200) {
    throw new Error('steps 必须包含 1 至 200 个步骤');
  }
  let assertions = 0;
  for (const [index, step] of trace.steps.entries()) {
    const label = `steps[${index}]`;
    if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error(`${label} 必须是对象`);
    if (step.type === 'key') {
      keys(step, ['type', 'key'], label);
      nonempty(step.key, `${label}.key`);
    } else if (step.type === 'click') {
      keys(step, ['type', 'selector'], label);
      nonempty(step.selector, `${label}.selector`);
    } else if (step.type === 'wait') {
      keys(step, ['type', 'ms'], label);
      duration(step.ms, `${label}.ms`, 120000);
    } else if (step.type === 'assert') {
      keys(step, ['type', 'path', 'equals'], label);
      if (!Array.isArray(step.path) || step.path.length === 0
        || step.path.some(part => typeof part !== 'string' || !part || ['__proto__', 'constructor', 'prototype'].includes(part))
        || !Object.hasOwn(step, 'equals')) throw new Error(`${label} 需要有效状态路径和 equals`);
      assertions++;
    } else throw new Error(`${label}.type 不受支持`);
  }
  if (!assertions) throw new Error('轨迹需要至少一个状态断言');
  return trace;
}

/** 从所属项目查找 Playwright，避免依赖插件自身的安装位置。 */
export async function projectChromium(project) {
  const load = createRequire(join(project, 'package.json'));
  for (const name of ['playwright', 'playwright-core']) {
    let entry;
    try { entry = load.resolve(name); } catch (error) {
      if (error.code === 'MODULE_NOT_FOUND') continue;
      throw error;
    }
    const module = await import(pathToFileURL(entry).href);
    const chromium = module.chromium ?? module.default?.chromium;
    if (!chromium) throw new Error(`${name} 缺少 chromium 接口`);
    return chromium;
  }
  throw new Error('项目未安装 playwright 或 playwright-core');
}

/** 去掉诊断 URL 的查询参数和凭据，避免把业务参数写入证据。 */
function diagnosticUrl(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch { return '[无效地址]'; }
}

/** 为每次试玩创建隔离上下文，采用已配置的本机 CDP 或本任务浏览器。 */
export class PlaywrightDriver {
  constructor(chromium) { this.chromium = chromium; }

  /** 创建会话和受控页面，任何中途错误均释放已经取得的对象。 */
  async open(options) {
    const preview = localUrl(options.url, 'url', ['http:', 'https:']);
    let browser;
    let context;
    const shared = options.cdpUrl !== undefined;
    try {
      browser = shared
        ? await this.chromium.connectOverCDP(options.cdpUrl)
        : await this.chromium.launch({ headless: true, ...(options.channel && { channel: options.channel }) });
      context = await browser.newContext();
      // 使用全新上下文并拦截顶层跳转，保留游戏依赖的正常子资源加载。
      await context.route('**/*', async route => {
        const request = route.request();
        if (request.isNavigationRequest() && request.frame() === request.frame().page().mainFrame()) {
          let destination;
          try { destination = new URL(request.url()); } catch { destination = null; }
          if (!destination || destination.origin !== preview.origin || destination.username || destination.password) {
            await route.abort('blockedbyclient');
            return;
          }
        }
        await route.continue();
      });
      const page = await context.newPage();
      const diagnostics = { pageErrors: [], failedRequests: [], httpErrors: [] };
      page.on('pageerror', error => diagnostics.pageErrors.push(String(error.message).slice(0, 1000)));
      page.on('requestfailed', request => diagnostics.failedRequests.push({
        url: diagnosticUrl(request.url()), error: String(request.failure()?.errorText ?? '请求失败').slice(0, 300),
      }));
      page.on('response', response => {
        const status = response.status();
        if (status >= 400) diagnostics.httpErrors.push({ url: diagnosticUrl(response.url()), status });
      });
      const response = await page.goto(preview.href, { waitUntil: 'domcontentloaded', timeout: options.readyTimeoutMs });
      const httpStatus = response?.status() ?? null;

      let closed = false;
      return {
        httpStatus,
        diagnostics,
        async waitReady() {
          await page.waitForFunction(async () => {
            const bridge = globalThis.__WORKSHOP_PLAYTEST__;
            return Boolean(bridge && typeof bridge.snapshot === 'function' && (await bridge.snapshot())?.ready === true);
          }, null, { timeout: options.readyTimeoutMs });
        },
        async snapshot() {
          return page.evaluate(async () => {
            const bridge = globalThis.__WORKSHOP_PLAYTEST__;
            if (!bridge || typeof bridge.snapshot !== 'function') throw new Error('试玩快照接口缺失');
            const value = await bridge.snapshot();
            const json = JSON.stringify(value);
            if (json === undefined) throw new Error('试玩快照无法序列化');
            return JSON.parse(json);
          });
        },
        async act(step) {
          if (step.type === 'key') await page.keyboard.press(step.key);
          else if (step.type === 'click') await page.locator(step.selector).click({ timeout: options.readyTimeoutMs });
          else if (step.type === 'wait') await page.waitForTimeout(step.ms);
          else throw new Error('不支持的输入步骤');
        },
        /** 重载当前玩家页面，使用相同浏览器上下文验证重连。 */
        async reconnect() {
          const response = await page.reload({ waitUntil: 'domcontentloaded', timeout: options.readyTimeoutMs });
          const status = response?.status();
          if (!status || status < 200 || status >= 400) throw new Error(`重连 HTTP 状态无效：${status}`);
        },
        async close() {
          if (closed) return;
          const failures = [];
          try { await context.close(); } catch (error) { failures.push(error.message); }
          // CDP 浏览器由其他进程拥有，Browser.close 可能关闭整个共享浏览器。
          if (!shared) {
            try { await browser.close(); } catch (error) { failures.push(error.message); }
          }
          if (failures.length) throw new Error(failures.join('；'));
          closed = true;
        },
      };
    } catch (error) {
      const failures = [];
      if (context) await context.close().catch(cause => failures.push(cause.message));
      if (browser && !shared) await browser.close().catch(cause => failures.push(cause.message));
      if (failures.length) throw new Error(`${error.message}；清理失败：${failures.join('；')}`);
      throw error;
    }
  }
}

/** 将会话限制给创建者，并处理退出时仍在打开的上下文。 */
export class WebPlaytestSessions {
  constructor(driver) {
    this.driver = driver;
    this.sessions = new Map();
    this.pending = new Map();
    this.closing = new Map();
  }

  /** 等待打开并登记所有权，取消或清理时回收晚到的会话。 */
  async open(options, signal) {
    const owner = nonempty(options.owner, 'owner');
    if (this.closing.has(owner)) throw new Error('会话清理正在进行');
    signal?.throwIfAborted();
    const pending = (async () => {
      const resource = await this.driver.open(options);
      const id = randomUUID();
      this.sessions.set(id, { owner, resource });
      if (signal?.aborted || this.closing.has(owner)) {
        await this.close(owner, id);
        if (signal?.aborted) signal.throwIfAborted();
        throw new Error('会话在打开期间已被清理');
      }
      return { id, httpStatus: resource.httpStatus };
    })();
    if (!this.pending.has(owner)) this.pending.set(owner, new Set());
    this.pending.get(owner).add(pending);
    try { return await pending; } finally {
      const current = this.pending.get(owner);
      current.delete(pending);
      if (!current.size) this.pending.delete(owner);
    }
  }

  /** 读取当前所有者的会话资源。 */
  resource(owner, id) {
    const session = this.sessions.get(id);
    if (!session || session.owner !== owner) throw new Error('试玩会话不属于当前所有者');
    return session.resource;
  }

  /** 回收一个属于当前所有者的上下文。 */
  async close(owner, id) {
    const resource = this.resource(owner, id);
    await resource.close();
    this.sessions.delete(id);
  }

  /** 等待未完成的打开操作，再仅清理当前所有者的会话。 */
  async cleanup(owner) {
    if (this.closing.has(owner)) return this.closing.get(owner);
    const cleanup = (async () => {
      await Promise.allSettled([...(this.pending.get(owner) ?? [])]);
      const ids = [...this.sessions.entries()].filter(([, session]) => session.owner === owner).map(([id]) => id);
      const results = await Promise.allSettled(ids.map(id => this.close(owner, id)));
      const errors = results.filter(result => result.status === 'rejected');
      if (errors.length) throw new Error(`清理试玩会话失败：${errors.map(result => result.reason.message).join('；')}`);
    })();
    this.closing.set(owner, cleanup);
    try { await cleanup; } finally { this.closing.delete(owner); }
  }
}

/** 获取状态路径，区分缺失字段与 JSON 的 null。 */
function field(value, path) {
  let current = value;
  for (const part of path) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, part)) {
      throw new Error(`快照缺少状态路径 ${path.join('.')}`);
    }
    current = current[part];
  }
  return current;
}

/** 用户取消时及时进入会话清理，未完成的浏览器操作随后由上下文关闭终止。 */
async function abortable(action, signal) {
  if (!signal) return action();
  signal.throwIfAborted();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([action(), aborted]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

/** 重放轨迹并保留每个输入后的真实快照与断言结果。 */
export async function runTrace(manager, { project, trace, signal }) {
  validateTrace(trace);
  const options = { ...trace, project, readyTimeoutMs: trace.readyTimeoutMs ?? 15000 };
  const report = { schema: 'web-playtest-v1', project, candidate: trace.candidate, owner: trace.owner,
    url: trace.url, status: 'FAIL', httpStatus: null, ready: false, steps: [], diagnostics: null };
  let id;
  let resource;
  try {
    const opened = await manager.open(options, signal);
    id = opened.id;
    report.sessionId = id;
    report.httpStatus = opened.httpStatus;
    resource = manager.resource(trace.owner, id);
    if (!report.httpStatus || report.httpStatus < 200 || report.httpStatus >= 400) {
      throw new Error(`预览 HTTP 状态无效：${report.httpStatus}`);
    }
    await abortable(() => resource.waitReady(), signal);
    const initial = await abortable(() => resource.snapshot(), signal);
    if (!initial || typeof initial !== 'object' || initial.ready !== true) throw new Error('游戏快照尚未就绪');
    report.ready = true;
    report.initialSnapshot = initial;
    let snapshot = initial;
    for (const [index, step] of trace.steps.entries()) {
      signal?.throwIfAborted();
      if (step.type === 'assert') {
        const actual = field(snapshot, step.path);
        const ok = isDeepStrictEqual(actual, step.equals);
        report.steps.push({ index, type: step.type, path: step.path, expected: step.equals, actual, ok });
        if (!ok) throw new Error(`步骤 ${index} 状态断言失败`);
      } else {
        await abortable(() => resource.act(step), signal);
        snapshot = await abortable(() => resource.snapshot(), signal);
        report.steps.push({ index, ...step, snapshot });
      }
    }
    report.diagnostics = resource.diagnostics;
    report.status = 'PASS';
  } catch (error) {
    report.error = error.message;
    if (resource) report.diagnostics = resource.diagnostics;
  } finally {
    try { await manager.cleanup(trace.owner); } catch (error) {
      report.status = 'FAIL';
      report.cleanupError = error.message;
    }
  }
  return report;
}

/** 命令行消费真实项目的 Playwright 与采样轨迹，输出可供命令采集器记录的结果。 */
async function main(args) {
  if (args.length !== 4 || args[0] !== '--project' || args[2] !== '--trace' || !isAbsolute(args[1])) {
    throw new Error('用法：node web-playtest.mjs --project <项目绝对路径> --trace <轨迹 JSON>');
  }
  const project = await realpath(args[1]);
  const trace = validateTrace(JSON.parse(await readFile(args[3], 'utf8')));
  const chromium = await projectChromium(project);
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error('试玩已取消'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const result = await runTrace(new WebPlaytestSessions(new PlaywrightDriver(chromium)), { project, trace, signal: controller.signal });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.status !== 'PASS') process.exitCode = 1;
    // 共享 CDP 连接不调用 Browser.close，写完报告后由进程退出断开连接。
    if (trace.cdpUrl) await new Promise(done => process.stdout.write('', done)).then(() => process.exit(process.exitCode ?? 0));
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    console.log(JSON.stringify({ schema: 'web-playtest-v1', status: 'ERROR', error: error.message }));
    process.exitCode = 1;
  });
}
