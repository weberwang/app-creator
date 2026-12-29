import { recordKey } from './reference-keys.mjs';
/** 项目审阅以项目内的工作项位置定位，正文变化不改变活动槽。 */
export function projectReviewKey(repo, workItemPath) {
  return recordKey(fileIdentityKey(repo, workItemPath));
}
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';

/** 工程审阅门与工坊共用此目录，存储常量独立于卡片初始化顺序。 */
export const FOUNDATION_STYLE_REVIEW_DIRECTORY = 'stage4-style-reviews';

/** 阶段一、二每个工作项各用一份活动表，正式决定仍按不可变文件独立引用。 */
export function reviewLocation(directory, workKey, stage, kind) {
  const grouped = stage === 1 || stage === 2;
  const prefix = grouped ? 'reviews-' : kind ? kind + '-' : '';
  return { path: directory + '/active-' + prefix + workKey + '.json', key: grouped ? kind ?? 'concept' : undefined };
}

/** 同一轮总览只读一次活动表，避免逐章重复加载。 */
function readTable(root, path, cache) {
  if (cache?.has(path)) return cache.get(path);
  const { absolute } = repoPath(root, path);
  if (existsSync(absolute) && lstatSync(absolute).size > 1024 * 1024) throw new WorkflowError('审阅状态超过大小上限');
  const table = existsSync(absolute) ? readJson(root, path, '审阅状态') : undefined;
  if (table !== undefined && (!table || typeof table !== 'object' || Array.isArray(table))) throw new WorkflowError('审阅状态无效');
  cache?.set(path, table);
  return table;
}

/** 固定类别来自阶段配置，不使用卡片传来的任意属性名。 */
export function readReviewSlot(root, { path, key }, cache) {
  const table = readTable(root, path, cache);
  return key ? table?.[key] : table;
}

/** 调用方持有工作项锁，修改单一类别不得覆盖其他章节。 */
export async function saveReviewSlot(root, { path, key }, slot) {
  const data = key ? { ...readTable(root, path), [key]: slot } : slot;
  if (Buffer.byteLength(JSON.stringify(data, null, 2)) + 1 > 1024 * 1024) throw new WorkflowError('审阅状态超过大小上限');
  await atomicWriteJson(root, path, data);
}

/** 内联正文直接记录在该次审阅中，不虚构文件路径。 */
export function inlineReviewRef(text) {
  if (typeof text !== 'string' || !text.trim() || text.includes('\0') || Buffer.byteLength(text) > 65536
    || Buffer.from(text).toString() !== text) throw new WorkflowError('审阅正文须为非空 UTF-8 文本，且不超过 64 KiB');
  return { inline: true, text };
}

/** 对内联稿只信任已绑定轮次或正式决定中的正文。 */
export function checkedInlineText(ref, text) {
  if (ref?.inline !== true || ref.path !== undefined || inlineReviewRef(text).text !== ref.text) {
    throw new WorkflowError('审阅正文与已登记的原文不符');
  }
  return text;
}

/** 一次遍历核对本轮所有可重置决定，只保留命中的路径，不缓存其他工作项的正文。 */
export function consumedDecisions(repo, workItemPath, paths) {
  const used = new Set();
  if (!paths.size) return used;
  try {
    const directory = repoPath(repo, '.workflow-control/work-items').absolute;
    if (!existsSync(directory)) return used;
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return paths;
    const files = readdirSync(directory);
    if (files.length > 1000) return paths;
    const owner = fileIdentityKey(repo, workItemPath);
    for (const name of files) {
      if (!name.endsWith('.json')) continue;
      const path = `.workflow-control/work-items/${name}`;
      if (fileIdentityKey(repo, path) === owner) continue;
      const file = repoPath(repo, path).absolute;
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) return paths;
      const text = readFileSync(file, 'utf8');
      const item = JSON.parse(text);
      // 项目级依赖冻结所有决定，单条引用只影响对应的审阅。
      if (item?.gameProjectRef?.path === workItemPath) return paths;
      for (const decisionPath of paths) {
        if (!used.has(decisionPath) && (text.includes(decisionPath) || item?.foundationVisualRef?.path === decisionPath)) used.add(decisionPath);
      }
      if (used.size === paths.size) break;
    }
  } catch {
    // 目录或任一工作项无法安全核实，不能把未查明的引用当作可重置。
    return paths;
  }
  return used;
}
