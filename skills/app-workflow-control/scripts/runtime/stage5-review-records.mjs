import { planFacts } from './production-integrity.mjs';
import { isTargetReview, targetDecisionScope } from './target-review.mjs';
import { isDeepStrictEqual } from 'node:util';
import { moduleReviewChoices } from './project-review-choices.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { recordKey } from './reference-keys.mjs';

import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { moduleChangeKey } from './module-change-history.mjs';

/** 每次列举审阅单独创建，列表返回后即释放；提交和重置不使用列表的核验结果。 */
export function createReviewReader() {
  const cache = { files: new Map(), bytes: 0 };
  return (repo, ref, label, limit) => readReferenced(repo, ref, label, limit, cache);
}

/** 普通附件只检查当前路径和文件状态。仅在确实需要展示或解析时才读取正文。 */
export function readReferenced(repo, ref, label, limit, cache) {
  if (!ref || typeof ref.path !== 'string' || Array.isArray(ref)) throw new WorkflowError(label + '缺少路径');
  const path = repoPath(repo, ref.path, label);
  const stat = lstatSync(path.absolute, { throwIfNoEntry: false, bigint: Boolean(cache) });
  if (!stat?.isFile()) throw new WorkflowError(label + '不存在或不是普通文件');
  if (!stat.size || (limit && stat.size > limit)) throw new WorkflowError(label + '为空或超出允许大小');
  if (!limit) return { path: path.relative };
  const prior = cache?.files.get(path.absolute);
  // 缓存只在同一次列表查询内使用，不将文件状态写入审阅记录。
  if (prior && prior.stat.dev === stat.dev && prior.stat.ino === stat.ino && prior.stat.size === stat.size
    && prior.stat.mtimeNs === stat.mtimeNs && prior.stat.ctimeNs === stat.ctimeNs) return { path: path.relative, bytes: prior.bytes };
  const bytes = readFileSync(path.absolute);
  if (!bytes.length || bytes.length > limit) throw new WorkflowError(label + '为空或超出允许大小');
  if (cache && cache.files.size < 1024 && cache.bytes + bytes.length <= 16 * 1024 * 1024) {
    cache.files.set(path.absolute, { stat, bytes });
    cache.bytes += bytes.length;
  }
  return { path: path.relative, bytes };
}


/** 列表只解析一次登记槽和清单，按清单身份绑定后再用 currentDecision 核实决定。 */
export function readReviewSlotFiles(repo, path) {
  const file = repoPath(repo, path, '审阅槽').absolute;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new WorkflowError('审阅槽无效');
  const slot = JSON.parse(readFileSync(file, 'utf8'));
  if (slot.schemaVersion !== '1.0' || typeof slot.generation !== 'string' || !/^[0-9a-f-]{36}$/.test(slot.generation)) {
    throw new WorkflowError('审阅登记代次无效');
  }
  const source = readReferenced(repo, slot.manifestRef, '审阅清单', 1024 * 1024);
  if (source.path !== slot.manifestRef.path) throw new WorkflowError('审阅清单路径无效');
  return { slot, manifest: JSON.parse(source.bytes) };
}

/** 只接受可由宿主直接显示的真实位图格式。 */
export function imageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  // 动画素材的审阅可播放 GIF，同时在清单中关联正式图集和时序报告。
  if (bytes.length >= 14 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'image/gif';
  throw new WorkflowError('审阅图片必须是 PNG、JPEG、WebP 或 GIF');
}

/** 当前审阅栏位只由工作项、证据轮次、类别和用户指定的审阅标识决定。 */
export function slotKey(binding) {
  return recordKey(binding.stage, binding.kind, binding.reviewId);
}

/** 在当前工作项证据目录定位内部审阅记录，避免用户选择记录路径。 */
export function slotPath(binding) {
  return `${binding.evidenceRoot}/stage5-card-reviews/${slotKey(binding)}.json`;
}

/** 执行证据随阶段轮换，保留的审阅仍使用签发决定时的目录和槽身份。 */
export function reviewStageRoot(work, stage) {
  return work.reviewStageRoots?.[stage] ?? work.evidenceRoot;
}

/** 仅用于停止首次送审前的提示。待审、退回和已确认都表示交过稿，不能据此判断用户批准。 */
export function hasModulePlanReview(repo, workItemPath, work) {
  if (work.modulePlanDecisionRef) return true;
  const root = reviewStageRoot(work, 'V1');
  if (!repo || !workItemPath || !root) return false;
  const evidenceRoot = repoPath(repo, root, 'V1 审阅证据目录').relative;
  const directory = repoPath(repo, evidenceRoot + '/stage5-card-reviews', 'V1 审阅目录');
  if (!existsSync(directory.absolute)) return false;
  for (const name of readdirSync(directory.absolute)) {
    // 只查当前工作项的正式方案槽。内容范围、实体卡及带随机后缀的历史决定均不算送审。
    if (!/^(?!.*-[a-f0-9-]{36}\.json$)[A-Za-z0-9_-]+\.json$/.test(name)) continue;
    const slot = readJson(repo, directory.relative + '/' + name, 'V1 审阅槽');
    if (slot?.reviewStage !== 'V1' || slot.reviewKind !== 'module-plan') continue;
    const key = slotKey({ workItemPath, workItemId: work.workItemId, evidenceRoot,
      stage: 'V1', kind: 'module-plan', reviewId: slot.reviewId });
    if (slot.slotKey === key && name === key + '.json') return true;
  }
  return false;
}

/** 显式引用按路径和登记路径或消息身份匹配，不能只凭两份清单使用相同素材推断依赖。 */
export function consumesReview(value, refs) {
  if (!refs.length) return false;
  if (typeof value === 'string') return refs.some((ref) => value === ref.userMessageRef || value === ref.path);
  if (!value || typeof value !== 'object') return false;
  if (value.path && refs.some(ref => ref.path === value.path)) return true;
  return Object.values(value).some((item) => consumesReview(item, refs));
}

/** 清单同时含有两种可展示的图时，决定还须绑定实际展示版本，避免把旧图的确认套到新图。 */
export function displayedImagePath(manifest) {
  if (manifest.kind === 'decomposition') return manifest.v3?.revisionImage?.path;
  if (manifest.kind === 'asset-review' && manifest.items?.some((item) => item.imagePreview !== undefined)) {
    return JSON.stringify(manifest.items.map(item => [item.id, item.image?.path]));
  }
}

/** 重置只撤销决定，保留展示的原件、试玩范围与收尾选择，避免复用不同授权。 */
export function previewFields({ questions, obligations, previewSources, displayedImagePath, closeVersion, grayboxMode }) {
  return { ...(questions && { questions }), ...(obligations && { obligations }), ...(previewSources && { previewSources }), ...(displayedImagePath && { displayedImagePath }),
    ...(closeVersion && { closeVersion }), ...(grayboxMode && { grayboxMode }) };
}


/** 同一审阅重新送稿时保留重审标记，防止旧输入仅换清单版本就能再次放行。 */
export function renewedReviewFields(binding, { manifest, previewSources }) {
  const path = slotPath(binding);
  const fields = previewFields({ previewSources, displayedImagePath: binding.displayedImagePath });
  if (!existsSync(repoPath(binding.repo, path).absolute)) return fields;
  const prior = readJson(binding.repo, path, '原审阅槽');
  if (prior.slotKey !== slotKey(binding)) throw new WorkflowError('原审阅槽与当前批次不匹配');
  // 已经切换过底图的拆解不能因漏填字段静默回退。确实还原时，由本轮拆解数据明确指定原图。
  if (binding.kind === 'decomposition' && prior.displayedImagePath && !binding.displayedImagePath &&
    !manifest.items.some((item) => item.id === 'approved-v2-source' && item.artifacts?.some((ref) => ref.role === 'decomposition'))) {
    throw new WorkflowError('上一轮使用了修订图，请明确指定本轮拆解底图，避免误用 V2 原图');
  }
  if (prior.resetStage !== binding.stage) return fields;
  return { ...fields, resetStage: binding.stage, reviewKind: binding.kind, reviewId: binding.reviewId,
    ...(prior.invalidInputs?.length && { invalidInputs: prior.invalidInputs }) };
}

/** 从清单和工作项创建用于登记或校验的固定身份。 */
export function bindingFor(repo, workItemPath, work, ref, manifest) {
  const changeKey = moduleChangeKey(work, manifest.kind);
  const obligations = manifest.kind === 'module-plan' ? planFacts(repo, work)
    : isTargetReview(manifest) ? targetDecisionScope(manifest) : undefined;
  // 位置编号相同也可能已更换选项，避免把用户的原选择套在另一种含义上。
  const questions = manifest.stage === 'V1' && Array.isArray(manifest.items)
    ? moduleReviewChoices(manifest, structuredClone(manifest.items))?.groups : undefined;
  return { schemaVersion: '1.0', repo, workItemPath, workItemId: work.workItemId,
    ...(changeKey && { moduleChangeKey: changeKey }),
    ...(questions && { questions }),
    ...(obligations && { obligations: JSON.parse(JSON.stringify(obligations)) }),
    ...(manifest.closeVersion === true && { closeVersion: true }),
    // 局部试玩只授权该段验证，改为完整试玩时不能复用局部授权。
    ...(manifest.graybox?.mode && { grayboxMode: manifest.graybox.mode }),
    displayedImagePath: displayedImagePath(manifest),
    ...(manifest.stage === 'V4' && { moduleRunRef: work.moduleRunRef }),
    // 归档后另行收尾的批准只适用于本次实际验收，不能跟随返工后的新决定自动生效。
    ...(manifest.kind === 'version-scope' && { versionAcceptanceRef: work.moduleAcceptanceRef }),
    evidenceRoot: repoPath(repo, reviewStageRoot(work, manifest.stage), '审阅证据目录').relative,
    stage: manifest.stage, kind: manifest.kind, reviewId: manifest.reviewId, manifestRef: ref };
}

/** 交稿与开卡共用登记逻辑，只有用户提交卡片才能生成决定。 */
export function reviewSlotWrite(binding, content) {
  const slot = { schemaVersion: '1.0', slotKey: slotKey(binding), generation: randomUUID(), manifestRef: binding.manifestRef,
    ...(binding.closeVersion && { closeVersion: true }),
    ...(binding.grayboxMode && { grayboxMode: binding.grayboxMode }),
    ...(binding.questions && { questions: binding.questions }),
    ...(binding.obligations && { obligations: binding.obligations }),
    ...renewedReviewFields(binding, content),
    ...(binding.moduleChangeKey && { moduleChangeKey: binding.moduleChangeKey }),
    ...(binding.moduleRunRef && { moduleRunRef: binding.moduleRunRef }),
    ...(binding.versionAcceptanceRef && { versionAcceptanceRef: binding.versionAcceptanceRef }),
    reviewStage: binding.stage, reviewKind: binding.kind, reviewId: binding.reviewId,
    ...(binding.decompositionDecisionRef && { decompositionDecisionRef: binding.decompositionDecisionRef }) };
  return { path: slotPath(binding), value: slot };
}

/** 调用方持有工作项锁时，单独登记按需打开的卡片。 */
export async function registerReviewSlot(binding, content) {
  const { path, value } = reviewSlotWrite(binding, content);
  await atomicWriteJson(binding.repo, path, value);
  return value;
}

/** 只在当前工作项的同轮、同类、同批次槽内查找，不扫描历史决定。 */
export function registeredSlot(binding) {
  const target = repoPath(binding.repo, slotPath(binding), '审阅状态');
  if (!existsSync(target.absolute)) return null;
  const slot = readJson(binding.repo, target.relative, '审阅状态');
  if (slot?.schemaVersion !== '1.0' || slot.slotKey !== slotKey(binding)
    || typeof slot.generation !== 'string' || !/^[0-9a-f-]{36}$/.test(slot.generation)) {
    throw new WorkflowError('阶段 5 审阅状态格式或身份无效');
  }
  return slot;
}

/** 只提供待复核的原清单位置，副本不能直接用作决定、令牌或放行依据。 */
export function originalManifestRef(binding) {
  const slot = registeredSlot(binding);
  if (!slot?.decisionRef || slot.moduleChangeKey !== binding.moduleChangeKey || slot.resetStage || slot.invalidInputs?.length
    || slot.reviewStage !== binding.stage || slot.reviewKind !== binding.kind || slot.reviewId !== binding.reviewId
    || slot.manifestRef?.path === binding.manifestRef.path) return;
  return slot.manifestRef;
}

/** 仅当记录绑定当前工作项和清单时才显示已有决定。 */
export function currentSlot(binding) {
  const slot = registeredSlot(binding);
  if (!slot || slot.moduleChangeKey !== binding.moduleChangeKey || !isDeepStrictEqual(slot.questions, binding.questions)) return null;
  // 同一审阅号再次验收时，旧运行冻结记录即使使用了相同附件也不能复用。
  if (!isDeepStrictEqual(slot.obligations, binding.obligations)) return null;
  if (slot.closeVersion !== binding.closeVersion || slot.grayboxMode !== binding.grayboxMode || slot.moduleRunRef?.path !== binding.moduleRunRef?.path) return null;
  if (slot.versionAcceptanceRef?.path !== binding.versionAcceptanceRef?.path) return null;
  if (slot.displayedImagePath !== binding.displayedImagePath) return null;
  return slot.manifestRef?.path === binding.manifestRef.path
    && slot.decompositionDecisionRef?.path === binding.decompositionDecisionRef?.path ? slot : null;
}

/** 决定和活动槽分别保留由宿主签发的来源、时间和选项，改写一份决定不能变更已提交的意见。 */
export function recordSubmission(slot, path, record) {
  slot.decisionRef = { path };
  const { userMessageRef, decision, submittedAt, decisionSource } = record;
  slot.submission = { userMessageRef, decision, submittedAt, decisionSource };
  return slot;
}

/** 当决定文件和登记项都存在时复核其路径与所有关联身份。 */
export function currentDecision(binding, slot) {
  if (!slot?.decisionRef) return null;
  const file = readReferenced(binding.repo, slot.decisionRef, '阶段 5 用户决定', 1024 * 1024);
  let record;
  try { record = JSON.parse(file.bytes); } catch { throw new WorkflowError('阶段 5 用户决定格式无效'); }
  const { userMessageRef, decision, submittedAt, decisionSource } = record;
  if ((slot.submission || isTargetReview(binding)) &&
    !isDeepStrictEqual(slot.submission, { userMessageRef, decision, submittedAt, decisionSource })) {
    throw new WorkflowError('阶段 5 用户决定与工坊实际提交记录不一致');
  }
  if (record.schemaVersion !== '1.0' || record.slotKey !== slot.slotKey || record.generation !== slot.generation
    || !isDeepStrictEqual(record.obligations, slot.obligations)
    || record.closeVersion !== slot.closeVersion || record.grayboxMode !== slot.grayboxMode
    || record.moduleChangeKey !== binding.moduleChangeKey
    || record.workItemId !== binding.workItemId || record.stage !== binding.stage || record.kind !== binding.kind
    || record.manifestRef?.path !== binding.manifestRef.path
    || record.moduleRunRef?.path !== slot.moduleRunRef?.path
    || record.decompositionDecisionRef?.path !== slot.decompositionDecisionRef?.path
    || record.versionAcceptanceRef?.path !== slot.versionAcceptanceRef?.path
    || !['APPROVED', 'REJECTED'].includes(record.decision) || !isReviewDecisionIdentity(record)) {
    throw new WorkflowError('阶段 5 用户决定与当前审阅不匹配');
  }
  return record;
}
