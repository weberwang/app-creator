import { WorkflowError } from './io.mjs';
import { regionKey } from './target-measurements.mjs';
import { requireEqual, saveTargetPng, targetPng } from './target-records.mjs';
import { digest } from './stage5-review-records.mjs';
import { requireText } from './validation.mjs';

/** 用户只补充视觉取舍，组件、状态、原图与附件均由冻结记录确定。 */
function editInstructions(task, measured) {
  const { production, artTarget, layering, name } = task;
  const { material, lighting, state, referenceEdit, background, backgroundLayer } = production;
  const edit = referenceEdit === undefined ? {
    preserve: [artTarget + '的原有轮廓、朝向、色彩和固定细节', material, lighting, state],
    remove: ['定位标记及相邻物体', '独立文字、数字及其投影',
      ...(layering?.mode === 'layer' ? ['同一组件的其他图层'] : []),
      ...(production.transparent ? ['主体之外的背景'] : [])],
    fill: background?.decomposition?.fill ?? backgroundLayer?.fill
      ?? '仅沿周围已有的颜色、纹理与光照连续补全遮挡处和断开的边缘，未知结构须先补设计依据',
  } : referenceEdit;
  const label = name + ' production.referenceEdit';
  if (!edit || typeof edit !== 'object' || Array.isArray(edit)
      || Object.keys(edit).some(key => !['preserve', 'remove', 'fill', 'aspectRatio'].includes(key))) {
    throw new WorkflowError(label + ' 只允许 preserve、remove、fill 和 aspectRatio');
  }
  for (const key of ['preserve', 'remove']) {
    if (!Array.isArray(edit[key]) || !edit[key].length) throw new WorkflowError(label + '.' + key + ' 须为非空数组');
    for (const text of edit[key]) requireText(text, label + '.' + key);
  }
  requireText(edit.fill, label + '.fill');
  // 未测得主体时，原图布局框只能提供构图比例，不能充当已测的主体边界。
  const box = measured.subjectBounds ?? measured.bounds;
  const aspectRatio = edit.aspectRatio === undefined ? box.width / box.height : edit.aspectRatio;
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) throw new WorkflowError(label + '.aspectRatio 须为正数');
  return { ...edit, aspectRatio };
}

/** 为裁片留出上下文，只在原件边缘处截断，定位线永不写入裁片。 */
function cropBounds({ x, y, width, height }, size) {
  const extra = Math.max(2, Math.ceil(Math.min(width, height) / 10));
  const left = Math.max(0, x - extra), top = Math.max(0, y - extra);
  return { x: left, y: top, width: Math.min(size.width, x + width + extra) - left,
    height: Math.min(size.height, y + height + extra) - top };
}

/** 同状态有邻近、遮挡或尺寸相近的可见对象时额外定位，互斥状态之间不比较距离。 */
function needsLocator(task, baseline, crop) {
  if (task.layering?.mode === 'layer') return true;
  const { width, height } = task.region.bounds;
  for (const other of baseline.regions.values()) {
    if (other.stateId !== task.region.stateId || other.id === task.componentId) continue;
    const b = other.sourceBounds;
    if (b.x <= crop.x + crop.width && b.y <= crop.y + crop.height
        && b.x + b.width >= crop.x && b.y + b.height >= crop.y) return true;
    if (other.role === 'asset' && Math.abs(width - b.width) <= width / 4 && Math.abs(height - b.height) <= height / 4) return true;
  }
  return false;
}

/** 派工和回读共用同一套图序；整幅参考已是局部原件时不再附一张重复裁片。 */
export function planReferenceEdit(task, baseline, sourceSize) {
  if (task.production.method !== 'direct-image-generation') return task;
  const { componentId, artTarget, region, masterRef, production } = task;
  const measured = baseline.regions.get(regionKey(region.stateId, componentId));
  const referenceEdit = editInstructions(task, measured);
  const { preserve, remove, fill, aspectRatio } = referenceEdit;
  const { x, y, width, height } = region.bounds;
  const ratioLabel = measured.subjectBounds || production.referenceEdit?.aspectRatio ? '主体' : '原稿参考区';
  // 根组件名可能含完整按钮文案，单独的底板只描述所需图层，避免误触整屏绘制要求。
  const editPrompt = '编辑' + region.stateId + '状态的指定对象，仅输出' + artTarget
    + '。原图目标左上角为（' + x + '，' + y + '），范围为' + width + '×' + height + '像素。'
    + ratioLabel + '宽高比约为' + Number(aspectRatio.toPrecision(6)) + '∶1，保留' + preserve.join('、')
    + '。移除' + remove.join('、') + '。' + fill + '。保持轮廓完整，不新增图案、文字、投影或定位标记。'
    + (production.transparent ? '主体外透明。' : '输出不透明。');
  const crop = cropBounds(region.bounds, sourceSize);
  const partial = width !== sourceSize.width || height !== sourceSize.height;
  const cropped = crop.width !== sourceSize.width || crop.height !== sourceSize.height;
  const variant = masterRef.path !== region.imageRef.path;
  const references = [{ id: 'master', role: variant || cropped ? 'context' : 'source-target',
    purpose: variant ? '完整主稿只供整体光照和风格对照，不能替代差异态' : '完整主稿用于确认对象身份、构图和光照', imageRef: masterRef }];
  if (variant) references.push({ id: 'variant', role: cropped ? 'context' : 'source-target',
    purpose: '以此差异稿中的' + region.stateId + '状态为准', imageRef: region.imageRef });
  if (partial && needsLocator(task, baseline, crop)) references.push({ id: 'locator', role: 'locator',
    purpose: '红框只定位' + artTarget + '，不得绘制框线或其他标记', bounds: region.bounds });
  if (cropped) references.push({ id: 'crop', role: 'source-target',
    purpose: '以同源局部原图为主要依据，提取' + artTarget + '的轮廓、材质与细节', bounds: crop });
  return { ...task, production: { ...production, referenceEdit }, editPrompt, references };
}

/** 路径由原图、状态、组件、取景和实际字节共同决定，防止同尺寸的相邻组件串图。 */
function derivativeName(task, row, sha256) {
  const key = JSON.stringify([task.componentId, task.region, row.id, row.bounds, sha256]);
  return row.id + '-' + digest(key).slice(0, 24) + '.png';
}

/** 在原件副本上标出框外四条边，碰到画布边缘时只绘制仍可见的部分。 */
function locatorLines({ x, y, width, height }, size) {
  const thickness = Math.max(2, Math.ceil(Math.min(size.width, size.height) / 350));
  const lines = [];
  /** 先裁到原图范围再交给 sharp，贴边目标不能用向内移动的线条遮挡主体。 */
  function line(x1, y1, x2, y2) {
    const left = Math.max(0, x1), top = Math.max(0, y1);
    const w = Math.min(x2, size.width) - left, h = Math.min(y2, size.height) - top;
    if (w > 0 && h > 0) lines.push({ left, top,
      input: { create: { width: w, height: h, channels: 4, background: '#ff203e' } } });
  }
  const right = x + width, bottom = y + height;
  line(x - thickness, y - thickness, right + thickness, y);
  line(x - thickness, bottom, right + thickness, bottom + thickness);
  line(x - thickness, y, x, bottom);
  line(right, y, right + thickness, bottom);
  return lines;
}

/** 一次只解码一份原件。整稿复用直接沿用原任务的附件，不再派图或复制原件。 */
export async function saveReferenceImages(repo, directory, tasks, inherited) {
  for (const [index, task] of tasks.entries()) {
    if (!task.references) continue;
    if (inherited) {
      checkReferenceImages(repo, task, inherited[index]);
      continue;
    }
    let bytes;
    for (const row of task.references) {
      if (!row.imageRef) {
        const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
        bytes ??= targetPng(repo, task.region.imageRef, task.name + ' 参考原件');
        const image = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' });
        const { x, y, width, height } = row.bounds;
        if (row.id === 'crop') image.extract({ left: x, top: y, width, height });
        else image.composite(locatorLines(row.bounds, { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }));
        const png = await image.png().toBuffer();
        if (png.length > 16 * 1024 * 1024) throw new WorkflowError(task.name + ' 参考附件超出单图 16 MiB 限制');
        const path = directory + '/assets/references/' + derivativeName(task, row, digest(png));
        row.imageRef = await saveTargetPng(repo, path, png);
      }
      row.ref = row.imageRef.path;
    }
  }
}

/** 只从任务中读回派生图片的引用，原件、裁区、用途、顺序和逐件要求全部按独立标注复算。 */
export function checkReferenceImages(repo, task, stored) {
  if (!task.references) return;
  for (const [index, row] of task.references.entries()) {
    if (!row.imageRef) {
      const ref = stored?.references?.[index]?.imageRef;
      if (typeof ref?.path !== 'string' || !ref.path.endsWith('/assets/references/' + derivativeName(task, row, ref.sha256))) {
        throw new WorkflowError(task.name + ' 参考附件未绑定本轮状态和原稿区域');
      }
      targetPng(repo, ref, task.name + ' 参考附件', row.id === 'crop' ? row.bounds : undefined);
      row.imageRef = ref;
    }
    row.ref = row.imageRef.path;
  }
  requireEqual(stored?.references, task.references, task.name + ' 实际参考图及顺序');
}

/** 工坊候选和独立正式交稿核对同一组实际附件和编辑原文，不能用文件名或文字摘要代替工具输入。 */
export function checkEditReceipt(task, receipt, sourceRef) {
  if (!task.references?.length || !task.editPrompt) throw new WorkflowError(task.componentId + ' 缺少逐件参考编辑任务');
  requireEqual(receipt.referenceRefs, task.references.map(row => row.imageRef), task.componentId + ' 实际参考附件及顺序');
  if (typeof receipt.prompt !== 'string' || !receipt.prompt.includes(task.editPrompt)) {
    throw new WorkflowError(task.componentId + ' 实际提示词须包含本件 editPrompt 原文');
  }
  if (receipt.generationInputs) {
    const input = receipt.generationInputs.references;
    requireEqual(Array.isArray(input) && input.map(row => row?.ref), task.references.map(row => row.ref),
      task.componentId + ' 生图任务参考顺序');
  }
  if (task.references.some(row => row.imageRef.sha256 === sourceRef?.sha256)) {
    throw new WorkflowError(task.componentId + ' 不能用参考附件代替制作原件');
  }
}
