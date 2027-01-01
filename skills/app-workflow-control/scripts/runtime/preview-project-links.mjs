import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { isUtf8 } from 'node:buffer';
import { repoPath } from './io.mjs';
import { protectedDeliveryPath } from './validation.mjs';
import { previewCreatorResources } from './creator-resource-gate.mjs';
import { previewUnityLinks } from './preview-unity-links.mjs';
import { previewScriptLinks } from './preview-script-links.mjs';
import { previewNativeLinks } from './preview-native-links.mjs';

/** 仅对实际采用旁文件的引擎使用配对规则。目录也有元数据，不能只看工程清单中的普通文件。 */
function checkMetadata(repo, stack, changes, issue) {
  const root = { unity: 'Assets/', cocos: 'assets/' }[stack];
  if (!root) return;
  const identity = stack === 'unity' ? 'GUID' : 'UUID';
  for (const [path, digest] of Object.entries(changes)) {
    if (!path.startsWith(root) || /(?:^|\/)\.|~(?:\/|$)/.test(path)) continue;
    const meta = path.endsWith('.meta');
    const pair = meta ? path.slice(0, -5) : path + '.meta';
    if (meta && Object.hasOwn(changes, pair)) continue;
    const exists = existsSync(repoPath(repo, pair).absolute);
    if (exists === (digest !== null)) continue;
    const reason = meta ? (exists ? '资源仍在但元数据已删除' : '元数据没有对应资源')
      : exists ? '资源已移除但元数据仍在' : '资源缺少配套 .meta';
    issue(path, reason, '核对编辑器导入、资源移动和 ' + identity + ' 引用，不手工伪造元数据');
  }
}

/** 工程源码只能提供路径线索。外部地址、工程外文件、凭据和构建缓存不进入检查或输出。 */
function safePath(path) {
  return typeof path === 'string' && path.length > 0 && path.length < 1024
    && !/^[\/]|[:\\\x00-\x1f]|(?:^|\/)\.\.?(?:\/|$)/.test(path) && !protectedDeliveryPath(path)
    && !/(?:^|\/)(?:dist|build|coverage|Artifacts|\.cache|\.dart_tool|\.gradle|\.idea|\.vscode)(?:\/|$)/i.test(path);
}

/** 从本轮清单构造只读上下文。静态检查不加载项目依赖，不执行配置、构建脚本或项目源码。 */
function projectContext(repo, work, before, changes, issue, detailed) {
  const changed = new Set(Object.keys(changes).filter(safePath));
  const inventory = new Set(Object.keys(before).filter(safePath));
  for (const path of changed) {
    if (changes[path] === null) inventory.delete(path);
    else inventory.add(path);
  }
  // 状态与命令采集优先检查本轮改动和相关清单。跨目录反查在完整预览中执行，避免每条命令再扫全项目。
  const files = detailed ? [...inventory] : [...inventory].filter(path =>
    changed.has(path) || /(?:^|\/)(?:pubspec\.yaml|CMakeLists\.txt|[^/]+\.project\.json)$/.test(path));
  const users = new Map();
  const pending = new Set(changed);
  const skipped = new Set();
  let remaining = (detailed ? 64 : 4) * 1024 * 1024;
  // 目录引用必须能感知子文件的移动和删除，不能把同名前缀的其他目录算入。
  for (const path of changed) {
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) pending.add(path.slice(0, i + 1));
  }

  /** 只读取扫描到的普通文本；预算不足和读取竞争均显式标明未覆盖。 */
  function read(path) {
    if (!inventory.has(path)) return;
    try {
      const { absolute } = repoPath(repo, path);
      const stat = lstatSync(absolute);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > Math.min(remaining, 4 * 1024 * 1024)) {
        skipped.add(path);
        return;
      }
      remaining -= stat.size;
      const bytes = readFileSync(absolute);
      if (bytes.includes(0) || !isUtf8(bytes)) { skipped.add(path); return; }
      return bytes.toString('utf8').replace(/^\uFEFF/, '');
    } catch { skipped.add(path); }
  }

  /** 静态清单之外可能存在目录、平台资源等合法目标。只允许核对其存在性，不读取内容。 */
  function exists(path) {
    if (inventory.has(path)) return true;
    try {
      const stat = lstatSync(repoPath(repo, path).absolute, { throwIfNoEntry: false });
      return path.endsWith('/') ? stat?.isDirectory() : stat?.isFile();
    } catch { return false; }
  }

  /** 反向边只参与复验，不能用来认领未改动的使用方。 */
  function dependency(source, path) {
    if (!users.has(path)) users.set(path, new Set());
    users.get(path).add(source);
  }

  /** 多后缀、平台变体与目录入口是候选关系。只在本轮触及来源或目标时报告断链。 */
  function reference(source, candidates, label) {
    // 原始引用受保护时连同其扩展名和 index 候选一起排除，避免借用派生路径探测私有文件。
    if (!safePath(candidates[0]) || !inventory.has(source)) return;
    const paths = candidates.filter(safePath);
    for (const path of paths) {
      if (!inventory.has(path) && !pending.has(path)) continue;
      dependency(source, path);
    }
    if (!changed.has(source) && !paths.some(path => pending.has(path))) return;
    if (paths.some(path => inventory.has(path)) || paths.some(exists)) return;
    // 书写的引用可能省略扩展名，或采用编译后的 .js。优先指出本轮真正丢失的源文件。
    const missing = paths.find(path => changed.has(path)) ?? paths[0];
    issue(source, label + '未找到本地目标 ' + missing, '核对移动、删除与路径映射，同步引用并复验使用入口');
  }

  /** 通过未修改的中间模块继续反查到实际入口，用集合终止循环依赖。 */
  function consumers() {
    for (const path of pending) for (const source of users.get(path) ?? []) pending.add(source);
    return [...pending].filter(path => !changed.has(path) && inventory.has(path));
  }
  return { stack: work.stack, changed, files, read, reference, dependency, issue, consumers, skipped };
}

/** 只处理有明确相对路径语义的静态配置字段。包名和生成入口不推断为本地源文件。 */
function previewConfig(ctx) {
  const configs = ['package.json', 'app.json', 'src/app.json', 'project.config.json', 'Packages/manifest.json', 'CMakePresets.json'];
  for (const path of configs) {
    const source = ctx.read(path);
    if (source === undefined) continue;
    let doc;
    try { doc = JSON.parse(source); }
    catch {
      if (ctx.changed.has(path)) ctx.issue(path, '工程配置 JSON 无法解析', '修正配置格式，再核对入口和资源引用');
      continue;
    }
    /** 仅提取路径值。配置原文、脚本与环境变量不进入输出。 */
    function link(value, label) {
      if (typeof value !== 'string' || !value || /^(?:\/|[\w+.-]+:)|[\$?#*]/.test(value)) return;
      const target = posix.join(posix.dirname(path), value);
      ctx.reference(path, [target], label);
    }
    if (path === 'package.json' && ctx.stack === 'nodejs') {
      if (/\.[cm]?[jt]s$/.test(doc?.main)) link(doc.main, '服务入口');
      for (const bin of typeof doc?.bin === 'string' ? [doc.bin] : Object.values(doc?.bin ?? {})) link(bin, '命令入口');
    }
    if (path === 'app.json' && ctx.stack === 'expo') {
      const config = doc?.expo ?? doc;
      for (const part of [config, config?.ios, config?.android]) {
        link(part?.icon, '应用图标');
        link(part?.splash?.image, '启动图');
      }
      link(config?.web?.favicon, '站点图标');
      for (const key of ['foregroundImage', 'backgroundImage', 'monochromeImage']) link(config?.android?.adaptiveIcon?.[key], '自适应图标');
    }
    if (ctx.stack === 'taro' && path.endsWith('app.json') && Array.isArray(doc?.tabBar?.list)) {
      for (const item of doc.tabBar.list) {
        link(item?.iconPath, '标签栏图标');
        link(item?.selectedIconPath, '标签栏选中图标');
      }
    }
  }
}

/** 共用枚举、作用域与风险汇总。具体栈只提供可静态确认的引用，无法核实的运行时行为仍由对应测试覆盖。 */
export function previewProjectLinks(repo, work, pack, state, changes, detailed) {
  const issues = new Map();
  /** 同一来源多次使用同一资源只提示一次。 */
  function issue(path, reason, action) {
    issues.set(JSON.stringify([path, reason]), { ...(path && { path }), reason, action });
  }
  const paths = Object.keys(changes);
  const active = paths.some(path => !/\.(?:md|mdx|rst|log)$/i.test(path));
  if (!active) return { issues: [], consumers: [] };
  checkMetadata(repo, work.stack, changes, issue);
  const ctx = projectContext(repo, work, state.engineeringInventory, changes, issue, detailed);
  let incomplete;
  try {
    previewConfig(ctx);
    if (work.stack === 'unity') {
      if (detailed) previewUnityLinks(ctx, state.engineeringInventory);
    }
    else if (['flutter', 'esp32', 'roblox'].includes(work.stack)) previewNativeLinks(ctx);
    else previewScriptLinks(ctx);
  } catch {
    incomplete = '静态引用检查未完成，请核对工具依赖和本轮源文件格式';
  }
  if (ctx.skipped.size) incomplete = (incomplete ? incomplete + '。' : '')
    + ctx.skipped.size + ' 个文件因大小、格式或访问限制未检查，请按实际入口补验';
  if (detailed && work.stack === 'cocos' && paths.some(path => path.startsWith('assets/') || path === 'docs/creator-resource-plan.json')) {
    try { previewCreatorResources(repo, pack, state, paths); }
    catch (error) { issue(undefined, error.message, '核对资源导入、场景绑定和动态加载依据，修正后重新预检'); }
  }
  return { status: !detailed ? 'pending' : incomplete ? 'incomplete' : 'checked', issues: [...issues.values()], consumers: ctx.consumers(), incomplete };
}
