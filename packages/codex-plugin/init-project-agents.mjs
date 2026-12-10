#!/usr/bin/env node
import { homedir } from 'node:os';
import {
  closeSync, constants, copyFileSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';

// 安装范围固定为工坊角色，避免把包里的其他 TOML 写入目标配置目录。
const ROLE_FILES = [
  'character_animator.toml',
  'game_designer.toml',
  'level_designer_2d.toml',
  'level_designer_3d.toml',
  'live_ops_designer.toml',
  'modeler_3d.toml',
  'multiplayer_engineer.toml',
  'narrative_designer.toml',
  'product_planner.toml',
  'rigger_2d.toml',
  'rigger_3d.toml',
  'technical_artist.toml',
  'vfx_artist.toml',
];
const SOURCE_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), 'agents');

/** 读取路径状态，并保留不存在和其他文件系统错误的区别。 */
function getStatus(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** 路径比较使用真实路径，Windows 盘符和文件名按不区分大小写处理。 */
function samePath(first, second) {
  const normalize = (value) => process.platform === 'win32' ? value.toLowerCase() : value;
  return normalize(first) === normalize(second);
}

/** 检查角色目标，已有相同文件可复用，其他内容必须交由用户处理。 */
function isInstalled(path, content) {
  const status = getStatus(path);
  if (!status) return false;
  if (status.isSymbolicLink() || !status.isFile()) {
    throw new Error(`角色目标不是普通文件：${path}`);
  }
  if (!readFileSync(path).equals(content)) {
    throw new Error(`角色文件已存在且内容不同，请先处理冲突：${path}`);
  }
  return true;
}

/** 确保目标目录为普通目录，拒绝符号链接和 Windows 联接。 */
function ensureDirectory(path, recursive = false) {
  const existing = getStatus(path);
  if (!existing) {
    try {
      mkdirSync(path, { recursive });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const status = lstatSync(path);
  if (status.isSymbolicLink() || !status.isDirectory()) {
    throw new Error(`安装目录不是普通目录：${path}`);
  }
}

/** 排他发布完整角色文件，项目模式检查内容，全局模式保留并发创建的同名文件。 */
function installFile(path, content, skipExisting = false) {
  const temporary = join(dirname(path), `.app-creator-agent-${randomUUID()}.tmp`);
  const file = openSync(temporary, 'wx');
  try {
    try {
      writeFileSync(file, content);
    } finally {
      closeSync(file);
    }
    try {
      try {
        linkSync(temporary, path);
      } catch (error) {
        // 不支持硬链接的文件系统仍可进行排他复制，保护已有文件。
        if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM'].includes(error.code)) throw error;
        copyFileSync(temporary, path, constants.COPYFILE_EXCL);
      }
      return true;
    } catch (error) {
      // 全局模式不能覆盖其他进程刚写入的自定义角色。
      if (error.code === 'EEXIST' && (skipExisting || isInstalled(path, content))) return false;
      throw error;
    }
  } finally {
    unlinkSync(temporary);
  }
}

/** 读取插件携带的固定角色，供项目和全局安装共用。 */
function readRoles() {
  return ROLE_FILES.map((name) => {
    const source = join(SOURCE_DIRECTORY, name);
    const status = lstatSync(source);
    if (status.isSymbolicLink() || !status.isFile()) throw new Error(`角色来源不是普通文件：${source}`);
    return { name, content: readFileSync(source) };
  });
}

/** 安装工坊专用角色，所有现存冲突均在创建角色文件前检查。 */
function installAgents(projectPath) {
  const requested = resolve(projectPath);
  const project = realpathSync(requested);
  if (!lstatSync(project).isDirectory()) throw new Error(`目标项目不是目录：${requested}`);
  if (samePath(project, realpathSync(homedir()))) {
    throw new Error('目标项目不能是用户主目录，以免写入全局 Codex 配置');
  }
  const codexDirectory = join(project, '.codex');
  if (process.env.CODEX_HOME) {
    const userCodexHome = resolve(process.env.CODEX_HOME);
    const userCodexPath = getStatus(userCodexHome) ? realpathSync(userCodexHome) : userCodexHome;
    if (samePath(codexDirectory, userCodexPath)) {
      throw new Error(`目标项目配置目录与 CODEX_HOME 相同：${codexDirectory}`);
    }
  }

  const roles = readRoles();

  const agentsDirectory = join(codexDirectory, 'agents');
  // 先检查已有目录，避免经由链接检查或创建项目范围外的角色文件。
  for (const directory of [codexDirectory, agentsDirectory]) {
    const status = getStatus(directory);
    if (status && (status.isSymbolicLink() || !status.isDirectory())) {
      throw new Error(`安装目录不是普通目录：${directory}`);
    }
  }
  for (const role of roles) isInstalled(join(agentsDirectory, role.name), role.content);

  ensureDirectory(codexDirectory);
  ensureDirectory(agentsDirectory);
  for (const role of roles) {
    const target = join(agentsDirectory, role.name);
    if (isInstalled(target, role.content)) {
      console.log(`已存在相同角色：${role.name}`);
    } else if (installFile(target, role.content)) {
      console.log(`已安装角色：${role.name}`);
    } else {
      console.log(`已存在相同角色：${role.name}`);
    }
  }
  console.log(`目标项目：${project}`);
}

/** 读取已有角色的顶层名称，识别文件名不同但角色名相同的配置。 */
function existingRoleNames(directory) {
  const names = new Map();
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.toml')) continue;
    const path = join(directory, entry.name);
    const content = readFileSync(path, 'utf8');
    try {
      const name = parse(content).name;
      if (typeof name === 'string' && !names.has(name)) names.set(name, path);
    } catch {
      // 无法解析的无关配置不应阻止安装缺失的其他角色。
    }
  }
  return names;
}

/** 显式安装到用户 Codex 配置目录，已有同名配置始终保留。 */
function installGlobalAgents() {
  const roles = readRoles();
  const configuredHome = process.env.CODEX_HOME;
  const codexDirectory = resolve(configuredHome?.trim() ? configuredHome : join(homedir(), '.codex'));
  const agentsDirectory = join(codexDirectory, 'agents');
  ensureDirectory(codexDirectory, true);
  ensureDirectory(agentsDirectory);
  const existingNames = existingRoleNames(agentsDirectory);

  for (const role of roles) {
    const target = join(agentsDirectory, role.name);
    const name = role.name.slice(0, -'.toml'.length);
    const existingPath = getStatus(target) ? target : existingNames.get(name);
    if (existingPath) {
      console.log(`已存在角色，保留原配置：${existingPath}`);
    } else if (installFile(target, role.content, true)) {
      console.log(`已安装角色：${target}`);
    } else {
      console.log(`已存在角色，保留原配置：${target}`);
    }
  }
  console.log(`全局 Codex 配置目录：${codexDirectory}`);
}

/** 只接受明确的全局或项目安装方式。 */
function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log('用法：node init-project-agents.mjs --global');
    console.log('      node init-project-agents.mjs --project <已有项目目录>');
    return;
  }
  if (args.length === 1 && args[0] === '--global') {
    installGlobalAgents();
    return;
  }
  if (args.length !== 2 || args[0] !== '--project' || !args[1] || args[1].startsWith('--')) {
    throw new Error('请使用 --global 或 --project <已有项目目录>，或使用 --help 查看用法');
  }
  installAgents(args[1]);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`子代理初始化失败：${error.message}`);
  process.exitCode = 1;
}
