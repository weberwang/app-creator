import { WorkflowError } from './io.mjs';
import { assertFullScreen, dialogBackdropMode } from './dialog-backdrop.mjs';
import { normalizeAssembly } from './v3-dynamic-content.mjs';

const MAX_NODES = 300;
const MAX_DIMENSION = 1000000;
const MAX_CHANGE_BYTES = 900 * 1024;
const HASH = /^[a-f0-9]{64}$/;

/** 检查结构对象并过滤掉未声明的字段。 */
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowError(`${label}必须是对象`);
  }
  return value;
}

/** 审阅显示和稳定标识均应是有内容的有限文本。 */
function text(value, label, limit = 300) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new WorkflowError(`${label}必须是非空文本且不超过 ${limit} 字`);
  }
  return value;
}

/** 读取双轴数值，按字段限制允许的范围。 */
function vector(value, label, min, max, dimensions = 2) {
  if (!Array.isArray(value) || value.length !== dimensions
    || value.some((number) => typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max)) {
    throw new WorkflowError(`${label}必须包含 ${dimensions} 个有效数值`);
  }
  return [...value];
}

/** 画布提供根节点的父级尺寸。 */
function canvas(value) {
  object(value, '画布');
  const { width, height } = value;
  if (![width, height].every((number) => typeof number === 'number' && Number.isFinite(number)
    && number > 0 && number <= MAX_DIMENSION)) {
    throw new WorkflowError('画布宽高必须为正且不超过尺寸上限');
  }
  return { width, height };
}

/** 拆解区域以画布左上角为原点，提交的矩形必须完整位于原图内。 */
function bounds(value, rootCanvas, dialogBackdrop) {
  object(value, '拆解区域');
  if (!rootCanvas) throw new WorkflowError('拆解区域必须提供画布尺寸');
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((number) => typeof number === 'number' && Number.isFinite(number))
    || x < 0 || y < 0 || width <= 0 || height <= 0
    || x + width > rootCanvas.width || y + height > rootCanvas.height) {
    throw new WorkflowError('拆解区域必须有正面积且位于画布内');
  }
  // 蒙版标注的是完整遮挡范围，不随中间弹窗面板或安全区缩小。
  if (dialogBackdrop) assertFullScreen(value, rootCanvas, '弹窗蒙版的拆解区域');
  return { x, y, width, height };
}

/** 每项必须具有独立身份，避免一次操作影响多个编号。 */
function uniqueId(id, seen, label) {
  text(id, label, 200);
  if (seen.has(id)) throw new WorkflowError(`${label}重复：${id}`);
  seen.add(id);
  return id;
}

/** 零条目保留给用户已决定移除全部元素的范围。 */
function list(value, label) {
  if (!Array.isArray(value) || value.length > MAX_NODES) {
    throw new WorkflowError(`${label}必须是最多 ${MAX_NODES} 项的数组`);
  }
  return value;
}

/** 装饰背景与动态容器的缩放或装配规则不能用于固定蒙版。 */
function assertBackdropRole(item) {
  if (item.role === 'background' || item.assembly === 'dynamic-container') {
    throw new WorkflowError(`弹窗蒙版 ${item.id} 必须是固定项，不能兼作装饰背景或动态容器`);
  }
}

/** 拆解、布局都将蒙版身份固化为交互模式，避免改名后失去约束。 */
function visualRole(item) {
  const dialogBackdrop = dialogBackdropMode(item);
  if (!dialogBackdrop) return item.role === 'background' ? { role: 'background' } : {};
  assertBackdropRole(item);
  return { dialogBackdrop };
}

/** 检查拆解项身份和人工可读信息。 */
function decomposition(value) {
  const ids = new Set();
  const numbers = new Set();
  const rootCanvas = value.canvas === undefined ? undefined : canvas(value.canvas);
  const elements = list(value.elements, '拆解元素').map((entry) => {
    object(entry, '拆解元素');
    const id = uniqueId(entry.id, ids, '拆解元素标识');
    if (entry.scope !== undefined && entry.scope !== 'ui') throw new WorkflowError('场景搭建不进入界面拆解：' + id);
    const number = uniqueId(entry.number, numbers, '拆解编号');
    const title = text(entry.title, '拆解元素名称');
    const description = entry.description === undefined ? undefined : text(entry.description, '拆解元素说明', 4000);
    const role = visualRole(entry);
    return { id, number, title, ...role, ...normalizeAssembly(entry), ...(entry.scope && { scope: entry.scope }),
      ...(description === undefined ? {} : { description }),
      ...(entry.bounds === undefined ? {} : { bounds: bounds(entry.bounds, rootCanvas, role.dialogBackdrop) }) };
  });
  const noElementsReason = elements.length ? undefined : text(value.noElementsReason, '空拆解说明', 4000);
  if (value.assemblySource !== undefined) throw new WorkflowError('场景来源请在 sceneHandoff.assemblySource 交接');
  // 面板只暴露修订状态。文件引用始终从令牌绑定的拆解清单读取。
  if (value.revisionImage !== undefined) {
    const revision = object(value.revisionImage, '拆解修订图');
    text(revision.path, '拆解修订图路径', 2000);
    if (!HASH.test(revision.sha256 ?? '')) throw new WorkflowError('拆解修订图须提供 SHA-256 摘要');
    if (!rootCanvas) throw new WorkflowError('拆解修订图须提供画布尺寸');
  }
  return { elements, ...(rootCanvas === undefined ? {} : { canvas: rootCanvas }),
    ...(value.revisionImage !== undefined && { revised: true }),
    ...(noElementsReason && { noElementsReason }) };
}

/** 各引擎布局共用可投影的三维变换和中心锚点。 */
function layoutValues(value, engine, previous) {
  const commonLayout = engine !== undefined;
  const parentId = value.parentId === null ? null : text(value.parentId, '父节点标识', 200);
  const neitherAnchor = value.anchorMin === undefined && value.anchorMax === undefined;
  if (commonLayout && !neitherAnchor && (value.anchorMin === undefined || value.anchorMax === undefined)) {
    throw new WorkflowError('锚点最小值和最大值必须同时提供');
  }
  const anchorMin = vector(commonLayout && neitherAnchor ? [0.5, 0.5] : value.anchorMin, '锚点最小值', 0, 1);
  const anchorMax = vector(commonLayout && neitherAnchor ? [0.5, 0.5] : value.anchorMax, '锚点最大值', 0, 1);
  if (anchorMin.some((number, axis) => number > anchorMax[axis])) {
    throw new WorkflowError('锚点最小值不能大于最大值');
  }
  // 旧卡提交没有三维字段时保留原节点数值，避免一次平面调整覆盖现有旋转或缩放。
  const result = {
    parentId, anchorMin, anchorMax,
    pivot: vector(commonLayout && value.pivot === undefined ? [0.5, 0.5] : value.pivot, '枢轴', 0, 1),
    anchoredPosition: vector(value.anchoredPosition, '锚定位置', -MAX_DIMENSION, MAX_DIMENSION),
    sizeDelta: vector(value.sizeDelta, '尺寸差', -MAX_DIMENSION, MAX_DIMENSION),
  };
  // 未指定引擎但明确给出的变换也要校验，防止丢弃父级缩放后误判蒙版已铺满。
  if (commonLayout || previous?.localScale !== undefined || value.localScale !== undefined
    || value.localEulerAngles !== undefined || value.anchoredPositionZ !== undefined) {
    const anchoredPositionZ = value.anchoredPositionZ === undefined
      ? previous?.anchoredPositionZ ?? 0 : value.anchoredPositionZ;
    if (typeof anchoredPositionZ !== 'number' || !Number.isFinite(anchoredPositionZ)
      || Math.abs(anchoredPositionZ) > MAX_DIMENSION) {
      throw new WorkflowError('锚定位置 Z 必须为有效数值');
    }
    result.anchoredPositionZ = anchoredPositionZ;
    result.localEulerAngles = vector(value.localEulerAngles === undefined
      ? previous?.localEulerAngles ?? [0, 0, 0] : value.localEulerAngles,
      '本地旋转', -MAX_DIMENSION, MAX_DIMENSION, 3);
    result.localScale = vector(value.localScale === undefined
      ? previous?.localScale ?? [1, 1, 1] : value.localScale,
      '本地缩放', -MAX_DIMENSION, MAX_DIMENSION, 3);
  }
  return result;
}

/** 背景只记录居中基准，构图焦点和视口裁切由运行时 cover-v1 负责。 */
export function assertV3BackgroundLayout(node) {
  const centered = [node.anchorMin, node.anchorMax, node.pivot].every((pair) =>
    Array.isArray(pair) && pair.length === 2 && pair[0] === 0.5 && pair[1] === 0.5);
  const scale = node.localScale ?? [1, 1];
  if (!centered || node.anchoredPosition?.[0] !== 0 || node.anchoredPosition?.[1] !== 0
    || !(node.sizeDelta?.[0] > 0 && node.sizeDelta?.[1] > 0)
    || !(scale[0] > 0 && scale[0] === scale[1])) {
    throw new WorkflowError(`背景节点 ${node.id} 必须居中：锚点两端和枢轴均为 [0.5,0.5]，位置为 [0,0]，sizeDelta 填基准宽高，按 cover-v1 等比覆盖，禁止拉伸`);
  }
}

/** 拉伸必须随视口变化而铺满，只在设计尺寸恰好覆盖画布的定宽矩形无效。 */
function fillsViewport(node) {
  return node.anchorMin.every((n) => n === 0) && node.anchorMax.every((n) => n === 1)
    && node.sizeDelta.every((n) => n === 0) && node.anchoredPosition.every((n) => n === 0)
    && (node.anchoredPositionZ ?? 0) === 0
    && !node.localEulerAngles?.some((n) => n !== 0) && !node.localScale?.some((n) => n !== 1);
}

/** 按已确认的拆解身份继承背景和蒙版职责，避免布局改名或漏填角色后绕过校验。 */
export function bindV3LayoutElements(nodes, elements) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (elements.length !== byId.size || elements.some(({ id }) => !byId.has(id))) {
    throw new WorkflowError('布局节点必须与当前确认的拆解元素一一对应');
  }
  for (const element of elements) {
    // 只有已确认的宿主进入布局。关卡实例不能另挂在宿主下固定位置。
    const node = byId.get(element.id);
    if (element.dialogBackdrop || node.dialogBackdrop) {
      // 两侧的声明都要检查，不能先覆盖布局的装配方式再判定是否冲突。
      assertBackdropRole(node);
      assertBackdropRole(element);
      node.dialogBackdrop = element.dialogBackdrop ?? node.dialogBackdrop;
    }
    if (element.role === 'background') node.role = element.role;
    node.assembly = element.assembly;
  }
  assertLayoutRoles(nodes, byId);
}

/** 绑定拆解和每次重建树都要复查父级，防止只改外层就破坏蒙版覆盖。 */
function assertLayoutRoles(nodes, byId) {
  for (const node of nodes) {
    const parent = byId.get(node.parentId);
    if (node.dialogBackdrop) {
      if (!fillsViewport(node) || (node.parentId !== null
        && (parent?.parentId !== null || parent.assembly === 'dynamic-container' || !fillsViewport(parent)))) {
        throw new WorkflowError(`弹窗蒙版 ${node.id} 须挂根层或全屏固定根节点，蒙版和外层均须双轴拉伸铺满全屏，位置、尺寸差和旋转为零，缩放为一`);
      }
    }
    if (node.role === 'background') {
      if (node.parentId !== null) throw new WorkflowError('全屏背景节点必须独立挂在视口根 ' + node.id);
      assertV3BackgroundLayout(node);
    }
    if (parent?.role === 'background') throw new WorkflowError('前景不能随全屏背景缩放 ' + node.id);
    if (parent?.assembly === 'dynamic-container') {
      throw new WorkflowError('动态容器内不能固化布局子节点：' + node.id);
    }
  }
}

/** 重建完整树并逐级计算实际尺寸，阻止环、悬空父级和无效矩形。 */
function validateTree(nodes, rootCanvas) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  assertLayoutRoles(nodes, byId);
  const visiting = new Set();
  const dimensions = new Map();
  /** 回溯父级后计算节点在当前父级尺寸中的实际宽高。 */
  function dimensionsOf(node) {
    if (dimensions.has(node.id)) return dimensions.get(node.id);
    if (visiting.has(node.id)) throw new WorkflowError('布局父子关系不能成环');
    visiting.add(node.id);
    let parent = [rootCanvas.width, rootCanvas.height];
    if (node.parentId !== null) {
      const parentNode = byId.get(node.parentId);
      if (!parentNode) throw new WorkflowError(`布局父节点不存在：${node.parentId}`);
      parent = dimensionsOf(parentNode);
    }
    const size = parent.map((number, axis) =>
      number * (node.anchorMax[axis] - node.anchorMin[axis]) + node.sizeDelta[axis]);
    if (size.some((number) => !Number.isFinite(number) || number <= 0 || number > MAX_DIMENSION)) {
      throw new WorkflowError(`布局节点 ${node.id} 的实际尺寸必须为正且不超过尺寸上限`);
    }
    visiting.delete(node.id);
    dimensions.set(node.id, size);
    return size;
  }
  for (const node of nodes) dimensionsOf(node);
}

/** 校验布局快照及其明确的上游拆解清单引用。 */
function layout(value, engine) {
  if (value.revisionImage !== undefined) throw new WorkflowError('布局沿用已确认的拆解图，换图请先重新送审拆解');
  const review = object(value.decompositionReview, '拆解清单引用');
  const path = text(review.path, '拆解清单路径', 2000);
  if (!HASH.test(review.sha256 ?? '')) throw new WorkflowError('拆解清单摘要必须为 64 位小写 SHA-256');
  const rootCanvas = canvas(value.canvas);
  const ids = new Set();
  const nodes = list(value.nodes, '布局节点').map((node) => {
    object(node, '布局节点');
    if ((node.scope !== undefined && node.scope !== 'ui') || (node.assembly !== undefined && !['fixed', 'dynamic-container'].includes(node.assembly))
      || ['dynamic', 'placementId', 'instanceId', 'templateId', 'collection', 'placements'].some((key) => Object.hasOwn(node, key))) {
      throw new WorkflowError('布局只接收已拆解的固定项和动态容器，不能携带实例或模板');
    }
    return {
      id: uniqueId(node.id, ids, '布局节点标识'),
      title: text(node.title, '布局节点名称'),
      ...(node.assembly && { assembly: node.assembly }),
      ...visualRole(node),
      ...layoutValues(node, engine),
    };
  });
  validateTree(nodes, rootCanvas);
  return { decompositionReview: { path, sha256: review.sha256 }, canvas: rootCanvas, nodes,
    ...(engine === undefined ? {} : { engine }) };
}

/** 返回适合卡片展示和版本绑定的 V2 数据投影。 */
export function normalizeV3Review(kind, value, engine) {
  object(value, 'V2 审阅内容');
  if (kind === 'decomposition') return decomposition(value);
  if (kind === 'layout') return layout(value, engine);
  throw new WorkflowError('V2 审阅类型无效');
}

/** 校验单次编辑的编号及布局值，再核对编辑后的完整树。 */
export function normalizeV3Changes(kind, v3, changes) {
  const review = normalizeV3Review(kind, v3, v3?.engine);
  if (changes === undefined) return [];
  if (!Array.isArray(changes) || changes.length > MAX_NODES) throw new WorkflowError('V2 修改列表无效');
  const current = new Map((kind === 'layout' ? review.nodes : review.elements).map((entry) => [entry.id, entry]));
  const seen = new Set();
  const normalized = changes.map((change) => {
    object(change, 'V2 修改项');
    const id = uniqueId(change.id, seen, '修改项标识');
    if (!current.has(id)) throw new WorkflowError(`修改项不存在：${id}`);
    if (kind === 'decomposition' && change.action === 'edit') {
      if (change.description === undefined && change.bounds === undefined) throw new WorkflowError('拆解修改必须包含说明或区域');
      if (change.bounds !== undefined && current.get(id).bounds === undefined) throw new WorkflowError('当前拆解项没有可调整的区域');
      // 说明是可选字段，清空表示移除说明，区域和编号仍然保留。
      const description = change.description;
      if (description !== undefined && (typeof description !== 'string' || description.length > 4000)) {
        throw new WorkflowError('修改说明必须是至多 4000 字的文本');
      }
      return { id, action: 'edit',
        ...(description === undefined ? {} : { description: description.trim() }),
        ...(change.bounds === undefined ? {} : { bounds: bounds(change.bounds, review.canvas, current.get(id).dialogBackdrop) }) };
    }
    if (kind === 'decomposition' && change.action === 'delete') return { id, action: 'delete' };
    if (kind === 'layout' && change.action === 'layout') {
      return { id, action: 'layout', ...layoutValues(change, review.engine, current.get(id)) };
    }
    throw new WorkflowError('V2 修改动作无效');
  });
  // 留出决定元数据和 JSON 格式化空间，避免正常的收据超过 1 MB。
  if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') > MAX_CHANGE_BYTES) {
    throw new WorkflowError('V2 修改内容超出允许大小');
  }
  if (kind === 'layout') {
    const replacements = new Map(normalized.map(({ id, action, ...values }) => [id, values]));
    validateTree(review.nodes.map((node) => ({ ...node, ...replacements.get(node.id) })), review.canvas);
  }
  return normalized;
}
