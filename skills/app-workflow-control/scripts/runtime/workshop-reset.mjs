import { stageResetImpact } from './impact-plan.mjs';
import { resetHistory } from './workshop-history.mjs';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { STAGE_LABELS, VISUAL_STAGES } from './constants.mjs';
import { atomicWriteJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { collectResetFiles } from './workshop-reset-files.mjs';
import { readResetPreview, saveResetPreview, saveResetReceipt } from './workshop-reset-previews.mjs';
import { commitWorkshopReset, planWorkshopReset } from './workshop-reset-state.mjs';
import { currentProductReview } from './product-stage-gates.mjs';

/** 用于验证预览时看到的完整工作项、失效范围和文件计划。 */
function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 显示这次变成历史的正式记录，即使它们从未登记为清理候选。 */
function describeRetainedRecords(work, nextWork, files) {
  const known = new Set(files.map(({ path }) => path));
  const earlier = new Set(work.invalidatedRefs?.map(({ path }) => path));
  const invalidated = (nextWork.invalidatedRefs ?? []).filter(({ path }) => !earlier.has(path));
  for (const [stage, ref] of Object.entries(work.gameStageRefs ?? {})) {
    if (!nextWork.gameStageRefs?.[stage]) invalidated.push(ref);
  }
  for (const stage of nextWork.transitionHistory?.at(-1)?.resetProductStages ?? []) {
    const ref = currentProductReview(work, stage)?.projectReviewRef;
    if (ref) invalidated.push(ref);
  }
  for (const { path } of invalidated) {
    if (known.has(path)) continue;
    known.add(path);
    files.push({ path, category: 'workflow', action: 'keep', reason: '随重置失效的原确认、规格或工程记录，保留历史。' });
  }
}

/** 仅重置任务内的阶段，两个清理选项各自绑定到本次预览。 */
async function readReset(repo, args) {
  const input = {
    workItemPath: repoPath(repo, args.workItemPath, '工作项路径').relative,
    targetStage: args.targetStage,
    reason: typeof args.reason === 'string' ? args.reason.trim() : '',
    deleteWorkflowFiles: args.deleteWorkflowFiles === true,
    deleteEngineeringFiles: args.deleteEngineeringFiles === true,
  };
  if (!input.reason || input.reason.length > 1000) throw new WorkflowError('请填写 1 至 1000 字的重置原因');
  const work = loadWork(repo, input.workItemPath);
  const plan = await planWorkshopReset(repo, input.workItemPath, work, input.targetStage, input.reason);
  const { files, warnings } = await collectResetFiles(repo, { ...input, work, nextWork: plan.nextWork, affectedStages: plan.affectedStages });
  describeRetainedRecords(work, plan.nextWork, files);
  const impactPlan = stageResetImpact(plan, files);
  const hash = fingerprint([work, plan, files, warnings, impactPlan]);
  return { input, work, plan, files, warnings, hash, impactPlan };
}

/** 预览只读项目文件，确认令牌暂存在插件数据目录。 */
export async function previewWorkshopReset(projectPath, args) {
  const repo = realpathSync(projectPath);
  const { input, work, plan, files, warnings, hash, impactPlan } = await readReset(repo, args);
  const token = await saveResetPreview({ repo, input, hash });
  return {
    token, impactPlan, target: input.targetStage, workItemId: work.workItemId,
    affectedStages: plan.affectedStages.map((id) => ({
      id, label: VISUAL_STAGES.includes(id) ? `阶段 5 · ${id}` : STAGE_LABELS[id],
    })),
    files: files.map(({ sha256, ...entry }) => entry), warnings,
  };
}

/** 读取文件时再次核对类型、链接和内容，避免恢复区收走用户刚替换的文件。 */
function checkedSource(repo, entry) {
  const target = repoPath(repo, entry.path, '阶段重置文件');
  const info = lstatSync(target.absolute);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new WorkflowError('文件类型或链接状态已变化');
  const descriptor = openSync(target.absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(descriptor);
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size
      || opened.nlink !== 1 || !opened.isFile()) throw new WorkflowError('文件已被替换');
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(64 * 1024);
    for (let length = readSync(descriptor, buffer); length; length = readSync(descriptor, buffer)) {
      hash.update(buffer.subarray(0, length));
    }
    const latest = lstatSync(target.absolute);
    if (hash.digest('hex') !== entry.sha256 || latest.dev !== info.dev || latest.ino !== info.ino
      || latest.nlink !== 1 || latest.mtimeMs !== info.mtimeMs || latest.ctimeMs !== info.ctimeMs) {
      throw new WorkflowError('文件内容或身份已变化');
    }
    return target.absolute;
  } finally {
    closeSync(descriptor);
  }
}

/** 在移动前建立逐文件恢复凭据，文件从项目原位移出且可以按原相对路径找回。 */
async function prepareRecovery(repo, token, snapshot, entries) {
  if (!entries.length) return null;
  const recoveryPath = `.workflow-control/reset-backups/${token}`;
  const directory = repoPath(repo, recoveryPath, '阶段重置恢复目录');
  mkdirSync(dirname(directory.absolute), { recursive: true });
  mkdirSync(directory.absolute);
  await atomicWriteJson(repo, `${recoveryPath}/preview.json`, {
    workItemPath: snapshot.input.workItemPath, workItemId: snapshot.work.workItemId,
    revision: snapshot.work.revision, approvedAt: new Date().toISOString(),
    request: snapshot.input, affectedStages: snapshot.plan.affectedStages,
    files: entries.map(({ path, sha256, category }) => ({ path, sha256, category })),
  });
  return recoveryPath;
}

/** 按确认清单逐个移动。被占用或发生并发改动时，保留原文件并报告实际结果。 */
function moveResetFiles(repo, recoveryPath, snapshot, entries) {
  const removed = [];
  const skipped = [];
  if (!entries.length) return { removed, skipped };
  let current;
  try {
    const { input, work, plan } = snapshot;
    // 同一工作项锁不会阻止其他工作项新增引用，再扫描一次才实际移动。
    const { files } = collectResetFiles(repo, { ...input, work, nextWork: plan.nextWork, affectedStages: plan.affectedStages });
    current = new Map(files.map((file) => [file.path, file]));
  } catch {
    return { removed, skipped: entries.map(({ path }) => ({ path, reason: '提交后无法复核文件归属或引用，已保留。' })) };
  }
  for (const entry of entries) {
    const fresh = current.get(entry.path);
    if (fresh?.action !== 'delete' || fresh.sha256 !== entry.sha256 || fresh.category !== entry.category) {
      skipped.push({ path: entry.path, reason: fresh?.action === 'keep' ? fresh.reason : '文件或引用在重置后变化，已保留。' });
      continue;
    }
    try {
      const destination = repoPath(repo, `${recoveryPath}/files/${entry.path}`, '阶段重置恢复文件');
      mkdirSync(dirname(destination.absolute), { recursive: true });
      renameSync(checkedSource(repo, entry), destination.absolute);
      removed.push(entry.path);
    } catch (error) {
      skipped.push({ path: entry.path, reason: error.message });
    }
  }
  return { removed, skipped };
}

/** 只执行当前项目的有效预览。锁内重算整个方案，旧卡和重复确认都不能再清理。 */
export async function applyWorkshopReset(projectPath, token, signal) {
  const repo = realpathSync(projectPath);
  const initial = readResetPreview(repo, token);
  if (initial.mode === 'review') throw new WorkflowError('该预览只可用于重置指定审阅');
  if (initial.mode) throw new WorkflowError('该预览不能用于阶段重置');
  if (initial.result) return initial.result;
  return withWorkLock(repo, initial.input.workItemPath, async () => {
    signal?.throwIfAborted();
    const preview = readResetPreview(repo, token);
    if (preview.mode || preview.input.workItemPath !== initial.input.workItemPath || preview.hash !== initial.hash) {
      throw new WorkflowError('重置预览已变化，请重新预览');
    }
    if (preview.result) return preview.result;
    const snapshot = await readReset(repo, preview.input);
    if (snapshot.hash !== preview.hash) throw new WorkflowError('受影响范围或文件已变化，请重新预览');
    const entries = snapshot.files.filter(({ action }) => action === 'delete');
    try {
      for (const entry of entries) checkedSource(repo, entry);
    } catch {
      throw new WorkflowError('预览中的文件已变化，请重新预览');
    }
    const recoveryPath = await prepareRecovery(repo, token, snapshot, entries);
    signal?.throwIfAborted();
    await commitWorkshopReset(repo, preview.input.workItemPath, snapshot.plan);
    const moved = moveResetFiles(repo, recoveryPath, snapshot, entries);
    const warnings = [...snapshot.warnings, ...moved.skipped.map(({ path, reason }) => `${path}：${reason}`)];
    try {
      await resetHistory(repo, preview.input.workItemPath, { impactPlan: snapshot.impactPlan, stages: snapshot.plan.affectedStages, reason: preview.input.reason });
    } catch (error) {
      warnings.push('已回退阶段，历史状态登记失败：' + error.message);
    }
    if (recoveryPath) {
      try {
        await atomicWriteJson(repo, `${recoveryPath}/result.json`, moved);
      } catch {
        warnings.push('恢复回执写入失败，可按恢复目录中的预览清单核对实际备份文件。');
      }
    }
    // 重置到当前阶段时名称不会变化，回执使用已写入的工作项版本，便于区分两次独立操作。
    // 交接按已落盘的实际阶段登记，重置 V4 时工作项可能已经退到 V3。
    const { nextWork } = snapshot.plan;
    const result = { reset: true, impactPlan: snapshot.impactPlan, targetStage: preview.input.targetStage, revision: nextWork.revision,
      workItemPath: preview.input.workItemPath, reason: preview.input.reason, stageId: nextWork.stageId,
      ...(nextWork.visual?.stage || nextWork.moduleStage ? { visualStage: nextWork.visual?.stage ?? nextWork.moduleStage } : {}),
      ...(recoveryPath && { recoveryPath }), ...moved, warnings };
    try {
      await saveResetReceipt(token, preview, result);
    } catch {
      warnings.push('重置已完成，无法保存重复提交回执。');
    }
    return result;
  });
}
