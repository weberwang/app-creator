import { posix } from 'node:path';
import { readReference, WorkflowError } from './io.mjs';
import { imageType } from './stage5-review-records.mjs';
import { validPngStructure } from './target-records.mjs';

/** 视角属于候选身份，可调参数只描述选定视角内的行为。 */
const planarViews = ['侧视', '正俯视', '四分之三', '等距', '固定正面'];
const spatialViews = ['第一人称', '第三人称', '越肩', '俯视', '斜俯视', '等距', '固定', '自由'];
const planarKeys = ['运动', '朝向与镜像', '镜头移动'];
const spatialKeys = ['投影', '镜头行为', '角度与距离', '操作权限'];
/** 送审和提交共用候选标识约束，避免提交描述接受不可能出现在清单中的 ID。 */
const candidateId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
/** 同一候选按用途冻结图件，清单中对象键的书写顺序不影响展示顺序。 */
const imageLabels = ['主图', '朝向', '遮挡', '缩放', '切换'];
const imageTypes = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp']]);
const imageLimit = 2 * 1024 * 1024;
const totalLimit = 8 * 1024 * 1024;

/** 未知字段可能是误填的场景、评分或预选，不能静默丢弃。 */
function fields(value, names, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (names && Object.keys(value).some(key => !names.includes(key)))) {
    throw new WorkflowError(label + '字段无效' + (names ? '，只能使用 ' + names.join('、') : ''));
  }
}

/** 全文占位会使决定失去依据；只在可明确关闭的参数中接受“无”。 */
function detail(value, label, allowNone = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || value.length > 500 || /[\0\uFFFD]/u.test(value) || Buffer.from(value).toString() !== value
    || /^(?:[-—…./？?]+|暂无|待定|未定|待确认|待填写|待补充|不适用|占位|同上|略|TODO|TBD|N\/?A|null|<[^>]+>)[。.！!]?$/iu.test(text)
    || (!allowNone && /^无[。.！!]?$/u.test(text))) {
    throw new WorkflowError(label + '须填写具体文本，最多 500 字');
  }
  return text;
}

/** 复合镜头可在同一维度切换；跨维度时必须同时有平面与立体两种视角。 */
function checkView(view, dimension) {
  const modes = view.split('+');
  const custom = /^自定义（([^（）]+)）$/u;
  const dimensions = modes.map(mode => {
    const name = custom.exec(mode)?.[1];
    if (name) detail(name, '自定义视角名称');
    return [Boolean(name) || planarViews.includes(mode), Boolean(name) || spatialViews.includes(mode)];
  });
  if (new Set(modes).size !== modes.length || dimensions.some(([planar, spatial]) =>
    dimension === '2d' ? !planar : dimension === '3d' ? !spatial : !planar && !spatial)
    || (dimension === 'hybrid' && (modes.length < 2 || !dimensions.some(([planar]) => planar)
      || !dimensions.some(([, spatial]) => spatial)))) {
    throw new WorkflowError('视角「' + view + '」重复或与 ' + dimension + ' 维度不符，多个视角用 + 连接');
  }
}

/** 只读头部与容器边界，不分析图像内容。帧尺寸后还须有扫描数据及结束标记。 */
function jpegDimensions(bytes) {
  if (bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return;
  let frame;
  for (let offset = 2; offset + 4 <= bytes.length;) {
    if (bytes[offset] !== 0xff) return;
    while (bytes[offset] === 0xff) offset++;
    if (offset + 3 > bytes.length) return;
    const marker = bytes[offset++];
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length >= bytes.length - 2) return;
    if (marker === 0xda) return length >= 8 ? frame : undefined;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 11 || frame) return;
      frame = [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
}

/** WebP 扩展头还需真实静态帧，避免用空画布或动画冒充视角示意图。 */
function webpDimensions(bytes) {
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) return;
  let frame, canvas;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return;
    const type = bytes.toString('latin1', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + length + (length % 2);
    if (offset > bytes.length || type === 'ANIM' || type === 'ANMF') return;
    if (type === 'VP8X') {
      if (length !== 10 || start !== 20 || (bytes[start] & 2)) return;
      canvas = [1 + bytes.readUIntLE(start + 4, 3), 1 + bytes.readUIntLE(start + 7, 3)];
    } else if (type === 'VP8L') {
      if (frame || length <= 5 || bytes[start] !== 0x2f) return;
      const bits = bytes.readUInt32LE(start + 1);
      frame = [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)];
    } else if (type === 'VP8 ') {
      if (frame || length <= 10 || bytes.readUIntBE(start + 3, 3) !== 0x9d012a) return;
      frame = [bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff];
    }
  }
  if (frame && (!canvas || (frame[0] === canvas[0] && frame[1] === canvas[1]))) return frame;
}

/** 扩展名、文件签名和结构须一致，压缩体积很小的超大画布同样拒收。 */
function checkImage(bytes, type, path) {
  if (imageType(bytes) !== type) throw new WorkflowError('视角图扩展名与签名不符：' + path);
  let size;
  if (type === 'image/png' && validPngStructure(bytes)) size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (type === 'image/jpeg') size = jpegDimensions(bytes);
  if (type === 'image/webp') size = webpDimensions(bytes);
  if (!size?.[0] || !size[1] || size[0] * size[1] > 40_000_000) {
    throw new WorkflowError('视角图结构不完整或像素超限：' + path);
  }
}

/** 初次送审检查实际图件。批准后只核对历史引用身份，工程采用的是已选镜头和参数。 */
function imageReader(root, approvedRefs) {
  const seen = [];
  let total = 0;
  return path => {
    const type = typeof path === 'string' && imageTypes.get(posix.extname(path).toLowerCase());
    if (!type || /[:?#\\\0]/u.test(path) || posix.isAbsolute(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new WorkflowError('视角图须使用项目内 PNG、JPEG 或 WebP 文件路径');
    }
    if (approvedRefs !== undefined) {
      if (approvedRefs[seen.length]?.path !== path || seen.includes(path)) throw new WorkflowError('游戏视角候选图片已变化，须核对签署依据');
      seen.push(path);
      return { ref: { path } };
    }
    const file = readReference(root, path, new Set(), imageLimit);
    if (!file || file.path !== path || file.bytes.length > imageLimit) {
      throw new WorkflowError('视角图路径无效、文件不存在或超过 2 MiB：' + path);
    }
    total += file.bytes.length;
    if (total > totalLimit) throw new WorkflowError('本次视角图总量超过 8 MiB');
    if (seen.some(bytes => bytes.equals(file.bytes))) throw new WorkflowError('不同视角或用途的图片不能重复：' + path);
    seen.push(file.bytes);
    checkImage(file.bytes, type, path);
    return { bytes: file.bytes, type, ref: { path } };
  };
}

/** 每项至少有一张主图，具体数量和次序由调用方与原始清单比对。 */
export function assertCameraRefs(root, refs) {
  if (!Array.isArray(refs) || refs.length < 2 || refs.length > 4 * imageLabels.length) throw new WorkflowError('视角图引用列表无效');
  const read = imageReader(root);
  for (const ref of refs) {
    fields(ref, ['path'], '视角图引用');
    read(ref.path);
  }
}

/** 可按项目细化中文参数；回读时按原始键顺序重建，避免提交顺序影响确认文本。 */
function settingsFor(value, dimension, view, original) {
  const keys = original && Object.keys(original);
  fields(value, keys, '视角参数');
  const names = keys ?? Object.keys(value);
  const required = ['显示范围', '遮挡'];
  if (dimension !== '3d') required.push(...(view === '固定正面' ? ['镜头移动'] : planarKeys));
  if (dimension !== '2d') required.push(...spatialKeys);
  if (view.includes('+') || Object.hasOwn(value, '切换') || Object.hasOwn(value, '恢复')) required.push('切换', '恢复');
  for (const name of required) {
    if (!Object.hasOwn(value, name)) throw new WorkflowError('视角参数缺少「' + name + '」');
  }
  if (names.length > 20) throw new WorkflowError('视角参数最多填写 20 项');
  return Object.fromEntries(names.map(name => {
    if (!/^[\p{Script=Han}A-Za-z0-9]{1,24}$/u.test(name) || !/\p{Script=Han}/u.test(name) || name.includes('视角')) {
      throw new WorkflowError('视角参数须用中文命名且不能改写视角：' + name);
    }
    return [name, detail(value[name], '视角参数「' + name + '」', ['遮挡', '缩放', '切换', '恢复'].includes(name))];
  }));
}

/** 修改参数可能让原有简单方案需要新图，确认时依然要核对实际展示过的用途。 */
function checkEvidence({ label, view, settings }, labels) {
  const required = ['主图'];
  if (!['无', '无遮挡'].includes(settings.遮挡) && !settings.遮挡.includes('不影响操作')) required.push('遮挡');
  if (settings.缩放 && !['无', '不缩放', '禁用', '关闭', '固定'].includes(settings.缩放)) required.push('缩放');
  const switches = settings.切换 && !['无', '不切换', '禁用', '关闭', '固定'].includes(settings.切换);
  if ((view.includes('+') && !switches) || (switches && settings.恢复 === '无')) {
    throw new WorkflowError('「' + label + '」须明确视角切换与恢复规则');
  }
  if (switches) required.push('切换');
  for (const name of required) {
    if (!labels.includes(name)) throw new WorkflowError('「' + label + '」缺少' + name + '图，请补图后重新送审');
  }
}

/** 每组图片只对应同一候选，列表上只声明一次场景，防止不同候选偷偷改用其他玩法状态。 */
function readCandidate(item, dimension, used, read, refs, preview) {
  fields(item, ['id', 'label', 'view', 'benefit', 'risk', 'controls', 'cost', 'settings', 'images'], '游戏视角候选');
  const { id, images = {} } = item;
  if (typeof id !== 'string' || !candidateId.test(id) || used.ids.has(id)) {
    throw new WorkflowError('游戏视角候选 ID 无效或重复');
  }
  const label = detail(item.label, '视角方案名');
  // 候选名要与工坊评分项按原文关联，不能允许评分侧无法收录的多行或内嵌数据。
  if (label.length > 120 || /^data:|[\x00-\x1f\x7f]/iu.test(label)) {
    throw new WorkflowError('视角方案名须为单行短文本，最多 120 字');
  }
  const view = detail(item.view, '视角名称');
  checkView(view, dimension);
  const settings = settingsFor(item.settings, dimension, view);
  // 同一视角可用不同镜头参数对比，换标题重报同一组参数不构成独立候选。
  const identity = JSON.stringify([view, Object.entries(settings).sort()]);
  if (used.labels.has(label) || used.plans.has(identity)) throw new WorkflowError('游戏视角候选名称或方案重复');
  used.ids.add(id);
  used.labels.add(label);
  used.plans.add(identity);
  const candidate = {
    id, label, view, benefit: detail(item.benefit, '视角收益'), risk: detail(item.risk, '视角风险'),
    controls: detail(item.controls, '操作方式'), cost: detail(item.cost, '实现成本'), settings,
  };
  fields(images, imageLabels, '视角图片');
  checkEvidence(candidate, Object.keys(images));
  candidate.images = imageLabels.filter(name => Object.hasOwn(images, name)).map(name => {
    const { bytes, type, ref } = read(images[name]);
    refs.push(ref);
    // 阶段推进只需判断专图是否展示过，省去重复编码和传递图片的开销。
    return { label: name, ...(preview && { src: 'data:' + type + ';base64,' + bytes.toString('base64') }) };
  });
  return candidate;
}

/** 只解析本轮送审的 JSON 原文，图片由控制器在同一次读取中产生预览和登记路径。 */
export function readGameCamera(root, text, { preview = true, approvedRefs } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 64 * 1024) throw new WorkflowError('游戏视角清单须为 64 KiB 以内的 JSON 文本');
  let source;
  try { source = JSON.parse(text.replace(/^\uFEFF/u, '')); }
  catch { throw new WorkflowError('游戏视角清单须为有效 JSON'); }
  fields(source, ['dimension', 'scene', 'recommendedIds', 'reason', 'specified', 'candidates'], '游戏视角清单');
  const { dimension, recommendedIds } = source;
  if (!['2d', '3d', 'hybrid'].includes(dimension)) throw new WorkflowError('游戏视角维度须为 2d、3d 或 hybrid');
  const scene = detail(source.scene, '共同场景和玩法状态');
  const reason = detail(source.reason, '视角推荐理由');
  const specified = source.specified === undefined ? undefined : detail(source.specified, '用户指定依据');
  if (!Array.isArray(source.candidates) || source.candidates.length < 2 || source.candidates.length > 4) {
    throw new WorkflowError('游戏视角须提供 2 至 4 个候选');
  }
  if (!Array.isArray(recommendedIds) || recommendedIds.length < 2) {
    throw new WorkflowError('请至少推荐两个游戏视角，补充第二项推荐');
  }
  if (new Set(recommendedIds).size !== recommendedIds.length) {
    throw new WorkflowError('推荐视角不能重复');
  }
  const used = { ids: new Set(), labels: new Set(), plans: new Set() };
  const cameraRefs = [];
  if (approvedRefs !== undefined && (preview || !Array.isArray(approvedRefs))) throw new WorkflowError('视角图历史引用只能用于已批准方案回读');
  const read = imageReader(root, approvedRefs);
  const candidates = source.candidates.map(item => readCandidate(item, dimension, used, read, cameraRefs, preview));
  if (approvedRefs && approvedRefs.length !== cameraRefs.length) throw new WorkflowError('视角图数量与签署记录不符');
  // 按清单中的推荐顺序呈现，推荐顺序不决定用户选中的主视角。
  const recommendations = recommendedIds.map(id => {
    const choice = candidates.find(item => item.id === id);
    if (!choice) throw new WorkflowError('推荐视角不在本轮候选中');
    return '「' + choice.label + '」（' + choice.view + '）';
  });
  const camera = { dimension, scene, recommendedIds, reason, ...(specified && { specified }), candidates };
  const options = candidates.map(({ id, label }) => ({ id, label }));
  const reviewText = '共同场景：' + scene + '\n\n' + (specified ? '用户指定：' + specified + '\n\n' : '')
    + '推荐' + recommendations.join('、') + '。' + reason;
  return { reviewText, options, camera, cameraRefs };
}

/** 主视角和附加视角均提交完整参数，具体键名取决于所选候选。 */
const settingsSchema = {
  type: 'object', minProperties: 1, maxProperties: 20,
  additionalProperties: { type: 'string', minLength: 1, maxLength: 500 },
};

/** 逐项绑定各自的参数和专图，防止借用其他候选的图件通过校验。 */
function confirmedSettings(value, camera, choice) {
  const settings = settingsFor(value, camera.dimension, choice.view, choice.settings);
  checkEvidence({ ...choice, settings }, choice.images.map(image => image.label));
  return settings;
}

/** 描述只采纳最终提交的参数，按清单中的原键顺序列出。 */
function describeSettings(settings) {
  return Object.entries(settings).map(([name, value]) => name + '：' + value).join('，');
}

/** 提交只允许选中候选和调整该项展示的参数，视角与图片均从本轮材料恢复。 */
export const cameraSelection = {
  schema: {
    type: 'object', additionalProperties: false, required: ['settings'],
    properties: {
      settings: settingsSchema,
      additionalViews: {
        type: 'array', minItems: 1, maxItems: 3, uniqueItems: true,
        items: {
          type: 'object', additionalProperties: false, required: ['id', 'settings'],
          properties: { id: { type: 'string', pattern: candidateId.source }, settings: settingsSchema },
        },
      },
    },
  },
  /** 主视角必须显式选择，附加视角按送审次序恢复，确保不同勾选顺序得到相同凭据。 */
  normalize(value, { variant, decision, selectedId }) {
    const camera = variant.camera;
    if (decision !== 'APPROVED' || !camera) {
      if (value !== undefined || selectedId !== undefined) throw new WorkflowError('此决定不接受游戏视角选择');
      return;
    }
    const choice = camera.candidates.find(({ id }) => id === selectedId);
    if (!choice) throw new WorkflowError('请选择本轮有效的游戏视角');
    fields(value, ['settings', 'additionalViews'], '视角决定');
    const settings = confirmedSettings(value.settings, camera, choice);
    if (value.additionalViews === undefined) return { settings };
    if (!Array.isArray(value.additionalViews) || !value.additionalViews.length || value.additionalViews.length > 3) {
      throw new WorkflowError('附加视角须提供 1 至 3 项，仅选主视角时请省略');
    }
    const submitted = new Map();
    for (const item of value.additionalViews) {
      fields(item, ['id', 'settings'], '附加视角');
      if (item.id === selectedId || submitted.has(item.id)) throw new WorkflowError('附加视角不能与主视角或其他已选视角重复');
      submitted.set(item.id, item.settings);
    }
    const additionalViews = camera.candidates.filter(item => submitted.has(item.id)).map(item => ({
      id: item.id, settings: confirmedSettings(submitted.get(item.id), camera, item),
    }));
    if (additionalViews.length !== submitted.size) throw new WorkflowError('附加视角不在本轮候选中');
    return { settings, additionalViews };
  },
  /** 确认凭据使用校验过的最终参数，供阶段推进时逐项复核。 */
  describe({ settings, additionalViews = [] }, camera) {
    const lines = [describeSettings(settings)];
    for (const item of additionalViews) {
      const choice = camera.candidates.find(candidate => candidate.id === item.id);
      lines.push('附加视角：' + choice.label + '（' + choice.view + '）', describeSettings(item.settings));
    }
    return lines.join('\n');
  },
};
