/** 只保留尺寸，避免把文件身份或其他视口属性带入坐标映射。 */
function imageSize(value, label) {
  const { width, height } = value ?? {};
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new Error(label + '的 width 和 height 必须是安全范围内的正整数');
  }
  return { width, height };
}

/** 完整设计稿以目标宽高比为基准，保留整图并将两侧剩余空间均分。 */
export function assessDesignSize(viewport, sourceSize, { exact = false } = {}) {
  const target = imageSize(viewport, '目标视口');
  const source = imageSize(sourceSize, '原稿');
  const description = `成稿实际尺寸 ${source.width}×${source.height}，期望 ${target.width}×${target.height}`;
  if (exact && (source.width !== target.width || source.height !== target.height)) {
    throw new Error(description + '，须与目标视口尺寸逐像素一致');
  }
  if (Math.sign(source.width - source.height) !== Math.sign(target.width - target.height)) {
    throw new Error(description + '，原稿与目标视口方向不一致');
  }

  // 交叉相乘后再比较分数，确保 0.5%、2% 和 1.5 倍的边界不受浮点误差影响。
  const baseline = BigInt(target.width) * BigInt(source.height);
  const delta = BigInt(source.width) * BigInt(target.height) - baseline;
  const difference = delta < 0n ? -delta : delta;
  if (difference * 50n > baseline) throw new Error(description + '，原稿与目标视口的宽高比相对偏差超过 2%');
  const axis = delta >= 0n ? 'width' : 'height';
  return {
    viewport: target, sourceSize: source,
    aspectError: Number(difference) / Number(baseline),
    status: difference * 200n <= baseline ? 'pass' : 'warn',
    lowResolution: BigInt(target[axis]) * 2n > BigInt(source[axis]) * 3n,
    fit: 'contain', scale: target[axis] / source[axis],
    // 直接从乘积差求留边，避免同宽高比的图片因浮点相减产生微小负偏移。
    offsetX: delta < 0n ? Number(-delta) / (2 * source.height) : 0,
    offsetY: delta > 0n ? Number(delta) / (2 * source.width) : 0,
  };
}

/** 原稿矩形可以有小数坐标，超出原图时拒绝映射，避免靠裁切掩盖坐标系错误。 */
export function mapDesignRect(mapping, rect) {
  const { sourceSize, scale, offsetX, offsetY } = assessDesignSize(mapping?.viewport, mapping?.sourceSize);
  if (mapping.fit !== 'contain' || mapping.scale !== scale || mapping.offsetX !== offsetX || mapping.offsetY !== offsetY) {
    throw new Error('原稿映射须与目标视口等比居中的计算结果一致');
  }
  const { x, y, width, height } = rect ?? {};
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0
      || x >= sourceSize.width || y >= sourceSize.height || x + width > sourceSize.width || y + height > sourceSize.height) {
    throw new Error('原稿矩形须在原图边界内，坐标须为有限数，宽高须为正数');
  }
  return { x: x * scale + offsetX, y: y * scale + offsetY, width: width * scale, height: height * scale };
}
