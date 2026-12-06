/** 生成有尺寸和像素预算的预览副本，原始项目文件不作修改。 */
export async function workshopPreviewImage(bytes) {
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  // 高纹理图片可能在首次编码后仍较大，有限次缩小确保多图可同屏传送。
  for (const [size, quality] of [[1280, 76], [960, 65], [720, 54], [480, 45]]) {
    const thumbnail = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate()
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
    if (thumbnail.length <= 256 * 1024) return `data:image/webp;base64,${thumbnail.toString('base64')}`;
  }
  return null;
}
