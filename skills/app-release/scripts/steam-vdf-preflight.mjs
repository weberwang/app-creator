#!/usr/bin/env node
/** 检查 SteamPipe VDF 声明和引用路径，不连接账号或上传。 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { offlineLocalPath } from './offline-local-path.mjs';

/** 解析常见 KeyValues 嵌套块，遇到条件或 include 时报告不支持。 */
function parseVdf(source) {
  const tokens = source.match(/"[^"]*"|\/\/[^\r\n]*|[{}]|[^\s{}"]+/g) ?? [];
  const values = tokens.filter((token) => !token.startsWith('//')).map((token) => token.startsWith('"') ? token.slice(1, -1) : token);
  let position = 0;
  /** 保留重复键，Steam 允许多个 FileMapping。 */
  function block(nested = false) {
    const pairs = [];
    while (position < values.length && values[position] !== '}') {
      const key = values[position++];
      if (!key || key.startsWith('#') || key.startsWith('[') || key === '{') throw new Error(`不支持的 VDF 语法：${key}`);
      const value = values[position++];
      if (!value || value === '}') throw new Error(`VDF 缺少值：${key}`);
      pairs.push([key.toLowerCase(), value === '{' ? block(true) : value]);
    }
    if (nested && values[position++] !== '}') throw new Error('VDF 缺少闭合括号');
    if (!nested && position !== values.length) throw new Error('VDF 括号不匹配');
    return pairs;
  }
  return block();
}

/** 提取必须唯一的键，避免重复声明产生不同解释。 */
function one(pairs, key, required = true) {
  const found = pairs.filter(([name]) => name === key);
  if (found.length > 1 || (required && found.length !== 1)) throw new Error(`VDF 字段需要唯一：${key}`);
  return found[0]?.[1];
}

/** 对常见 app build 检查引用脚本与内容根，通配匹配仍交由 SteamPipe Preview。 */
export function checkSteamVdf(file) {
  const script = offlineLocalPath(file);
  const app = one(parseVdf(readFileSync(script, 'utf8')), 'appbuild');
  if (!Array.isArray(app)) throw new Error('AppBuild 必须为对象');
  const appid = one(app, 'appid');
  if (!/^[1-9]\d*$/.test(appid)) throw new Error('AppID 必须为正整数');
  const depots = one(app, 'depots');
  if (!Array.isArray(depots) || !depots.length) throw new Error('Depots 必须包含 depot');
  const scriptDir = dirname(script);
  /** 用脚本所在目录解析相对路径，兼容 VDF 的 Windows 分隔符。 */
  function localPath(base, raw) {
    const normalized = raw.replaceAll('\\', '/');
    if (/^[A-Za-z]:\//.test(normalized) && process.platform !== 'win32') throw new Error(`无法在当前平台核对路径：${raw}`);
    return offlineLocalPath(normalized, base);
  }
  const defaultRoot = one(app, 'contentroot', false) ?? '.';
  const result = [];
  for (const [id, source] of depots) {
    if (!/^[1-9]\d*$/.test(id) || result.some((item) => item.id === id)) throw new Error(`无效或重复 DepotID：${id}`);
    const depotFile = typeof source === 'string' ? localPath(scriptDir, source) : null;
    const depot = depotFile ? one(parseVdf(readFileSync(depotFile, 'utf8')), 'depotbuild') : source;
    if (!Array.isArray(depot)) throw new Error(`Depot 配置无效：${id}`);
    const declared = one(depot, 'depotid', false);
    if (declared && declared !== id) throw new Error(`DepotID 不一致：${id}`);
    const contentRoot = one(depot, 'contentroot', false);
    const root = contentRoot ? localPath(depotFile ? dirname(depotFile) : scriptDir, contentRoot) : localPath(scriptDir, defaultRoot);
    if (!statSync(root).isDirectory()) throw new Error(`ContentRoot 不是目录：${root}`);
    const mappings = depot.filter(([key]) => key === 'filemapping').map(([, value]) => value);
    if (!mappings.length) throw new Error(`Depot 缺少 FileMapping：${id}`);
    for (const mapping of mappings) {
      if (!Array.isArray(mapping) || typeof one(mapping, 'localpath') !== 'string' || typeof one(mapping, 'depotpath') !== 'string') throw new Error(`FileMapping 无效：${id}`);
    }
    result.push({ id, depotFile, contentRoot: root, mappings: mappings.length });
  }
  return { appid, script, depots: result, limitation: '未展开通配符或检查排除规则，请用 SteamPipe Preview 验证最终映射' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error('用法：node steam-vdf-preflight.mjs app_build.vdf');
    console.log(JSON.stringify(checkSteamVdf(process.argv[2]), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
