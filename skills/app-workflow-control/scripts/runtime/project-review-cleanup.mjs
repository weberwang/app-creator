import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { repoPath } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';

const MAX_FILES = 20000;
const MAX_CANDIDATES = 200;
const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
// 前台工作项锁最多等待 375 毫秒。后台为目录复核和删除合计留出更短的时间，超出时保留剩余文件。
const COMMIT_BUDGET_MS = 150;
// Unity 与 Cocos 的缓存名称大小写不同。只跳过项目根目录，文档中同名的子目录仍可能引用决定。
const IGNORED_DIRS = new Set(['.git', 'library', 'temp', 'node_modules', 'obj']);

/** 仅沿控制器实际生成的轮次后缀向前查找，避免按项目编号前缀误选其他工作项。 */
export function reviewRoots(work) {
  const roots = new Set();
  for (let root of [work.evidenceRoot, work.returnRecord?.evidenceRoot]) {
    for (let index = 0; index < 32 && typeof root === 'string' && root; index += 1) {
      roots.add(root);
      const parent = root.replace(/(?:-V[23]-r\d+|-return-\d+|-function-r\d+)$/, '');
      if (parent === root || root === '.workflow-control/evidence/' + work.workItemId) break;
      root = parent;
    }
  }
  return [...roots];
}

/** 作废清单用于拒绝复用，不能将同一工作项中的活动字段或其他消费者一并排除。 */
function activeContent(relative, content, workItemPath, manifests) {
  if (relative !== workItemPath && !manifests?.has(relative)) return content;
  const record = JSON.parse(content);
  if (relative === workItemPath) {
    delete record.invalidatedRefs;
    if (record.returnRecord) delete record.returnRecord.invalidatedRefs;
    // 已被后续重置明确撤销的项目决定仅用于追溯。当前阶段及未重置的上游仍参与核对。
    const reset = new Set();
    for (const row of (record.transitionHistory ?? []).toReversed()) {
      if (reset.has(row.projectReviewStage)) delete row.projectReviewRef;
      for (const stage of row.resetProductStages ?? []) reset.add(stage);
    }
  } else {
    // 只忽略本次核实过的登记项，清单被替换时停止本次清理。
    if (JSON.stringify(record) !== manifests.get(relative).content) throw new Error('清理清单已经变化');
    record.entries = record.entries.filter((entry) => !manifests.get(relative).paths.has(entry?.path));
  }
  return JSON.stringify(record);
}

/** 无锁扫描后要复核目录与文件身份，防止遗漏中途新增或被替换的消费者。 */
function sameFile(before, after) {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs;
}

/** 将文档中的路径、摘要或消息引用计入保护范围，延迟核对的控制文件与普通文档采用同一规则。 */
function inspectConsumer(repo, relative, workItemPath, manifests, candidates, referenced, scan) {
  if (++scan.files > MAX_FILES) throw new Error('项目文件数量超过清理预算');
  const absoluteFile = repoPath(repo, relative).absolute;
  const info = lstatSync(absoluteFile);
  if (!info.isFile()) throw new Error('扫描时文件类型发生变化');
  if (info.size > MAX_FILE_BYTES || (scan.bytes += info.size) > MAX_BYTES) throw new Error('项目文件超过清理预算');
  const bytes = readFileSync(absoluteFile);
  const after = lstatSync(absoluteFile);
  if (!sameFile(info, after)) throw new Error('扫描时项目文件发生变化');
  scan.stamps?.set(absoluteFile, after);
  // PowerShell 生成的文档可能使用 UTF-16，按字节序读取其引用。
  let content;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) content = bytes.toString('utf16le');
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2, bytes.length - bytes.length % 2));
    content = swapped.swap16().toString('utf16le');
  } else content = bytes.toString('utf8');
  content = activeContent(relative, content, workItemPath, manifests).toLowerCase();
  for (const candidate of candidates) {
    if (relative !== candidate.path && candidate.identities.some((identity) => content.includes(identity))) referenced.add(candidate.path);
  }
}

/** Windows 上打开工作项也可能让前台原子替换失败。延后精确匹配的两个文件，不跳过其所在目录。 */
function pathKey(relative) {
  return process.platform === 'win32' ? relative.toLowerCase() : relative;
}

/** 扫描普通文件中的所有候选文件名。仅后台清理需要在取得短锁后再核对整份快照。 */
function findReferences(repo, candidates, workItemPath, manifests, snapshot) {
  const referenced = new Set();
  const queue = [''];
  const scan = snapshot ?? { files: 0, bytes: 0 };
  while (queue.length) {
    const directory = queue.pop();
    const absolute = directory ? repoPath(repo, directory).absolute : repo;
    const before = snapshot && lstatSync(absolute);
    const entries = readdirSync(absolute, { withFileTypes: true });
    if (snapshot) {
      if (!before.isDirectory() || !sameFile(before, lstatSync(absolute))) throw new Error('扫描时目录发生变化');
      snapshot.stamps.set(absolute, before);
      if (absolute === snapshot.lockParent) {
        snapshot.siblings = entries.map((entry) => entry.name).sort();
        // 不读取前台的锁文件，防止在 Windows 上干扰前台释放锁。
        if (snapshot.siblings.includes(snapshot.lockName)) throw new Error('工作项正在更新');
      }
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw new Error('项目包含无法核实的链接');
      if (entry.isDirectory()) {
        if (directory || !IGNORED_DIRS.has(entry.name.toLowerCase())) queue.push(directory ? `${directory}/${entry.name}` : entry.name);
        continue;
      }
      if (!entry.isFile()) throw new Error('项目包含无法核实的文件');
      const relative = directory ? `${directory}/${entry.name}` : entry.name;
      if (snapshot?.protected.has(pathKey(relative))) {
        snapshot.deferred.push(relative);
        continue;
      }
      inspectConsumer(repo, relative, workItemPath, manifests, candidates, referenced, scan);
      if (referenced.size === candidates.length) return referenced;
    }
  }
  return referenced;
}

/** 只处理已核实没有消费者的原始文件，硬链接和同名替换文件一律保留。 */
function removeChecked(repo, candidates, referenced, removed, deadline = Infinity) {
  for (const candidate of candidates) {
    if (referenced.has(candidate.path)) continue;
    if (performance.now() > deadline) return false;
    const target = repoPath(repo, candidate.path).absolute;
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES
      || createHash('sha256').update(readFileSync(target)).digest('hex') !== candidate.hash) continue;
    if (performance.now() > deadline) return false;
    unlinkSync(target);
    removed.push(candidate.path);
  }
  return true;
}

/** 推进清理已有工作项锁，继续同步返回快照及临时稿的处置清单。 */
export function removeUnreferenced(repo, candidates, workItemPath, manifests) {
  const result = { removed: [], warnings: [] };
  if (!candidates.length) return result;
  try {
    if (candidates.length > MAX_CANDIDATES) throw new Error('失效文件数量超过清理预算');
    const referenced = findReferences(repo, candidates, workItemPath, manifests);
    removeChecked(repo, candidates, referenced, result.removed);
  } catch (error) {
    result.warnings.push('失效文件清理未完成：' + error.message);
  }
  return result;
}

/** 锁文件本身会改变父目录时间，只对该目录比较排除本次锁之后的完整文件名集合。 */
function unchanged(snapshot, deadline) {
  for (const [path, before] of snapshot.stamps) {
    if (performance.now() > deadline) return false;
    const now = lstatSync(path);
    if (path !== snapshot.lockParent) {
      if (!sameFile(before, now)) return false;
      continue;
    }
    if (now.dev !== before.dev || now.ino !== before.ino || !now.isDirectory()) return false;
    const names = readdirSync(path).filter((name) => name !== snapshot.lockName).sort();
    if (names.length !== snapshot.siblings.length || names.some((name, i) => name !== snapshot.siblings[i])) return false;
  }
  return Boolean(snapshot.siblings);
}

/** 先在工作线程无锁扫描，最后只为核对快照和删除取得工作项锁。延迟到达的任务不能删除新轮次。 */
export async function pruneSupersededReviews({ repo, currentRef, directoryPaths, matchRecord, workItemPath, location, isCurrent,
  candidateName = /^decision-[0-9a-f-]{36}\.json$/ }) {
  const lockPath = repoPath(repo, workItemPath + '.lock').absolute;
  const snapshot = { lockParent: dirname(lockPath), lockName: basename(lockPath), stamps: new Map(), files: 0, bytes: 0,
    protected: new Set([workItemPath, location?.path].filter(Boolean).map(pathKey)), deferred: [] };
  const result = { status: 'skipped', candidates: 0 };
  const removed = [];
  try {
    const current = repoPath(repo, currentRef.path).absolute;
    const saved = lstatSync(current);
    if (!saved.isFile() || saved.size > MAX_FILE_BYTES
      || createHash('sha256').update(readFileSync(current)).digest('hex') !== currentRef.sha256) return { ...result, status: 'stale' };
    const candidates = [];
    for (const directory of new Set(directoryPaths)) {
      const absolute = repoPath(repo, directory).absolute;
      if (!existsSync(absolute)) continue;
      const dirStat = lstatSync(absolute);
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw new Error('审阅目录无法安全核实');
      for (const name of readdirSync(absolute)) {
        candidateName.lastIndex = 0;
        if (!candidateName.test(name)) continue;
        const path = `${directory}/${name}`;
        if (path === currentRef.path) continue;
        const target = repoPath(repo, path).absolute;
        const stat = lstatSync(target);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES
          || stat.mtimeMs > saved.mtimeMs) continue;
        const bytes = readFileSync(target);
        let record;
        try { record = JSON.parse(bytes.toString('utf8')); } catch { continue; }
        if (!matchRecord(record, path)) continue;
        if (candidates.length >= MAX_CANDIDATES) throw new Error('旧审阅数量超过清理预算');
        const hash = createHash('sha256').update(bytes).digest('hex');
        // 冻结材料可能只保存决定摘要或用户确认消息，不一定记录路径。
        const identities = [basename(path), hash, record.userMessageRef]
          .filter((value) => typeof value === 'string' && value.length > 0).map((value) => value.toLowerCase());
        candidates.push({ path, hash, identities });
      }
    }
    result.candidates = candidates.length;
    if (!candidates.length) return { ...result, status: 'empty' };
    const start = performance.now();
    let referenced;
    try { referenced = findReferences(repo, candidates, workItemPath, undefined, snapshot); }
    finally {
      Object.assign(result, { scanMs: Math.round(performance.now() - start), files: snapshot.files, bytes: snapshot.bytes });
    }
    if (referenced.size === candidates.length) return { ...result, status: 'referenced' };
    if (!snapshot.siblings || snapshot.deferred.length !== snapshot.protected.size) return { ...result, status: 'changed' };
    const check = performance.now();
    await withWorkLock(repo, workItemPath, () => {
      const deadline = performance.now() + COMMIT_BUDGET_MS;
      if (!isCurrent()) {
        result.status = 'stale';
        return;
      }
      // 工作项的其他字段、活动表中的其他章节也可能消费旧决定，不能只检查本次的活动引用。
      for (const relative of snapshot.deferred) {
        inspectConsumer(repo, relative, workItemPath, undefined, candidates, referenced, snapshot);
      }
      if (!sameFile(saved, lstatSync(current)) || !unchanged(snapshot, deadline)) {
        result.status = performance.now() > deadline ? 'budget' : 'changed';
        return;
      }
      result.status = removeChecked(repo, candidates, referenced, removed, deadline) ? 'done' : 'budget';
    }, { name: 'pruneSupersededReviews', background: true });
    result.files = snapshot.files;
    result.bytes = snapshot.bytes;
    result.checkMs = Math.round(performance.now() - check);
  } catch (error) {
    // 只传回计数和故障分类，文件系统异常原文可能带有本机路径。
    result.status = error.code === 'BUSY' ? 'busy' : 'skipped';
  }
  return { ...result, removed: removed.length };
}
