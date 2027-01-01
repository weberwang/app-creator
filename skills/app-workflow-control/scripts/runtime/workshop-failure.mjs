import { lstatSync } from 'node:fs';

/** 诊断只携带稳定的分类，拒绝把上游自定义的错误码当作可转发的文本。 */
const safeCodes = new Set([
  'REVIEW_DECIDED', 'INVALID_INPUT', 'VERIFICATION_STALE', 'BUSY', 'LOCK_FAILED', 'WRITE_FAILED',
  'CONCURRENT_MODIFICATION', 'NOT_FOUND', 'PATH_OUT_OF_SCOPE', 'FORBIDDEN_PATH', 'INVALID_STATE', 'ALREADY_EXISTS',
  'ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'EEXIST', 'ENOSPC', 'ETIMEDOUT', 'ECONNRESET',
]);
const scriptsRoot = new URL('../', import.meta.url).href;

/** 限制为入口或运行时目录内真实存在的普通模块，虚拟脚本提供的任意文件名不能转发。 */
function workshopLocation(site) {
  const url = site.getFileName();
  if (site.isEval() || !url?.startsWith(scriptsRoot)) return;
  const file = url.slice(scriptsRoot.length);
  const line = site.getLineNumber();
  if (!/^(?:module-entity-review-mcp|runtime\/[a-z][a-z0-9-]{0,78})\.mjs$/.test(file)
    || !Number.isInteger(line) || line < 1 || line > 99999) return;
  if (lstatSync(new URL(url), { throwIfNoEntry: false })?.isFile()) return file + ':' + line;
}

/** 只读 V8 生成的调用位置。已被格式化或覆盖的堆栈一律舍弃，防止消息中的伪造堆栈混入诊断。 */
function workshopFrames(error) {
  const frames = [];
  if (!(error instanceof Error)) return frames;
  const previous = Error.prepareStackTrace;
  try {
    // 不跨异步边界，原格式化器仍负责错误本身的展示；诊断只收集工坊目录下的模块和行号。
    Error.prepareStackTrace = (target, sites) => {
      if (target === error) {
        for (const site of sites) {
          const location = workshopLocation(site);
          if (location) frames.push(location);
          if (frames.length === 3) break;
        }
      }
      return previous ? previous(target, sites) : [String(target), ...sites.map(site => '    at ' + site)].join('\n');
    };
    try { void error.stack; }
    finally { Error.prepareStackTrace = previous; }
  } catch { /* 诊断不可用时仍须返回原业务错误。 */ }
  return frames;
}

/** 使用当前连接的注册表和插件清单构造失败响应，诊断与仅供原界面显示的错误正文分离。 */
export function createWorkshopFailure(tools, version) {
  const names = new Set(tools.map(tool => tool.name));
  const validVersion = typeof version === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version);
  /** 子操作仅从注册名中选取。只有入口明确确认未执行时，才允许原卡重连后重新提交。 */
  return function failure(error, name, childName, { inlineSessionMissing = false } = {}) {
    const tool = name === 'call_workshop_inline_review' && names.has(childName) ? childName : name;
    const code = inlineSessionMissing ? 'INLINE_SESSION_MISSING' : safeCodes.has(error.code) ? error.code : 'TOOL_ERROR';
    const frames = workshopFrames(error);
    const diagnostic = { code, ...(names.has(tool) && { tool }), ...(validVersion && { version }),
      ...(frames.length && { frames }) };
    return { isError: true, structuredContent: { diagnostic,
      ...(code === 'REVIEW_DECIDED' && { stale: true }), ...(inlineSessionMissing && { inlineSessionMissing }) },
      content: [{ type: 'text', text: error.message }] };
  };
}
