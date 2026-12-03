#!/usr/bin/env node
/** 只读清点发行候选并核对明确的入口文件。 */
import { lstatSync, readdirSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { offlineLocalPath } from './offline-local-path.mjs';

/** 按目录层级清点普通文件，拒绝链接避免越过候选边界。 */
export function inventoryCandidate(root, entries) {
  if (!root || !entries.length) throw new Error('必须提供候选目录和至少一个入口');
  for (const entry of entries) {
    if (isAbsolute(entry) || /^[\\/]{2}/.test(entry) || entry.split(/[\\/]/).includes('..')) throw new Error(`入口必须位于候选内：${entry}`);
  }
  const base = offlineLocalPath(root);
  if (!lstatSync(base).isDirectory()) throw new Error('候选必须是目录');
  const files = [];
  /** 递归收集目录中的文件与字节数。 */
  function visit(directory) {
    for (const name of readdirSync(directory).sort()) {
      const path = resolve(directory, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`候选包含符号链接：${relative(base, path)}`);
      if (stat.isDirectory()) visit(path);
      else if (stat.isFile()) files.push({ path: relative(base, path).split(sep).join('/'), bytes: stat.size });
      else throw new Error(`候选包含非常规文件：${relative(base, path)}`);
    }
  }
  visit(base);
  for (const entry of entries) {
    const normalized = entry.replaceAll('\\', '/').replace(/^\.\//, '');
    const file = files.find((item) => item.path === normalized);
    if (!file || !file.bytes) throw new Error(`入口不存在或为空：${entry}`);
  }
  return { root: base, entries, files, totalBytes: files.reduce((sum, item) => sum + item.bytes, 0) };
}

/** 解析显式参数并输出可用于人工核对的 JSON 文件清单。 */
function main(args) {
  let root;
  const entries = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--root' && args[i + 1]) root = args[++i];
    else if (args[i] === '--entry' && args[i + 1]) entries.push(args[++i]);
    else throw new Error(`无效参数：${args[i]}`);
  }
  console.log(JSON.stringify(inventoryCandidate(root, entries), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
