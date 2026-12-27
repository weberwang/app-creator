import { WorkflowError } from './io.mjs';
import { digest } from './stage5-review-records.mjs';
import { PIXEL_LIMIT } from './target-preview-assets.mjs';
import { readTargetJson, requireEqual, saveTargetJson, saveTargetPng, targetPng } from './target-records.mjs';

/** 每份对照须能通过卡片单图上限。状态按序落盘，限制附加文件总量。 */
const IMAGE_LIMIT = 16 * 1024 * 1024;
const TOTAL_LIMIT = 256 * 1024 * 1024;

/** 局部稿落点允许亚像素，最后一步才取整到画布内的像素边界，测量仍保留原始精度。 */
function rasterBounds(frame, viewport) {
  if (!frame) return { x: 0, y: 0, ...viewport };
  const x = Math.min(viewport.width - 1, Math.round(frame.x));
  const y = Math.min(viewport.height - 1, Math.round(frame.y));
  return { x, y, width: Math.max(1, Math.round(frame.x + frame.width) - x),
    height: Math.max(1, Math.round(frame.y + frame.height) - y) };
}

/** 与差异稿相交的共享层也可定位。裁切仅影响对照图的标记坐标，不改写冻结布局。 */
function localComponents(components, stateId, frame) {
  const rows = [];
  for (const { id, name, groupId, role, stateIds, bounds } of components) {
    if (!stateIds.includes(stateId)) continue;
    const x = Math.max(frame.x, bounds.x), y = Math.max(frame.y, bounds.y);
    const width = Math.min(frame.x + frame.width, bounds.x + bounds.width) - x;
    const height = Math.min(frame.y + frame.height, bounds.y + bounds.height) - y;
    if (width > 0 && height > 0) rows.push({ id, name: name ?? id, groupId, role,
      bounds: { x: x - frame.x, y: y - frame.y, width, height } });
  }
  return rows;
}

/** 只从确认过的稿件及独立标注推导顺序与裁区，任何状态名都不进入文件路径。 */
function plans({ brief, design, baseline, layout }) {
  const frames = new Map((baseline?.measurements?.frames ?? []).map(row => [row.stateId, row.bounds]));
  const sources = [{ stateId: brief.stateId, imageRef: design.masterRef }, ...(design.variants ?? [])];
  return sources.map(({ stateId, imageRef }, index) => {
    const bounds = rasterBounds(frames.get(stateId), brief.viewport);
    const components = localComponents(layout.components, stateId, bounds);
    const hasText = layout.components.some(row => row.role === 'text' && row.stateIds.includes(stateId));
    return { index, imageRef, hasText, placement: { stateId, bounds, components } };
  });
}

/** 绑定本轮原稿、标注、正式素材和成图。即使画幅相同，另一批对照也不能直接换入。 */
function stateIndex(context, states) {
  const { steps, design, brief, layout, assets, data } = context;
  const binding = digest(JSON.stringify([steps?.assets?.ref, design.masterRef, design.variants, design.measurementsRef,
    design.designMapping, brief.viewport, brief.safeArea, layout.components, layout.nodes, data.groups, assets, states]));
  return { binding, states };
}

/** 所有派生图都有固定编号，原画幅与正式画幅相同时直接引用已有文件。 */
function filenames(prefix, index) {
  const base = prefix + 'state-' + index;
  return { source: base + '-source.png', material: base + '-material.png',
    assembled: index ? base + '-assembled.png' : prefix + 'assembled.png' };
}

/** 按状态流式存储三栏资料，不为每个组件复制整套图片。 */
export function statePreviewWriter(repo, directory, context) {
  const rows = plans(context);
  const states = [];
  const prefix = directory + '/preview/';
  let total = 0;
  /** 每个新增文件先检查大小，避免落盘无法在 V4 回读的成品。 */
  async function save(path, bytes) {
    total += bytes.length;
    if (bytes.length > IMAGE_LIMIT || total > TOTAL_LIMIT) {
      throw new WorkflowError('V2.4 状态对照超过单图 16 MiB 或总计 256 MiB 上限');
    }
    return saveTargetPng(repo, path, bytes);
  }
  /** 主稿采用原有居中等比映射，局部稿使用已确认的落点和同尺度裁区。 */
  async function write(sharp, stateId, { assembled, material }) {
    const { index, placement, imageRef } = rows[states.length];
    requireEqual(stateId, placement.stateId, 'V2.4 合成状态');
    const { x, y, width, height } = placement.bounds;
    const names = filenames(prefix, index);
    const original = targetPng(repo, imageRef, 'V2.4 局部对照原稿');
    const sourceRef = original.readUInt32BE(16) === width && original.readUInt32BE(20) === height ? imageRef
      : await save(names.source, await sharp(original, { limitInputPixels: PIXEL_LIMIT })
        .resize({ width, height, fit: 'contain', background: '#00000000' }).png().toBuffer());
    /** 先按完整层序合成，再裁局部，避免漏掉跨越差异稿边缘的装饰和遮挡。 */
    const crop = bytes => width === context.brief.viewport.width && height === context.brief.viewport.height
      ? bytes : sharp(bytes).extract({ left: x, top: y, width, height }).png().toBuffer();
    const assembledRef = await save(names.assembled, await crop(assembled));
    const materialRef = material === assembled ? assembledRef : await save(names.material, await crop(material));
    states.push({ ...placement, sourceRef, materialRef, assembledRef });
  }
  /** 只在所有状态成功落盘后签发清单，未完成的步骤不能进入冻结链。 */
  async function finish() {
    requireEqual(states.length, rows.length, 'V2.4 合成状态数量');
    const statePreviewsRef = await saveTargetJson(repo, prefix + 'states.json', stateIndex(context, states));
    return { assembledPreviewRef: states[0].assembledRef, statePreviewsRef };
  }
  return { write, finish };
}

/** 冻结及卡片读取均复核状态、坐标、文件内容与签发目录，禁止用其他同尺寸图替换某一栏。 */
export function checkStatePreviews(repo, context, preview = context.steps.preview.result) {
  const { statePreviewsRef, assembledPreviewRef } = preview;
  const label = 'V2.4 状态局部对照';
  const prefix = assembledPreviewRef.path.replace(/assembled\.png$/u, '');
  requireEqual(statePreviewsRef?.path, prefix + 'states.json', label + '索引路径');
  const index = readTargetJson(repo, statePreviewsRef, label);
  const rows = plans(context);
  if (!Array.isArray(index?.states) || rows.length !== index.states.length) throw new WorkflowError(label + '状态缺失或重复');
  requireEqual(index, stateIndex(context, index.states), label + '来源及图片版本');
  let total = 0;
  for (const { index: number, placement, imageRef, hasText } of rows) {
    const { sourceRef, materialRef, assembledRef, ...actual } = index.states[number];
    requireEqual(actual, placement, label + '状态和定位');
    const names = filenames(prefix, number);
    /** 文件名和状态位置一起冻结，即使摘要相同也不能挪用其他状态的记录。 */
    function verify(ref, path) {
      requireEqual(ref?.path, path, label + '文件路径');
      total += targetPng(repo, ref, label, placement.bounds).length;
      if (total > TOTAL_LIMIT) throw new WorkflowError(label + '文件总量超过 256 MiB');
    }
    const original = targetPng(repo, imageRef, label + '原稿');
    if (original.readUInt32BE(16) === placement.bounds.width && original.readUInt32BE(20) === placement.bounds.height) {
      requireEqual(sourceRef, imageRef, label + '原稿');
    } else verify(sourceRef, names.source);
    if (!number) requireEqual(assembledRef, assembledPreviewRef, label + '代表状态');
    verify(assembledRef, names.assembled);
    if (hasText) verify(materialRef, names.material);
    else requireEqual(materialRef, assembledRef, label + '无字组合');
  }
}
