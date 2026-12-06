"use strict";

/** 统一序列化各引擎的布局草稿，后续由对应技术栈映射到原生组件。 */
function v3LayoutSnapshot(node, engine) {
  const { id, parentId, anchorMin, anchorMax, pivot, anchoredPosition, sizeDelta } = node;
  const values = { id, parentId, anchorMin, anchorMax, pivot, anchoredPosition, sizeDelta };
  if (engine) {
    values.anchoredPositionZ = node.anchoredPositionZ ?? 0;
    values.localEulerAngles = node.localEulerAngles ?? [0, 0, 0];
    values.localScale = node.localScale ?? [1, 1, 1];
  }
  return values;
}

/** 基于当前父级的未变换矩形，按 Unity 锚点范围和 Pivot 计算节点局部矩形。 */
function v3LayoutRect(node, parent) {
  const axes = [parent.width, parent.height].map((length, axis) => {
    const span = node.anchorMax[axis] - node.anchorMin[axis];
    const size = length * span + node.sizeDelta[axis];
    const position = length * (node.anchorMin[axis] + span * node.pivot[axis])
      + node.anchoredPosition[axis] - size * node.pivot[axis];
    return { size, position };
  });
  return { x: axes[0].position, y: axes[1].position, width: axes[0].size, height: axes[1].size };
}

/** 切换锚点或枢轴时保留当前矩形的视觉范围，避免单纯换参照导致跳位。 */
function v3RestoreLayoutRect(node, parent, rect) {
  for (const [axis, length, start, size] of [[0, parent.width, rect.x, rect.width], [1, parent.height, rect.y, rect.height]]) {
    const span = node.anchorMax[axis] - node.anchorMin[axis];
    node.sizeDelta[axis] = size - length * span;
    node.anchoredPosition[axis] = start + size * node.pivot[axis]
      - length * (node.anchorMin[axis] + span * node.pivot[axis]);
  }
}

/** 按轴的停靠方式选择属性，所有引擎的审阅界面共用 RectTransform 编辑语义。 */
function v3LayoutFields(node, engine) {
  const references = [
    ['anchorMin', 'Anchor Min X', 0], ['anchorMin', 'Anchor Min Y', 1],
    ['anchorMax', 'Anchor Max X', 0], ['anchorMax', 'Anchor Max Y', 1],
    ['pivot', 'Pivot X', 0], ['pivot', 'Pivot Y', 1],
  ];
  if (!engine) {
    return [...references, ['anchoredPosition', '位置 X', 0], ['anchoredPosition', '位置 Y', 1],
      ['sizeDelta', '尺寸差 宽', 0], ['sizeDelta', '尺寸差 高', 1]];
  }
  const stretched = (axis) => node.anchorMin[axis] !== node.anchorMax[axis];
  const horizontal = stretched(0)
    ? [['insetMin', 'Left', 0], ['insetMax', 'Right', 0]]
    : [['anchoredPosition', 'Pos X', 0], ['sizeDelta', 'Width', 0]];
  const vertical = stretched(1)
    ? [['insetMax', 'Top', 1], ['insetMin', 'Bottom', 1]]
    : [['anchoredPosition', 'Pos Y', 1], ['sizeDelta', 'Height', 1]];
  return [
    ...[horizontal[0], vertical[0], ['anchoredPositionZ', 'Pos Z'], horizontal[1], vertical[1]]
      .map(([key, label, axis]) => [key, label, axis, '位置与尺寸']),
    ...references.map(([key, label, axis]) => [key, label, axis, key === 'pivot' ? '枢轴' : '锚点']),
    ...['X', 'Y', 'Z'].map((label, axis) => ['localEulerAngles', 'Rotation ' + label, axis, '旋转']),
    ...['X', 'Y', 'Z'].map((label, axis) => ['localScale', 'Scale ' + label, axis, '缩放']),
  ];
}

/** 从锚定位置和尺寸差取得以向内为正的四边边距。 */
function v3LayoutFieldValue(node, key, axis) {
  if (key === 'insetMin') return node.anchoredPosition[axis] - node.sizeDelta[axis] * node.pivot[axis];
  if (key === 'insetMax') return -node.anchoredPosition[axis] - node.sizeDelta[axis] * (1 - node.pivot[axis]);
  return axis === undefined ? node[key] : node[key][axis];
}

/** 验证并写回单个 Inspector 字段；一个边距变化时维持对边不动。 */
function v3SetLayoutField(node, engine, parent, key, axis, value) {
  const reference = ['anchorMin', 'anchorMax', 'pivot'].includes(key);
  if (!Number.isFinite(value) || Math.abs(value) > 1000000 || (reference && (value < 0 || value > 1))) return false;
  if ((key === 'anchorMin' && value > node.anchorMax[axis]) || (key === 'anchorMax' && value < node.anchorMin[axis])) return false;
  const result = JSON.parse(JSON.stringify(node));
  const previousRect = v3LayoutRect(node, parent);
  if (key === 'insetMin' || key === 'insetMax') {
    const min = key === 'insetMin' ? value : v3LayoutFieldValue(node, 'insetMin', axis);
    const max = key === 'insetMax' ? value : v3LayoutFieldValue(node, 'insetMax', axis);
    result.sizeDelta[axis] = -min - max;
    result.anchoredPosition[axis] = min + result.sizeDelta[axis] * result.pivot[axis];
  } else if (axis === undefined) result[key] = value;
  else result[key][axis] = value;
  if (engine && reference) v3RestoreLayoutRect(result, parent, previousRect);
  const { width, height } = v3LayoutRect(result, parent);
  if (width <= 0 || height <= 0 || width > 1000000 || height > 1000000) return false;
  Object.assign(node, result);
  return true;
}

/** 以正交预览呈现编辑器的局部变换，Z 值只影响层深，父节点变换由 DOM 层级传递。 */
function v3PreviewTransform(node, canvasWidth, visibleWidth) {
  const [x,y,z] = node.localEulerAngles;
  const cssDepth = -node.anchoredPositionZ * visibleWidth / canvasWidth;
  return {
    transformOrigin: (100 * node.pivot[0]) + '% ' + (100 * (1 - node.pivot[1])) + '%',
    transform: 'translateZ(' + cssDepth + 'px) rotateY(' + (-y) + 'deg) rotateX(' + x + 'deg) rotateZ('
      + (-z) + 'deg) scale3d(' + node.localScale.join(',') + ')',
  };
}
