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

/** 固定节点和动态容器都不可在组顶层摊开实例，否则会绕开条目复用。 */
export function assertNoInlineInstances(entry) {
  const instanceFields = ['placementId', 'instanceId', 'templateId', 'collection', 'itemKey', 'placements', 'instances', 'templates'];
  if (instanceFields.some((key) => Object.hasOwn(entry, key))) {
    throw new WorkflowError(entry.id + ' 的动态实例不能列为固定拆解项，请在容器内声明模板与配置');
  }
}

/** 补充拆解可含固定项，常规生产调用时只处理已标明动态装配的组。 */
export function normalizeAssembly(entry, { production = false } = {}) {
  const { id, assembly, dynamic } = entry;
  assertNoInlineInstances(entry);
  if (!production && assembly === 'fixed' && dynamic === undefined) return { assembly };
  if (assembly !== 'dynamic-container' || entry.role === 'background') {
    throw new WorkflowError(id + ' 须声明 assembly 为 fixed 或 dynamic-container，背景和固定项不得携带动态配置');
  }
  validateDynamic(id, dynamic, production);
  return { assembly, dynamic };
}

/** 界面列表和关卡样本共用数据合同，场景样本不生成任何界面节点。 */
function validateDynamic(id, dynamic, production = false) {
  const allowed = ['source', 'dataSource', 'rule', 'templates', 'samples'];
  if (production) allowed.push('container');
  fields(dynamic, allowed, id + ' 的动态配置');
  if (!['level-data', 'data'].includes(dynamic.source)) throw new WorkflowError(id + ' 须区分关卡配置 level-data 和普通数据 data');
  if (production) {
    if (dynamic.source !== 'data') throw new WorkflowError(id + ' 的 UI/HUD 生产容器只能使用普通数据 data');
    required(dynamic.container, id + ' 的展示容器');
  }
  required(dynamic.dataSource, id + ' 的数据来源');
  required(dynamic.rule, id + ' 的生成规则');
  if (!Array.isArray(dynamic.templates) || !dynamic.templates.length) throw new WorkflowError(id + ' 缺少可复用模板');
  const collections = new Set();
  for (const template of dynamic.templates) {
    fields(template, production ? ['collection', 'templateId', 'itemKey'] : ['collection', 'templateId'], '动态模板');
    const path = pointer(template.collection, '模板集合');
    required(template.templateId, '模板标识');
    // 重排和局部更新时，数组下标会让选择、焦点或动画绑定到另一条数据。
    if (production && /^\$?index$/i.test(required(template.itemKey, '条目标识 itemKey'))) {
      throw new WorkflowError(id + ' 的 itemKey 须使用稳定标识，不能使用数组下标');
    }
    if (collections.has(path)) throw new WorkflowError(id + ' 同一集合不得重复定义模板或独立资源：' + path);
    collections.add(path);
  }
  // API 等运行时数据由 V3 实测，补充审阅卡仍须有可复核的实际样本。
  if (production && dynamic.samples === undefined) return;
  if (!Array.isArray(dynamic.samples) || !dynamic.samples.length) throw new WorkflowError(id + ' 至少需要 1 份配置样本');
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

/** 每次更新独立检查键，同一条数据在前后样本重复出现是正常复用。 */
function checkItemKeys(id, values, itemKey) {
  const keys = new Set();
  for (const item of values) {
    const key = itemKey === '$value' ? item
      : (item && typeof item === 'object' && !Array.isArray(item) && Object.hasOwn(item, itemKey) ? item[itemKey] : undefined);
    if (!(typeof key === 'string' && key.trim()) && !Number.isSafeInteger(key)) {
      throw new WorkflowError(id + ' 的 itemKey ' + itemKey + ' 必须对应非空字符串或安全整数');
    }
    // 原生控件可能把标识转换为文本，避免数字 1 与字符串“1”指向同一节点。
    const identity = String(key);
    if (keys.has(identity)) throw new WorkflowError(id + ' 的同一集合内 itemKey 重复：' + itemKey);
    keys.add(identity);
  }
}

/** 仅比较参与装配的集合，改关卡名或格式不算验证。 */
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
    const groups = dynamic.templates.map(({ collection, itemKey }) => {
      const values = select(root, collection, true);
      if (!Array.isArray(values)) throw new WorkflowError(id + ' 的模板集合必须指向数组：' + collection);
      if (itemKey !== undefined) checkItemKeys(id, values, itemKey);
      if (values.length) populated = true;
      return values;
    });
    first ??= groups;
    if (!isDeepStrictEqual(first, groups)) changed = true;
  }
  if (!populated) throw new WorkflowError(id + ' 的配置样本未提供任何代表实例');
  // 首关验收前只制作一个逻辑关卡。选择补充对照样本时可用同一关内的不同状态。
  if (dynamic.source === 'level-data' && dynamic.samples.length > 1 && !changed) {
    throw new WorkflowError(id + ' 的多份关卡样本没有实例差异，可只提交首关或提供同关不同数量、位置或状态的样本');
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
  checkContainers(repo, containers);
}

/** V2 冻结时核验可选样本。复读历史分组只核对声明，避免依赖后续可变的数据文件。 */
export function assertProductionContainers(repo, groups, { verifySamples = false } = {}) {
  checkContainers(repo, groups, { production: true, verifySamples });
}

/** 同一来源和集合跨组复用模板与稳定键，即使没有本地样本也能检查声明冲突。 */
function checkContainers(repo, containers, { production = false, verifySamples = true } = {}) {
  const templates = new Map();
  const cache = { files: new Map(), bytes: 0 };
  for (const container of containers) {
    // 卡片已在规范化时校验结构，生产分组直接从冻结清单读取，需在此检查。
    if (production) normalizeAssembly(container, { production });
    const { source, dataSource, templates: groups } = container.dynamic;
    for (const { collection, templateId, itemKey } of groups) {
      const key = JSON.stringify([source, dataSource, collection]);
      const previous = templates.get(key);
      if (previous && (previous.templateId !== templateId || previous.itemKey !== itemKey)) {
        throw new WorkflowError('同一数据源的同类实例须复用相同模板与条目标识：' + collection);
      }
      templates.set(key, { templateId, itemKey });
    }
    if (verifySamples && (!production || container.dynamic.samples)) checkSamples(repo, container, cache);
  }
}
