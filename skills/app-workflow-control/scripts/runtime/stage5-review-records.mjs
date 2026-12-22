import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { drawioContentHash, drawioSources } from './drawio-preview.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { moduleChangeHash } from './module-change-history.mjs';

// 卡片展示和正式验收共用同一摘要格式。
export const HASH = /^[a-f0-9]{64}$/;

/** 以文件内容计算引用身份，避免将路径存在视为文件未变化。 */
export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 每次列举审阅单独创建，列表返回后即释放；提交和重置不使用列表的核验结果。 */
export function createReviewReader() {
  const cache = { files: new Map(), bytes: 0 };
  return (repo, ref, label, limit) => readReferenced(repo, ref, label, limit, cache);
}

/** 检查一次读取的实际字节和引用摘要，并限制图片大小。 */
export function readReferenced(repo, ref, label, limit, cache) {
  return readArtifact(repo, ref, label, { limit, cache });
}

/** 换版登记时可在同一次流式读取中计算图源指纹，仍须先通过完整 SHA-256 校验。 */
function readArtifact(repo, ref, label, { limit, cache, drawio }) {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref) || !HASH.test(ref.sha256 ?? '')) {
    throw new WorkflowError(`${label}必须包含路径和 SHA-256`);
  }
  const path = repoPath(repo, ref.path, label);
  const stat = lstatSync(path.absolute, { throwIfNoEntry: false, bigint: Boolean(cache) });
  if (!stat?.isFile()) throw new WorkflowError(`${label}不存在或不是普通文件`);
  const { size } = stat;
  if (!size || (limit && size > limit)) throw new WorkflowError(`${label}为空或超出允许大小`);
  // 命中前仍检查路径边界、文件身份、纳秒时间和本次大小上限，不能按摘要跨路径复用。
  const prior = cache?.files.get(path.absolute);
  if (prior && prior.sha256 === ref.sha256 && prior.stat.dev === stat.dev && prior.stat.ino === stat.ino
    && prior.stat.size === size && prior.stat.mtimeNs === stat.mtimeNs && prior.stat.ctimeNs === stat.ctimeNs
    && (!limit || prior.bytes)) {
    return { path: path.relative, sha256: ref.sha256, ...(limit && { bytes: prior.bytes }) };
  }
  let bytes, drawioHash;
  if (!limit) {
    // 录屏或模型可能比卡片图片大，只流式核验其摘要，无需把整个工件装入内存。
    const fd = openSync(path.absolute, 'r');
    try {
      const hash = createHash('sha256');
      const buffer = Buffer.alloc(256 * 1024);
      let count;
      while ((count = readSync(fd, buffer, 0, buffer.length, null))) {
        const chunk = buffer.subarray(0, count);
        if (drawio) drawioHash = drawioContentHash(chunk, hash) ?? drawioHash;
        hash.update(chunk);
      }
      if (hash.digest('hex') !== ref.sha256) throw new WorkflowError(`${label}内容已变化`);
    } finally {
      closeSync(fd);
    }
  } else {
    bytes = readFileSync(path.absolute);
    if (!bytes.length || bytes.length > limit || digest(bytes) !== ref.sha256) throw new WorkflowError(`${label}内容已变化或超出允许大小`);
  }
  // 录屏等大文件只留核验信息，限制共享图片和正文的总驻留量。
  if (cache && cache.files.size < 1024) {
    const entry = { stat, sha256: ref.sha256 };
    if (bytes && cache.bytes + bytes.length <= 16 * 1024 * 1024) {
      entry.bytes = bytes;
      cache.bytes += bytes.length;
    }
    cache.files.set(path.absolute, entry);
  }
  return { path: path.relative, sha256: ref.sha256, ...(bytes && { bytes }), ...(drawioHash && { drawioHash }) };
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
  return digest(Buffer.from(JSON.stringify({ workItemPath: binding.workItemPath, workItemId: binding.workItemId,
    evidenceRoot: binding.evidenceRoot, stage: binding.stage, kind: binding.kind, reviewId: binding.reviewId })));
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
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const slot = readJson(repo, directory.relative + '/' + name, 'V1 审阅槽');
    if (slot?.reviewStage !== 'V1' || slot.reviewKind !== 'module-plan') continue;
    const key = slotKey({ workItemPath, workItemId: work.workItemId, evidenceRoot,
      stage: 'V1', kind: 'module-plan', reviewId: slot.reviewId });
    if (slot.slotKey === key && name === key + '.json') return true;
  }
  return false;
}

/** 显式引用按路径和冻结摘要或消息身份匹配，不能只凭两份清单使用相同素材推断依赖。 */
export function consumesReview(value, refs) {
  if (!refs.length) return false;
  if (typeof value === 'string') return refs.some((ref) => value === ref.userMessageRef || value === ref.path);
  if (!value || typeof value !== 'object') return false;
  if (value.path && value.sha256) return refs.some((ref) => ref.path === value.path && (!ref.sha256 || value.sha256 === ref.sha256));
  return Object.values(value).some((item) => consumesReview(item, refs));
}

/** 清单同时含有两种可展示的图时，决定还须绑定实际展示版本，避免把旧图的确认套到新图。 */
export function displayedImageHash(manifest) {
  if (manifest.kind === 'decomposition') return manifest.v3?.revisionImage?.sha256;
  if (manifest.kind === 'asset-review' && manifest.items?.some((item) => item.imagePreview !== undefined)) {
    return digest(Buffer.from(JSON.stringify(manifest.items.map((item) => [item.id, item.image?.sha256]))));
  }
}

/** 重置只撤销决定，不能丢失返修时需要比较的上轮图源。 */
export function previewFields({ previewSources, displayedImageHash, drawioHash }) {
  return { ...(previewSources && { previewSources }), ...(displayedImageHash && { displayedImageHash }), ...(drawioHash && { drawioHash }) };
}

/** V1 只有首项总图绑定预览，所有图源均须证明内容一致，空白文件不能作为证明。 */
function moduleDiagramHash(repo, manifest) {
  if (manifest.kind !== 'module-plan') return;
  const sources = drawioSources(manifest.items[0]);
  const hashes = sources.map((ref) => readArtifact(repo, ref, '预览源文件', { drawio: true }).drawioHash);
  if (hashes.length && hashes.every(Boolean)) return digest(JSON.stringify(hashes.sort()));
}

/** 同一审阅重新送稿时保留重审标记，防止旧输入仅换清单版本就能再次放行。 */
export function renewedReviewFields(binding, { manifest, previewSources }) {
  const path = slotPath(binding);
  const drawioHash = moduleDiagramHash(binding.repo, manifest);
  const fields = previewFields({ previewSources, displayedImageHash: binding.displayedImageHash, drawioHash });
  if (!existsSync(repoPath(binding.repo, path).absolute)) return fields;
  const prior = readJson(binding.repo, path, '原审阅槽');
  if (prior.slotKey !== slotKey(binding)) throw new WorkflowError('原审阅槽与当前批次不匹配');
  // 已经切换过底图的拆解不能因漏填字段静默回退。确实还原时，由本轮拆解数据明确指定原图。
  if (binding.kind === 'decomposition' && prior.displayedImageHash && !binding.displayedImageHash &&
    !manifest.items.some((item) => item.id === 'approved-v2-source' && item.artifacts?.some((ref) => ref.role === 'decomposition'))) {
    throw new WorkflowError('上一轮使用了修订图，请明确指定本轮拆解底图，避免误用 V2 原图');
  }
  // 清单可以原地更新。独立保留上轮预览和来源的摘要，防止只改声明或重命名就沿用旧图。
  for (const [hash, source] of Object.entries(previewSources ?? {})) {
    if (prior.previewSources?.[hash] && prior.previewSources[hash] !== source && !(drawioHash && drawioHash === prior.drawioHash)) {
      throw new WorkflowError('源文件已换版，但仍在使用上一版预览，请从当前源文件重新导出');
    }
  }
  if (prior.resetStage !== binding.stage) return fields;
  return { ...fields, resetStage: binding.stage, reviewKind: binding.kind, reviewId: binding.reviewId,
    ...(prior.invalidInputs?.length && { invalidInputs: prior.invalidInputs }) };
}

/** 从清单和工作项创建用于登记或校验的固定身份。 */
export function bindingFor(repo, workItemPath, work, ref, manifest) {
  const changeHash = moduleChangeHash(work, manifest.kind);
  return { schemaVersion: '1.0', repo, workItemPath, workItemId: work.workItemId,
    ...(changeHash && { moduleChangeHash: changeHash }),
    displayedImageHash: displayedImageHash(manifest),
    ...(manifest.stage === 'V4' && { moduleRunRef: work.moduleRunRef }),
    // 归档后另行收尾的批准只适用于本次实际验收，不能跟随返工后的新决定自动生效。
    ...(manifest.kind === 'version-scope' && { versionAcceptanceRef: work.moduleAcceptanceRef }),
    evidenceRoot: repoPath(repo, reviewStageRoot(work, manifest.stage), '审阅证据目录').relative,
    stage: manifest.stage, kind: manifest.kind, reviewId: manifest.reviewId, manifestRef: ref };
}

/** 交稿与开卡共用登记逻辑，只有用户提交卡片才能生成决定。 */
export function reviewSlotWrite(binding, content) {
  const slot = { schemaVersion: '1.0', slotKey: slotKey(binding), generation: randomUUID(), manifestRef: binding.manifestRef,
    ...renewedReviewFields(binding, content),
    ...(binding.moduleChangeHash && { moduleChangeHash: binding.moduleChangeHash }),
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
  if (!slot?.decisionRef || slot.moduleChangeHash !== binding.moduleChangeHash || slot.resetStage || slot.invalidInputs?.length
    || slot.reviewStage !== binding.stage || slot.reviewKind !== binding.kind || slot.reviewId !== binding.reviewId
    || slot.manifestRef?.path === binding.manifestRef.path || slot.manifestRef?.sha256 !== binding.manifestRef.sha256) return;
  return slot.manifestRef;
}

/** 仅当记录绑定当前工作项和清单时才显示已有决定。 */
export function currentSlot(binding) {
  const slot = registeredSlot(binding);
  if (!slot || slot.moduleChangeHash !== binding.moduleChangeHash) return null;
  // 同一审阅号再次验收时，旧运行冻结记录即使使用了相同附件也不能复用。
  if (binding.moduleRunRef && (slot.moduleRunRef?.path !== binding.moduleRunRef.path || slot.moduleRunRef?.sha256 !== binding.moduleRunRef.sha256)) return null;
  if (binding.versionAcceptanceRef && (slot.versionAcceptanceRef?.path !== binding.versionAcceptanceRef.path
    || slot.versionAcceptanceRef?.sha256 !== binding.versionAcceptanceRef.sha256)) return null;
  if (binding.displayedImageHash && slot.displayedImageHash !== binding.displayedImageHash) return null;
  return slot.manifestRef?.path === binding.manifestRef.path && slot.manifestRef?.sha256 === binding.manifestRef.sha256
    && slot.decompositionDecisionRef?.sha256 === binding.decompositionDecisionRef?.sha256 ? slot : null;
}

/** 当决定文件和登记项都存在时复核其摘要与所有关联身份。 */
export function currentDecision(binding, slot) {
  if (!slot?.decisionRef) return null;
  const file = readReferenced(binding.repo, slot.decisionRef, '阶段 5 用户决定', 1024 * 1024);
  let record;
  try { record = JSON.parse(file.bytes); } catch { throw new WorkflowError('阶段 5 用户决定格式无效'); }
  if (record.schemaVersion !== '1.0' || record.slotKey !== slot.slotKey || record.generation !== slot.generation
    || record.moduleChangeHash !== binding.moduleChangeHash
    || record.workItemId !== binding.workItemId || record.stage !== binding.stage || record.kind !== binding.kind
    || record.manifestRef?.path !== binding.manifestRef.path || record.manifestRef?.sha256 !== binding.manifestRef.sha256
    || record.moduleRunRef?.path !== slot.moduleRunRef?.path || record.moduleRunRef?.sha256 !== slot.moduleRunRef?.sha256
    || record.versionAcceptanceRef?.path !== slot.versionAcceptanceRef?.path || record.versionAcceptanceRef?.sha256 !== slot.versionAcceptanceRef?.sha256
    || record.decompositionDecisionRef?.sha256 !== binding.decompositionDecisionRef?.sha256
    || !['APPROVED', 'REJECTED'].includes(record.decision) || !isReviewDecisionIdentity(record)) {
    throw new WorkflowError('阶段 5 用户决定与当前审阅不匹配');
  }
  return record;
}
