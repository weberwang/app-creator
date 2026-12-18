/** 预览、出血推导与原生实测共用同一焦点和裁切约束。输入使用已校验的正尺寸与归一化坐标。 */
export function backgroundTransform(source, viewport, { sourceFocus = { x: 0.5, y: 0.5 }, targetPoint = { x: 0.5, y: 0.5 } }) {
  const scale = Math.max(viewport.width / source.width, viewport.height / source.height);
  const displayWidth = source.width * scale;
  const displayHeight = source.height * scale;
  // 焦点靠近边缘时先保证完整覆盖，不能把图片向内推到露底。
  const x = Math.min(0, Math.max(viewport.width - displayWidth, viewport.width * targetPoint.x - displayWidth * sourceFocus.x));
  const y = Math.min(0, Math.max(viewport.height - displayHeight, viewport.height * targetPoint.y - displayHeight * sourceFocus.y));
  const crop = {
    left: Math.max(0, -x), top: Math.max(0, -y),
    right: Math.max(0, x + displayWidth - viewport.width), bottom: Math.max(0, y + displayHeight - viewport.height),
  };
  return { x, y, scale, displayWidth, displayHeight, crop };
}

/** 按真实画布和冻结焦点验证背景等比覆盖；DPR 不参与 CSS 几何。 */
export function checkNativeBackgroundSize({ sourceLogicalSize, logicalSize, canvasRect, backgroundRect, sourceFocus, targetPoint }) {
  const values = [sourceLogicalSize?.width, sourceLogicalSize?.height, logicalSize?.width, logicalSize?.height, canvasRect?.width, canvasRect?.height, backgroundRect?.width, backgroundRect?.height, canvasRect?.x, canvasRect?.y, backgroundRect?.x, backgroundRect?.y, sourceFocus?.x, sourceFocus?.y, targetPoint?.x, targetPoint?.y];
  if (values.some((value) => value == null)) return { status: 'unverified', reason: '缺少背景源帧逻辑资源尺寸、焦点或真实画布矩形' };
  if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value)) || values.slice(0, 8).some((value) => value <= 0) || values.slice(12).some((value) => value < 0 || value > 1)) return { status: 'fail', reason: '背景资源尺寸、矩形或焦点无效' };
  // 保留源帧宽高比，以同一比例映射到 CSS；分轴换算会掩盖非等比拉伸。
  const { x, y, displayWidth, displayHeight } = backgroundTransform(sourceLogicalSize, canvasRect, { sourceFocus, targetPoint });
  const expected = {
    x: canvasRect.x + x, y: canvasRect.y + y,
    width: displayWidth, height: displayHeight,
  };
  const actual = { x: backgroundRect.x, y: backgroundRect.y, width: backgroundRect.width, height: backgroundRect.height };
  const matches = Object.keys(expected).every((key) => Math.abs(actual[key] - expected[key]) <= 0.5);
  return { status: matches ? 'pass' : 'fail', expected, actual, reason: matches ? null : '背景覆盖矩形与源帧逻辑尺寸、焦点和等比缩放不一致' };
}
