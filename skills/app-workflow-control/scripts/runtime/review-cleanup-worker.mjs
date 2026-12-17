import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parentPort, workerData } from 'node:worker_threads';
import { VERSION } from './constants.mjs';
import { readJson, repoPath } from './io.mjs';
import { pruneSupersededReviews, reviewRoots } from './project-review-cleanup.mjs';
import { isProjectDecision } from './project-review-schema.mjs';
import { readReviewSlot } from './project-review-storage.mjs';
import { reviewStageRoot, slotKey } from './stage5-review-records.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';

/** 后台任务可能晚于重置、返工或再提交。重读活动槽和证据目录，旧决定文件仍存在并不代表仍生效。 */
function active(job, work) {
  const { repo, workItemId, currentRef, location, stage, family, objectId } = job;
  if (work.workItemId !== workItemId) return false;
  if (family === 'project' ? job.previousRoot !== work.returnRecord?.evidenceRoot
    : !isDeepStrictEqual(job.roots, reviewRoots(work))) return false;
  const root = family === 'project' ? (stage === 4 && work.foundationStyleReviewRoot) || work.evidenceRoot
    : reviewStageRoot(work, stage);
  if (posix.dirname(posix.dirname(currentRef.path)) !== repoPath(repo, root).relative) return false;
  if (family === 'sketch' && work.visual?.objectId !== objectId) return false;
  const ref = family === 'sketch' ? work.visual.displayPlanReviewRef : readReviewSlot(repo, location)?.decisionRef;
  return ref?.path === currentRef.path && ref.sha256 === currentRef.sha256;
}

/** 项目章节点、交付批次和草图对象分别限定候选范围，不能跨阶段或工作项清理。 */
function scope(job) {
  const { repo, family, currentRef, workItemId, workItemPath, stage, kind, projectId, stack, reviewId, objectId } = job;
  const directory = posix.dirname(currentRef.path);
  const directoryPaths = [];
  if (family === 'project') {
    directoryPaths.push(directory);
    const previous = job.previousRoot;
    if (typeof previous === 'string' && previous !== posix.dirname(directory)) {
      directoryPaths.push(repoPath(repo, previous).relative + '/' + posix.basename(directory));
    }
  } else {
    const name = family === 'sketch' ? 'v2-sketch-review' : 'stage5-card-reviews';
    for (const root of job.roots) directoryPaths.push(root + '/' + name);
  }

  /** 用服务端已签发的身份比对原记录。阶段 5 的槽键包含当时的证据根，须逐个目录重算。 */
  function matchRecord(record, path) {
    if (record?.schemaVersion !== VERSION || record.workItemId !== workItemId || record.stage !== stage
      || !isReviewDecisionIdentity(record)) return false;
    if (family === 'project') {
      return record.kind === kind && record.projectId === projectId && record.stack === stack && isProjectDecision(record);
    }
    if (!['APPROVED', 'REJECTED'].includes(record.decision)) return false;
    if (family === 'sketch') return record.objectId === objectId && record.purpose === 'display-plan';
    const evidenceRoot = posix.dirname(posix.dirname(path));
    const key = slotKey({ workItemPath, workItemId, evidenceRoot, stage, kind, reviewId });
    return record.kind === kind && record.reviewId === reviewId && record.slotKey === key
      && posix.basename(path).startsWith(key + '-');
  }

  return { directoryPaths, matchRecord,
    ...(family !== 'project' && { candidateName: /^[a-f0-9]{64}-[0-9a-f-]{36}\.json$/ }) };
}

/** 只处理主线程提交成功后传入的内部任务，工作项变化或无法核实时保留原件。 */
async function cleanup(job) {
  const { repo, workItemPath, currentRef } = job;
  if (!['project', 'delivery', 'sketch'].includes(job.family)) return { status: 'skipped' };
  // 从提交快照枚举候选，避免在 Windows 上打开正被前台原子替换的工作项或活动槽。
  return pruneSupersededReviews({ repo, workItemPath, currentRef, location: job.location, ...scope(job),
    isCurrent: () => active(job, readJson(repo, workItemPath)) });
}

// 直接导入脚本时不启动清理，也不将包含项目路径的异常或决定内容发回宿主。
if (parentPort) {
  try { parentPort.postMessage(await cleanup(workerData)); }
  catch { parentPort.postMessage({ status: 'skipped' }); }
}
