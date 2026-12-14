import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { HASH, readReferenced } from './stage5-review-records.mjs';

/** 不接受实例额外指定素材或坐标，实例必须从同一份配置装配。 */
function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new WorkflowError(label + '字段无效，只允许 ' + allowed.join('、'));
  }
}

/** 名称与规则必须能直接用于配置匹配或人工复核。 */
function required(value, label) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 2000) {
    throw new WorkflowError(label + '须为无首尾空白的非空文本，最多 2000 字');
  }
  return value;
}

/** 用 JSON Pointer 表达同一配置文件内的不同关卡，空串指向文件根。 */
function pointer(value, label) {
  if (value !== '' && (!required(value, label).startsWith('/') || /~(?![01])/.test(value))) {
    throw new WorkflowError(label + '须为 JSON Pointer');
  }
  return value;
}

/** 实例由集合位置唯一定位，同一集合只允许声明一套参数化模板。 */
export function normalizeAssembly(entry) {
  const { id, assembly, dynamic } = entry;
  if (['placementId', 'instanceId', 'templateId', 'collection', 'placements'].some((key) => Object.hasOwn(entry, key))) {
    throw new WorkflowError(id + ' 的动态实例不能列为固定拆解项，请在容器内声明模板与配置');
  }
  if (assembly === 'fixed' && dynamic === undefined) return { assembly };
  if (assembly !== 'dynamic-container' || entry.role === 'background') {
    throw new WorkflowError(id + ' 须声明 assembly 为 fixed 或 dynamic-container，背景和固定项不得携带动态配置');
  }
  validateDynamic(id, dynamic);
  return { assembly, dynamic };
}

/** 界面列表和关卡样本共用数据合同，场景样本不生成任何界面节点。 */
function validateDynamic(id, dynamic) {
  fields(dynamic, ['source', 'dataSource', 'rule', 'templates', 'samples'], id + ' 的动态配置');
  if (!['level-data', 'data'].includes(dynamic.source)) throw new WorkflowError(id + ' 须区分关卡配置 level-data 和普通数据 data');
  required(dynamic.dataSource, id + ' 的数据来源');
  required(dynamic.rule, id + ' 的生成规则');
  if (!Array.isArray(dynamic.templates) || !dynamic.templates.length) throw new WorkflowError(id + ' 缺少可复用模板');
  const collections = new Set();
  for (const template of dynamic.templates) {
    fields(template, ['collection', 'templateId'], '动态模板');
    const path = pointer(template.collection, '模板集合');
    required(template.templateId, '模板标识');
    if (collections.has(path)) throw new WorkflowError(id + ' 同一集合不得重复定义模板或独立资源：' + path);
    collections.add(path);
  }
  const minimum = dynamic.source === 'level-data' ? 2 : 1;
  if (!Array.isArray(dynamic.samples) || dynamic.samples.length < minimum) {
    throw new WorkflowError(id + ' 至少需要 ' + minimum + ' 份配置样本，关卡须包含代表关与对照关');
  }
  for (const sample of dynamic.samples) {
    fields(sample, ['path', 'sha256', 'root'], '配置样本');
    required(sample.path, '配置样本路径');
    if (typeof sample.sha256 !== 'string' || !HASH.test(sample.sha256)) throw new WorkflowError('配置样本缺少 SHA-256');
    if (sample.root !== undefined) pointer(sample.root, '样本根路径');
  }
}

/** 模板不能沿数组索引选取单个实例。只有样本根可以在关卡包中选关。 */
function select(value, path, collection = false) {
  for (const token of path.split('/').slice(1)) {
    const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)
      || (Array.isArray(value) && (collection || !/^(0|[1-9]\d*)$/.test(key)))) {
      throw new WorkflowError('配置样本无法按同一模板读取集合或样本根：' + path);
    }
    value = value[key];
  }
  return value;
}

/** 用同一组模板读取不同关卡，仅比较参与装配的集合，改关卡名或格式不算验证。 */
function checkSamples(repo, { id, dynamic }, cache) {
  const { files } = cache;
  let first;
  let changed = false;
  let populated = false;
  for (const sample of dynamic.samples) {
    const key = JSON.stringify([sample.path, sample.sha256]);
    if (!files.has(key)) {
      const { bytes } = readReferenced(repo, sample, id + ' 的配置样本', 8 * 1024 * 1024);
      // 多个容器可共用一个样本包，限制整卡实际加载量，避免小清单引用大量大文件。
      cache.bytes += bytes.length;
      if (cache.bytes > 32 * 1024 * 1024) throw new WorkflowError('单卡配置样本总量不能超过 32 MiB');
      try { files.set(key, JSON.parse(bytes)); }
      catch { throw new WorkflowError(id + ' 的配置样本必须是有效 JSON'); }
    }
    const root = select(files.get(key), sample.root ?? '');
    const groups = dynamic.templates.map(({ collection }) => {
      const values = select(root, collection, true);
      if (!Array.isArray(values)) throw new WorkflowError(id + ' 的模板集合必须指向数组：' + collection);
      if (values.length) populated = true;
      return values;
    });
    first ??= groups;
    if (!isDeepStrictEqual(first, groups)) changed = true;
  }
  if (!populated) throw new WorkflowError(id + ' 的配置样本未提供任何代表实例');
  if (dynamic.source === 'level-data' && !changed) {
    throw new WorkflowError(id + ' 的跨关配置没有实例差异，请提供数量、位置或状态不同的对照关');
  }
}

/** 关卡数据只来自独立的场景交接，UI 自身仍可拥有普通动态列表。 */
export function assertDynamicContent(repo, review, levelData) {
  const containers = review.elements.filter((entry) => entry.assembly === 'dynamic-container');
  if (containers.some(({ dynamic }) => dynamic.source === 'level-data')) {
    throw new WorkflowError('关卡装配交给关卡设计师，请将关卡数据移到 sceneHandoff.levelData，不在界面中拆解');
  }
  if (levelData !== undefined) {
    validateDynamic('关卡交接', levelData);
    if (levelData.source !== 'level-data') throw new WorkflowError('关卡交接必须使用 level-data 来源');
    containers.push({ id: '关卡交接', dynamic: levelData });
  }
  const templates = new Map();
  const cache = { files: new Map(), bytes: 0 };
  for (const container of containers) {
    const { source, dataSource, templates: groups } = container.dynamic;
    for (const { collection, templateId } of groups) {
      const key = JSON.stringify([source, dataSource, collection]);
      if (templates.has(key) && templates.get(key) !== templateId) {
        throw new WorkflowError('同一数据源的同类实例须复用相同模板：' + collection);
      }
      templates.set(key, templateId);
    }
    checkSamples(repo, container, cache);
  }
}
