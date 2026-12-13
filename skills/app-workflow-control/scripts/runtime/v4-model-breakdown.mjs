import { readdirSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { bindingFor, currentDecision, currentSlot, imageType, readReferenced, reviewStageRoot, slotKey } from './stage5-review-records.mjs';
import { getWorkSource } from './work-source.mjs';
import { frozenJson, modelBreakdownBasis } from './world3d-production-basis.mjs';

/** 只有当前版本的规格、清单及决定可以作为制作依据。 */
function matches(ref, expected) {
  return ref?.path === expected.path && ref.sha256 === expected.sha256;
}

/** 首项同时展示编号图和逐件说明，后续标签保留可与拆解对照的原始参考视图。 */
function validateParts(manifest, modelSpecRef) {
  const [overview, ...views] = manifest.items ?? [];
  if (manifest.mode !== 'all' || !overview?.image || !views.length || views.some((view) => !view.image || view.children)) {
    throw new WorkflowError('主体拆解须整卡审阅，首项展示拆解图，其后逐项展示原始参考视图');
  }
  if (!overview.artifacts?.some((ref) => matches(ref, modelSpecRef))) {
    throw new WorkflowError('主体拆解图须关联当前 V3 模型规格');
  }
  const parts = overview.children;
  if (!Array.isArray(parts) || !parts.length || parts.some((part) => !part.id || !part.title || !part.description?.trim())
    || new Set(parts.map(({ id }) => id)).size !== parts.length) {
    throw new WorkflowError('主体拆解图须列出部件，每件提供唯一编号、名称和制作说明');
  }
}

/** 复用阶段 5 的展示、回读和提交校验，避免用其他资产或其他路线的清单取得确认。 */
export function validateBreakdownCard(repo, work, manifest) {
  if (work.visual?.designRoute !== 'world-3d') throw new WorkflowError('主体拆解卡只适用于三维世界的 V4 新制模型');
  validateParts(manifest, modelBreakdownBasis(repo, work, manifest.reviewId));
}

/** 计划前允许已有同轮拆解卡及其历次退回记录，不能借此引入旧工程证据或别的工作项。 */
export function assertPlanningBreakdownFiles(repo, workItemPath, work) {
  const directory = `${reviewStageRoot(work, 'V4')}/stage5-card-reviews`;
  const entries = readdirSync(repoPath(repo, directory).absolute, { withFileTypes: true });
  const names = new Set(entries.map(({ name }) => name));
  /** 目录中存在不属于本轮的文件时，沿用规划入口的拒绝复用语义。 */
  const reject = () => new WorkflowError(`拒绝复用身份未确认的主体拆解审阅目录：${directory}`, 'ALREADY_EXISTS');
  if (!entries.length) throw reject();
  for (const entry of entries) {
    const match = /^([a-f0-9]{64})(-[0-9a-f-]{36})?\.json$/.exec(entry.name);
    if (!entry.isFile() || !match || !names.has(`${match[1]}.json`)) throw reject();
    const value = readJson(repo, `${directory}/${entry.name}`, '主体拆解审阅记录');
    if (value?.schemaVersion !== '1.0' || value.slotKey !== match[1]) throw reject();
    const identity = match[2] ? value : frozenJson(repo, work, value.manifestRef, '主体拆解清单');
    const binding = bindingFor(repo, workItemPath, work, value.manifestRef, identity);
    if (identity.workItemId !== work.workItemId || identity.stage !== 'V4' || identity.kind !== 'model-breakdown'
      || slotKey(binding) !== match[1]) throw reject();
    if (match[2]) {
      if (!['APPROVED', 'REJECTED'].includes(value.decision) || !/^codex-panel:[0-9a-f-]{36}$/.test(value.userMessageRef ?? '')) throw reject();
    } else {
      validateBreakdownCard(repo, work, identity);
      const slot = currentSlot(binding);
      if (!slot) throw reject();
      currentDecision(binding, slot);
    }
  }
}

/** V4 验收重新核对当前审阅槽，防止清单改版或重置后仍凭磁盘上的旧批准放行。 */
export function assertBreakdownApproval(repo, work, asset, modelSpecRef, evidenceRoot) {
  const { assetId, breakdownDecisionRef } = asset;
  const label = `${assetId} 主体拆解`;
  const record = frozenJson(repo, work, breakdownDecisionRef, label + '决定');
  const manifest = frozenJson(repo, work, record.manifestRef, label + '清单');
  if (manifest.schemaVersion !== '1.0' || manifest.stage !== 'V4' || manifest.kind !== 'model-breakdown'
    || manifest.workItemId !== work.workItemId || manifest.reviewId !== assetId || record.reviewId !== assetId) {
    throw new WorkflowError(label + '与当前工作项或资产不一致');
  }
  // 历史校验可能只持有工作项快照，沿用当时提交决定的真实工作项路径。
  const workItemPath = work.visual.stage === 'V4' ? getWorkSource(work) ?? record.workItemPath : record.workItemPath;
  const binding = bindingFor(repo, workItemPath, { ...work, evidenceRoot }, record.manifestRef, manifest);
  const slot = currentSlot(binding);
  if (!matches(slot?.decisionRef, breakdownDecisionRef) || currentDecision(binding, slot)?.decision !== 'APPROVED') {
    throw new WorkflowError(label + '尚未获得当前版本的用户确认');
  }
  validateParts(manifest, modelSpecRef);
  // 卡片决定冻结清单，原图、拆解图和单件附件的实际字节仍需逐个回读。
  for (const item of manifest.items) {
    imageType(readReferenced(repo, item.image, label + '视图', 15 * 1024 * 1024).bytes);
    for (const entry of [item, ...(item.children ?? [])]) {
      for (const ref of entry.artifacts ?? []) readReferenced(repo, ref, label + '附件');
    }
  }
}
