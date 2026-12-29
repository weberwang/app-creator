import { lstatSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { assertOwnedPath, loadProfile, pathMatch } from './validation.mjs';

/** 读取路径状态；不存在与悬空链接必须区分。 */
function statOrNull(path) {
  try { return lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** 禁止删除路径经过符号链接、Junction 或其他文件别名。 */
function assertNoLinks(repo, path) {
  let cursor = resolve(repo);
  for (const part of path.split('/')) {
    cursor = resolve(cursor, part);
    const stat = statOrNull(cursor);
    if (!stat) continue;
    if (stat.isSymbolicLink()) throw new WorkflowError(`删除路径包含链接：${path}`);
  }
}

/** 识别项目根级本地技能目录，不排除业务子目录内的同名文件。 */
function isLocalAgentsPath(relativePath) {
  const value = process.platform === 'win32' ? relativePath.toLowerCase() : relativePath;
  return value === '.agents' || value.startsWith('.agents/');
}

/** 遍历声明范围的现存普通文件，记录稳定的内容和文件身份。 */
function snapshotFiles(repo, patterns, ignore = () => false) {
  const files = new Map();
  const visit = (relative) => {
    // 在读取元数据前剪枝，避免本地技能变动污染删除基线。
    if (isLocalAgentsPath(relative) || ignore(relative)) return;
    const absolute = relative ? resolve(repo, ...relative.split('/')) : resolve(repo);
    const before = statOrNull(absolute);
    if (!before || before.isSymbolicLink()) return;
    if (before.isDirectory()) {
      for (const name of readdirSync(absolute)) visit(relative ? `${relative}/${name}` : name);
    } else if (before.isFile() && patterns.some((pattern) => pathMatch(relative, pattern))) {
      // 不复制工程内容。仅用文件系统事实发现实施期间的变化，不据此判断制作质量或审批有效性。
      const after = statOrNull(absolute);
      if (!after || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
        throw new WorkflowError(`冻结删除基线时文件发生变化：${relative}`, 'CONCURRENT_MODIFICATION');
      }
      files.set(relative, { path: relative, dev: String(after.dev), ino: String(after.ino), links: after.nlink,
        size: after.size, modified: after.mtimeMs, changed: after.ctimeMs });
    }
  };
  for (const pattern of patterns) {
    const wildcard = pattern.indexOf('*');
    const prefix = wildcard < 0 ? pattern : pattern.slice(0, wildcard);
    const root = wildcard < 0 ? prefix : prefix.endsWith('/') ? prefix.slice(0, -1) : dirname(prefix).replaceAll('\\', '/').replace(/^\.$/, '');
    if (isLocalAgentsPath(root)) continue;
    if (root) assertNoLinks(repo, root);
    visit(root);
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** 由栈配置推导本轮工程目录，即使计划只声明其中一个文件，也要发现旁边漏报的实际变更。 */
export function engineeringInventory(repo, work, pack) {
  const declared = pack.executionUnits.flatMap(unit => unit.paths);
  // 单元声明只提供附加路径，不能靠省略另一个源目录来缩小检查范围。只在顶层展开文件通配符。
  const roots = loadProfile(repo, work.stack).runtimeRoots.flatMap(root =>
    root.includes('*') && !root.includes('/') ? readdirSync(repo).filter(name => pathMatch(name, root)) : [root]);
  const patterns = [...new Set([...roots, ...declared.filter(path => !roots.some(root => pathMatch(path, root)))])];
  const ignored = ['.git', '.workflow-control', 'node_modules', work.evidenceRoot];
  const files = snapshotFiles(repo, patterns, path => path && ignored.some(root => pathMatch(path, root)));
  return Object.fromEntries(files.map(row => [row.path, [row.dev, row.ino, row.size, row.modified, row.changed]]));
}

/** 批次全部结束后统一核对，避免把并行单元尚未登记的文件当成遗漏。只读历史不与后续版本的工程目录比较。 */
export function assertReportedChanges(repo, work, pack, state, results) {
  const before = state.engineeringInventory;
  if (!before || typeof before !== 'object' || Array.isArray(before)) throw new WorkflowError('缺少实施前工程范围，无法核对实际交付');
  const after = engineeringInventory(repo, work, pack);
  // Windows 原生根目录的大小写可能不同于单元填写的路径，按文件系统语义比较。
  const key = path => process.platform === 'win32' ? path.toLowerCase() : path;
  const delivered = new Set(results.flatMap(result => result.files).map(key));
  const deleted = new Set(results.flatMap(result => result.deletedFiles ?? []).map(key));
  const missing = [];
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!Object.hasOwn(after, path)) {
      if (!deleted.has(key(path))) missing.push('删除 ' + path);
    } else if (!delivered.has(key(path)) && (!Object.hasOwn(before, path) || after[path].some((value, index) => value !== before[path][index]))) {
      missing.push('新增或修改 ' + path);
    }
  }
  if (missing.length) throw new WorkflowError('工程存在未登记交付，请评估影响并补齐实施范围：' + missing.join('、'), 'UNREPORTED_DELIVERY');
}

/** 仅在批次首次激活时冻结，禁止根据后来的文件重算既有单元基线。 */
export function freezeDeletionBaseline(repo, pack, state) {
  state.deletionBaselines ??= {};
  for (const unitId of state.activeBatch) {
    if (Object.hasOwn(state.deletionBaselines, unitId)) continue;
    const unit = pack.executionUnits.find((item) => item.unitId === unitId);
    const baseline = snapshotFiles(repo, unit.paths);
    // 先确认每个待接管文件仍真实存在，避免把实施前已经丢失的文件推迟到登记时才发现。
    for (const change of unit.foundationChanges ?? []) {
      const source = baseline.find((entry) => entry.path === change.path);
      if (!source || source.links !== 1) throw new WorkflowError(`基础文件缺少独立的实施前存在性基线：${change.path}`);
    }
    state.deletionBaselines[unitId] = baseline;
  }
}

/** 拒绝提前注入未来批次的删除基线；旧状态不得因校验而重新采集。 */
export function validateDeletionBaselineState(state, batches) {
  if (state.deletionBaselines === undefined) return;
  if (!state.deletionBaselines || typeof state.deletionBaselines !== 'object' || Array.isArray(state.deletionBaselines)) throw new WorkflowError('删除基线状态无效');
  const activeIndex = Array.isArray(state.activeBatch) ? batches.findIndex((batch) => batch.unitIds.some((id) => state.activeBatch.includes(id))) : -1;
  const maxIndex = activeIndex < 0 ? batches.length - 1 : activeIndex;
  const allowed = new Set(batches.slice(0, maxIndex + 1).flatMap((batch) => batch.unitIds));
  for (const [unitId, entries] of Object.entries(state.deletionBaselines)) {
    if (!allowed.has(unitId) || !Array.isArray(entries)) throw new WorkflowError(`删除基线不属于已激活批次：${unitId}`);
  }
}

/** 验证删除目标原先真实存在、已消失，且不越权或借由并发硬链接冒用。 */
export function validateDeletedFiles(repo, work, pack, unit, deleted, profile, protectedPaths, { historical = false, deliveredFiles = [] } = {}) {
  if (!Array.isArray(deleted)) throw new WorkflowError('deletedFiles 必须为数组');
  if (!deleted.length) return;
  const state = readJson(repo, `${work.evidenceRoot}/execution-state.json`, 'Execution State');
  const baseline = state.deletionBaselines?.[unit.unitId];
  if (!Array.isArray(baseline)) throw new WorkflowError('删除操作缺少实施前冻结的文件基线');
  const key = (value) => process.platform === 'win32' ? value.toLowerCase() : value;
  const protectedSet = new Set(protectedPaths.map((path) => key(repoPath(repo, path).relative)));
  const deliveredSet = new Set(deliveredFiles.map((path) => key(repoPath(repo, path).relative)));
  const unique = new Set();
  const batch = state.executionPlan?.batches?.find((item) => item.unitIds.includes(unit.unitId));
  const aliases = new Map();
  // 每次核验只扫描同批所有权一次，成本不随删除条目数重复放大。
  for (const unitId of historical ? [] : new Set([unit.unitId, ...(batch?.unitIds ?? [])])) {
    const owner = pack.executionUnits.find((item) => item.unitId === unitId);
    if (owner) aliases.set(unitId, snapshotFiles(repo, owner.paths));
  }
  for (const path of deleted) {
    const normalized = assertOwnedPath(repo, work, profile, path);
    // 历史执行状态即使含有旧基线，也不能将本地技能文件当作删除交付。
    if (isLocalAgentsPath(normalized)) throw new WorkflowError(`本地技能目录不能作为删除交付：${normalized}`);
    const pathKey = key(normalized);
    if (unique.has(pathKey)) throw new WorkflowError(`deletedFiles 不能重复：${normalized}`);
    unique.add(pathKey);
    if (!unit.paths.some((owned) => pathMatch(normalized, owned))) throw new WorkflowError(`删除文件越过单元所有权：${normalized}`);
    if (protectedSet.has(pathKey) || pathMatch(normalized, `${work.evidenceRoot}/**`)) throw new WorkflowError(`不能删除工作流保留记录：${normalized}`);
    const old = baseline.find((item) => key(item.path) === pathKey);
    if (!old || !old.dev || !old.ino || old.links !== 1) throw new WorkflowError(`删除文件缺少安全的实施前存在性及内容基线：${normalized}`);
    // 历史删除只核对冻结基线，后批可以重新创建该业务路径。
    if (historical) continue;
    assertNoLinks(repo, normalized);
    if (statOrNull(repoPath(repo, normalized).absolute)) throw new WorkflowError(`删除文件仍然存在或已重建：${normalized}`);
    // 同批其他所有权内即使后来新增硬链接，也不能把该文件冒充为独立删除。
    const identity = `${old.dev}:${old.ino}`;
    const ownedAliases = (aliases.get(unit.unitId) ?? []).filter((item) => `${item.dev}:${item.ino}` === identity);
    if (ownedAliases.length) {
      // 仅接受同一单元明确交付、单链接且未经过链接路径的真实更名。
      const renamed = ownedAliases.length === 1 && ownedAliases[0].links === 1 && deliveredSet.has(key(ownedAliases[0].path));
      if (!renamed) throw new WorkflowError(`删除文件仍存在硬链接别名：${normalized}`);
      // 基础文件不能一边申报移除或替换为 A，一边实际将其更名为 B。
      const change = unit.foundationChanges?.find((item) => key(item.path) === pathKey);
      if (change && (!change.replacement || key(change.replacement) !== key(ownedAliases[0].path))) {
        throw new WorkflowError(`基础文件真实更名与已声明的替代交付不一致：${normalized}`);
      }
      assertNoLinks(repo, ownedAliases[0].path);
    }
    for (const otherId of batch?.unitIds ?? []) {
      if (otherId === unit.unitId) continue;
      if (aliases.get(otherId)?.some((item) => `${item.dev}:${item.ino}` === identity)) {
        throw new WorkflowError(`删除文件与并行单元存在硬链接别名：${normalized}`);
      }
    }
  }
}
