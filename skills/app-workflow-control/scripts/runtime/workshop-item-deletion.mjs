import { recordKey } from './reference-keys.mjs';
import { deletionImpact } from './impact-plan.mjs';
import { lstatSync, mkdirSync, renameSync, rmdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { atomicWriteJson, readJson, repoPath, withInspectionPaths, WorkflowError } from './io.mjs';
import { validateWork } from './validation.mjs';
import { archivedWorkPath } from './work-source.mjs';
import { storageKey } from './workshop-history-store.mjs';
import { readResetPreview, saveResetPreview, saveResetReceipt } from './workshop-reset-previews.mjs';
import { workItemConsumers } from './workshop-review-consumers.mjs';
import { withReviewLocks } from './workshop-review-transaction.mjs';
import { workshopStageFiles, workshopStageStamp } from './workshop-stage-files.mjs';

/** 模型可以分析和写入建议，预览令牌与确认操作仅向工坊卡片发布。 */
const REVIEW = 'review_workshop_cleanup';
const PREVIEW = 'preview_workshop_item_deletion';
const APPLY = 'apply_workshop_item_deletion';
const appOnly = { ui: { visibility: ['app'] } };
const text = { type: 'string', minLength: 1 };
const identity = { projectPath: text, projectId: text };
const recommendation = {
  type: 'object', additionalProperties: false, required: ['workItemPath', 'recommendation', 'reason'],
  properties: { workItemPath: text, recommendation: { type: 'string', enum: ['keep', 'delete'] },
    reason: { ...text, maxLength: 500 } },
};

/** 建议不携带确认标志或文件操作，确认只接受服务端生成的单项令牌。 */
export const workshopDeletionTools = [
  {
    name: REVIEW, title: '分析阶段 5 工作项清理建议',
    description: '先用 inspect 读取工作项和依赖，结合最新需求、实现与审阅判断。仅对明确误建、重复、已取消或已替代且可删除的项建议 delete，其他保留。用 recommend 提交原 basis 和逐项理由，未列出默认保留。仅保存建议，必须由用户在工坊逐项确认删除。',
    inputSchema: { type: 'object', additionalProperties: false, required: ['projectPath', 'projectId', 'mode'],
      properties: { ...identity, mode: { type: 'string', enum: ['inspect', 'recommend'] },
        basis: text, recommendations: { type: 'array', items: recommendation } } },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: PREVIEW, title: '预览删除工作项', _meta: appOnly,
    inputSchema: { type: 'object', additionalProperties: false, required: ['projectPath', 'projectId', 'workItemPath', 'version'],
      properties: { ...identity, workItemPath: text, version: text } },
  },
  {
    name: APPLY, title: '确认删除工作项', _meta: appOnly, annotations: { destructiveHint: true },
    inputSchema: { type: 'object', additionalProperties: false, required: ['projectPath', 'token'],
      properties: { projectPath: text, token: text } },
  },
];

/** 通过项目标识隔离建议，项目名中的路径字符不进入文件名。 */
function reviewPath(projectId) {
  return '.workflow-control/workshop-cleanup/' + storageKey(projectId) + '.json';
}

/** 不可核实的来源不能靠手动删除绕开，已完成本身不禁止用户主动归档。 */
function protection(repo, path, { work, file }, consumers, failure) {
  if (failure) return failure;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(work.workItemId)
    || path !== '.workflow-control/work-items/' + work.workItemId + '.json' || file.nlink !== 1) {
    return '仅可删除默认目录中与 ID 一致的独立工作项。';
  }
  if (consumers.size) return '仍被其他工作项引用，请先处理依赖：' + [...consumers].join('、');
  try {
    validateWork(work, { repo });
    const directory = dirname(repoPath(repo, archivedWorkPath(work.workItemId)).absolute);
    if (lstatSync(directory, { throwIfNoEntry: false })) return '已有同名存档，请先核对存档。';
  } catch { return '工作项或归档路径未通过校验，请先检查项目。'; }
}

/** 校验整批建议后才允许存储，读取磁盘时同样拒绝越权目标和额外指令。 */
function checkedSuggestions(items, rows) {
  if (!Array.isArray(rows) || rows.length > items.length) throw new WorkflowError('请提交有效的逐项清理建议');
  const owners = new Map(items.map(item => [item.workItemPath, item]));
  const selected = new Map();
  for (const row of rows) {
    const owner = owners.get(row?.workItemPath);
    if (!owner || selected.has(row.workItemPath) || Object.keys(row).some(key => !Object.hasOwn(recommendation.properties, key))
      || !['delete', 'keep'].includes(row.recommendation) || (row.recommendation === 'delete' && !owner.eligible)
      || typeof row.reason !== 'string' || !row.reason.trim() || row.reason.length > 500) {
      throw new WorkflowError('建议重复、理由无效或目标不在可操作范围，请重新分析');
    }
    selected.set(row.workItemPath, { recommendation: row.recommendation, reason: row.reason.trim() });
  }
  return selected;
}

/** 无法复核的建议一律不展示，不阻止重新分析或发起独立的手动预览。 */
function savedSuggestions(repo, projectId, basis, items) {
  try {
    const record = readJson(repo, reviewPath(projectId), '工作项清理建议');
    if (record.basis === basis) return checkedSuggestions(items, record.recommendations);
  } catch { /* 尚未提交或文件损坏，按未分析处理。 */ }
}

/** 同时绑定工作项身份、有效依赖和审阅版本。归档后只可沿用其余依据完全未变的建议。 */
function basisFor(repo, projectId, files, items) {
  return recordKey(projectId, workshopStageStamp(repo, files),
    items.map(item => [item.workItemPath, item.revision, item.eligible, item.referencedBy]));
}

/** 其他项目只参与引用保护，清单和下一项都不得切换到其他项目。 */
function scan(repo, projectId) {
  const warnings = [];
  const all = workshopStageFiles(repo, null, warnings);
  const files = new Map([...all].filter(([, entry]) => entry.work?.projectId === projectId));
  let consumers;
  try { consumers = workItemConsumers(repo, all); }
  catch { warnings.push('无法核对工作项引用。'); }
  const failure = warnings.length || [...all.values()].some(entry => !entry.work)
    ? '有工作项或依赖无法核对，请先修复后刷新。' : '';
  const items = [];
  for (const [workItemPath, entry] of files) {
    const { work } = entry;
    if (work.stageId !== 'scene-production' || !['MODULE', 'SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType)) continue;
    const references = consumers?.get(workItemPath) ?? new Set();
    const blockedReason = protection(repo, workItemPath, entry, references, failure);
    items.push({ workItemPath, workItemId: work.workItemId, title: work.objective, workItemType: work.workItemType,
      state: work.globalState, visualStage: work.visual?.stage ?? work.moduleStage, revision: work.revision,
      evidenceRoot: work.evidenceRoot, referencedBy: [...references], eligible: !blockedReason,
      ...(blockedReason && { blockedReason }) });
  }
  const basis = basisFor(repo, projectId, files, items);
  const saved = savedSuggestions(repo, projectId, basis, items);
  for (const item of items) {
    if (saved) Object.assign(item, saved.get(item.workItemPath) ?? {
      recommendation: 'keep', reason: item.blockedReason || '未提供删除依据，默认保留。',
    });
    // 列表按行携带目标版本，整批变更依据只在确认预览时保存一次，避免大项目重复传输。
    const { dev, ino, ctimeMs } = files.get(item.workItemPath).file;
    item.version = recordKey(projectId, item.workItemPath, item.revision, dev, ino, ctimeMs, item.recommendation, item.reason);
  }
  return { files, review: { projectId, basis, assessed: Boolean(saved), items } };
}

/** 阶段 5 总览和模型读取同一份最新清单，内部锁和文件信息不投影给卡片。 */
export function readDeletionReview(repo, projectId) {
  return withInspectionPaths(() => scan(repo, projectId).review);
}

/** 仅在目标身份、展示理由和引用均与卡片一致时生成或消费预览。 */
function checkTarget(repo, input, review, isEditing) {
  const item = review.items.find(row => row.workItemPath === input.workItemPath);
  if (!item || item.version !== input.version) throw new WorkflowError('工作项或分析结果已变化，请刷新后重新预览');
  if (!item.eligible) throw new WorkflowError(item.blockedReason);
  if (isEditing?.(repo, item.workItemPath)) throw new WorkflowError('工作项仍有未保存的审阅草稿，请先处理草稿');
  return item;
}

/** 同一批建议可逐项确认。手动删除原本要保留的项时必须重新评估其他建议。 */
function remainingSuggestions(repo, review, files, item) {
  if (item.recommendation !== 'delete') return;
  const remaining = review.items.filter(row => row !== item);
  if (!remaining.length) return;
  return {
    basis: basisFor(repo, review.projectId, files, remaining),
    recommendations: remaining.map(({ workItemPath, recommendation, reason }) => ({ workItemPath, recommendation, reason })),
  };
}

/** 删除与阶段重置共用短期令牌存储，严格分离用途。重复确认只能取回原回执。 */
async function applyDeletion(repo, token, signal, isEditing) {
  const initial = readResetPreview(repo, token);
  if (initial.mode !== 'delete-item') throw new WorkflowError('请先预览要删除的工作项');
  if (initial.result) return initial.result;
  return withReviewLocks(repo, initial.locks, async () => {
    signal?.throwIfAborted();
    const preview = readResetPreview(repo, token);
    if (preview.mode !== 'delete-item' || JSON.stringify(preview.input) !== JSON.stringify(initial.input) || JSON.stringify(preview.locks) !== JSON.stringify(initial.locks)) {
      throw new WorkflowError('删除预览已变化，请重新预览');
    }
    if (preview.result) return preview.result;
    const { projectId, workItemPath } = preview.input;
    const { review, files } = withInspectionPaths(() => scan(repo, projectId));
    if (review.basis !== preview.basis) throw new WorkflowError('工作项或分析结果已变化，请刷新后重新预览');
    const item = checkTarget(repo, preview.input, review, isEditing);
    const { file } = files.get(workItemPath);
    files.delete(workItemPath);
    const remaining = remainingSuggestions(repo, review, files, item);
    const nextWorkItemPath = review.items.find(row => row !== item)?.workItemPath ?? files.keys().next().value;
    const archivePath = archivedWorkPath(item.workItemId);
    const source = repoPath(repo, workItemPath).absolute;
    const target = repoPath(repo, archivePath).absolute;
    const latest = lstatSync(source);
    if (!latest.isFile() || latest.nlink !== 1 || latest.ino !== file.ino || latest.ctimeMs !== file.ctimeMs
      || latest.size !== file.size || latest.mtimeMs !== file.mtimeMs) {
      throw new WorkflowError('工作项在核对期间发生变化，请重新预览');
    }
    // 独占创建子目录，拒绝覆盖已有存档。只移动登记文件，不遍历证据目录或代码目录。
    mkdirSync(dirname(dirname(target)), { recursive: true });
    mkdirSync(dirname(target));
    try { renameSync(source, target); }
    catch (error) {
      // 移动失败时只回收本次刚创建的空目录，避免误锁后续重试。
      try { rmdirSync(dirname(target)); } catch { /* 非空目录保留待核对。 */ }
      throw error;
    }
    const result = { impactPlan: deletionImpact(item), deletedPath: workItemPath, archivePath, ...(nextWorkItemPath && { nextWorkItemPath }) };
    try {
      await saveResetReceipt(token, preview, result);
      if (remaining) await atomicWriteJson(repo, reviewPath(projectId), remaining);
    } catch {
      // 记录已归档，写辅助数据失败不能让用户误以为还需再删一次。
      result.warning = '工作项已归档，未能保存回执或其余建议，请刷新后重新分析。';
    }
    return result;
  });
}

/** 模型提交只写建议。工具路由和直接调用都拒绝跨用途参数。 */
export async function callWorkshopDeletion(repo, name, args, signal, { isEditing, notify } = {}) {
  signal?.throwIfAborted();
  const tool = workshopDeletionTools.find(entry => entry.name === name);
  if (!tool || Object.keys(args).some(key => key === 'projectPath' || !Object.hasOwn(tool.inputSchema.properties, key))) {
    throw new WorkflowError('不支持的工作项清理参数');
  }
  if (name === APPLY) return applyDeletion(repo, args.token, signal, isEditing);
  const { projectId, mode } = args;
  if (typeof projectId !== 'string' || !projectId.trim()) throw new WorkflowError('请选择项目');
  const { review, files } = withInspectionPaths(() => scan(repo, projectId));
  if (name === PREVIEW) {
    const item = checkTarget(repo, args, review, isEditing);
    const token = await saveResetPreview({ repo, mode: 'delete-item', input: args, basis: review.basis, locks: [...files.keys()] });
    const warnings = ['删除后将从阶段 5 列表和进度统计中移除，原 ID 保留给存档，不能用于新工作项。'];
    if (item.revision || item.state !== 'INTAKE') warnings.push('该项已有进展，归档后将无法从当前列表继续审阅。');
    return { token, workItemPath: item.workItemPath, title: item.title, warnings, impactPlan: deletionImpact(item) };
  }
  if (mode === 'inspect' && !('basis' in args || 'recommendations' in args)) return review;
  if (mode !== 'recommend' || !review.items.length || args.basis !== review.basis) {
    throw new WorkflowError('请先检查当前项目的工作项，再基于最新结果提交建议');
  }
  checkedSuggestions(review.items, args.recommendations);
  await atomicWriteJson(repo, reviewPath(projectId), { basis: review.basis, recommendations: args.recommendations });
  notify?.({ project: { path: repo }, current: { projectId } });
  return { projectId, assessed: true, basis: review.basis };
}
