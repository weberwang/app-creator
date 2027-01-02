import { randomBytes } from 'node:crypto';
import { readReference, WorkflowError } from './io.mjs';
import { historyDetail, historyRows, historyScope, readReviewQuality, writeReviewQuality } from './workshop-history-store.mjs';
import { normalizeQuality, normalizeWorkshopQuality } from './workshop-scoring.mjs';

/** 仅覆盖设计图片审阅。预设图集、布局说明、正式资源和运行验收沿用原评分流程。 */
const kinds = new Set(['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design',
  'global-visual-baseline', 'loading-design', 'module-art-design', 'formal-design']);
const maxRounds = 3;

/** 只从归档取同一张卡实际展示的设计图，避免用后来覆盖的项目文件充当原稿。 */
function images(scope, row) {
  const { record } = historyDetail(scope, row);
  if (record.incomplete || record.content?.unavailable?.length) throw new WorkflowError('设计稿归档不完整，无法核对改稿');
  return record.assets.filter(asset => asset.itemId && asset.mimeType.startsWith('image/'));
}

/** 自动改稿只接受有独立图片的待审设计卡，整卡评分可以使用一个汇总对象。 */
export function canImproveDraft(row, panel) {
  return row.status === 'PENDING' && kinds.has(row.kind) && panel.items?.some(item => item.hasImage);
}

/** 请求绑定当前历史和分数。每轮更换键，延迟到达的交稿不能覆盖后续决定。 */
function request(row, ids, target, round) {
  return { key: randomBytes(32).toString('hex'), qualityKey: row.qualityRef, ids, target, round };
}

/** 先验证原图已经归档。失败时不锁住普通评分或更换待审稿。 */
export function beginDraft(scope, row, { ids, target }) {
  if (row.draftRequest) throw new WorkflowError('该稿正在自动改稿，请等待或先停止自动改稿');
  if (!images(scope, row).length) throw new WorkflowError('缺少已归档的设计图，不能自动改稿');
  row.draftRequest = request(row, ids, target, 1);
  return row.draftRequest.key;
}

/** 只取消用户点击的请求，尤其不能让超时重试取消下一轮。 */
export function cancelDraft(row, key) {
  if (!key || row.draftRequest?.key !== key) throw new WorkflowError('自动改稿请求已变化，请刷新工坊');
  delete row.draftRequest;
  if (row.draftRound?.status === 'continue') row.draftRound.status = 'stopped';
}

/** 交接给当前对话执行，复用项目已选工具与正式交稿，不另起后台生图服务。 */
export function draftInstructions(row) {
  const route = row.batchId === 'visual-target' && row.kind === 'formal-design'
    ? '沿用原 brief 和未改状态，交稿 JSON 顶层写本轮 draftKey，执行 visual-target --step master --spec，用返回的 reviewManifestRef.path 送审。'
    : '保留原 reviewId 和条目 ID，用新文件和新清单按原入口送审。';
  return '现在自动出设计新稿，无需等我再次要求生图。按原项目图片路线和扣分原因修改选中图及必要依赖，保留原件。'
    + route + '每轮用 refresh_app_workshop 提交完整原量表评分，quality 带 target、draftKey 和 draftChanges，禁止同稿提分。'
    + '读取 qualityChange.draft，仅 status=continue 时用回执的新 draftKey 自动继续，只改仍未达标项，每次请求最多'
    + maxRounds + '轮。达标、无提升、缺证据、需人工判断或受阻就停，报告实际情况并等待确认。禁止超出委托范围确认、代填人工分、擅自付费或发布。';
}

/** 文件改名、换目录、交换两张旧图都不能算新稿，未变条目可以原样沿用。 */
function changedPairs(before, after, quality, ids) {
  const byItem = new Map(after.map(asset => [asset.itemId, asset]));
  const old = new Set(before.map(asset => asset.id));
  if (!before.length || before.length !== byItem.size || before.some(asset => !byItem.has(asset.itemId))) {
    throw new WorkflowError('自动改稿须保留原图条目和编号');
  }
  const pairs = [];
  for (const asset of before) {
    const next = byItem.get(asset.itemId);
    if (asset.id === next.id) continue;
    if (!next.id || old.has(next.id)) throw new WorkflowError('不能用其他旧图代替新稿');
    pairs.push({ itemId: asset.itemId, title: next.title, before: asset.id, after: next.id });
  }
  if (!pairs.length) throw new WorkflowError('自动改稿须提交实际更新的设计图，不能用同图或仅修改说明提分');
  for (const id of ids) {
    const item = quality.items.find(entry => entry.id === id);
    const match = before.find(asset => asset.itemId === id) ?? before.find(asset => asset.title === item?.label);
    if (match && !pairs.some(pair => pair.itemId === match.itemId)) throw new WorkflowError('未更新选中的设计图：' + match.title);
  }
  return pairs;
}

/** 文件编码和元数据可变化，只有解码后像素或尺寸有差异才接收。不对视觉效果作判断。 */
async function decodedPixels(bytes) {
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  const { data, info } = await sharp(bytes, { limitInputPixels: 33554432, failOn: 'error' })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}

/** 评分先于换槽校验。新图必须重新采集人工维度，不能继承旧图的手填分。 */
function scoreDraft(previous, job, input) {
  if (input?.draftKey !== job.key || input.target !== job.target || !input.draftChanges?.trim() || input.reassessKey) {
    throw new WorkflowError('自动改稿须携带本轮 draftKey、原目标分、draftChanges 和完整新稿评分');
  }
  const next = normalizeWorkshopQuality(input);
  if (next.items.length !== previous.items.length || previous.items.some(item => {
    const updated = next.items.find(entry => entry.id === item.id);
    return !updated || updated.label !== item.label || updated.rubric !== item.rubric || updated.rubricVersion !== item.rubricVersion
      || item.criteria.some((criterion, i) => updated.criteria[i]?.method !== criterion.method || updated.criteria[i]?.weight !== criterion.weight);
  })) throw new WorkflowError('自动改稿须保留全部对象、评分方式、原量表和权重');
  return normalizeQuality(input, previous);
}

/** 在 V2.1 替换链头前、各设计卡签发令牌前拦截无图、冒用旧请求及缺分的换稿。 */
export async function checkDraftSubmission(repo, workItemPath, manifest, { generation, grading, masterKey, master = false }) {
  const key = master ? masterKey : grading?.draftKey;
  if (!kinds.has(manifest.kind)) {
    if (key) throw new WorkflowError('自动改稿仅用于设计图卡');
    return;
  }
  const scope = historyScope(repo, workItemPath);
  const rows = historyRows(scope);
  const row = rows.find(entry => entry.current && entry.kind === manifest.kind && entry.batchId === manifest.reviewId);
  const job = row?.status === 'PENDING' && row.draftRequest;
  if (!job && !key) return;
  if (generation && row?.revision === generation) {
    if (!key && !grading) return;
    throw new WorkflowError('自动改稿不得同稿复评，请提交新图');
  }
  if (!job || key !== job.key || job.qualityKey !== row.qualityRef) throw new WorkflowError('自动改稿请求已失效或缺少最新 draftKey');
  const previous = readReviewQuality(scope, row);
  if (!previous) throw new WorkflowError('自动改稿缺少原评分');
  if (!master) scoreDraft(previous, job, grading);
  const items = manifest.items.filter(item => item.image);
  const before = images(scope, row);
  const originals = [];
  let ancestor = row;
  for (let remaining = job.round; remaining > 0; remaining--) {
    if (!ancestor) throw new WorkflowError('缺少自动改稿的历史图');
    for (const asset of images(scope, ancestor)) originals.push({ owner: ancestor, asset });
    ancestor = rows.find(entry => entry.id === ancestor.draftRound?.sourceId && entry.family === row.family);
  }
  const next = [];
  for (const item of items) {
    const file = readReference(repo, item.image, new Set(), 64 * 1024 * 1024);
    if (!file) throw new WorkflowError('设计图未更新或无法核验，请提交像素有变化的新稿');
    const image = await decodedPixels(file.bytes);
    let id = item.image.path;
    // 只在本次自动改稿内逐张比较像素，避免将同一张图重新编码后冒充新稿。
    for (const { owner, asset } of originals) {
      const { dataUrl } = historyDetail(scope, owner, asset.id);
      const original = await decodedPixels(Buffer.from(dataUrl.split(',')[1], 'base64'));
      if (image.width !== original.width || image.height !== original.height || !image.data.equals(original.data)) continue;
      if (owner !== row) throw new WorkflowError('未更新选中图，不能重复使用本次改稿的历史图');
      id = asset.id;
      break;
    }
    next.push({ itemId: item.id, title: item.title, id });
  }
  const changes = changedPairs(before, next, previous, job.ids);
  return { sourceId: row.id, input: grading, changedIds: changes.map(pair => pair.itemId) };
}

/** 仅比较本轮用户选择的对象，缺一项就不能把剩余对象的均分当作整体提升。 */
function mean(quality, ids) {
  const values = ids.map(id => quality.items.find(item => item.id === id)?.score);
  return values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/** 在归档索引锁内一并提交新版、复评分和下一轮资格。改进资格不能沿用到新批次。 */
export async function commitDraft(scope, previous, row, { sourceId, input, changedIds }) {
  const job = previous?.draftRequest;
  if (!job || sourceId !== previous.id || job.qualityKey !== previous.qualityRef || job.round > maxRounds) {
    throw new WorkflowError('改稿来源已变化，请刷新工坊');
  }
  const prior = readReviewQuality(scope, previous);
  const quality = scoreDraft(prior, job, input);
  const pairs = changedPairs(images(scope, previous), images(scope, row), prior, job.ids)
    .filter(pair => changedIds.includes(pair.itemId));
  const { round, target, ids } = job;
  const remaining = quality.items.filter(item => ids.includes(item.id) && item.score !== null && item.score < target);
  const current = mean(quality, ids);
  const status = current === null ? 'human' : !remaining.length ? 'target' : round >= maxRounds ? 'limit'
    : current <= mean(prior, ids) || remaining.some(item => item.score < item.previousScore) ? 'stalled' : 'continue';
  await writeReviewQuality(scope, row, quality);
  row.draftRound = { sourceId, pairs, ids, round, target, status, changes: input.draftChanges.trim() };
  if (status === 'continue') row.draftRequest = request(row, remaining.map(item => item.id), target, round + 1);
  delete previous.draftRequest;
}

/** 原图与现图的关系从同一工作项的相邻稿恢复，列表和评分通知均不内嵌图片字节。 */
export function draftView(scope, rows, row, quality) {
  const result = { maxRounds, ...(row.draftRequest && { pendingKey: row.draftRequest.key }) };
  if (!row.draftRound) return result;
  const { sourceId, pairs, ids, round, target, status, changes } = row.draftRound;
  const source = rows.find(entry => entry.id === sourceId && entry.family === row.family);
  const prior = readReviewQuality(scope, source);
  if (!prior) return result;
  const currentScore = mean(quality, ids);
  // 人工补齐分数后更新卡片，仍然需要用户再次发起才会继续生成。
  const displayStatus = status === 'human' && currentScore !== null
    ? quality.items.every(item => !ids.includes(item.id) || item.score >= target) ? 'target' : 'stopped'
    : status;
  result.comparison = { round, target, status: displayStatus, changes, pairs, previousScore: mean(prior, ids), currentScore };
  return result;
}

/** 子卡只能按需读取本轮实际变化的前后图，不能藉此遍历项目媒体。 */
export function compareDraft(scope, rows, row, quality, assetId) {
  const { comparison } = draftView(scope, rows, row, quality);
  const pair = comparison?.pairs.find(item => item.before === assetId || item.after === assetId);
  if (!pair) throw new WorkflowError('图片不属于本轮设计稿对比');
  const source = pair.before === assetId ? rows.find(entry => entry.id === row.draftRound.sourceId) : row;
  return historyDetail(scope, source, assetId);
}
