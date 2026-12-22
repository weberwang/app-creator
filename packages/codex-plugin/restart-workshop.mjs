#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import {
  closeSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parse } from 'smol-toml';

// 目标固定为当前用户的本地工坊，命令行不能指定其他文件或插件。
const configPath = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml');
const pluginId = 'app-creator-workshop@app-creator';
const workshopTable = /^\[\s*plugins\s*\.\s*(["'])app-creator-workshop@app-creator\1\s*\]\s*(?:#.*)?$/;
const switchLine = /^([ \t]*enabled[ \t]*=[ \t]*)(true|false)[ \t]*(?:#.*)?$/;

/** 用完整文档确认目标布尔值，保留原文中的 UTF-8 字节序标记。 */
function readEnabled(source) {
  const enabled = parse(source.replace(/^\uFEFF/, '')).plugins?.[pluginId]?.enabled;
  if (typeof enabled !== 'boolean') throw new Error();
  return enabled;
}

/** 只读取普通文件，拒绝会在重新编码时丢失原字节的输入。 */
function readConfig() {
  const status = lstatSync(configPath);
  if (!status.isFile()) throw new Error();
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(configPath));
  return { source, enabled: readEnabled(source), mode: status.mode & 0o777 };
}

/** 只改明确表中的单行开关，避免重新序列化其他设置、注释与换行。 */
function invertSwitch({ source, enabled }) {
  const lines = source.split('\n');
  let inWorkshop = false;
  let found = false;
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) inWorkshop = workshopTable.test(trimmed);
    if (!inWorkshop) continue;
    const match = switchLine.exec(line.replace(/\r$/, ''));
    if (!match) continue;
    if (found || match[2] !== String(enabled)) throw new Error();
    found = true;
    lines[index] = match[1] + String(!enabled) + line.slice(match[1].length + match[2].length);
  }
  const updated = lines.join('\n');
  // 多行字符串也可能含有形似表头和开关的文本，只有实际目标发生反转才允许落盘。
  if (!found || readEnabled(updated) !== !enabled) throw new Error();
  return updated;
}

/** 同目录暂存并在替换前核对快照，避免发布半份文件或覆盖已发现的并发编辑。 */
function commitSwitch(config) {
  const updated = invertSwitch(config);
  const temp = `${configPath}.${randomUUID()}.tmp`;
  const fd = openSync(temp, 'wx', config.mode);
  try {
    try {
      writeFileSync(fd, updated, { flush: true });
    } finally {
      closeSync(fd);
    }
    if (!lstatSync(configPath).isFile() || !readFileSync(configPath).equals(Buffer.from(config.source))) {
      throw new Error();
    }
    renameSync(temp, configPath);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** 启用时使用最新快照，等待期间其他设置的修改也要保留。 */
function enableWorkshop(config) {
  if (config.enabled) return;
  commitSwitch(config);
  if (!readConfig().enabled) throw new Error();
}

/** 给宿主留出处理关闭事件的时间，常规退出信号只中止等待，仍执行恢复。 */
async function restartWorkshop() {
  if (process.argv.length !== 2) throw new Error();
  const config = readConfig();
  if (!config.enabled) {
    enableWorkshop(config);
    console.log('App 制作工坊的用户配置已启用。');
    return;
  }

  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => controller.abort());
  }
  commitSwitch(config);
  try {
    if (readConfig().enabled) throw new Error();
    await delay(1000, undefined, { signal: controller.signal });
  } finally {
    enableWorkshop(readConfig());
  }
  console.log('App 制作工坊的用户配置已先关闭再启用。');
}

try {
  await restartWorkshop();
} catch {
  // TOML 解析错误可能带有敏感配置原文，禁止透传异常或堆栈。
  console.error('未能完成 App 制作工坊的配置操作，请在 Codex 插件设置中检查并手动启用工坊。');
  process.exitCode = 1;
}
