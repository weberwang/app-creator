import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { consumesReview, currentDecision, currentSlot, digest, readReferenced, registeredSlot,
  reviewSlotWrite, slotKey } from './stage5-review-records.mjs';
import { commitReviewWrites } from './workshop-review-transaction.mjs';

/** 清单之外的工程输入、生产范围和轮次都参与比较，不跨工作项换代沿用。 */
export function reviewInputHash(work) {
  return digest(JSON.stringify(work));
}

/** 集中交付、实体、控制器交稿、动画导出及验收均保留专属确认流程。 */
function eligible(record, work) {
  return record?.decision === 'APPROVED' && !record.grayboxMode && !record.deliverySubmissionId && !record.entityReview && !record.exportRef
    && (['V1', 'V2'].includes(record.stage) || (record.stage === '4' && record.kind !== 'foundation-review'))
    && !(record.kind === 'formal-design' && ['visual-target', 'content-design'].includes(record.reviewId))
    && record.kind !== 'frame-animation' && record.reviewInputHash === reviewInputHash(work);
}

/** 整卡正文允许人工改写后重新确认。候选选择的文案也是取舍依据，因此选择卡必须连同文案一致。 */
function parentBasis(manifest) {
  // 专项卡用图页标题生成 UI 候选，改名或改变说明后须重新核对下游合成稿。
  if (manifest.mode !== 'all' || ['global-art-boards', 'global-ui-standards', 'global-visual-baseline'].includes(manifest.kind)) return digest(JSON.stringify(manifest));
  const copy = structuredClone(manifest);
  delete copy.title;
  for (const item of copy.items) {
    for (const entry of [item, ...(item.children ?? [])]) {
      delete entry.title;
      delete entry.description;
    }
  }
  return digest(JSON.stringify(copy));
}

/** 只从本轮锁内核实过的活动决定建立索引。候选不持有令牌，也不作为活动槽的决定。 */
export function inheritanceSources(repo, items, selected) {
  const sources = new Map();
  if (selected.decision !== 'APPROVED' || !selected.manifestRef
    || (items.length === 1 && items[0].affected.length === 1)) return sources;
  for (const { work, next, affected, workItemPath } of items) {
    if (work !== next) continue;
    for (const row of affected) {
      if (!row.manifestRef || row.decision !== 'APPROVED' || row.frozenRows?.length || row.sourceChanged) continue;
      const record = JSON.parse(readReferenced(repo, row.decisionRef, '原审阅决定', 1024 * 1024).bytes);
      if (!eligible(record, work) || record.reviewId !== row.reviewId) continue;
      const manifest = JSON.parse(readReferenced(repo, row.manifestRef, '原审阅清单', 1024 * 1024).bytes);
      sources.set(row, { workItemPath, slotKey: row.id, generation: row.reviewVersion, manifestRef: row.manifestRef,
        decisionRef: row.decisionRef, basisHash: parentBasis(manifest),
        ...(row.decompositionDecisionRef && { decompositionDecisionRef: row.decompositionDecisionRef }) });
    }
  }
  if (!sources.has(selected)) sources.clear();
  return sources;
}

/** 必须能逐一还原全部失效上游。重复重置时，待审槽不能再产生候选。 */
export function planManifestInheritance(slot, manifest, sources, row, parents) {
  if (!parents.length || parents.some((parent) => !sources.has(parent))) return;
  const candidate = { ...sources.get(row), manifestHash: digest(JSON.stringify(manifest)),
    parents: parents.map((parent) => sources.get(parent)) };
  // 多工作项交叉引用可能超过审阅槽的读取上限，此时只保留原有的待审状态。
  if (Buffer.byteLength(JSON.stringify({ ...slot, inheritanceCandidate: candidate }, null, 2)) < 1024 * 1024) {
    slot.inheritanceCandidate = candidate;
  }
}

/** 从原决定文件复核工作项、批次、旧代次和人工消息。原清单允许在原路径更新上游引用。 */
function previousApproval({ binding, work, content }, source) {
  if (binding.workItemPath !== source.workItemPath || slotKey(binding) !== source.slotKey
    || binding.manifestRef.path !== source.manifestRef.path || content.entityData) return;
  const record = currentDecision({ ...binding, manifestRef: source.manifestRef,
    decompositionDecisionRef: source.decompositionDecisionRef }, source);
  if (eligible(record, work) && record.reviewId === binding.reviewId) return record;
}

/** 上游须已在同槽重新批准，且选项、附件和全部输入一致。多级联动只信任本次对应原票的继承。 */
function renewedParent(repo, source, api) {
  const state = api.load(repo, { workItemPath: source.workItemPath, manifestPath: source.manifestRef.path });
  const { binding, work, content } = state;
  const old = previousApproval(state, source);
  const slot = currentSlot(binding);
  const record = currentDecision(binding, slot);
  if (!old || !eligible(record, work) || record.reviewId !== old.reviewId || record.generation === old.generation
    || record.selectedId !== old.selectedId
    || !isDeepStrictEqual(record.choiceAnswers, old.choiceAnswers) || record.userText !== old.userText
    || consumesReview(content.manifest, slot.invalidInputs ?? [])) return;
  const inherited = isDeepStrictEqual(record.inheritedFrom, source.decisionRef) && record.userMessageRef === old.userMessageRef;
  if (!inherited) {
    if (!isDeepStrictEqual(record.decompositionDecisionRef, old.decompositionDecisionRef)) return;
    if (record.manifestRef.sha256 !== old.manifestRef.sha256 && parentBasis(content.manifest) !== source.basisHash) return;
  }
  api.ready(repo, work, content.manifest);
  return slot.decisionRef;
}

/** 仅允许替换明确的决定引用，不能把图件、源码或任意同名字段当成批准。 */
function decisionFields(manifest) {
  const refs = [manifest.sketchDecisionRef, manifest.artDecisionRef, manifest.uiStandardsDecisionRef, manifest.baselineDecisionRef];
  for (const item of manifest.items) {
    refs.push(...(item.artifacts ?? []));
    for (const child of item.children ?? []) refs.push(...(child.artifacts ?? []));
  }
  return refs.filter(Boolean);
}

/** 只还原已验签的决定路径与摘要。附件角色、顺序、文本、原图及其他字段一律保留比较。 */
function sameManifest(binding, candidate, replacements) {
  if (binding.manifestRef.sha256 === candidate.manifestRef.sha256) return true;
  const manifest = JSON.parse(readReferenced(binding.repo, binding.manifestRef, '联动审阅清单', 1024 * 1024).bytes);
  let changed = false;
  for (const ref of decisionFields(manifest)) {
    const pair = replacements.get(ref?.path);
    if (!pair || pair.current.sha256 !== ref.sha256) continue;
    Object.assign(ref, pair.previous);
    changed = true;
  }
  return changed && digest(JSON.stringify(manifest)) === candidate.manifestHash;
}

/** 只有仍是原件的下游清单才能自动接续。已人工换稿或存在未核实的引用时不写入。 */
function renewInputs(binding, prior, replacements) {
  const { path, sha256 } = binding.manifestRef;
  if (!isDeepStrictEqual(binding.manifestRef, prior.manifestRef)) return;
  const manifest = JSON.parse(readReferenced(binding.repo, binding.manifestRef, '待接续的审阅清单', 1024 * 1024).bytes);
  if (digest(JSON.stringify(manifest)) !== prior.inheritanceCandidate.manifestHash) return;
  const byPath = new Map([...replacements.values()].map(pair => [pair.previous.path, pair]));
  let changed = false;
  for (const ref of decisionFields(manifest)) {
    const pair = byPath.get(ref.path);
    if (!pair || ref.sha256 !== pair.previous.sha256) continue;
    Object.assign(ref, pair.current);
    changed = true;
  }
  if (!changed || consumesReview(manifest, prior.invalidInputs)) return;
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  if (bytes.length <= 1024 * 1024) return { path, expectedSha256: sha256, bytes };
}

/** 所有前置都有效时才可沿用；读不到原证据时保留正常送审流程。 */
function verifiedApproval(state, prior, api) {
  const { binding, content } = state;
  const candidate = prior.inheritanceCandidate;
  if (!Array.isArray(candidate?.parents) || !candidate.parents.length || prior.resetStage !== binding.stage || prior.decisionRef
    || prior.reviewKind !== binding.kind || prior.reviewId !== binding.reviewId || prior.reviewStage !== binding.stage
    || !isDeepStrictEqual(prior.manifestRef, candidate.manifestRef) || prior.displayedImageHash !== binding.displayedImageHash) return;
  const old = previousApproval(state, candidate);
  if (!old) return;
  const replacements = new Map();
  for (const parent of candidate.parents) {
    const current = renewedParent(binding.repo, parent, api);
    if (!current) return;
    replacements.set(current.path, { current, previous: parent.decisionRef });
  }
  // 布局的拆解决定存储在槽上，不在清单中。仅允许同一拆解重新确认后的新引用。
  const decomposition = binding.decompositionDecisionRef;
  const pair = replacements.get(decomposition?.path);
  if (!isDeepStrictEqual(decomposition, old.decompositionDecisionRef)
    && (!pair || !isDeepStrictEqual(pair.current, decomposition) || !isDeepStrictEqual(pair.previous, old.decompositionDecisionRef))) return;
  if (consumesReview(content.manifest, prior.invalidInputs ?? [])) {
    const update = renewInputs(binding, prior, replacements);
    if (update) return { old, update };
    return;
  }
  if (sameManifest(binding, candidate, replacements)) return { old };
}

/** 只在普通送审的工作项锁内换代。写入后重验外部文件和跨工作项决定，变化时整批回滚。 */
export async function inheritManifest(state, api, signal) {
  const { binding, content } = state;
  const prior = registeredSlot(binding);
  if (!prior?.inheritanceCandidate) return;
  let verified;
  try { verified = verifiedApproval(state, prior, api); }
  catch (error) {
    if (error instanceof WorkflowError) return;
    throw error;
  }
  if (!verified) return;
  signal?.throwIfAborted();
  const { old, update } = verified;
  // 清单、决定和活动槽同批提交，跨工作项的前置决定在提交后再次验签。
  const manifestRef = update ? { path: update.path, sha256: digest(update.bytes) } : binding.manifestRef;
  const write = reviewSlotWrite({ ...binding, manifestRef }, content);
  const slot = write.value;
  const record = { ...old, generation: slot.generation, manifestRef,
    inheritedFrom: prior.inheritanceCandidate.decisionRef, decompositionDecisionRef: binding.decompositionDecisionRef };
  const path = `${binding.evidenceRoot}/stage5-card-reviews/${slot.slotKey}-${randomUUID()}.json`;
  slot.decisionRef = { path, sha256: digest(JSON.stringify(record, null, 2) + '\n') };
  const writes = [{ path, value: record }, write];
  if (update) writes.unshift(update);
  return commitReviewWrites(binding.repo, [{ writes }], () => {
    signal?.throwIfAborted();
    const next = api.load(binding.repo, { workItemPath: binding.workItemPath, manifestPath: binding.manifestRef.path });
    api.ready(binding.repo, next.work, next.content.manifest);
    if (currentDecision(next.binding, currentSlot(next.binding))?.generation !== slot.generation
      || consumesReview(next.content.manifest, prior.invalidInputs ?? []) || !verifiedApproval(next, prior, api)) throw new WorkflowError('联动审阅依据已变化，请重新送审');
    return { slot, inheritedVersion: old.generation, renewed: update && next };
  });
}
