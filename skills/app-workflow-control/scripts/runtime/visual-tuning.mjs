import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { Worker } from 'node:worker_threads';
import { atomicWriteJson, repoPath, WorkflowError } from './io.mjs';
import { currentDecision, readReferenced, reviewStageRoot, slotPath } from './stage5-review-records.mjs';
import { withWorkLock } from './work-lock.mjs';
import '../../assets/visual-tuner-core.js';

const core = globalThis.WorkshopVisualTunerCore;
const tunable = new Set(['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design',
  'global-visual-baseline', 'loading-design', 'module-art-design', 'formal-design', 'asset-review', 'runtime-acceptance']);
const scopes = { object: '当前对象', module: '当前模块', similar: '同类对象', project: '全局规范' };

/** 卡片只交参数和逻辑标识，绝不接受客户端指定的文件路径、输出图字节或确认状态。 */
export const visualTuningTool = {
  name: 'save_stage5_visual_tuning', title: '保存或回读本地视觉精调稿',
  description: '仅供当前图稿卡在用户操作后保存独立调整稿或查看本轮历史，不替换源图或批准设计。',
  inputSchema: { type: 'object', required: ['token', 'itemId'], additionalProperties: false, properties: {
    token: { type: 'string', pattern: '^[A-Za-z0-9_-]{32}$' }, itemId: { type: 'string', minLength: 1, maxLength: 300 },
    comparison: { type: 'boolean' }, scope: { type: 'string', enum: Object.keys(scopes) },
    recipe: { type: 'object' }, revision: { type: 'string', pattern: '^[a-f0-9-]{36}$' },
  } },
  _meta: { ui: { visibility: ['app'] } },
};

/** 建议必须解释改善目标，预设参数只能来自精调器的可回放字段。 */
export function tuningRecommendations(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 6) throw new WorkflowError('精调建议须有 1 至 6 项');
  return rows.map(row => {
    if (!row || ![row.title, row.reason].every(v => typeof v === 'string' && v.trim() && v.length <= 180)
      || !Object.keys(row.params ?? {}).length) throw new WorkflowError('精调建议须提供标题、理由和参数');
    core.validateParams(row.params, true);
    return { title: row.title, reason: row.reason, params: row.params };
  });
}

/** 只下发本轮的调整稿摘要，笔画和原图由选中项按需读取。 */
export function artPanelFields(manifest, slot, decision) {
  const { kind, hasCharacters, uiContext, uiOmittedReason, earlyCharacterReason } = manifest;
  return {
    ...(decision?.visualStandard && { visualStandard: decision.visualStandard }),
    ...(kind === 'global-style-sketches' && { hasCharacters }),
    ...(kind === 'global-art-boards' && { uiContext, uiOmittedReason, earlyCharacterReason }),
    ...(['global-ui-standards', 'global-visual-baseline'].includes(kind) && manifest.uiReference && { uiReference: manifest.uiReference }),
    ...(kind === 'global-character-design' && { hasCharacters: true }),
    ...(slot?.tuningDrafts?.length && { tuningDrafts: slot.tuningDrafts.map(({ id, itemId, comparison, summary }) =>
      ({ id, itemId, comparison, summary })) }),
  };
}

let active = false;
/** 大图在独立线程解码及调色，限制并发和时长，不能让长时间像素计算堵住工坊通知。 */
async function render(bytes, recipe, signal) {
  if (active) throw new WorkflowError('正在处理另一份精调稿，请稍后重试');
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./visual-tuning-render.mjs', import.meta.url), { workerData: { bytes, recipe } });
  active = true;
  let timer, abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(new WorkflowError('已取消视觉精调'));
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => reject(new WorkflowError('本地精调超时，请缩小图像或区域')), 45000);
      worker.once('message', output => resolve(Buffer.from(output)));
      worker.once('error', reject);
      worker.once('exit', () => reject(new WorkflowError('精调线程未返回结果')));
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    await worker.terminate();
    active = false;
  }
}

/** V4 仅允许在真实运行画面上试调，设计和素材对照原件不能冒充实测。 */
function sourceOf({ current, content, slot }, { itemId, comparison }) {
  if (!tunable.has(current.kind) || currentDecision(current, slot)) throw new WorkflowError('只可精调仍待审的设计或运行画面');
  const source = comparison
    ? content.comparison?.views.find(row => row.id === 'runtime' && itemId === row.id)
    : content.manifest.items.find(row => row.id === itemId);
  if (!source?.image || (comparison && current.kind !== 'runtime-acceptance')) throw new WorkflowError('当前审阅没有这张精调原图');
  return source.image;
}

/** V2 另存交稿图片，沿当前交稿记录回读同一条目的精调来源。 */
function tuningSource(repo, manifest, item) {
  if (manifest?.reviewId !== 'visual-target' || !manifest.recordRef) return item.image.path;
  const record = JSON.parse(readReferenced(repo, manifest.recordRef, '精调交稿来源', 16 * 1024 * 1024).bytes);
  const index = manifest.items.findIndex(row => row.id === item.id);
  const source = index === 0 ? record : record.variants?.[index - 1];
  if (source?.tuningRef?.path !== item.tuningRef.path) throw new WorkflowError('精调交稿来源不符');
  return source.imageRef?.path;
}

/** 新版材料可带精调记录回签，校验它确实对应所展示的图，禁止拿运行试调图当设计或验收原件。 */
export function verifyTuningReference(repo, work, item, manifest) {
  const draft = JSON.parse(readReferenced(repo, item.tuningRef, '精调记录', 256 * 1024).bytes);
  // 只允许本代次由工坊成对保存的记录和图片，不能拼接其他卡或预览图作为正式来源。
  const base = reviewStageRoot(work, draft.stage) + '/visual-tuning/' + draft.reviewVersion + '/' + draft.id;
  if (draft.schemaVersion !== '1.0' || ![draft.reviewVersion, draft.id].every(id => /^[a-f0-9-]{36}$/.test(id))
    || item.tuningRef.path !== base + '.json' || draft.imageRef?.path !== base + '.png'
    || draft.workItemId !== work.workItemId || draft.previewOnly !== false || !item.image
    || draft.imageRef?.path !== tuningSource(repo, manifest, item)) {
    throw new WorkflowError('精调记录与本工作项设计稿不符或仅供预览');
  }
  // 返修可以覆盖同路径清单，仍须能从首次保存时的不可变副本还原原图和批次。
  const origin = JSON.parse(readReferenced(repo, { path: base + '.source.json' },
    '精调来源清单', 1024 * 1024).bytes);
  const prior = origin.items?.find(row => row.id === draft.itemId);
  const source = prior?.image;
  // 合成图只依赖本页实际用到的控件。整卡换版后，原生成记录仍须由公共规范校验器逐张核对参考图。
  const uiPage = manifest?.kind === 'global-ui-standards' || (manifest?.kind === 'global-visual-baseline' && manifest.uiStandardsDecisionRef);
  const changedPage = uiPage && (!item.generationRef || !isDeepStrictEqual(item.generationRef, prior?.generationRef)
    || item.category !== prior?.category || !isDeepStrictEqual(item.controlIds, prior?.controlIds)
    || !isDeepStrictEqual(manifest.uiReference, origin.uiReference));
  // 同一张主稿可以原地返修，但换了简报、业务状态、选稿或模块方案后必须重新评估。
  if (manifest && (manifest.kind !== draft.kind || manifest.reviewId !== draft.reviewId || manifest.stage !== draft.stage
    || item.id !== draft.itemId || item.stateId !== prior?.stateId || changedPage
    || Boolean(manifest.uiStandardsDecisionRef) !== Boolean(origin.uiStandardsDecisionRef)
    || ['briefRef', 'modulePlanRef', 'sketchDecisionRef', 'artDecisionRef', 'styleDecisionRef', 'baselineDecisionRef']
      .some(key => origin[key]?.path !== manifest[key]?.path))) {
    throw new WorkflowError('精调记录的图页或上游设计版本已变化');
  }
  if (origin.workItemId !== work.workItemId || origin.kind !== draft.kind || origin.reviewId !== draft.reviewId
    || origin.stage !== draft.stage || source?.path !== draft.sourceRef?.path) {
    throw new WorkflowError('精调记录的原图、审阅批次或条目不符');
  }
  core.validate(draft.recipe);
  // 同时核实调图结果和来源文件，原始记录须保留到正式交接。
  readReferenced(repo, draft.imageRef, '精调输出');
  readReferenced(repo, draft.sourceRef, '精调原图');
  return draft;
}

/** 原图和决定保持不变。保存前后重新核验版本，锁内只写本代次的新文件和历史索引。 */
export async function saveVisualTuning(binding, args, boundState, signal) {
  const { repo, workItemPath } = binding;
  const state = boundState(binding);
  const sourceRef = sourceOf(state, args);
  const { itemId, scope, comparison = false, recipe, revision } = args;
  if (revision !== undefined) {
    const row = state.slot.tuningDrafts?.find(entry => entry.id === revision && entry.itemId === itemId && entry.comparison === comparison);
    if (!row || recipe || scope) throw new WorkflowError('请从本图的精调历史选择版本');
    const draft = JSON.parse(readReferenced(repo, row.ref, '精调历史', 256 * 1024).bytes);
    if (draft.sourceRef.path !== sourceRef.path || draft.reviewVersion !== binding.generation) throw new WorkflowError('精调原图已变化');
    core.validate(draft.recipe);
    return { recipe: draft.recipe, scope: draft.scope };
  }
  if (typeof scope !== 'string' || !Object.hasOwn(scopes, scope)) throw new WorkflowError('请选择精调作用范围');
  core.validate(recipe);
  const source = readReferenced(repo, sourceRef, '精调原图', 128 * 1024 * 1024);
  const output = await render(source.bytes, recipe, signal);
  return withWorkLock(repo, workItemPath, async () => {
    signal?.throwIfAborted();
    const updated = boundState(binding);
    const currentImage = sourceOf(updated, args);
    if (currentImage.path !== sourceRef.path) throw new WorkflowError('精调原图已变化');
    const { current, slot } = updated;
    const id = randomUUID();
    const directory = current.evidenceRoot + '/visual-tuning/' + slot.generation;
    await mkdir(repoPath(repo, directory).absolute, { recursive: true });
    const base = directory + '/' + id;
    const imageRef = { path: base + '.png' };
    const previewOnly = current.kind === 'runtime-acceptance';
    const summary = scopes[scope] + ' · ' + core.describe(recipe);
    const draft = { schemaVersion: '1.0', id, workItemId: current.workItemId, stage: current.stage, kind: current.kind,
      reviewId: current.reviewId, reviewVersion: slot.generation, manifestRef: current.manifestRef, itemId, scope, summary, previewOnly,
      sourceRef, imageRef, recipe, createdAt: new Date().toISOString() };
    const json = Buffer.from(JSON.stringify(draft) + '\n');
    const ref = { path: base + '.json' };
    const origin = readReferenced(repo, current.manifestRef, '精调来源清单', 1024 * 1024);
    await writeFile(repoPath(repo, base + '.source.json').absolute, origin.bytes, { flag: 'wx' });
    await writeFile(repoPath(repo, imageRef.path).absolute, output, { flag: 'wx' });
    await writeFile(repoPath(repo, ref.path).absolute, json, { flag: 'wx' });
    // 历史索引只保留近期项；已经引用过的不可变原件始终保留。
    slot.tuningDrafts = [...(slot.tuningDrafts ?? []), { id, itemId, comparison, summary, ref }].slice(-40);
    await atomicWriteJson(repo, slotPath(current), slot);
    return { id, itemId, comparison, summary, ref, imageRef, previewOnly };
  });
}
