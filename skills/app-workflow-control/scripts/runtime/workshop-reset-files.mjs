import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { pathMatch } from './validation.mjs';
import { collectWorkReferencePaths } from './artifacts.mjs';
import { inspectExecution } from './execution-state.mjs';

const HASH = /^[a-f0-9]{64}$/;
const NATIVE_ASSET = /\.(?:unity|prefab|asset|meta|blend|fbx|glb|gltf|tscn|tres|escn|godot|fire|scene|prefab)$/i;
const SENSITIVE_EXTENSION = /\.(?:pem|key|p12|pfx|jks|keystore|crt|cer|der|db|sqlite|sqlite3)$/i;
const CONTROL_FILE = /^(?:\.env(?:\..*)?|\.gitignore|\.gitattributes|\.npmrc|\.pypirc|package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|pubspec\.(?:yaml|lock)|cargo\.(?:toml|lock)|pyproject\.toml|id_(?:rsa|ed25519|ecdsa)|credentials(?:\..*)?|secrets?(?:\..*)?)$/i;
const MAX_RECORD_SIZE = 2 * 1024 * 1024;
const MAX_REFERENCE_FILES = 500;
const MAX_CANDIDATES = 2000;

/** 拒绝 Windows 别名及数据流路径，避免预览和执行指向不同文件。 */
function safeRelative(repo, value) {
  const path = repoPath(repo, value, '重置文件').relative;
  if (path.split('/').some((part) => /[:\x00-\x1f\x7f]/.test(part) || /[. ]$/.test(part))) {
    throw new WorkflowError('重置文件路径包含不允许的别名');
  }
  return path;
}

/** 读取普通项目文件，并拒绝经过链接或具有硬链接别名的目标。 */
function ordinaryFile(repo, path) {
  const target = repoPath(repo, safeRelative(repo, path), '重置文件');
  let cursor = resolve(repo);
  for (const part of target.relative.split('/')) {
    cursor = resolve(cursor, part);
    if (!existsSync(cursor)) return null;
    if (lstatSync(cursor).isSymbolicLink()) return null;
  }
  const info = lstatSync(target.absolute);
  if (!info.isFile() || info.nlink !== 1) return null;
  return target;
}

/** 计算文件身份时复核文件状态，避免扫描期间读取被替换的内容。 */
function stableDigest(repo, path) {
  const file = ordinaryFile(repo, path);
  if (!file) return null;
  const before = lstatSync(file.absolute);
  const descriptor = openSync(file.absolute, 'r');
  const hash = createHash('sha256');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    for (let size = readSync(descriptor, buffer); size; size = readSync(descriptor, buffer)) hash.update(buffer.subarray(0, size));
  } finally { closeSync(descriptor); }
  const after = lstatSync(file.absolute);
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
    || before.mtimeMs !== after.mtimeMs || after.nlink !== 1) {
    throw new WorkflowError(`预览时文件发生变化：${path}`, 'CONCURRENT_MODIFICATION');
  }
  return hash.digest('hex');
}

/** 可选的控制记录缺失时返回空值，损坏的记录不能作为删除依据。 */
function optionalJson(repo, path) {
  if (!path || !ordinaryFile(repo, path)) return null;
  if (lstatSync(repoPath(repo, path).absolute).size > MAX_RECORD_SIZE) return null;
  try { return readJson(repo, path); } catch { return null; }
}

/** 递归收集记录中的项目路径，以便保护当前与其他工作项的有效引用。 */
function collectReferences(value, out, includeResultFiles = true) {
  if (Array.isArray(value)) {
    for (const item of value) collectReferences(item, out, includeResultFiles);
  } else if (value && typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) {
      if (['path', 'resultPath', 'outputFile', 'targetRef', 'foundationWorkItemPath'].includes(name) && typeof item === 'string') out.add(item.replaceAll('\\', '/'));
      else if (name === 'files' && Array.isArray(item)) {
        for (const file of item) {
          if (typeof file === 'string' && includeResultFiles) out.add(file.replaceAll('\\', '/'));
          else collectReferences(file, out, includeResultFiles);
        }
      } else collectReferences(item, out, includeResultFiles);
    }
  }
}

/** 工作项目录中任何无法读取的记录都使候选保持保守状态。 */
function protectedReferences(repo, workItemPath, work, nextWork, records, automatic) {
  const refs = new Set([workItemPath]);
  const owners = [];
  const warnings = [];
  const queue = [];
  /** 同一引用允许由当前与其他工作项分别访问，以保留共享执行结果。 */
  function enqueue(value, otherWork) {
    const paths = new Set();
    collectReferences(value, paths, true);
    enqueuePaths(paths, otherWork);
  }
  /** 控制器已有引用收集涵盖视觉和跨模块合同的特定路径。 */
  function enqueueWork(item, otherWork) {
    if (!item) return;
    // 失效路径可能已在后续推进中回收，不能再将它们作为必须存在的冻结材料递归读取。
    if (item.invalidatedRefs || item.returnRecord?.invalidatedRefs) {
      // 手动重置沿用原保护范围。其他任务已作废但仍存在的材料也不在本次处置范围内。
      if (!automatic || otherWork) {
        for (const ref of [...(item.invalidatedRefs ?? []), ...(item.returnRecord?.invalidatedRefs ?? [])]) {
          try {
            if (existsSync(repoPath(repo, ref.path).absolute)) enqueue(ref, otherWork);
          } catch { warnings.push('工作项包含无法核对的失效引用，清理候选已保留。'); }
        }
      }
      item = { ...item, invalidatedRefs: [], returnRecord: { ...item.returnRecord, invalidatedRefs: [] } };
    }
    enqueue(item, otherWork);
    try { enqueuePaths(collectWorkReferencePaths(item, repo), otherWork); }
    catch { warnings.push('工作项冻结引用无法完整读取，清理候选已保留。'); }
  }
  /** 限制总排队条目，避免循环引用或大型记录耗尽资源。 */
  function enqueuePaths(paths, otherWork) {
    for (const path of paths) {
      if (queue.length >= MAX_REFERENCE_FILES * 8) {
        if (!warnings.includes('工作项引用超过扫描上限，清理候选已保留。')) warnings.push('工作项引用超过扫描上限，清理候选已保留。');
        return;
      }
      queue.push({ path, otherWork });
    }
  }
  enqueueWork(work, false);
  if (nextWork !== work) enqueueWork(nextWork, false);
  const directory = repoPath(repo, '.workflow-control/work-items').absolute;
  if (existsSync(directory)) {
    const info = lstatSync(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) return { refs, owners, warnings: ['工作项目录无法安全读取，清理候选已保留。'] };
    for (const name of readdirSync(directory)) {
      if (!name.endsWith('.json')) continue;
      const path = `.workflow-control/work-items/${name}`;
      if (fileIdentityKey(repo, path) === fileIdentityKey(repo, workItemPath)) continue;
      const other = optionalJson(repo, path);
      if (!other) warnings.push(`无法读取工作项 ${path}，清理候选已保留。`);
      else {
        enqueueWork(other, true);
        // 其他工作项的允许范围可能仍由并行任务写入，不能只依赖直接引用判断共享。
        if (!Array.isArray(other.allowedPaths) || !Array.isArray(other.forbiddenPaths)) {
          warnings.push(`工作项 ${path} 的所有权无法确认，清理候选已保留。`);
        } else {
          if (other.evidenceRoot !== undefined) {
            try { safeRelative(repo, other.evidenceRoot); }
            catch { warnings.push(`工作项 ${path} 的证据目录无法确认，清理候选已保留。`); }
          }
          owners.push(other);
        }
      }
    }
  }
  const resultPaths = new Set((records.pack?.executionUnits ?? []).map(({ resultPath }) => {
    try { return fileIdentityKey(repo, resultPath); } catch { return ''; }
  }));
  const normalized = new Set([fileIdentityKey(repo, workItemPath)]);
  const visited = new Set();
  for (let index = 0; index < queue.length; index += 1) {
    if (visited.size >= MAX_REFERENCE_FILES) {
      warnings.push('工作项引用超过扫描上限，清理候选已保留。');
      break;
    }
    const { path, otherWork } = queue[index];
    try {
      const relative = safeRelative(repo, path);
      const key = fileIdentityKey(repo, relative);
      normalized.add(key);
      const visitKey = `${key}:${otherWork}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);
      // JSON 才可能包含下一跳结构化引用；结果的输入、输出和证据均继续保护。
      if (!relative.toLowerCase().endsWith('.json')) continue;
      const record = optionalJson(repo, relative);
      if (!record) warnings.push(`工作项引用无法读取或超过大小限制：${relative}。`);
      else {
        const paths = new Set();
        // 仅当前实施包执行结果的 files 是待评估交付；其他冻结快照的 files 仍保护。
        collectReferences(record, paths, otherWork || !resultPaths.has(key));
        enqueuePaths(paths, otherWork);
      }
    } catch { warnings.push('工作项包含无法核对的文件引用，清理候选已保留。'); }
  }
  return { refs: normalized, owners, warnings };
}

/** 检查候选清单及已冻结实施包，清单本身不会扩大工作项所有权。 */
function sourceRecords(repo, work) {
  const root = repoPath(repo, work.evidenceRoot, '证据目录').relative;
  const manifestPath = `${root}/stage-reset-cleanup.json`;
  const manifest = optionalJson(repo, manifestPath);
  const pack = optionalJson(repo, work.implementationPackageRef?.path);
  const state = optionalJson(repo, `${root}/execution-state.json`);
  const entries = manifest?.schemaVersion === '1.0' && manifest.workItemId === work.workItemId
    && Array.isArray(manifest.entries) && manifest.entries.length <= MAX_CANDIDATES ? manifest.entries : [];
  return { root, manifestPath, manifest, pack, state, entries };
}

/** 工程候选同时要求实施前不存在、单元实际交付并匹配最近登记的内容摘要。 */
function engineeringEligibility(repo, work, records, entry, path) {
  if (NATIVE_ASSET.test(path)) return '引擎原生资源需要通过其资源管理器处理。';
  for (const suffix of ['.meta', '.import', '.uid']) {
    try {
      // 旁文件可能保存引擎资产身份，连同原始资源交由对应编辑器处理。
      lstatSync(repoPath(repo, `${path}${suffix}`).absolute);
      return '存在引擎资源标识旁文件，需要通过其资源管理器处理。';
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return '无法核对引擎资源标识旁文件。';
    }
  }
  const key = fileIdentityKey(repo, path);
  if (key.startsWith('.agents/') || key.startsWith('.git/') || key.startsWith('.workflow-control/')) return '该路径属于项目配置或工作流记录。';
  if (!work.allowedPaths?.some((pattern) => pathMatch(path, pattern))
    || work.forbiddenPaths?.some((pattern) => pathMatch(path, pattern))) return '文件不在当前工作项允许的所有权范围。';
  if (!records.verifiedExecution) return '实施包、执行计划或单元结果未通过控制器核验。';
  if (records.verifiedExecution.activeBatch.length) return '仍有活跃实施批次，保留工程文件。';
  const { pack, state } = records;
  const unit = pack?.workItemId === work.workItemId && pack?.stack === work.stack
    ? pack.executionUnits?.find((row) => row.unitId === entry.unitId) : null;
  if (entry.stage !== (pack?.visualStage ?? work.stageId)) return '候选与实施包的阶段归属不一致。';
  const baseline = state?.deletionBaselines?.[entry.unitId];
  if (!unit || !unit.paths?.some((pattern) => pathMatch(path, pattern)) || !Array.isArray(baseline)) return '缺少实施单元所有权或实施前文件基线。';
  if (state.units?.find((row) => row.unitId === entry.unitId)?.status !== 'PASS') return '实施单元尚未完成。';
  if (pack.executionUnits.some((other) => other.unitId !== unit.unitId && other.paths?.some((pattern) => pathMatch(path, pattern)))) {
    return '文件与其他实施单元的所有权重叠。';
  }
  if (baseline.some((row) => fileIdentityKey(repo, row.path) === fileIdentityKey(repo, path))) return '文件在实施前已存在，保留整份文件。';
  const result = optionalJson(repo, unit.resultPath);
  if (result?.workItemId !== work.workItemId || result?.unitId !== unit.unitId
    || result?.implementationPackageRef !== work.implementationPackageRef.path
    || !result.files?.some((item) => fileIdentityKey(repo, item) === fileIdentityKey(repo, path))) {
    return '缺少绑定当前实施单元的交付记录。';
  }
  if (typeof entry.consumerReview !== 'string' || !entry.consumerReview.trim()) return '缺少动态消费者和共享用途的核对记录。';
  return '';
}

/** 汇总实际交付路径，即使未形成清理清单也在预览中解释保留原因。 */
function deliveryCandidates(repo, work, records) {
  const candidates = [];
  if (records.pack?.workItemId !== work.workItemId) return candidates;
  for (const unit of records.pack.executionUnits ?? []) {
    const result = optionalJson(repo, unit.resultPath);
    if (result?.workItemId !== work.workItemId || result?.unitId !== unit.unitId
      || result?.implementationPackageRef !== work.implementationPackageRef?.path) continue;
    for (const path of result.files ?? []) candidates.push({ path, category: 'engineering', unitId: unit.unitId });
  }
  return candidates;
}

/** 根据已登记归属、冻结证据与勾选状态生成只读清理预览。 */
export function collectResetFiles(repo, input) {
  return collectFiles(repo, input, sourceRecords(repo, input.work), false);
}

/** 重置预览使用当前证据目录，推进清理按已确认归属的历史轮次逐一核对。 */
function collectFiles(repo, { workItemPath, work, nextWork, affectedStages, deleteWorkflowFiles, deleteEngineeringFiles },
  records, automatic) {
  if (deleteEngineeringFiles || work.globalState === 'IMPLEMENTING') {
    try { records.verifiedExecution = inspectExecution(repo, work); } catch { /* 未经完整核验的状态不能作为删除依据。 */ }
  }
  const { refs, owners, warnings } = protectedReferences(repo, workItemPath, work, nextWork, records, automatic);
  const activeExecution = work.globalState === 'IMPLEMENTING'
    && (!records.verifiedExecution || records.verifiedExecution.activeBatch.length > 0);
  if (activeExecution) warnings.push('工作项仍有活跃批次或执行状态无法核验，清理候选已保留。');
  if (!records.manifest) warnings.push('缺少阶段清理候选清单，已发现的工程交付将保留。');
  else if (!records.entries.length) warnings.push('阶段清理候选清单为空或身份无效。');
  const visualIndex = ['V1', 'V2', 'V3', 'V4'].indexOf(work.visual?.stage ?? work.moduleStage);
  if (!automatic && visualIndex > 0 && affectedStages.some((stage) => /^V[1-4]$/.test(stage)
    && Number(stage.slice(1)) - 1 < visualIndex)) {
    // 不从目录后缀推断旧归档属于当前执行轮次，避免清理其他轮次的历史。
    warnings.push('本次涉及较早视觉阶段，历史目录来源与引用需要另行核对，原文件已保留。');
  }
  const candidates = new Map();
  for (const entry of [...deliveryCandidates(repo, work, records), ...records.entries]) {
    if (!entry || !['workflow', 'engineering'].includes(entry.category) || typeof entry.path !== 'string') continue;
    try {
      const path = safeRelative(repo, entry.path);
      const key = fileIdentityKey(repo, path);
      if (candidates.has(key) && (automatic || candidates.get(key).category !== entry.category)) {
        candidates.get(key).conflict = true;
      } else candidates.set(key, { ...candidates.get(key), ...entry, path });
    } catch { warnings.push(`候选路径无效，已跳过：${entry.path}`); }
  }
  const files = [];
  for (const entry of candidates.values()) {
    if (automatic && (entry.category !== 'workflow' || !affectedStages.includes(entry.stage))) continue;
    const path = entry.path;
    const file = ordinaryFile(repo, path);
    let reason = '';
    if (!file) reason = '文件缺失、不是普通文件或包含链接。';
    else if (SENSITIVE_EXTENSION.test(path) || CONTROL_FILE.test(posix.basename(path))) reason = '密钥、用户数据或项目控制文件需要保留。';
    else if (entry.conflict || warnings.some((warning) => warning.includes('工作项'))) reason = '文件归属或其他工作项引用无法确认。';
    else if (refs.has(fileIdentityKey(repo, path))) reason = '文件仍被工作项或冻结记录引用。';
    else if (owners.some((other) => other.evidenceRoot
      && pathMatch(fileIdentityKey(repo, path), fileIdentityKey(repo, other.evidenceRoot)))) {
      reason = '文件位于其他工作项的证据目录。';
    }
    else if (owners.some((other) => other.allowedPaths.some((pattern) => pathMatch(path, pattern))
      && !other.forbiddenPaths.some((pattern) => pathMatch(path, pattern)))) reason = '文件位于其他工作项的所有权范围。';
    else if (!affectedStages.includes(entry.stage)) reason = '缺少受影响阶段的明确归属。';
    else if (!HASH.test(entry.sha256 ?? '')) reason = '缺少清理清单中的文件内容摘要。';
    else if (stableDigest(repo, path) !== entry.sha256) reason = '文件内容在登记后发生变化。';
    else if (entry.category === 'workflow') {
      const prefix = `${records.root}/`;
      const suffix = path.startsWith(prefix) ? path.slice(prefix.length) : '';
      if (!fileIdentityKey(repo, records.root).startsWith('.workflow-control/evidence/')
        || !/^(?:drafts|previews)\/.+/.test(suffix) || !['draft', 'preview'].includes(entry.kind)) {
        reason = '工作流文件不是已登记的临时草稿或预览。';
      }
    } else reason = engineeringEligibility(repo, work, records, entry, path);
    const selected = entry.category === 'workflow' ? deleteWorkflowFiles : deleteEngineeringFiles;
    if (!reason && !selected) reason = '未选择清理该类文件。';
    files.push({ path, category: entry.category, action: reason ? 'keep' : 'delete',
      reason: reason || '已核对阶段归属、引用和文件内容。', ...(!reason && { sha256: entry.sha256 }) });
  }
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), warnings };
}

/** 阶段结束后只复用清单中登记的临时文件权限，工程清理始终由重置预览单独决定。 */
export function retiredDrafts(repo, workItemPath, work, root, stage) {
  const records = sourceRecords(repo, { ...work, evidenceRoot: root });
  const invalid = new Set(work.invalidatedRefs?.map((ref) => ref.path));
  const entries = records.entries.filter((entry) => entry?.category === 'workflow' && typeof entry.stage === 'string'
    && (entry.stage === stage || invalid.has(entry.path)));
  if (!entries.length) return null;
  const eligible = new Set(entries.map((entry) => entry.path));
  const { files, warnings } = collectFiles(repo, { workItemPath, work, nextWork: work,
    affectedStages: [...new Set(entries.map((entry) => entry.stage))], deleteWorkflowFiles: true, deleteEngineeringFiles: false }, records, true);
  const paths = new Set();
  const drafts = [];
  for (const file of files) {
    if (file.action !== 'delete' || !eligible.has(file.path)) continue;
    if (NATIVE_ASSET.test(file.path) || ['.meta', '.import', '.uid'].some((suffix) =>
      existsSync(repoPath(repo, file.path + suffix).absolute))) continue;
    paths.add(file.path);
    drafts.push(file);
  }
  return { drafts, warnings, manifestPath: records.manifestPath, content: JSON.stringify(records.manifest), paths };
}
