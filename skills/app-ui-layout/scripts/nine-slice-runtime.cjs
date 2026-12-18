"use strict";

const EPSILON = 1e-4;

/** 只对已通过几何检查的正式源帧计算中段倍率，按各素材的可伸展能力判断。 */
function checkStretch(policy, source, display, border, label) {
  const errors = [];
  const { shape, maxStretch } = policy ?? {};
  if (!["capsule", "frame"].includes(shape) ||
      ![maxStretch?.x, maxStretch?.y].every(value => Number.isFinite(value) && value >= 1)) {
    return [`${label} 必须声明切片形状 capsule 或 frame 和不小于 1 的有限中心拉伸上限 maxStretch.x/y。`];
  }
  // 胶囊在生产时按目标高度等比定型，运行时连同端帽一起纵向拉伸会破坏圆弧。
  if (shape === "capsule") {
    if (!border.left || !border.right) errors.push(`${label} 胶囊须保护左右端帽。`);
    if (maxStretch.y !== 1 || Math.abs(display.height - source.height) > EPSILON) {
      errors.push(`${label} 胶囊须使用与显示框等高的源帧，纵向拉伸上限必须为 1。`);
    }
  }
  for (const [axis, size, edges] of [["x", "width", border.left + border.right], ["y", "height", border.top + border.bottom]]) {
    const ratio = (display[size] - edges) / (source[size] - edges);
    if (ratio > maxStretch[axis] + EPSILON) {
      errors.push(`${label} 中心 ${axis} 轴拉伸 ${ratio} 倍超过素材上限 ${maxStretch[axis]}，请改用匹配规格或拆分装饰。`);
    }
  }
  return errors;
}

/** 对源帧和同一逻辑单位的实际显示框分别检查，固定边宽以源帧像素计。 */
function validateNineSliceRuntime(input, label = "九宫格") {
  const { scale, sourceSize, border, displaySize } = input;
  const errors = [];
  // 有专用倍率的适配器须传回读值，空值和接近 1 的浮点值都不算通过。
  if (Object.hasOwn(input, "scale") && scale !== 1) errors.push(`${label} 像素倍率必须严格等于数字 1。`);
  if (![sourceSize?.width, sourceSize?.height].every((value) => Number.isSafeInteger(value) && value > 0)) {
    errors.push(`${label} 源帧宽高必须为正整数。`);
  }
  if (![displaySize?.width, displaySize?.height].every((value) => Number.isFinite(value) && value > 0)) {
    errors.push(`${label} 显示框必须有实际正宽高。`);
  }
  if (![border?.left, border?.right, border?.top, border?.bottom].every((value) => Number.isSafeInteger(value) && value >= 0)) {
    errors.push(`${label} 四边切片必须为非负整数像素。`);
    return errors;
  }

  const horizontal = border.left + border.right;
  const vertical = border.top + border.bottom;
  if (sourceSize && (sourceSize.width <= horizontal || sourceSize.height <= vertical)) {
    errors.push(`${label} 源帧必须为可拉伸中心保留正宽高。`);
  }
  if (!horizontal && !vertical) errors.push(`${label} 四边不能全为零，须保留固定区域。`);
  // 单轴切片的端部跨越整个另一轴；即便中心为正，该轴伸缩也会让端部变形。
  if (horizontal && !vertical && Math.abs(displaySize?.height - sourceSize?.height) > EPSILON) {
    errors.push(`${label} 上下切片为零时必须保持源帧高度。`);
  }
  if (vertical && !horizontal && Math.abs(displaySize?.width - sourceSize?.width) > EPSILON) {
    errors.push(`${label} 左右切片为零时必须保持源帧宽度。`);
  }
  if (displaySize && (displaySize.width <= horizontal || displaySize.height <= vertical)) {
    errors.push(`${label} 显示框必须为可拉伸中心保留正宽高。`);
  }
  // 禁止以大图缩小适配九宫格显示框，必须使用紧凑小图经九宫格拉伸放大。
  if ([sourceSize?.width, sourceSize?.height, displaySize?.width, displaySize?.height].every((value) => Number.isFinite(value) && value > 0)
    && (sourceSize.width > displaySize.width + EPSILON || sourceSize.height > displaySize.height + EPSILON)) {
    errors.push(`${label} 源帧尺寸不得大于显示框，禁止大图缩小，请改用紧凑小图拉伸放大。`);
  }
  if (!errors.length && input.slicePolicy !== undefined) {
    return checkStretch(input.slicePolicy, sourceSize, displaySize, border, label);
  }
  return errors;
}

module.exports = { validateNineSliceRuntime };
