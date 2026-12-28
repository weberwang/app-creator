import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { imageType } from './stage5-review-records.mjs';

// 仅归档原卡展示的业务字段。令牌、会话、内部文件引用和可执行的渲染模板均不属于历史正文。
const ROOT_FIELDS = new Set([
  'title', 'stage', 'stageLabel', 'kind', 'mode', 'reviewKind', 'reviewLabel', 'conceptText', 'reviewText',
  'prototypeHtml', 'options', 'reviewOverview', 'items', 'templateVersion', 'globalEntities', 'deletionPlans',
  'technicalRoutes', 'routeSyncRequired', 'languageOptions', 'languageDefaults', 'choiceGroups', 'choiceAnswers',
  'scopeName', 'reviewScope', 'entity', 'entities', 'entityRemoved', 'checkedFlows', 'noDataReason',
  'styleSourceChoice', 'presets', 'onlineStyles', 'presentations', 'referenceResearch',
  'recommendedId', 'reason', 'recommendedPresentationId',
  'presentationLabel', 'presentationReason', 'customDirectionDraft', 'appArt', 'hasCharacters', 'closeVersion',
  'uiReference', 'uiContext', 'uiOmittedReason', 'earlyCharacterReason', 'finalAcceptance',
  'designSummary', 'sketches', 'sketchLabels', 'v3', 'animation', 'comparison', 'changes', 'selectedId', 'selectionDetails', 'feedback',
]);
const DETAIL_FIELDS = new Set([
  'controlIds', 'category', 'features', 'impact', 'colors', 'shape', 'material', 'edges', 'lighting', 'icons', 'typography', 'decoration', 'depth',
  'id', 'key', 'name', 'title', 'label', 'type', 'kind', 'description', 'summary', 'meaning', 'status', 'action',
  'fieldType', 'fieldId', 'entityId', 'children', 'globalEntities', 'attributes', 'fields', 'value', 'role', 'text',
  'pendingFieldChanges', 'pendingEntityChange', 'fieldChange', 'operation', 'impacts', 'reason', 'change',
  'deletionPlan', 'noImpactReason', 'function', 'acceptance', 'takeover', 'stale',
  'feature', 'replacement', 'owner', 'verification', 'consumers', 'lifecycle', 'persistence', 'identity', 'access',
  'styleId', 'customDirection', 'useCases', 'visual', 'color', 'typography', 'layout',
  'technicalRoutes', 'targetId', 'optionId', 'customText', 'note', 'recommendedId', 'recommendationReason', 'affectedSections',
  'languages', 'defaultLanguage', 'allowLanguageSwitch', 'multiple', 'recommended', 'optionIds',
  'options', 'advantages', 'disadvantages', 'impact', 'production', 'performance', 'maintenance', 'experience',
  'components', 'views', 'localPreviews', 'column', 'row', 'purpose', 'references', 'entries', 'missing', 'url', 'colors', 'groupId',
  'background', 'surface', 'primary', 'onPrimary', 'accent', 'source', 'artifacts', 'imageDimensions', 'format',
  // 保留用户在草图卡看到的 V1 状态标识，便于复查同名画面实际依据的状态。
  'state', 'stateId', 'variants', 'difference', 'viewport', 'regions', 'showLabel', 'number', 'common', 'targets', 'sketchId', 'regionIndex', 'bounds',
  'checks', 'candidate', 'canApprove',
  'canvas', 'nodes', 'engine', 'elements', 'design', 'revised', 'itemId', 'noElementsReason', 'parentId', 'anchorMin',
  'anchorMax', 'pivot', 'anchoredPosition', 'sizeDelta', 'anchoredPositionZ', 'localEulerAngles', 'localScale',
  'x', 'y', 'z', 'width', 'height', 'offset', 'target', 'fps', 'loop', 'frames', 'anchor', 'durationMs', 'rotationSupported',
]);

/** 仅保留没有凭据的公开参考地址，移除查询参数和片段，绝不主动访问来源。 */
function publicLink(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.origin + url.pathname;
  } catch { /* 本地引用不在历史中重新解析。 */ }
}

/** 归档卡片已经渲染的文档文本，不根据清单里的任意附件路径再读取项目文件。 */
function artifactText(artifacts) {
  if (!Array.isArray(artifacts)) return [];
  return artifacts.map((item) => {
    const description = typeof item?.html === 'string' ? item.html
      .replace(/<\/?(?:p|br|div|li|tr|h[1-6])\b[^>]*>/giu, '\n').replace(/<[^>]*>/gu, '')
      .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&').trim() : '';
    return { ...(description && { description }), ...(/^[a-f0-9]{64}$/u.test(item?.sha256) && { sha256: item.sha256 }) };
  }).filter((item) => item.description || item.sha256);
}

/** 以纯数据保留逐级章节、实体属性和视图布局，原型源码只能作为文本展示。 */
function project(value, depth = 0) {
  if (depth > 32) return undefined;
  if (Array.isArray(value)) return value.map((item) => project(item, depth + 1)).filter((item) => item !== undefined);
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && /^(?:file:|[a-z]:[\\/]|\\\\|\/[^/\s])/iu.test(value)) return undefined;
    return value;
  }
  // 实体属性来自方案中未建模的扩展键，原键名可能已移动到 name，而实际敏感内容位于 value。
  if ('value' in value && /(?:token|credential|password|secret|session|api[_-]?key|path|令牌|密码|密钥|会话|路径)/iu.test(value.name)) {
    return undefined;
  }
  const fields = depth === 0 ? ROOT_FIELDS : DETAIL_FIELDS;
  const result = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!fields.has(key)) continue;
    if (key === 'artifacts') {
      const list = artifactText(raw);
      if (list.length) result.artifacts = list;
      continue;
    }
    const item = (key === 'url' || key === 'source') && typeof raw === 'string'
      ? publicLink(raw) : project(raw, depth + 1);
    if (item !== undefined) result[key] = item;
  }
  return result;
}

/** 把自定义镜头参数转为名称和值，复用实体属性的敏感字段和本机路径过滤。 */
function cameraParameters(settings, asObject = false) {
  const entries = project(Object.entries(settings).map(([name, value]) => ({ name, value })))
    .filter(item => item.value !== undefined);
  // 事件沿用决定的参数对象，正文则按原始顺序显示名称和值。
  return asObject ? Object.fromEntries(entries.map(({ name, value }) => [name, value])) : entries;
}

/** 正文和状态事件使用相同的只读投影，避免附加视角或事件携带未过滤的原始参数。 */
export function cameraHistorySelection(selection, { asEvent = false } = {}) {
  if (!selection?.settings) return;
  const result = { settings: cameraParameters(selection.settings, asEvent) };
  if (selection.additionalViews?.length) {
    result.additionalViews = selection.additionalViews.map(({ id, settings }) => ({ id, settings: cameraParameters(settings, asEvent) }));
  }
  return result;
}

/** 摘要和签名必须来自同一份卡内图件，不能因原文件已更新而展示新图。 */
function diagramImage(diagram) {
  const bytes = Buffer.from(diagram.previewData, 'base64');
  if (bytes.length > 2 * 1024 * 1024 || imageType(bytes) !== 'image/png'
    || createHash('sha256').update(bytes).digest('hex') !== diagram.previewRef?.sha256) throw new Error('图件摘要不一致');
  return { bytes, mimeType: 'image/png' };
}

/** 参考图集随插件版本而变，固化当次与预设网格一致的本机资源。 */
async function styleAtlas({ presets, recommendedId, presentations }) {
  const kind = presentations ? 'app' : 'game';
  const { presets: catalog } = JSON.parse(await readFile(new URL(`../../assets/${kind}-style-presets.json`, import.meta.url), 'utf8'));
  if (kind === 'app') {
    // 应用只展示一格，须用原图集的坐标核对推荐项，不能将它当成第一格。
    const index = catalog.findIndex(({ id }) => id === recommendedId);
    const [item] = presets;
    if (index < 0 || presets.length !== 1 || item.id !== recommendedId
      || item.column !== index % 3 || item.row !== Math.floor(index / 3)) throw new Error('应用推荐预设已变化');
  } else if (catalog.length !== presets.length || catalog.some(({ id }, index) => id !== presets[index]?.id)) {
    throw new Error('预设已变化');
  }
  const bytes = await readFile(new URL(`../../assets/${kind}-style-references.webp`, import.meta.url));
  return { bytes, mimeType: imageType(bytes) };
}

/** 复用原卡只读工具，在令牌绑定的项目、轮次和条目内校验摘要，不从历史快照接收文件路径。 */
async function media(repo, snapshot, name, args) {
  if (!snapshot.token || snapshot.projectPath !== repo) throw new Error('缺少本轮审阅凭据');
  // 仅多媒体归档时导入，避免在送审模块初始化时反向加载整个工具注册表。
  const { callStage5ReviewTool } = await import('./stage5-review-tools.mjs');
  const result = await callStage5ReviewTool(repo, name, { token: snapshot.token, ...args });
  return { bytes: Buffer.from(result.data, 'base64'), mimeType: result.mimeType };
}

/** 逐项冻结该轮实际展示的正文与预览，缺失项只记录提示，不将本机异常、路径或原始凭据存入历史。 */
export async function freezeReviewContent(repo, snapshot, storeAsset) {
  const content = project(snapshot);
  const assets = [];
  const unavailable = [];
  /** 串行保存以限制多张大图和帧动画的峰值内存。写入失败向调用者报告，避免提交不完整的索引。 */
  async function freeze(title, load, itemId) {
    let file;
    try { file = await load(); }
    catch {
      unavailable.push(`${title}：材料缺失、已变化或无法核验，未保存预览。`);
      return;
    }
    const id = await storeAsset(file.bytes, file.mimeType);
    assets.push({ id, title, mimeType: file.mimeType, ...(itemId && { itemId }) });
  }
  if (snapshot.reviewKind === 'game-camera' && snapshot.camera) {
    const { dimension, scene, recommendedIds, reason, specified, candidates } = snapshot.camera;
    content.camera = { dimension, scene: project(scene), recommendedIds: project(recommendedIds), reason: project(reason), specified: project(specified),
      candidates: candidates.map(({ id, label, view, benefit, risk, controls, cost, settings }) => ({
        id, label: project(label), view: project(view), benefit: project(benefit), risk: project(risk),
        controls: project(controls), cost: project(cost), settings: cameraParameters(settings),
      })) };
    if (snapshot.selectionDetails) content.selectionDetails = cameraHistorySelection(snapshot.selectionDetails);
    for (const candidate of candidates) {
      for (const image of candidate.images) {
        await freeze((project(candidate.label) || candidate.id) + ' · ' + image.label, () => {
          const bytes = Buffer.from(image.src.slice(image.src.indexOf(',') + 1), 'base64');
          return { bytes, mimeType: imageType(bytes) };
        });
      }
    }
  }
  if (snapshot.reviewDiagram) {
    const title = project(snapshot.reviewDiagram.title) || '审阅图件';
    content.reviewDiagram = { title };
    await freeze(title, () => diagramImage(snapshot.reviewDiagram));
  }
  if (snapshot.reviewKind === 'global-style' && snapshot.presets?.length) {
    await freeze('风格参考图集', () => styleAtlas(snapshot));
  }
  if (snapshot.uiReference && ['global-ui-standards', 'global-visual-baseline'].includes(snapshot.kind)) {
    await freeze('选中 UI 原稿 · ' + snapshot.uiReference.title, () => media(repo, snapshot, 'read_stage5_review_image',
      { itemId: snapshot.items[0].id, source: 'selected-ui' }));
  }
  if (snapshot.kind === 'layout' && snapshot.v3?.design?.itemId) {
    await freeze(snapshot.v3.design.revised ? '已确认的拆解修订图' : '已确认的设计原图', () => media(repo, snapshot, 'read_stage5_review_image',
      { itemId: snapshot.v3.design.itemId, source: 'approved-design' }));
  }
  // 历史只冻结原卡已核验的视图。旧记录没有对照信息时不回查当前工程来补图。
  if (snapshot.kind === 'runtime-acceptance' && snapshot.stage === 'V4') {
    const seen = new Set();
    for (const row of [snapshot.comparison, ...(snapshot.comparison?.localPreviews ?? [])]) {
      for (const view of row?.views ?? []) {
        // 等尺度对照可能与主稿或无字图共用相同字节，历史只归档同一读取编号一次。
        const itemId = view.itemId ?? view.id;
        if (seen.has(itemId)) continue;
        seen.add(itemId);
        const title = (row === snapshot.comparison ? '' : (project(row.stateId) ?? '状态') + ' · ') + (project(view.label) || '验收对照图');
        await freeze(title, () => media(repo, snapshot, 'read_stage5_review_image', { itemId, source: 'comparison' }));
      }
    }
  }
  for (const item of snapshot.items ?? []) {
    const title = project(item.title) || '审阅项';
    const args = { itemId: item.id };
    if (item.hasImage && !item.shownInLayout && (snapshot.kind !== 'decomposition' || item.id === 'approved-v2-source')) {
      // 设计稿按稳定条目对比，标题、排序和文件路径都可以随改稿变化。
      await freeze(title, () => media(repo, snapshot, 'read_stage5_review_image', args), item.id);
    }
    if (snapshot.kind === 'asset-review' && item.hasModel) {
      await freeze(title + ' · 模型', () => media(repo, snapshot, 'read_stage5_review_model', args));
    }
    if (snapshot.kind === 'asset-review' && item.hasMedia) {
      await freeze(title + ' · 音视频', () => media(repo, snapshot, 'read_stage5_review_media', args));
    }
  }
  if (snapshot.kind === 'frame-animation') {
    for (const [index, frame] of (snapshot.animation?.frames ?? []).entries()) {
      // 帧序列加载器将原始相对路径用作帧名，回看只展示文件名。
      const archived = content.animation.frames[index];
      if (typeof archived.name === 'string') archived.name = archived.name.split(/[\\/]/u).at(-1);
      await freeze(`第 ${index + 1} 帧`, () => media(repo, snapshot, 'read_production_animation_frame', { frameId: frame.id }));
    }
  }
  if (unavailable.length) content.unavailable = unavailable;
  return { content, assets };
}
