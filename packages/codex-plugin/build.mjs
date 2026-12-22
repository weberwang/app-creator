#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BUNDLE_MARKER = '.app-creator-plugin.json';
const EXCLUDED_DIRECTORIES = new Set(['.git', '.agents', '.codex', '.github', '.idea', '.vscode', 'node_modules', '__pycache__', 'output']);

/** 在插件构建时内置模型查看器，Codex 卡片运行时无需外部模块或网络。 */
function buildModelViewer(stage) {
  const directory = join(stage, 'skills', 'app-workflow-control', 'assets');
  const nodeDependencies = join(ROOT, 'node_modules');
  const license = readFileSync(join(nodeDependencies, 'three', 'LICENSE'), 'utf8');
  buildSync({
    entryPoints: [join(directory, 'v4-model-viewer.js')],
    outfile: join(directory, 'v4-model-viewer.bundle.js'),
    nodePaths: [nodeDependencies],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    minify: true,
    legalComments: 'inline',
    banner: { js: `/*\n${license}\n*/` },
  });
}

/** 两个独立命令都从安装目录运行，内置 TOML 解析器，不依赖用户项目。 */
function buildPluginCommands(config, stage) {
  const entries = ['init-project-agents.mjs', 'restart-workshop.mjs'].map(name => join(config, name));
  for (const entry of entries) assertOrdinaryPath(entry);
  const nodeDependencies = join(ROOT, 'node_modules');
  const license = readFileSync(join(nodeDependencies, 'smol-toml', 'LICENSE'), 'utf8');
  buildSync({
    entryPoints: entries,
    outdir: stage,
    outExtension: { '.js': '.mjs' },
    nodePaths: [nodeDependencies],
    bundle: true,
    platform: 'node',
    format: 'esm',
    banner: { js: `/*\n${license}\n*/` },
  });
}

/** 确保构建路径的现存部分均为普通路径，避免写到链接指向的其他位置。 */
function assertOrdinaryPath(path) {
  let current = resolve(path);
  while (true) {
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) {
      throw new Error(`插件构建路径不能包含符号链接：${current}`);
    }
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

/** 只复制技能源码中的普通文件和目录，忽略依赖、Git 信息与运行产物。 */
function copySourceTree(source, destination) {
  const metadata = lstatSync(source);
  if (metadata.isSymbolicLink()) throw new Error(`插件源码不能包含符号链接：${source}`);
  if (metadata.isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (EXCLUDED_DIRECTORIES.has(entry.name)) continue;
      copySourceTree(join(source, entry.name), join(destination, entry.name));
    }
    return;
  }
  if (!metadata.isFile()) throw new Error(`插件源码包含不支持的文件：${source}`);
  copyFileSync(source, destination);
}

/** 定位 npm 的 JavaScript 入口，避免 Windows 依赖 shell 执行 npm.cmd。 */
function findNpmCli() {
  const searchPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ...searchPath.map((directory) => join(directory, 'node_modules', 'npm', 'bin', 'npm-cli.js')),
  ];
  // Unix 的 npm 常通过 PATH 中的软链接指向系统安装位置。
  for (const directory of searchPath) {
    const entry = join(directory, 'npm');
    if (existsSync(entry)) candidates.push(realpathSync(entry));
  }
  const npm = candidates.find((candidate) => candidate && existsSync(candidate) && lstatSync(candidate).isFile());
  if (!npm) throw new Error('找不到 npm，请安装与 Node.js 配套的 npm 后重新构建');
  return npm;
}

/** 在暂存包内按锁文件安装共享依赖，失败不会影响已安装的插件成品。 */
function installDependencies(runtimePath) {
  const command = spawnSync(process.execPath, [
    findNpmCli(), 'ci', '--omit=dev', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund',
  ], { cwd: runtimePath, stdio: 'inherit' });
  if (command.error) throw command.error;
  if (command.status !== 0) throw new Error(`插件依赖安装失败，退出码：${command.status}`);
}

/** 只清理由本次构建创建的暂存路径，并核对其父目录和名称。 */
function removeTemporary(path, parent) {
  if (dirname(resolve(path)) !== resolve(parent) || !path.startsWith(join(parent, '.app-creator-build-'))) {
    throw new Error('插件暂存路径超出构建目录');
  }
  assertOrdinaryPath(path);
  rmSync(path, { recursive: true, force: true });
}

/** 即使进程被强制中止，构建锁也能显示最后一次占用的进程。 */
function getLockOwner(path) {
  try {
    const pid = Number(readFileSync(path, 'utf8').trim());
    return Number.isSafeInteger(pid) && pid > 0 ? `（PID ${pid}）` : '';
  } catch {
    return '';
  }
}

/** 为不同宿主组装同一份技能、模型查看器和锁定依赖。 */
export function stageWorkshopRuntime(stage, sources, installRuntime = installDependencies) {
  assertOrdinaryPath(sources);
  if (typeof installRuntime !== 'function') throw new TypeError('插件依赖安装函数无效');
  mkdirSync(stage, { recursive: true });
  // 根包类型与源码一致，确保没有独立 package.json 的技能脚本仍按 ES 模块运行。
  writeFileSync(join(stage, 'package.json'), JSON.stringify({ private: true, type: 'module' }, null, 2) + '\n');
  copySourceTree(sources, join(stage, 'skills'));
  buildModelViewer(stage);
  installRuntime(join(stage, 'skills', 'app-skill-runtime'));
}

/** 在同一文件系统中发布构建产物，只替换带本构建器标记的目录。 */
export function publishPluginBundle(output, stageBundle) {
  const parent = dirname(output);
  const outputName = basename(output);
  assertOrdinaryPath(output);
  mkdirSync(parent, { recursive: true });
  assertOrdinaryPath(parent);
  // 排他锁覆盖检查、构建及替换，两个并发构建不能交叉移动同一个旧成品。
  const lockPath = join(parent, '.app-creator-build.lock');
  assertOrdinaryPath(lockPath);
  let lock;
  try {
    lock = openSync(lockPath, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`插件构建锁被占用${getLockOwner(lockPath)}，请检查 ${lockPath}`);
    throw error;
  }
  try {
    writeFileSync(lock, `${process.pid}\n`, 'utf8');
    if (existsSync(output)) {
      if (!lstatSync(output).isDirectory()) throw new Error('插件输出位置不是目录');
      const marker = join(output, BUNDLE_MARKER);
      assertOrdinaryPath(marker);
      if (!existsSync(marker) || JSON.parse(readFileSync(marker, 'utf8')).name !== outputName) {
        throw new Error('插件输出目录不是本构建器生成，拒绝覆盖');
      }
    }
    const temporary = mkdtempSync(join(parent, '.app-creator-build-'));
    const stage = join(temporary, 'bundle');
    const backup = join(temporary, 'previous');
    let movedPrevious = false;
    let published = false;
    try {
      mkdirSync(stage);
      stageBundle(stage);
      writeFileSync(join(stage, BUNDLE_MARKER), JSON.stringify({ name: outputName }) + '\n');
      if (existsSync(output)) {
        renameSync(output, backup);
        movedPrevious = true;
      }
      try {
        renameSync(stage, output);
        published = true;
      } catch (error) {
        if (movedPrevious) {
          renameSync(backup, output);
          movedPrevious = false;
        }
        throw error;
      }
      return { output };
    } finally {
      // 回滚失败时保留备份供恢复，不能删除仅存的上一版。
      if (!movedPrevious || published) removeTemporary(temporary, parent);
    }
  } finally {
    closeSync(lock);
    rmSync(lockPath, { force: true });
  }
}

/** 生成供 Codex 本地市场使用的完整插件。 */
export function buildCodexPlugin({ root = ROOT, installRuntime } = {}) {
  const projectRoot = resolve(root);
  const config = join(projectRoot, 'packages', 'codex-plugin');
  for (const path of [config, join(config, 'plugin.json'), join(config, 'mcp.json')]) assertOrdinaryPath(path);
  const output = join(projectRoot, '.agents', 'plugins', 'app-creator-workflow');
  return publishPluginBundle(output, (stage) => {
    copyFileSync(join(config, 'plugin.json'), join(stage, 'plugin.json'));
    copyFileSync(join(config, 'mcp.json'), join(stage, 'mcp.json'));
    copySourceTree(join(config, 'assets'), join(stage, 'assets'));
    // 初始化入口与角色模板随 Codex 包分发，安装范围由用户选择。
    copySourceTree(join(config, 'agents'), join(stage, 'agents'));
    buildPluginCommands(config, stage);
    stageWorkshopRuntime(stage, join(projectRoot, 'skills'), installRuntime);
    copySourceTree(join(config, 'skills'), join(stage, 'skills'));
  });
}

/** 命令入口使用仓库固定输出路径，构建当前机器可安装的本地插件。 */
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 2) throw new Error('插件构建命令不接受路径或其他参数');
    const result = buildCodexPlugin();
    console.log(`Codex 插件构建完成：${result.output}`);
  } catch (error) {
    console.error(`Codex 插件构建失败：${error.message}`);
    process.exitCode = 1;
  }
}
