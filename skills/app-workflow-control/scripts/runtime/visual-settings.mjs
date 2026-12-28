import { WorkflowError } from './io.mjs';
import { verifyTuningReference } from './visual-tuning.mjs';
import { readReferenced } from './stage5-review-records.mjs';

/** 描述与面板相同的范围、单位和工程含义，拒绝在普通意见里夹带程序或陌生参数。 */
const groups = {
  controls: { label: '控件', category: 'ui', fields: {
    corners: ['圆角', 0, 32, 'px'], line: ['边框', 0, 6, 'px'], depth: ['按钮厚度', 0, 12, 'px'],
    size: ['字号', 12, 26, 'px'], spacing: ['间距', 0, 256, 'px'],
  } },
  effect: { label: '动效', category: 'effect', fields: {
    time: ['动作时长', 120, 1200, 'ms'], spring: ['回弹', 0, 40, '%'], particles: ['粒子数', 0, 30, ''], glow: ['发光', 0, 32, 'px'],
  } },
  model: { label: '三维', category: 'model', fields: {
    fill: ['环境亮度', 0, 200, '%'], key: ['主光亮度', 0, 200, '%'], angle: ['主光偏转', -180, 180, '°'],
    roughness: ['粗糙度偏移', -100, 100, '%'], metalness: ['金属感偏移', -100, 100, '%'],
    fov: ['视野', 20, 90, '°'], speed: ['动画速度', 0, 200, '%'],
  } },
};
const scopes = { object: '仅当前对象', module: '当前模块', similar: '同类对象', project: '整个项目' };
const categories = { character: '角色', scene: '场景', building: '建筑', prop: '道具', ui: '界面',
  effect: '特效', other: '其他', composition: '合成画面', model: '模型' };
const kinds = new Set(['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design',
  'global-visual-baseline', 'loading-design', 'module-art-design', 'formal-design', 'asset-review']);

/** 优先使用已签 V1 的专项分类；同类复用必须有实际类别，不能把所有未知资产混作一类。 */
function categoryOf(repo, manifest, item) {
  if (item.visualCategory !== undefined && (typeof item.visualCategory !== 'string' || !Object.hasOwn(categories, item.visualCategory))) {
    throw new WorkflowError('视觉规范的 visualCategory 无效');
  }
  if (manifest.kind === 'module-art-design') {
    const plan = JSON.parse(readReferenced(repo, manifest.modulePlanRef, '专项设定分类', 16 * 1024 * 1024).bytes);
    const category = plan.artDirection?.find(row => row.assetId === item.id)?.category;
    if (item.visualCategory && item.visualCategory !== category) throw new WorkflowError('专项设定的类别必须与 V1 一致');
    return category;
  }
  if (manifest.kind === 'global-ui-standards') {
    if (item.visualCategory && item.visualCategory !== 'ui') throw new WorkflowError('公共控件的视觉类别须为 ui');
    return 'ui';
  }
  if (item.visualCategory) return item.visualCategory;
  if (item.model) return 'model';
  if (manifest.kind === 'global-character-design' || item.id === 'character-style') return 'character';
  if (item.id === 'environment') return 'scene';
  if (item.id === 'effects') return 'effect';
  if (item.id === 'controls-icons' || item.id.startsWith('ui-')) return 'ui';
  if (manifest.kind === 'asset-review' || item.id === 'materials') return 'other';
  return 'composition';
}

/** 不将普通文字或模型给出的推荐参数视为确认项。结构调整需附更新后的可审阅成果。 */
function setting(row, category) {
  const { kind, scope, values, description } = row ?? {};
  if (typeof scope !== 'string' || !Object.hasOwn(scopes, scope)) throw new WorkflowError('视觉规范须明确作用范围');
  const structure = kind === 'structure';
  const allowed = ['kind', 'scope', structure ? 'description' : 'values'];
  if (Object.keys(row).some(key => !allowed.includes(key))) throw new WorkflowError('视觉设置包含无效字段');
  if (structure) {
    if (typeof description !== 'string' || !description.trim() || description.length > 500 || /[\r\n]/.test(description)) {
      throw new WorkflowError('造型变更须写明一行已确认的设计要求');
    }
    return { kind, scope, category, summary: '造型 · ' + description.trim(), description: description.trim() };
  }
  if (typeof kind !== 'string' || !Object.hasOwn(groups, kind) || !values || typeof values !== 'object'
      || Array.isArray(values) || !Object.keys(values).length) throw new WorkflowError('请提供控件、动效或三维的有效参数');
  const group = groups[kind];
  const parts = [];
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(group.fields, key)) throw new WorkflowError('视觉参数不存在：' + key);
    const [label, min, max, unit] = group.fields[key];
    if (!Number.isInteger(value) || value < min || value > max) throw new WorkflowError(label + ' 超出可调范围');
    parts.push(label + ' ' + value + unit);
  }
  return { kind, scope, category: group.category, values, summary: group.label + ' · ' + parts.join('、') };
}

/** 清单与批准共用同一解析器，始终从精调原件计算摘要，不信任提交方填写的描述。 */
export function visualSettings(repo, work, manifest, item) {
  if (item.visualSettings === undefined && item.tuningRef === undefined && item.visualCategory === undefined) return [];
  if (!kinds.has(manifest.kind) || (!item.image && !item.model)) throw new WorkflowError('只有正式图稿或模型能确认视觉规范，运行截图只可预览');
  const category = categoryOf(repo, manifest, item);
  if (item.visualSettings !== undefined && (!Array.isArray(item.visualSettings) || !item.visualSettings.length || item.visualSettings.length > 4)) {
    throw new WorkflowError('visualSettings 须含 1 至 4 组设置');
  }
  const rows = (item.visualSettings ?? []).map(row => setting(row, category));
  if (new Set(rows.map(row => row.kind)).size !== rows.length) throw new WorkflowError('同一图页的同类视觉参数不可重复');
  if (item.tuningRef !== undefined) {
    const draft = verifyTuningReference(repo, work, item, manifest);
    if (typeof draft.scope !== 'string' || !Object.hasOwn(scopes, draft.scope)) throw new WorkflowError('精调记录作用范围不符');
    const { selection } = draft.recipe;
    const local = selection.mode !== 'all' || selection.strokes.length > 0;
    rows.unshift({ kind: 'pixels', scope: draft.scope, category, tuningRef: item.tuningRef,
      sourceRef: draft.sourceRef, local, summary: globalThis.WorkshopVisualTunerCore.describe(draft.recipe) });
  }
  for (const row of rows) {
    if (!Object.hasOwn(categories, row.category) || (row.scope === 'similar' && row.category === 'other')) {
      throw new WorkflowError('同类对象须用 visualCategory 指定明确的资产类别');
    }
    row.itemId = item.id;
    row.title = item.title;
    // 视觉类别统一为界面，业务分类和稳定编号另存，避免数值设置跨控件套用。
    if (manifest.kind === 'global-ui-standards') {
      row.controlCategory = item.category;
      row.controlIds = item.controlIds;
    }
    if (item.image) row.imageRef = item.image;
    if (item.model) row.modelRef = item.model;
  }
  return rows;
}

/** 供用户批准前核对，范围是规范的适用范围，不能理解为立即覆盖现有工程。 */
export function visualNote(row) {
  const method = row.kind === 'pixels' ? '沿用精调稿，不重新生图' + (row.local ? '，仅参考效果，不复制选区' : '')
    : row.kind === 'ui-reference' ? '仅提取选中方案的界面特征，不照搬画面构图'
    : row.kind === 'ui-standard' ? '按控件编号复用对应样式，保留未改部分'
    : row.kind === 'structure' ? '沿用已确认造型，新对象按需局部重绘或改模' : '写入工程参数，实施后复验';
  return scopes[row.scope] + ' · ' + categories[row.category] + ' · ' + row.summary + ' · ' + method;
}
