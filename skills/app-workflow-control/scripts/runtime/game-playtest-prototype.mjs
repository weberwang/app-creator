import { extname } from 'node:path';
import { WorkflowError } from './io.mjs';

const MAX_HTML_BYTES = 2 * 1024 * 1024;
// 试玩卡的隔离环境不加载其他模块文件，入口内的常见静态或动态依赖应在送审前合并。
const MODULE_DEPENDENCY = /(?:^|[;}\n])\s*(?:import\s*(?:['"]|[^()"'`;]*?\bfrom\s*['"])|export\s*(?:\*[^;]*?|\{[^}]*\})\s*from\s*['"])|\bimport\s*\(/m;

/** 核对单文件试玩入口及源码；完整体验由用户在实际原型中确认。 */
export function gamePlaytestHtml(path, bytes) {
  if (extname(path).toLowerCase() !== '.html' || bytes.length > MAX_HTML_BYTES) {
    throw new WorkflowError('完整循环试玩须使用不超过 2 MiB 的单文件 HTML 原型');
  }
  let html;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new WorkflowError('HTML 试玩原型须使用 UTF-8 文本'); }
  const source = html.replace(/<!--[\s\S]*?-->/g, '');
  const scripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  if (scripts.some(([, , body]) => MODULE_DEPENDENCY.test(body))) {
    throw new WorkflowError('HTML 试玩原型须将模块依赖合并到同一文件');
  }
  // 允许内联模块和经典脚本，外部脚本的变更无法由这份原型摘要覆盖。
  const hasInlineLogic = scripts.some(([, attributes, body]) => {
    const type = /\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes)?.slice(1).find((value) => value !== undefined);
    return body.trim() && (type === undefined || /^(?:module|(?:application|text)\/(?:java|ecma)script)$/i.test(type.trim()));
  });
  if (!/^\s*(?:<!doctype\s+html\s*>\s*)?<html(?:\s|>)/i.test(source) || !/<body(?:\s|>)/i.test(source)
    || scripts.some(([, attributes]) => /\ssrc\s*=/i.test(attributes)) || !hasInlineLogic) {
    throw new WorkflowError('HTML 试玩原型须包含真实的页面正文和内联交互脚本，所有试玩逻辑随同一文件交付');
  }
  return html;
}
