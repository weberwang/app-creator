import { readFileSync } from 'node:fs';
import loadDependency from '../../../app-skill-runtime/dependencies.cjs';

/** 只核对源文件的透明通道。逐帧排除满屏底色或遮罩，避免动画仅首帧透明。 */
function checkOverlay(alpha, width, height) {
  const size = width * height;
  if (!size || alpha.length % size || !alpha.some(value => value > 0)) return false;
  for (let start = 0; start < alpha.length; start += size) {
    const frame = alpha.subarray(start, start + size);
    // 内部镂空不能证明画布透明。前景可以贴边，不强制留白比例或固定尺寸。
    if (!frame.some((value, index) => value === 0 && (index < width || index >= size - width
      || index % width === 0 || index % width === width - 1))) return false;
  }
  return true;
}

/** 独立进程解码正式图片，只检查文件技术属性，不判断画面或风格。 */
async function inspect() {
  const sharp = loadDependency('sharp');
  const overlay = process.argv[2] === '--loading-alpha';
  const image = sharp(overlay ? readFileSync(0) : process.argv[2], { animated: true, limitInputPixels: 100000000 });
  const metadata = await image.metadata();
  if (overlay) {
    // 从已核对摘要的字节解码，防止路径在检查中被换图。普通图像检查无需提取透明通道。
    const valid = metadata.hasAlpha && checkOverlay(await image.extractChannel('alpha').raw().toBuffer(),
      metadata.width, metadata.pageHeight ?? metadata.height);
    process.stdout.write(JSON.stringify({ valid }));
    return;
  }
  // 完整解码能发现损坏的数据段，不能以头部元数据冒充资源可读取。
  await image.raw().toBuffer();
  process.stdout.write(JSON.stringify({ width: metadata.width, height: metadata.pageHeight ?? metadata.height, pages: metadata.pages ?? 1, format: metadata.format, hasAlpha: metadata.hasAlpha }));
}

inspect().catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });
