import { lstatSync, readFileSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { validateWork } from './validation.mjs';
import { withWorkLock } from './work-lock.mjs';
import { historyDigest, historyScope } from './workshop-history-store.mjs';
import { normalizeQuality, inputWithRatings, supplementQuality } from './workshop-scoring.mjs';

/** 限制同步核验的文件总量，记录只保留本次和上一候选的原始评分输入。 */
const limits = { count: 64, path: 1024, sources: 64 * 1024 * 1024, record: 1024 * 1024 };

/** 每个工作项的阶段独立存放，轮次与工坊总览相同，重置后不能沿用旧分。 */
function outputSlot({ repo, dir, workItemPath, work }) {
  const visualStage = work.visual?.stage ?? work.moduleStage ?? null;
  const key = historyDigest([fileIdentityKey(repo, workItemPath), work.workItemId, work.stageId, visualStage]);
  const round = work.workItemType === 'PROJECT' ? projectReviewRevision(work) : work.evidenceRoot;
  const binding = historyDigest([work.projectId, work.stack, work.workItemType, key, round]);
  return { repo, path: `${dir}/outputs/${key}.json`, binding, visualStage };
}

/** 只绑定项目内实有的控制器工作项，不允许使用独立实体的本机档案目录。 */
function outputScope(root, workItemPath) {
  if (typeof workItemPath !== 'string' || !workItemPath.toLowerCase().endsWith('.json')) {
    throw new WorkflowError('产出评分需要明确的工作项 JSON 路径');
  }
  return historyScope(root, workItemPath);
}

/** 文件排序不参与候选变更判断，同一项目路径的别名不能重复占用名额。 */
function sourcePaths(repo, sources) {
  if (!Array.isArray(sources) || !sources.length || sources.length > limits.count) {
    throw new WorkflowError('qualitySources 必须明确列出 1 至 64 个源文件');
  }
  const paths = new Set();
  for (const source of sources) {
    if (typeof source !== 'string' || source.length > limits.path || source.includes(':')) {
      throw new WorkflowError('qualitySources 必须使用长度不超过 1024 的项目相对路径');
    }
    const path = fileIdentityKey(repo, source);
    if (paths.has(path)) throw new WorkflowError(`qualitySources 源文件重复：${source}`);
    paths.add(path);
  }
  return [...paths].sort();
}

/** 按实际字节绑定全部输入，逐个核对大小再读取，拒绝目录、链接及项目外文件。 */
function sourceVersion(repo, paths) {
  let total = 0;
  const digests = [];
  for (const path of paths) {
    const target = repoPath(repo, path, 'qualitySources 源文件').absolute;
    const stat = lstatSync(target, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1) throw new WorkflowError(`qualitySources 必须为普通文件：${path}`);
    total += stat.size;
    if (total > limits.sources) throw new WorkflowError('qualitySources 源文件总大小超过 64 MiB');
    digests.push([path, historyDigest(readFileSync(target))]);
  }
  return historyDigest(digests);
}

/** 历史输入可以参加下轮比较，即使源文件已经更新。损坏或跨轮的记录不能参加比较。 */
function readRecord({ repo, path, binding }) {
  const file = repoPath(repo, path, '产出评分').absolute;
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile() || stat.nlink !== 1) throw new WorkflowError('产出评分必须为普通文件');
  if (stat.size > limits.record) return;
  try {
    const { record, checksum } = readJson(repo, path, '产出评分');
    if (record?.binding === binding && historyDigest(record) === checksum) return record;
  } catch { /* 只忽略损坏的评分内容，路径及链接异常仍在写入前拦截。 */ }
}

/** 只用原始维度复算，两次量表或计分规则不一致时不能给新版本套用旧结果。 */
function scoredRecord(slot) {
  const record = readRecord(slot);
  if (!record) return;
  try {
    const previous = record.previous && normalizeQuality(record.previous);
    const quality = normalizeQuality(record.input, previous);
    if (historyDigest(quality) === record.qualityDigest) return { ...record, quality };
  } catch { /* 量表变化、无效输入或损坏的记录都不产生展示值。 */ }
}

/** 快捷操作同时绑定版本和评分，同一稿件补录依据后旧操作也要失效。 */
function outputQuality(record, quality) {
  return { ...quality, sourceVersion: record.version,
    qualityKey: historyDigest([record.binding, record.version, record.qualityDigest]) };
}

/** 订阅当前评分和明确登记的来源，版本轮询不加载源文件正文或执行计分。 */
export function outputQualityTargets(scope) {
  const targets = [];
  try {
    const slot = outputSlot(scope);
    targets.push(slot.path);
    const record = readRecord(slot);
    if (record) targets.push(...sourcePaths(scope.repo, record.sources));
  } catch { /* 路径失效时仍保留安全的评分文件订阅，不阻断其他工作项。 */ }
  return targets;
}

/** 仅投影真实当前阶段与源文件完全匹配的评分，读取失败不能干扰工坊加载或审批。 */
export function readOutputQuality(root, workItemPath, stageId, visualStage) {
  try {
    const scope = outputScope(root, workItemPath);
    const slot = outputSlot(scope);
    if (scope.work.stageId !== stageId || slot.visualStage !== (visualStage ?? null)) return;
    const record = scoredRecord(slot);
    // 工坊列表会遍历各工作项，仅对实际存在的候选执行完整的工作项校验。
    if (!record) return;
    validateWork(scope.work, { repo: scope.repo });
    if (sourceVersion(scope.repo, sourcePaths(scope.repo, record.sources)) === record.version) {
      return outputQuality(record, record.quality);
    }
  } catch { /* 工作项重置、来源被移除或记录不可读时，隐藏过期分数。 */ }
}

/** 用户只可补齐本项目、本轮产出上待人工评价的维度，操作时重新核对所有源文件。 */
export async function rateOutputQuality(session, args) {
  const { snapshot, scope } = session;
  const item = snapshot.workItems?.find(row => row.path === args.workItemPath && row.projectId === snapshot.current?.projectId);
  if (scope.view !== 'project-workshop.html' || scope.readOnly || !item) throw new WorkflowError('产出评分超出当前工坊范围');
  const root = scope.projectPath;
  return withWorkLock(root, item.path, async () => {
    const owner = outputScope(root, item.path);
    const slot = outputSlot(owner);
    const saved = scoredRecord(slot);
    if (!saved || owner.work.workItemId !== item.id || owner.work.projectId !== item.projectId
      || outputQuality(saved, saved.quality).qualityKey !== args.key
      || sourceVersion(root, sourcePaths(root, saved.sources)) !== saved.version) {
      throw new WorkflowError('产出或评分已变化，请刷新工坊');
    }
    const input = inputWithRatings(saved.quality, args);
    return writeOutput(slot, saved.sources, saved.version, input, saved.previous);
  }, { name: 'rateOutputQuality' });
}

/** 复评和人工补分共享同一条原子写入路径，人工补分不会改变比较基线。 */
async function writeOutput(slot, sources, version, input, previous) {
  const quality = normalizeQuality(input, previous && normalizeQuality(previous));
  const record = { binding: slot.binding, sources, version, input, previous, qualityDigest: historyDigest(quality) };
  await atomicWriteJson(slot.repo, slot.path, { record, checksum: historyDigest(record) },
    { maxBytes: limits.record, label: '产出评分' });
  return outputQuality(record, quality);
}

/** 与工作项迁移共用锁，独立写入评分文件，不创建审阅、修改工作项或登记审批。 */
export async function saveOutputQuality(root, workItemPath, qualitySources, input) {
  const initial = outputScope(root, workItemPath);
  const expected = outputSlot(initial);
  return withWorkLock(initial.repo, initial.workItemPath, async () => {
    const scope = outputScope(initial.repo, initial.workItemPath);
    validateWork(scope.work, { repo: scope.repo });
    const slot = outputSlot(scope);
    if (slot.binding !== expected.binding) throw new WorkflowError('工作项阶段或轮次已变化，请重新评分');
    const sources = sourcePaths(slot.repo, qualitySources);
    if (sources.includes(slot.path)) throw new WorkflowError('qualitySources 不能包含自身的评分记录');
    const version = sourceVersion(slot.repo, sources);
    const old = scoredRecord(slot);
    // 同一候选重发或补齐证据时保持原比较基线，不能把自身当作上一个版本。
    const previous = old?.version === version ? old.previous : old?.input;
    // 同稿刷新不得以模型输入覆盖已经采集的人工评价。
    if (old?.version === version && old.quality.items.some(item => item.criteria.some(c => c.method === 'human' && c.score !== null))) {
      const updated = supplementQuality(old.quality, input);
      return updated ? writeOutput(slot, sources, version, updated, previous) : outputQuality(old, old.quality);
    }
    return writeOutput(slot, sources, version, input, previous);
  }, { name: 'saveOutputQuality' });
}
