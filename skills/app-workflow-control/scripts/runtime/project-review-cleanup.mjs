import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { basename } from 'node:path';
import { repoPath } from './io.mjs';

const MAX_FILES = 20000;
const MAX_CANDIDATES = 200;
const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const IGNORED_DIRS = new Set(['.git', 'Library', 'Temp', 'node_modules', 'obj']);

/** 仅沿控制器实际生成的轮次后缀向前查找，避免按项目编号前缀误选其他工作项。 */
export function reviewRoots(work) {
  const roots = new Set();
  for (let root of [work.evidenceRoot, work.returnRecord?.evidenceRoot]) {
    for (let index = 0; index < 32 && typeof root === 'string' && root; index += 1) {
      roots.add(root);
      const parent = root.replace(/(?:-V[245]-r\d+|-return-\d+|-function-r\d+)$/, '');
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

/** 扫描普通文件中的所有候选文件名，无法核实完整消费者时放弃清理。 */
function findReferences(repo, candidates, workItemPath, manifests) {
  const referenced = new Set();
  const queue = [''];
  let fileCount = 0;
  let bytesRead = 0;
  while (queue.length) {
    const directory = queue.pop();
    const absolute = directory ? repoPath(repo, directory).absolute : repo;
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('项目包含无法核实的链接');
      if (entry.isDirectory()) {
        if (directory || !IGNORED_DIRS.has(entry.name)) queue.push(directory ? `${directory}/${entry.name}` : entry.name);
        continue;
      }
      if (!entry.isFile()) throw new Error('项目包含无法核实的文件');
      if (++fileCount > MAX_FILES) throw new Error('项目文件数量超过清理预算');
      const relative = directory ? `${directory}/${entry.name}` : entry.name;
      const absoluteFile = repoPath(repo, relative).absolute;
      const info = lstatSync(absoluteFile);
      if (info.size > MAX_FILE_BYTES || (bytesRead += info.size) > MAX_BYTES) throw new Error('项目文件超过清理预算');
      const bytes = readFileSync(absoluteFile);
      const after = lstatSync(absoluteFile);
      if (info.dev !== after.dev || info.ino !== after.ino || info.size !== after.size || info.mtimeMs !== after.mtimeMs) {
        throw new Error('扫描时项目文件发生变化');
      }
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
      if (referenced.size === candidates.length) return referenced;
    }
  }
  return referenced;
}

/** 共用引用扫描和删除前复核，任何清理失败都不能推翻已持久化的推进结果。 */
export function removeUnreferenced(repo, candidates, workItemPath, manifests) {
  const result = { removed: [], warnings: [] };
  if (!candidates.length) return result;
  try {
    if (candidates.length > MAX_CANDIDATES) throw new Error('失效文件数量超过清理预算');
    const referenced = findReferences(repo, candidates, workItemPath, manifests);
    for (const candidate of candidates) {
      if (referenced.has(candidate.path)) continue;
      const target = repoPath(repo, candidate.path).absolute;
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES
        || createHash('sha256').update(readFileSync(target)).digest('hex') !== candidate.hash) continue;
      unlinkSync(target);
      result.removed.push(candidate.path);
    }
  } catch (error) {
    result.warnings.push('失效文件清理未完成：' + error.message);
  }
  return result;
}

/** 仅在新确认已经落盘后删除本审阅可证明无消费者的旧决定。 */
export function pruneSupersededReviews({ repo, currentRef, directoryPaths, matchRecord, workItemPath,
  candidateName = /^decision-[0-9a-f-]{36}\.json$/ }) {
  const result = { removed: [], warnings: [] };
  try {
    const current = repoPath(repo, currentRef.path).absolute;
    if (createHash('sha256').update(readFileSync(current)).digest('hex') !== currentRef.sha256) throw new Error('当前确认已变化');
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
        if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES) continue;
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
    return removeUnreferenced(repo, candidates, workItemPath);
  } catch (error) {
    result.warnings.push(`旧审阅清理未完成：${error.message}`);
  }
  return result;
}
