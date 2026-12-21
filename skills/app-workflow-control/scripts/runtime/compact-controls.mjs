import { isDeepStrictEqual } from 'node:util';
import { controlArrangements, meaningful } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { WorkflowError } from './io.mjs';

/** 设计单位的组合误差。节点自身仍按原有半像素边缘约束核对。 */
const tolerance = 2;

/** 数值展开不改变文字条数。只有状态反馈的控件不占图文槽，也不参与紧凑按钮的尺寸比较。 */
function shape(spec) {
  const { icons, visibleText } = spec.presentation ?? {};
  if (!Array.isArray(icons) || !Array.isArray(visibleText)) {
    throw new WorkflowError('控件 ' + spec.id + '/' + spec.stateId + ' 须在 presentation 提供 icons 和 visibleText 数组');
  }
  const icon = icons.length > 0, text = visibleText.length > 0;
  const { arrangement } = spec.presentation;
  if (arrangement !== undefined && (!icon || !text || typeof arrangement !== 'string' || !Object.hasOwn(controlArrangements, arrangement))) {
    throw new WorkflowError('控件 ' + spec.id + ' 的 presentation.arrangement 与图文内容不符');
  }
  return { icon, text, compact: icon || (text && Boolean(spec.compactGroup)) };
}

/** 坐标统一换算到同一视口，父矩形只约束包含关系，不替代真实的图文边界。 */
function box(rect, label, parent) {
  const { x, y, width, height } = rect ?? {};
  if (![x, y, width, height, x + width, y + height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new WorkflowError(label + ' 缺少有效可见边界');
  }
  if (parent && (x < parent.x || y < parent.y || x + width > parent.x + parent.width || y + height > parent.y + parent.height)) {
    throw new WorkflowError(label + ' 越界');
  }
  return rect;
}

/** 边缘相接不算重叠，透明留白不参与碰撞判定。 */
function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** 图标组与整行内容都以最外侧的可见边缘计算几何，不把内部间距当作外侧留白。 */
function unionBounds(boxes) {
  if (boxes.length === 1) return boxes[0];
  const x = Math.min(...boxes.map(rect => rect.x)), y = Math.min(...boxes.map(rect => rect.y));
  const width = Math.max(...boxes.map(rect => rect.x + rect.width)) - x;
  const height = Math.max(...boxes.map(rect => rect.y + rect.height)) - y;
  return { x, y, width, height };
}

/** 逐个核对图形后再合并，防止两个图标相互遮挡但联合尺寸仍然正确。 */
function iconBounds(icons, label) {
  const boxes = [];
  for (const icon of icons) {
    const rect = visible(icon, label);
    if (boxes.some(other => overlaps(rect, other))) throw new WorkflowError(label + ' 图标重叠');
    boxes.push(rect);
  }
  return unionBounds(boxes);
}

/** 对实际排版行逐行检查，不能只拿一个居中的外框掩盖内部重叠、缺行或偏移。 */
function checkLines(sample, label) {
  const { textLines: lines, text } = sample;
  if (lines === undefined) return;
  if (!text || !Array.isArray(lines) || lines.length < 2) throw new WorkflowError(label + ' textLines 须提供至少两行实际文字');
  let previous;
  for (const line of lines) {
    box(line, label + ' 文字行', text);
    if (!Number.isFinite(line.fontSize) || line.fontSize <= 0) throw new WorkflowError(label + ' 文字行缺少实际字号');
    if (previous && line.y < previous.y + previous.height) throw new WorkflowError(label + ' 文字行重叠或上下顺序不符');
    if (Math.abs(line.x + line.width / 2 - text.x - text.width / 2) > tolerance) {
      throw new WorkflowError(label + ' 多行文字水平未对齐');
    }
    previous = line;
  }
  const union = unionBounds(lines);
  if (lines[0].fontSize !== sample.fontSize || ['x', 'y', 'width', 'height'].some(key => Math.abs(union[key] - text[key]) > 1e-6)) {
    throw new WorkflowError(label + ' text 须为 textLines 联合边界，字号取首行');
  }
}

/** 先按二维可见边界排除相交，再从实际分离轴判定顺序。上下排列允许 X 投影完全重合。 */
function measurePair(icon, text, label) {
  if (overlaps(icon, text)) throw new WorkflowError(label + ' 图文重叠');
  const dx = icon.x + icon.width / 2 - text.x - text.width / 2;
  const dy = icon.y + icon.height / 2 - text.y - text.height / 2;
  const horizontal = Math.max(text.x - icon.x - icon.width, icon.x - text.x - text.width);
  const vertical = Math.max(text.y - icon.y - icon.height, icon.y - text.y - text.height);
  if (horizontal >= 0 && vertical >= 0) throw new WorkflowError(label + ' 图文斜向错位，须沿同一轴排列');
  if (vertical >= 0) {
    if (Math.abs(dx) > tolerance) throw new WorkflowError(label + ' 图文水平未对齐，图标中心相对文字偏移 ' + dx);
    return { direction: dy < 0 ? 'icon-top' : 'icon-bottom', vertical: true, gap: vertical };
  }
  if (Math.abs(dy) > tolerance) throw new WorkflowError(label + ' 图文垂直未对齐，图标中心相对文字偏移 ' + dy);
  return { direction: dx < 0 ? 'icon-left' : 'icon-right', vertical: false, gap: horizontal };
}

/** 通过联合矩形复算中心。外框已定且内容能完整容纳时，给出修正源布局所需的整体平移量。 */
function measure(spec, sample, label) {
  const frame = box(sample?.bounds, label + ' 底板');
  const expected = shape(spec);
  const parts = [];
  for (const key of ['icon', 'text']) {
    if (expected[key]) parts.push(box(sample[key], label + ' ' + key, frame));
    else if (sample[key] !== undefined) throw new WorkflowError(label + ' 意外保留 ' + key + ' 空槽');
  }
  if (!parts.length) throw new WorkflowError(label + ' 缺少有效内容');
  if (expected.text && (!Number.isFinite(sample.fontSize) || sample.fontSize <= 0)) throw new WorkflowError(label + ' 缺少实际字号 fontSize');
  const { x, y, width, height } = unionBounds(parts);
  checkLines(sample, label);
  const pair = parts.length === 2 ? measurePair(sample.icon, sample.text, label) : {};
  const dx = frame.x + frame.width / 2 - x - width / 2;
  const dy = frame.y + frame.height / 2 - y - height / 2;
  if (Math.abs(dx) > tolerance || Math.abs(dy) > tolerance) {
    throw new WorkflowError(label + ' 图文组合未整体居中，请检查固定槽位和透明留白，源布局整体平移 Δx=' + dx + '、Δy=' + dy);
  }
  return { ...pair, top: y - frame.y, bottom: frame.y + frame.height - (y + height) };
}

/** 比例用于选择默认设计规格，确有特殊设计时只放宽比例，不放宽越界、对齐和还原。 */
function checkDesign(spec, layout, label) {
  const metrics = measure(spec, layout, label);
  if (spec.presentation.arrangement !== undefined && metrics.direction !== spec.presentation.arrangement) {
    throw new WorkflowError(label + ' 图文方向与 V1 不符，期望 ' + spec.presentation.arrangement + '，实际 ' + metrics.direction);
  }
  if (layout.reason !== undefined) {
    if (!meaningful(layout.reason)) throw new WorkflowError(label + ' 须说明非默认比例的设计依据');
    return metrics;
  }
  const em = layout.fontSize;
  // 导航、商品和背包的主图可大于文字。纵向图文只规定近端净距，外框按实际内容与热区独立确定。
  if (metrics.vertical) {
    if (metrics.gap < Math.round(em * 0.2) || metrics.gap > Math.round(em * 0.5)) {
      throw new WorkflowError(label + ' 上下图文间距宜为首行字号的 0.2～0.5 倍，特殊比例须说明 reason');
    }
    return metrics;
  }
  if (metrics.gap !== undefined) {
    if (layout.icon.height < Math.round(em * 1.1) || layout.icon.height > Math.round(em * 1.3)) {
      throw new WorkflowError(label + ' 图标高度宜为字号的 1.1～1.3 倍，特殊比例须说明 reason');
    }
    if (metrics.gap < Math.round(em * 0.2) || metrics.gap > Math.round(em * 0.3)) {
      throw new WorkflowError(label + ' 图文间距宜为字号的 0.2～0.3 倍，特殊比例须说明 reason');
    }
  }
  if (layout.text && [metrics.top, metrics.bottom].some(p => p < Math.round(layout.bounds.height * 0.2)
      || p > Math.round(layout.bounds.height * 0.28))) {
    throw new WorkflowError(label + ' 上下内距宜各占底板高度的 20%～28%，特殊比例须说明 reason');
  }
  return metrics;
}

/** 同组只比较同时显示的控件，互斥状态之间不要求相同尺寸。 */
function checkPeers(peers, spec, frame, label, limit, direction) {
  if (!spec.compactGroup) return;
  const key = JSON.stringify([spec.stateId, spec.compactGroup]);
  const others = peers.get(key) ?? [];
  for (const { frame: other, direction: prior } of others) {
    if (prior && direction && prior !== direction) throw new WorkflowError(label + ' 同组图文排列方向不一致 ' + spec.compactGroup);
    if (Math.abs(frame.width - other.width) > limit || Math.abs(frame.height - other.height) > limit) {
      throw new WorkflowError(label + ' 同组按钮须同宽同高 ' + spec.compactGroup);
    }
    if (overlaps(frame, other)) {
      throw new WorkflowError(label + ' 同组按钮重叠 ' + spec.compactGroup);
    }
  }
  others.push({ frame, direction });
  peers.set(key, others);
}

/** V2.2 按现有组件推导可见几何。文字槽和透明画布比内容大时，须提供槽内的实际排版框或图形边界。 */
export function compactFromComponents(specs, components) {
  const result = [];
  const peers = new Map();
  const controls = new Set(specs.map(spec => JSON.stringify([spec.stateId, spec.id])));
  for (const spec of specs) {
    const { compact } = shape(spec);
    const label = 'V2.2 紧凑控件 ' + spec.id + '/' + spec.stateId;
    const rows = components.filter(item => item.elementIds.includes(spec.id) && item.stateIds.includes(spec.stateId));
    // 按拆解清单顺序逐一匹配，不能用合成图标或同组其他按钮的图标补足数量。
    const icons = rows.filter(item => item.iconMeaning !== undefined);
    if (icons.some(item => item.role !== 'asset') || !isDeepStrictEqual(icons.map(item => item.iconMeaning), spec.presentation.icons)) {
      throw new WorkflowError(label + ' 须按 presentation.icons 顺序拆出独立图标素材，每项 iconMeaning 对应一个图标');
    }
    if (!compact) continue;
    const frames = rows.filter(item => item.compactFrame === true);
    const texts = rows.filter(item => item.role === 'text');
    const frame = frames[0];
    if (frames.length !== 1 || frame.role === 'text') throw new WorkflowError(label + ' 须指定唯一 compactFrame');
    if (frame.elementIds.some(id => id !== spec.id && controls.has(JSON.stringify([spec.stateId, id])))) {
      throw new WorkflowError(label + ' 不得与同一状态的其他控件共用底板');
    }
    if ([...icons, ...texts].some(item => item.groupId !== frame.groupId)) throw new WorkflowError(label + ' 图文须与底板同组');
    const layout = { id: spec.id, stateId: spec.stateId, bounds: visible(frame, label) };
    if (frame.compactReason !== undefined) layout.reason = frame.compactReason;
    if (icons.length) layout.icon = iconBounds(icons, label);
    if (texts.length) {
      const boxes = texts.map(item => visible(item, label));
      const first = boxes[0];
      if (boxes.every(rect => rect.y === first.y && rect.height === first.height)) {
        // 同行片段仍按实际空间位置核对，不改变清单里的语义顺序。
        const sorted = [...boxes].sort((a, b) => a.x - b.x);
        if (sorted.some((rect, i) => i && overlaps(sorted[i - 1], rect))) throw new WorkflowError(label + ' 同行文字重叠');
      } else {
        // 一行一个正式文字组件。保持已确认的语义顺序，不能排序后掩盖标题与价格上下颠倒。
        layout.textLines = boxes.map((rect, i) => ({ ...rect, fontSize: texts[i].text.fontSize }));
      }
      layout.text = unionBounds(boxes);
      layout.fontSize = texts[0].text.fontSize;
    }
    const { direction } = checkDesign(spec, layout, label);
    checkPeers(peers, spec, layout.bounds, label, 0, direction);
    result.push({ groupId: frame.groupId, layout });
  }
  return result;
}

/** 防止以脱离实际节点的虚拟小框充当内容边界。 */
function visible(item, label) {
  const bounds = box(item.bounds, label + ' 节点');
  return item.visibleBounds === undefined ? bounds : box(item.visibleBounds, label + ' 可见内容', bounds);
}

/** V2.3 派生一次，后续冻结和复用按相同拆解核对，不接受另一份手写布局。 */
export function bindCompactGroups(groups, derived, verify = false) {
  const mapped = new Map();
  for (const { groupId, layout } of derived) {
    if (!mapped.has(groupId)) mapped.set(groupId, []);
    mapped.get(groupId).push(layout);
  }
  for (const group of groups) {
    const layouts = mapped.get(group.id);
    if (verify ? !isDeepStrictEqual(group.compactControls, layouts) : group.compactControls !== undefined) {
      throw new WorkflowError('V2 ' + group.id + ' 的 compactControls 由 V2.2 拆解生成，禁止手填或替换');
    }
    if (!verify && layouts) group.compactControls = layouts;
    mapped.delete(group.id);
  }
  if (mapped.size) throw new WorkflowError('紧凑控件缺少显示组 ' + [...mapped.keys()].join('、'));
}

/** 逐行比对文字结构。译文可变宽，标题、价格等不同层级不可合并到同一行。 */
function checkLineMetrics(design, sample, label, translated) {
  const expected = design.textLines ?? [], actual = sample.textLines ?? [];
  if (expected.length !== actual.length) throw new WorkflowError(label + ' 文字行数偏离 V2');
  for (const [i, line] of expected.entries()) {
    const row = actual[i];
    if (i > 0 && Math.abs((row.y - actual[i - 1].y - actual[i - 1].height)
        - (line.y - expected[i - 1].y - expected[i - 1].height)) > tolerance) {
      throw new WorkflowError(label + ' 行间距偏离 V2');
    }
    if (line.fontSize !== row.fontSize || Math.abs(row.height - line.height) > tolerance
        || Math.abs((row.y - sample.text.y) - (line.y - design.text.y)) > tolerance
        || (!translated && Math.abs(row.width - line.width) > tolerance)) {
      throw new WorkflowError(label + ' 第 ' + (i + 1) + ' 行文字排版偏离 V2');
    }
  }
}

/** 同一条译文允许换行，独立的多条文案仍须保留各自层级。横排镜像只适用于译文。 */
function checkSample(spec, design, expected, sample, label, translated, dynamic = false) {
  const actual = measure(spec, sample, label);
  if (actual.direction !== expected.direction && !(translated && actual.vertical === false && expected.vertical === false)) {
    throw new WorkflowError(label + ' 图文顺序偏离 V2，期望 ' + expected.direction + '，实际 ' + actual.direction);
  }
  const wrapped = translated && !design.textLines && sample.textLines && spec.presentation.visibleText.length === 1;
  if (wrapped) {
    if (sample.textLines.some(line => line.fontSize !== design.fontSize)) throw new WorkflowError(label + ' 译文换行不得改变确认字号');
  } else checkLineMetrics(design, sample, label, translated || dynamic);
  for (const key of ['x', 'y', 'width', 'height']) {
    if (Math.abs(sample.bounds[key] - design.bounds[key]) > tolerance) throw new WorkflowError(label + ' 底板偏离 V2 ' + key);
  }
  if (design.icon && ['width', 'height'].some(key => Math.abs(sample.icon[key] - design.icon[key]) > tolerance)) {
    throw new WorkflowError(label + ' 图标尺寸偏离 V2');
  }
  if (expected.gap !== undefined && Math.abs(actual.gap - expected.gap) > tolerance) throw new WorkflowError(label + ' 图文间距偏离 V2');
  if (design.text && (sample.fontSize !== design.fontSize
      || (!wrapped && Math.abs(sample.text.height - design.text.height) > tolerance)
      || (!translated && !dynamic && Math.abs(sample.text.width - design.text.width) > tolerance))) {
    throw new WorkflowError(label + ' 字号、文字排版框或图文顺序偏离 V2');
  }
  if (!wrapped && (Math.abs(actual.top - expected.top) > tolerance || Math.abs(actual.bottom - expected.bottom) > tolerance)) {
    throw new WorkflowError(label + ' 上下内距偏离 V2');
  }
  return actual.direction;
}

/** 仅给出已验证的源布局位移，不写设计稿和实测值。译文横排可能需要镜像，方向不确定时不推测。 */
function repairOffsets(spec, design, expected, sample, label, translated, dynamic) {
  if (!expected.direction || (translated && !expected.vertical)) return;
  if (!sample.bounds || (sample.textLines !== undefined && !Array.isArray(sample.textLines))) return;
  for (const rect of [sample.bounds, sample.icon, sample.text, ...(sample.textLines ?? [])]) box(rect, label);
  const trial = structuredClone(sample);
  const { bounds, icon, text } = trial;
  const vertical = expected.vertical;
  const iconFirst = ['icon-top', 'icon-left'].includes(expected.direction);
  const [first, last] = iconFirst ? [icon, text] : [text, icon];
  const axis = vertical ? 'y' : 'x', size = vertical ? 'height' : 'width';
  const cross = vertical ? 'x' : 'y', extent = vertical ? 'width' : 'height';
  const start = bounds[axis] + (bounds[size] - first[size] - expected.gap - last[size]) / 2;
  first[axis] = start;
  last[axis] = start + first[size] + expected.gap;
  for (const part of [first, last]) part[cross] = bounds[cross] + (bounds[extent] - part[extent]) / 2;
  const moves = {};
  for (const key of ['icon', 'text']) {
    moves[key] = { dx: trial[key].x - sample[key].x, dy: trial[key].y - sample[key].y };
    if (!Object.values(moves[key]).every(Number.isFinite)) return;
  }
  for (const line of trial.textLines ?? []) {
    line.x += moves.text.dx;
    line.y += moves.text.dy;
  }
  // 只有平移足以解决所有局部问题才返回建议；缺行、尺寸或证据异常仍需重新核对。
  checkSample(spec, design, expected, trial, label, translated, dynamic);
  return { id: spec.id, stateId: spec.stateId, locale: sample.locale, value: sample.value, ...moves };
}

/** 原错误始终阻断，执行方按位移修正真实工程后须重新采集。 */
function verifySample(spec, design, expected, sample, label, translated, dynamic = false) {
  try {
    return checkSample(spec, design, expected, sample, label, translated, dynamic);
  } catch (error) {
    if (error instanceof WorkflowError && sample?.icon && sample?.text) {
      try {
        error.layoutRepair = repairOffsets(spec, design, expected, sample, label, translated, dynamic);
      } catch (cause) {
        // 无法通过纯平移解决时，只提示最初发现的真实问题。
        if (!(cause instanceof WorkflowError)) throw cause;
      }
    }
    throw error;
  }
}

/** 原生直制及拆解路线共用生产分组。主样本对应确认稿，译文只追加内部几何，不重复上报同一操作。 */
export function assertCompactControls(specs, data, observations, languages = []) {
  const pending = new Map();
  for (const spec of specs) {
    if (shape(spec).compact) pending.set(JSON.stringify([spec.stateId, spec.id]), spec);
  }
  const peers = new Map(), runtimePeers = new Map();
  for (const group of data.groups) {
    if (group.compactControls === undefined) continue;
    if (!['ui', 'hud', 'world'].includes(group.kind) || !Array.isArray(group.compactControls)) {
      throw new WorkflowError('V2 compactControls 须为显示组下的数组');
    }
    for (const design of group.compactControls) {
      const key = JSON.stringify([design?.stateId, design?.id]);
      const spec = pending.get(key);
      if (!spec || !Array.isArray(group.stateIds) || !group.stateIds.includes(spec.stateId)) {
        throw new WorkflowError('V2 紧凑控件重复或状态、归属无效 ' + key);
      }
      pending.delete(key);
      const expected = checkDesign(spec, design, 'V2 ' + key);
      checkPeers(peers, spec, design.bounds, 'V2 ' + key, 0, expected.direction);
      if (!observations) continue;
      const row = observations.find(row => row.stateId === spec.stateId && row.groupId === group.id);
      const control = row?.controls?.find(item => item.id === spec.id);
      const label = 'V3 ' + key;
      if (!control?.layout) throw new WorkflowError(label + ' 缺少同组实测 layout');
      const extra = control.localizedLayouts ?? [];
      if (!Array.isArray(extra)) throw new WorkflowError(label + ' localizedLayouts 须为数组');
      const remaining = new Set(languages);
      const directions = new Map();
      for (const [index, sample] of [control.layout, ...extra].entries()) {
        // 单语时允许省略语言 ID，显式填写与省略的同组控件仍须互相比对。
        const locale = sample?.locale === undefined && languages.length === 1 ? languages[0] : sample?.locale;
        if (languages.length > 1 || extra.length || locale !== undefined) {
          if (!meaningful(locale) || directions.has(locale) || (languages.length && !remaining.delete(locale))) {
            throw new WorkflowError(label + ' 缺少、重复或未启用的语言 ' + locale);
          }
        } else remaining.clear();
        const location = label + ' ' + (locale ?? '基准');
        const direction = verifySample(spec, design, expected, sample, location, index > 0);
        directions.set(locale, direction);
        if (!runtimePeers.has(locale)) runtimePeers.set(locale, new Map());
        checkPeers(runtimePeers.get(locale), spec, sample.bounds, location, tolerance, direction);
      }
      if (remaining.size) throw new WorkflowError(label + ' 缺少语言采样 ' + [...remaining].join('、'));
      // 额外极值只验证动态数值变宽后的内部布局，不能替代基准或任何语言的必测样本。
      if (control.valueLayouts !== undefined) {
        if (!Array.isArray(control.valueLayouts) || !spec.presentation.visibleText.some(text => text.includes('{value}'))) {
          throw new WorkflowError(label + ' valueLayouts 仅用于动态数值控件');
        }
        for (const sample of control.valueLayouts) {
          const locale = sample?.locale ?? (languages.length === 1 ? languages[0] : undefined);
          if (!Number.isFinite(sample?.value) || !directions.has(locale)) {
            throw new WorkflowError(label + ' 数值样本须给出有限 value 并对应已核验语言');
          }
          const translated = locale !== (control.layout.locale ?? (languages.length === 1 ? languages[0] : undefined));
          const direction = verifySample(spec, design, expected, sample, label + ' 数值 ' + sample.value, translated, true);
          if (direction !== directions.get(locale)) throw new WorkflowError(label + ' 数值变化不得翻转同语言的图文顺序');
        }
      }
    }
  }
  if (pending.size) throw new WorkflowError('V2 缺少 compactControls ' + [...pending.keys()].join('、'));
}
