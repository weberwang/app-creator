import { isDeepStrictEqual } from 'node:util';
import { meaningful } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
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

/** 通过联合矩形复算中心；间距取两个近端边缘，兼容图标在右侧的语言。 */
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
  let gap;
  if (parts.length === 2) {
    const [a, b] = parts.sort((a, b) => a.x - b.x);
    gap = b.x - a.x - a.width;
    if (gap < 0) throw new WorkflowError(label + ' 图文重叠');
    if (Math.abs(a.y + a.height / 2 - b.y - b.height / 2) > tolerance) throw new WorkflowError(label + ' 图文垂直未对齐');
  }
  if (Math.abs(2 * x + width - 2 * frame.x - frame.width) > 2 * tolerance
      || Math.abs(2 * y + height - 2 * frame.y - frame.height) > 2 * tolerance) {
    throw new WorkflowError(label + ' 图文组合未整体居中，请检查固定槽位和透明留白');
  }
  return { gap, top: y - frame.y, bottom: frame.y + frame.height - (y + height) };
}

/** 比例用于选择默认设计规格，确有特殊设计时只放宽比例，不放宽越界、对齐和还原。 */
function checkDesign(spec, layout, label) {
  const metrics = measure(spec, layout, label);
  if (layout.reason !== undefined) {
    if (!meaningful(layout.reason)) throw new WorkflowError(label + ' 须说明非默认比例的设计依据');
    return metrics;
  }
  const em = layout.fontSize;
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
function checkPeers(peers, spec, frame, label, limit) {
  if (!spec.compactGroup) return;
  const key = JSON.stringify([spec.stateId, spec.compactGroup]);
  const others = peers.get(key) ?? [];
  for (const other of others) {
    if (Math.abs(frame.width - other.width) > limit || Math.abs(frame.height - other.height) > limit) {
      throw new WorkflowError(label + ' 同组按钮须同宽同高 ' + spec.compactGroup);
    }
    if (overlaps(frame, other)) {
      throw new WorkflowError(label + ' 同组按钮重叠 ' + spec.compactGroup);
    }
  }
  others.push(frame);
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
      const boxes = texts.map(item => visible(item, label)).sort((a, b) => a.x - b.x);
      const first = boxes[0];
      let right = first.x + first.width;
      for (const next of boxes.slice(1)) {
        if (next.x < right || next.y !== first.y || next.height !== first.height) throw new WorkflowError(label + ' 文字须单行且互不重叠');
        right = next.x + next.width;
      }
      layout.text = { ...first, width: right - first.x };
      layout.fontSize = texts[0].text.fontSize;
    }
    checkDesign(spec, layout, label);
    checkPeers(peers, spec, layout.bounds, label, 0);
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

/** 只对译文放开文字宽度和图文左右顺序。换语言后仍须保持冻结的底板、图标尺寸、间距和居中关系。 */
function checkSample(spec, design, expected, sample, label, translated) {
  const actual = measure(spec, sample, label);
  for (const key of ['x', 'y', 'width', 'height']) {
    if (Math.abs(sample.bounds[key] - design.bounds[key]) > tolerance) throw new WorkflowError(label + ' 底板偏离 V2 ' + key);
  }
  if (design.icon && ['width', 'height'].some(key => Math.abs(sample.icon[key] - design.icon[key]) > tolerance)) {
    throw new WorkflowError(label + ' 图标尺寸偏离 V2');
  }
  if (expected.gap !== undefined && Math.abs(actual.gap - expected.gap) > tolerance) throw new WorkflowError(label + ' 图文间距偏离 V2');
  if (!translated && design.text && (sample.fontSize !== design.fontSize
      || ['width', 'height'].some(key => Math.abs(sample.text[key] - design.text[key]) > tolerance)
      || (design.icon && (sample.icon.x < sample.text.x) !== (design.icon.x < design.text.x)))) {
    throw new WorkflowError(label + ' 字号、文字排版框或图文顺序偏离 V2');
  }
  if (Math.abs(actual.top - expected.top) > tolerance || Math.abs(actual.bottom - expected.bottom) > tolerance) {
    throw new WorkflowError(label + ' 上下内距偏离 V2');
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
      checkPeers(peers, spec, design.bounds, 'V2 ' + key, 0);
      if (!observations) continue;
      const row = observations.find(row => row.stateId === spec.stateId && row.groupId === group.id);
      const control = row?.controls?.find(item => item.id === spec.id);
      const label = 'V3 ' + key;
      if (!control?.layout) throw new WorkflowError(label + ' 缺少同组实测 layout');
      const extra = control.localizedLayouts ?? [];
      if (!Array.isArray(extra)) throw new WorkflowError(label + ' localizedLayouts 须为数组');
      const remaining = new Set(languages);
      const seen = new Set();
      for (const [index, sample] of [control.layout, ...extra].entries()) {
        // 单语时允许省略语言 ID，显式填写与省略的同组控件仍须互相比对。
        const locale = sample?.locale === undefined && languages.length === 1 ? languages[0] : sample?.locale;
        if (languages.length > 1 || extra.length || locale !== undefined) {
          if (!meaningful(locale) || seen.has(locale) || (languages.length && !remaining.delete(locale))) {
            throw new WorkflowError(label + ' 缺少、重复或未启用的语言 ' + locale);
          }
          seen.add(locale);
        } else remaining.clear();
        const location = label + ' ' + (locale ?? '基准');
        checkSample(spec, design, expected, sample, location, index > 0);
        if (!runtimePeers.has(locale)) runtimePeers.set(locale, new Map());
        checkPeers(runtimePeers.get(locale), spec, sample.bounds, location, tolerance);
      }
      if (remaining.size) throw new WorkflowError(label + ' 缺少语言采样 ' + [...remaining].join('、'));
    }
  }
  if (pending.size) throw new WorkflowError('V2 缺少 compactControls ' + [...pending.keys()].join('、'));
}
