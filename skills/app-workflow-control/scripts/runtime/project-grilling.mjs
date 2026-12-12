import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { VERSION } from './constants.mjs';
import { repoPath, requireFile, WorkflowError } from './io.mjs';

/** 游戏与应用共用立项走查，初次批准、后续答复和实际记录须分别可核对。 */
export function assertProjectGrilling(repo, work, { grillingRef, grillingAfterUserMessageRef, approval }) {
  const confirmed = approval?.userMessageRef;
  if (!confirmed || grillingAfterUserMessageRef !== confirmed || !grillingRef?.path
    || !/^[a-f0-9]{64}$/.test(grillingRef.sha256 ?? '')) {
    throw new WorkflowError('阶段 1 必须在人工确认后完成一次 Grilling，并保存真实答复');
  }
  const path = requireFile(repo, grillingRef.path, '阶段 1 Grilling');
  // 工作项已有走查时，不能另交一份关闭记录绕过仍未解决的问题。
  if (work.grillingRef?.path && (repoPath(repo, work.grillingRef.path).relative !== path
    || (work.grillingRef.sha256 && work.grillingRef.sha256 !== grillingRef.sha256))) {
    throw new WorkflowError('阶段 1 Grilling 与工作项登记的走查不一致');
  }
  const bytes = readFileSync(repoPath(repo, path).absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== grillingRef.sha256) {
    throw new WorkflowError('阶段 1 Grilling 内容为空或与已记录 SHA-256 不符');
  }
  let record;
  try { record = JSON.parse(bytes.toString('utf8')); }
  catch { throw new WorkflowError('阶段 1 Grilling 不是有效 JSON'); }
  if (record?.schemaVersion !== VERSION || record.workItemId !== work.workItemId || record.status !== 'CLOSED'
    || !record.userMessageRef?.trim?.() || record.userMessageRef === confirmed
    || !Array.isArray(record.decisions) || !record.decisions.length
    || record.decisions.some((item) => !item?.question?.trim?.() || !item.answer?.trim?.()
      || !item.userMessageRef?.trim?.() || item.userMessageRef === confirmed)) {
    throw new WorkflowError('阶段 1 必须在人工确认后完成一次 Grilling，并保存真实答复');
  }
}
