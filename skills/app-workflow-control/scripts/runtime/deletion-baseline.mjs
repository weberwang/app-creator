import { closeSync, fstatSync, openSync, readSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { dirname, resolve } from 'node:path';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { assertOwnedPath, loadProfile, pathMatch, protectedDeliveryPath } from './validation.mjs';
import { unityGuid } from './preview-unity-links.mjs';
import { omitReviewIllustrations } from './review-illustrations.mjs';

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

/** Creator 切换视图时会重写本机相机和参考图面板，另两份配置则必须区分重写与实际设置变化。 */
const editorViews = new Set(['profiles/v2/packages/scene.json', 'profiles/v2/packages/reference-image.json']);
const editorPackages = 'profiles/v2/editor/packages.json';
const serviceSettings = 'settings/v2/packages/cocos-service.json';

/** 只识别未绑定游戏且没有任何服务的 Creator 初始配置，不把清空正式配置认作常规刷新。 */
function emptyCreatorSettings(path, value) {
  if (path === editorPackages) return isDeepStrictEqual(value, { 'disable-packages': {} });
  const configId = value?.configs?.[0]?.config_id;
  if (typeof configId !== 'string' || !/^[a-f0-9]{6}$/i.test(configId)) return false;
  return isDeepStrictEqual(value, {
    __version__: '3.0.9', game: { name: '未知游戏', app_id: 'UNKNOW', c_id: '0' },
    appConfigMaps: [{ app_id: 'UNKNOW', config_id: configId }],
    configs: [{ app_id: 'UNKNOW', config_id: configId, config_name: 'Default', config_remarks: '', services: [] }],
  });
}

/** 分块计算摘要，避免大素材占满内存。读取期间内容或身份有变时停止签发快照。 */
function inventoryIdentity(repo, row, buffer, stack) {
  const fd = openSync(resolve(repo, row.path), 'r');
  try {
    const hash = createHash('sha256');
    let size, guid;
    while ((size = readSync(fd, buffer, 0, buffer.length, null))) {
      // Unity 场景引用的是资源标识。删除或重导入后只能从开工快照反查旧标识，不保存元数据正文。
      if (stack === 'unity' && row.path.endsWith('.meta') && guid === undefined) {
        guid = unityGuid(buffer.toString('utf8', 0, Math.min(size, 4096))) ?? '';
      }
      hash.update(buffer.subarray(0, size));
    }
    for (const current of [fstatSync(fd), lstatSync(resolve(repo, row.path))]) {
      if (String(current.dev) !== row.dev || String(current.ino) !== row.ino || row.size !== current.size
        || row.modified !== current.mtimeMs || row.changed !== current.ctimeMs) {
        throw new WorkflowError('核对期间文件已变化：' + row.path, 'CONCURRENT_MODIFICATION');
      }
    }
    return [row.dev, row.ino, row.size, row.modified, row.changed, hash.digest('hex'), row.links, ...(guid ? [guid] : [])];
  } finally { closeSync(fd); }
}

/** 仅处理同一普通文件的编辑器自动保存。显式交付、增删、文件替换与其他栈仍按原规则检查。 */
function isEditorRefresh(repo, work, pack, path, before, after) {
  if (work.stack !== 'cocos' || !before || !after || before[0] !== after[0] || before[1] !== after[1]) return false;
  if (!editorViews.has(path) && path !== editorPackages && path !== serviceSettings) return false;
  const key = name => process.platform === 'win32' ? name.toLowerCase() : name;
  if (pack.executionUnits.some(unit => unit.paths.some(pattern => pathMatch(key(path), key(pattern))))) return false;
  if (lstatSync(resolve(repo, path)).nlink !== 1) return false;
  if (editorViews.has(path)) return true;
  if (before[2] !== after[2]) return false;
  if (before.length >= 6) return before[5] === after[5];
  // 已送审的卡只保存过五项文件属性。仅对这类原卡核实空白默认值，不倒写基线或重新签发决定。
  if (before.length !== 5 || work.visual?.stage !== 'V4' || work.globalState !== 'VALIDATING' || after[2] > 4096) return false;
  try { return emptyCreatorSettings(path, JSON.parse(readFileSync(resolve(repo, path), 'utf8'))); }
  catch { return false; }
}

/** 技术栈根目录只用于发现工程输入，新增业务目录中的源码和资源也参与核对。 */
export function engineeringInventory(repo, work, pack) {
  const roots = [...loadProfile(repo, work.stack).runtimeRoots, ...pack.executionUnits.flatMap(unit => unit.paths ?? [])];
  const ignored = ['.dart_tool', '.gradle', 'build', 'dist', 'coverage', 'Artifacts', work.evidenceRoot].filter(Boolean);
  if (work.stack === 'cocos') ignored.push('library', 'local', 'temp');
  if (work.stack === 'unity') ignored.push('Library', 'Temp', 'Logs', 'obj');
  const buffer = Buffer.allocUnsafe(128 * 1024);
  const files = snapshotFiles(repo, ['**'], path => path && (protectedDeliveryPath(path)
    || ignored.some(root => pathMatch(path, root)) || /(?:^|\/)(?:\.cache|__pycache__|\.idea|\.vscode)(?:\/|$)/.test(path)));
  return Object.fromEntries(files.filter(({ path }) => roots.some(pattern => pathMatch(path, pattern))
    || /\.(?:[cm]?[jt]sx?|dart|cs|lua[u]?|cpp|[ch]|hpp|py|go|rs|kt|java|swift|vue|css|scss|shader|prefab|scene|unity|meta|png|webp|jpg|svg|glb|wav|mp3)$/i.test(path))
    .map(row => [row.path, inventoryIdentity(repo, row, buffer, work.stack)]));
}

/** 以文件内容和硬链接身份为准，编辑器仅重写时间戳不会触发回归。 */
export function engineeringChanges(repo, work, pack, state) {
  const before = state.engineeringInventory;
  if (!before || typeof before !== 'object' || Array.isArray(before)) throw new WorkflowError('缺少实施前工程范围，无法核对实际交付');
  const after = engineeringInventory(repo, work, pack);
  const changes = new Map();
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!Object.hasOwn(after, path)) { changes.set(path, null); continue; }
    const prior = Object.hasOwn(before, path) ? before[path] : null;
    const current = after[path];
    if (prior?.[5] === current[5] && prior[6] === current[6]) continue;
    if (prior?.length === 5 && prior.every((value, index) => value === current[index])) continue;
    if (!isEditorRefresh(repo, work, pack, path, prior, current)) changes.set(path, current[5] + ':' + current[6]);
  }
  omitReviewIllustrations(repo, work, pack, changes);
  return Object.fromEntries(changes);
}

/** 相同工程内容产生同一摘要。只关联自动采集的命令，不能把运行前的通过记录移给后改的代码。 */
export function changeDigest(changes) {
  return createHash('sha256').update(JSON.stringify(Object.entries(changes).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))).digest('hex');
}

/** Windows 用实际文件系统的大小写语义比对，记录保留原路径。 */
function pathKey(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

/** 未明确归属的变化参加验证，不凭出现时间推断写者。并行无路径任务共用未归属的验证范围。 */
export function collectDelivery(repo, work, pack, state, unit, report, reserved, changes = engineeringChanges(repo, work, pack, state)) {
  if (['files', 'deletedFiles', 'unattributedFiles'].some(name => report[name] !== undefined
    && (!Array.isArray(report[name]) || report[name].some(path => typeof path !== 'string' || !path.trim())))) {
    throw new WorkflowError('交付路径必须是非空字符串组成的数组');
  }
  const files = [...(report.files ?? [])], deletedFiles = [...(report.deletedFiles ?? [])];
  const unattributedFiles = [...(report.unattributedFiles ?? [])];
  const seen = new Set([...files, ...deletedFiles].map(pathKey));
  for (const output of report.commandOutputs ?? []) if (output?.outputFile) seen.add(pathKey(output.outputFile));
  for (const item of report.evidence ?? []) if (item?.path) seen.add(pathKey(item.path));
  const unknown = new Set(unattributedFiles.map(pathKey));
  const claims = new Set([...files, ...deletedFiles].map(pathKey).filter(path => !unknown.has(path)));
  const sharedCheck = unit.parallelGroup && !unit.paths.length && !claims.size;
  const previous = new Set();
  for (const item of state.units) {
    if (!item.delivery) continue;
    const parallel = item.unitId !== unit.unitId && state.activeBatch.includes(item.unitId);
    const unassigned = new Set((item.delivery.unattributedFiles ?? []).map(pathKey));
    for (const path of [...item.delivery.files, ...(item.delivery.deletedFiles ?? [])]) {
      const key = pathKey(path);
      if (parallel && !unassigned.has(key) && claims.has(key)) {
        throw new WorkflowError('并行任务重复认领同一文件，请核实写入归属：' + path);
      }
      if (!parallel || !sharedCheck || !unassigned.has(key)) previous.add(key);
    }
  }
  const explicit = new Set((unit.foundationChanges ?? []).flatMap(change => [change.path, change.replacement]).filter(Boolean).map(pathKey));
  // 目录与通配符仅用于协调任务，不能凭它们自动认领同目录下另一位写者的新文件。
  const confirmed = new Set([...seen, ...explicit, ...unit.paths.filter(path => !path.includes('*')).map(pathKey)]);
  const pendingPeers = state.units.some(item => item.unitId !== unit.unitId && state.activeBatch.includes(item.unitId) && item.status === 'PENDING');
  for (const [path, digest] of Object.entries(changes)) {
    const key = pathKey(path);
    if (reserved.has(key) || seen.has(key) || previous.has(key)) continue;
    const matches = pack.executionUnits.filter(item => item.paths.some(pattern => pathMatch(key, pathKey(pattern))));
    // Cocos 新资源及对应的新元数据可以配对，独立变化的 UUID 仍须单独确认归属。
    const paired = work.stack === 'cocos' && key.endsWith('.meta') && confirmed.has(key.slice(0, -5))
      && digest !== null && !Object.hasOwn(state.engineeringInventory, path)
      && typeof changes[path.slice(0, -5)] === 'string';
    if (!explicit.has(key) && !matches.includes(unit) && (matches.length || (pendingPeers && !paired && !sharedCheck))) continue;
    if (!confirmed.has(key) && !paired) unattributedFiles.push(path);
    // 明确申报纯删除却留下同一文件的链接时，不把自动发现的别名补成一次合法更名。
    if (digest !== null && report.deletedFiles?.length && !explicit.has(key)) {
      const stat = lstatSync(resolve(repo, path));
      // 同一身份仍可见时，只接受已明确的新旧路径配对。
      if (report.deletedFiles.some(old => {
        const row = state.engineeringInventory?.[old];
        return row && row[0] === String(stat.dev) && row[1] === String(stat.ino);
      })) throw new WorkflowError('删除文件仍存在硬链接别名，请核实实际更名：' + path);
    }
    (digest === null ? deletedFiles : files).push(path);
  }
  return { files, ...(deletedFiles.length && { deletedFiles }), ...(unattributedFiles.length && { unattributedFiles }) };
}

/** 只在验证证据过期时提示复验。未提前列出路径本身不构成失败。 */
export function assertReportedChanges(repo, work, pack, state) {
  const expected = state.verifiedChanges ?? {};
  const current = engineeringChanges(repo, work, pack, state);
  const stale = [];
  for (const path of new Set([...Object.keys(expected), ...Object.keys(current)])) {
    if (current[path] !== expected[path]) stale.push((current[path] === null ? '删除 ' : '') + path);
  }
  if (stale.length) throw new WorkflowError('验证后工程内容已变化（' + stale.length + ' 项），请复验受影响功能：' + stale.slice(0, 3).join('、'), 'VERIFICATION_STALE');
}

/** 仅在批次首次激活时冻结，禁止根据后来的文件重算既有单元基线。 */
export function freezeDeletionBaseline(repo, pack, state) {
  state.deletionBaselines ??= {};
  for (const unitId of state.activeBatch) {
    if (Object.hasOwn(state.deletionBaselines, unitId)) continue;
    const unit = pack.executionUnits.find((item) => item.unitId === unitId);
    const baseline = snapshotFiles(repo, [...unit.paths, ...(unit.foundationChanges ?? []).map(change => change.path)]);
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
    if (owner) aliases.set(unitId, snapshotFiles(repo, unitId === unit.unitId ? [...owner.paths, ...deliveredFiles] : owner.paths));
  }
  for (const path of deleted) {
    const normalized = repoPath(repo, path).relative;
    // 历史执行状态即使含有旧基线，也不能将本地技能文件当作删除交付。
    if (isLocalAgentsPath(normalized)) throw new WorkflowError(`本地技能目录不能作为删除交付：${normalized}`);
    assertOwnedPath(repo, work, profile, normalized);
    const pathKey = key(normalized);
    if (unique.has(pathKey)) throw new WorkflowError(`deletedFiles 不能重复：${normalized}`);
    unique.add(pathKey);
    if (!unit.paths.some(pattern => pathMatch(pathKey, key(pattern))) && pack.executionUnits.some(other =>
      other.unitId !== unit.unitId && other.paths.some(pattern => pathMatch(pathKey, key(pattern))))) throw new WorkflowError(`删除文件越过单元所有权：${normalized}`);
    if (protectedSet.has(pathKey) || pathMatch(normalized, `${work.evidenceRoot}/**`)) throw new WorkflowError(`不能删除工作流保留记录：${normalized}`);
    // 未列出路径时，仍须用开工前的文件身份核实删除。
    const initial = state.engineeringInventory?.[normalized];
    const old = baseline.find((item) => key(item.path) === pathKey)
      ?? (initial && { dev: initial[0], ino: initial[1], links: initial[6] });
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
