import { mapDesignRect } from '../../../app-domain-toolkit/scripts/visual/design-size.mjs';
import { WorkflowError } from './io.mjs';
import { readTargetJson, requireEqual, saveTargetJson, saveTargetPng, targetPng } from './target-records.mjs';
import { requireText } from './validation.mjs';

/** 状态和组件标识可能包含分隔符，联合键保留二者的边界。 */
export function regionKey(stateId, id) {
  return JSON.stringify([stateId, id]);
}

/** 局部差异稿必须显式标明落点，无法通过完整画布反推局部稿的位置。 */
function imageFrames(repo, brief, design, frames) {
  const mappings = new Map([[brief.stateId, design.designMapping]]);
  if (!Array.isArray(frames)) throw new WorkflowError('差异稿 frames 须为数组');
  const targets = new Map(frames.map(row => [row?.stateId, row?.bounds]));
  if (targets.size !== frames.length) throw new WorkflowError('差异稿 frames 状态重复');
  for (const { stateId, imageRef } of design.variants) {
    const bytes = targetPng(repo, imageRef, '测量差异稿');
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    const { viewport } = brief;
    const frame = targets.has(stateId) ? targets.get(stateId)
      : width === viewport.width && height === viewport.height ? { x: 0, y: 0, width, height } : null;
    if (!validRect(frame, viewport) || Math.abs(frame.width / width - frame.height / height) > 1e-6) {
      throw new WorkflowError(stateId + ' 差异稿须在 frames 填写设计视口内等比的放置区域');
    }
    targets.delete(stateId);
    mappings.set(stateId, { frame, sourceSize: { width, height } });
  }
  if (targets.size) throw new WorkflowError('frames 只能指定已交付的差异稿');
  return mappings;
}

/** 标注使用原图的实际像素坐标，允许设计工具输出亚像素边界。 */
function validRect(rect, size) {
  return [rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite)
    && rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0
    && rect.x + rect.width <= size.width && rect.y + rect.height <= size.height;
}

/** 在最后比对时再取容差，避免逐个组件向内取整后改变净距。 */
function project(mapping, rect, id) {
  if (!validRect(rect, mapping.sourceSize)) throw new WorkflowError(id + ' 独立标注须位于原图内');
  if (!mapping.frame) return mapDesignRect(mapping, rect);
  const { frame, sourceSize } = mapping;
  const scale = frame.width / sourceSize.width;
  return { x: frame.x + rect.x * scale, y: frame.y + rect.y * scale, width: rect.width * scale, height: rect.height * scale };
}

/** 所有参考值只由 V2.1 的原件和标注产生，不读取布局、预览或运行节点。 */
export function projectMeasurements(repo, brief, design, input) {
  if (!['annotation', 'design-export'].includes(input?.source) || !Array.isArray(input.regions)
      || !input.regions.length || input.regions.length > 10000) {
    throw new WorkflowError('V2.1 须提交独立 measurements，包含 source 和原稿 regions');
  }
  const mappings = imageFrames(repo, brief, design, input.frames ?? []);
  const regions = new Map(), states = new Set();
  for (const row of input.regions) {
    const { id, role, stateId, bounds, visibleBounds, pendingReason, value } = row ?? {};
    requireText(id, '标注组件 id');
    const key = regionKey(stateId, id);
    const mapping = mappings.get(stateId);
    if (!mapping || regions.has(key) || !['solid', 'asset', 'text'].includes(role)) {
      throw new WorkflowError(id + ' 标注重复、角色错误或没有对应状态的原稿');
    }
    if (role === 'text') requireText(value, id + ' 原稿文案');
    const box = project(mapping, bounds, id);
    // 满幅背景和蒙版在设备上还要覆盖原稿等比映射的留边。仅原图完整覆盖时允许这一约束。
    if (row.fullBleed !== undefined && (row.fullBleed !== true || role === 'text' || stateId !== brief.stateId
        || bounds.x || bounds.y || bounds.width !== mapping.sourceSize.width || bounds.height !== mapping.sourceSize.height
        || visibleBounds !== undefined || pendingReason !== undefined)) {
      throw new WorkflowError(id + ' fullBleed 仅适用于完整覆盖原图的主稿底层');
    }
    if (row.fullBleed) Object.assign(box, { x: 0, y: 0, ...brief.viewport });
    if (visibleBounds !== undefined && !validRect(visibleBounds, mapping.sourceSize)) throw new WorkflowError(id + ' 无效可见标注');
    if (pendingReason !== undefined) {
      requireText(pendingReason, id + ' 可见边界待核对原因');
      if (visibleBounds !== undefined || role === 'solid') throw new WorkflowError(id + ' 不能同时声明已知和未知边界');
    }
    // 未知可见范围仍要求有位置和尺寸基准，且始终在 V4 列为待核对。
    const visible = pendingReason ? null : visibleBounds ? project(mapping, visibleBounds, id) : box;
    if (visible && (visible.x < box.x - 1e-6 || visible.y < box.y - 1e-6
      || visible.x + visible.width > box.x + box.width + 1e-6 || visible.y + visible.height > box.y + box.height + 1e-6)) {
      throw new WorkflowError(id + ' 可见标注越出原稿布局框');
    }
    const { subjectBounds, subjectAlpha, hitBounds, typography, critical } = row;
    if (critical !== undefined && typeof critical !== 'boolean') throw new WorkflowError(id + ' critical 须为布尔值');
    // 关键层若受阴影干扰，仍可使用独立主体标注；不允许仅填待核对原因跳过全部基准。
    if (critical && pendingReason && !subjectBounds) throw new WorkflowError(id + ' 关键组件缺少独立主体范围');
    const subject = subjectBounds && project(mapping, subjectBounds, id);
    const outer = visible ?? box;
    if (subjectBounds !== undefined || subjectAlpha !== undefined) {
      if (!subject || role === 'solid' || !Number.isInteger(subjectAlpha) || subjectAlpha < 1 || subjectAlpha > 255
          || subject.x < outer.x - 1e-6 || subject.y < outer.y - 1e-6
          || subject.x + subject.width > outer.x + outer.width + 1e-6
          || subject.y + subject.height > outer.y + outer.height + 1e-6) {
        throw new WorkflowError(id + ' 主体须在可见范围内，且需独立指定 subjectAlpha（1–255）');
      }
    }
    if (typography !== undefined && (role !== 'text' || !typography || typeof typography !== 'object' || Array.isArray(typography))) {
      throw new WorkflowError(id + ' typography 只能用于文字原稿');
    }
    regions.set(key, { id, stateId, role, bounds: box, visibleBounds: visible, pendingReason, value, sourceBounds: bounds,
      critical, subjectBounds: subject, subjectAlpha, typography,
      hitBounds: hitBounds === undefined ? undefined : project(mapping, hitBounds, id) });
    states.add(stateId);
  }
  if (states.size !== mappings.size) throw new WorkflowError('主稿和每张差异稿均须包含独立测量');
  const relations = input.relations ?? [];
  if (!Array.isArray(relations) || relations.length > 20000) throw new WorkflowError('原稿关系须为有效数组');
  const unique = new Set();
  for (const row of relations) {
    const { stateId, from, to, metric } = row ?? {};
    const key = JSON.stringify([stateId, from, to, metric]);
    if (unique.has(key) || from === to || !regions.has(regionKey(stateId, from)) || !regions.has(regionKey(stateId, to))
        || !['gapX', 'gapY', 'centerX', 'centerY', 'widthRatio', 'heightRatio'].includes(metric)) {
      throw new WorkflowError('原稿关系须引用同一状态下两个不同对象和有效指标，不能重复');
    }
    unique.add(key);
  }
  return { regions, relations: adjacentRelations(regions, relations, unique) };
}

/** 自动抽取同一行或列的相邻对象。只比较中心明确共线的非重叠区域，避免把装饰叠层当作等距列表。 */
function adjacentRelations(regions, declared, unique) {
  const result = [...declared];
  for (const [axis, across, size, crossSize] of [['x', 'y', 'width', 'height'], ['y', 'x', 'height', 'width']]) {
    const lines = new Map();
    for (const { stateId, id, bounds } of regions.values()) {
      const line = regionKey(stateId, Math.round(bounds[across] + bounds[crossSize] / 2));
      if (!lines.has(line)) lines.set(line, []);
      lines.get(line).push({ stateId, id, bounds });
    }
    for (const entries of lines.values()) {
      entries.sort((a, b) => a.bounds[axis] - b.bounds[axis]);
      for (let i = 1; i < entries.length; i++) {
        const { id: from, bounds: before, stateId } = entries[i - 1];
        const { id: to, bounds: after } = entries[i];
        if (before[axis] + before[size] > after[axis]) continue;
        const metrics = axis === 'x' ? ['gapX', 'centerY'] : ['gapY', 'centerX'];
        for (const metric of metrics) {
          if (!unique.has(JSON.stringify([stateId, from, to, metric]))) result.push({ stateId, from, to, metric });
        }
      }
    }
  }
  return result;
}

/** 主稿、差异稿、映射与测量共用一份来源身份，不允许套用其他批次的坐标。 */
function identity(brief, design) {
  const { masterRef, variants, designMapping } = design;
  return { masterRef, variants, designMapping, stateId: brief.stateId };
}

/** 重测只纠正几何，保留设计对象、文案和已有关系，禁止把可测项目降为未知。 */
function checkCorrection(before, next) {
  const rows = new Map(next.regions.map(row => [regionKey(row.stateId, row.id), row]));
  if (rows.size !== before.regions.length) throw new WorkflowError('同稿重测不得增删设计对象');
  for (const old of before.regions) {
    const row = rows.get(regionKey(old.stateId, old.id));
    if (!row || old.role !== row.role || old.value !== row.value || old.fullBleed !== row.fullBleed || (!old.pendingReason && row.pendingReason)
        || (old.subjectBounds && !row.subjectBounds) || (old.hitBounds && !row.hitBounds) || (old.critical && !row.critical)) {
      throw new WorkflowError('同稿重测不得换件、改文案或移除已测边界');
    }
    requireEqual(row.typography, old.typography, old.id + ' 已确认的文字样式');
  }
  requireEqual(before.relations ?? [], next.relations ?? [], '重测的关系定义');
}

/** 只在副本上叠加原图坐标，不使用生产布局，也不对截图做像素分析。 */
async function measurementOverlays(repo, directory, brief, design, measurements) {
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  const overlays = [];
  const sources = [{ stateId: brief.stateId, imageRef: design.masterRef }, ...design.variants];
  for (const { stateId, imageRef } of sources) {
    const input = targetPng(repo, imageRef, '标注原件');
    const w = input.readUInt32BE(16), h = input.readUInt32BE(20);
    const marks = [];
    for (const row of measurements.regions) {
      if (row.stateId !== stateId) continue;
      for (const [rect, color] of [[row.bounds, '#00ceff'], [row.visibleBounds, '#ffc42c'],
        [row.subjectBounds, '#59ed48'], [row.hitBounds, '#eb50ee']]) {
        if (!rect) continue;
        marks.push('<rect x="' + rect.x + '" y="' + rect.y + '" width="' + rect.width + '" height="' + rect.height + '" stroke="' + color + '"/>');
      }
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" fill="none" stroke-width="2">' + marks.join('') + '</svg>';
    const bytes = await sharp(input).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
    if (bytes.length > 16 * 1024 * 1024) throw new WorkflowError('原稿标注副本过大，请检查画幅');
    overlays.push({ stateId, imageRef: await saveTargetPng(repo, directory + '/design/marked-' + overlays.length + '.png', bytes) });
  }
  return overlays;
}

/** 首次交稿的标注与设计记录一起签发，后续更正独立存档，保留审批卡绑定的原记录。 */
export async function saveMeasurements(repo, brief, design, directory, spec, previous, revision) {
  const measurements = spec?.measurements;
  projectMeasurements(repo, brief, design, measurements);
  const record = { ...identity(brief, design), measurements };
  if (previous) {
    requireText(spec.reason, '重测原因');
    checkCorrection(previous.measurements, measurements);
    Object.assign(record, { previousRef: design.measurementsRef, reason: spec.reason, revision });
  }
  record.overlays = await measurementOverlays(repo, directory, brief, design, measurements);
  return saveTargetJson(repo, directory + '/design/measurements.json', record);
}

/** 重验到最初的设计交稿记录，复用时沿用原稿已经冻结的测量版本。 */
export function readMeasurements(repo, brief, design) {
  const source = design.sourceGroupsRef ? readTargetJson(repo, design.sourceGroupsRef, '复用测量来源').visualTarget : null;
  const base = identity(brief, design);
  const history = [], visited = new Set();
  let ref = design.measurementsRef, latest, next;
  while (ref) {
    if (visited.has(ref.path)) throw new WorkflowError('原稿测量记录循环');
    visited.add(ref.path);
    const row = readTargetJson(repo, ref, '独立原稿测量');
    const { previousRef, reason, revision, measurements, overlays, ...binding } = row;
    requireEqual(binding, base, '原稿测量来源');
    latest ??= row;
    if (next) checkCorrection(measurements, next);
    if (source && ref.sha256 === source.measurementsRef?.sha256) {
      requireEqual(ref, source.measurementsRef, '原稿复用基准');
      break;
    }
    if (!previousRef) {
      if (source) throw new WorkflowError('复用的测量未追溯至原稿');
      const record = readTargetJson(repo, design.recordRef, '设计交稿测量来源');
      requireEqual(measurements, record.measurements, '原始设计测量');
      break;
    }
    requireText(reason, '重测原因');
    if (!Number.isSafeInteger(revision) || revision <= 0) throw new WorkflowError('重测轮次无效');
    history.push({ cause: 'measurement', reason, revision });
    next = measurements;
    ref = previousRef;
  }
  if (!latest) throw new WorkflowError('缺少独立原稿测量 measurementsRef');
  const states = [brief.stateId, ...design.variants.map(row => row.stateId)];
  requireEqual(latest.overlays?.map(row => row.stateId), states, '原稿标注状态');
  for (const { imageRef } of latest.overlays) targetPng(repo, imageRef, '原稿标注副本');
  return { ...projectMeasurements(repo, brief, design, latest.measurements), measurements: latest.measurements,
    overlays: latest.overlays, history };
}
