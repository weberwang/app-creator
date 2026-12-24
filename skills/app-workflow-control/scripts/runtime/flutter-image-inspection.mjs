import { readFileSync } from 'node:fs';
import loadDependency from '../../../app-skill-runtime/dependencies.cjs';

/** 独立进程解码正式图片，只检查文件技术属性，不判断画面或风格。 */
async function inspect() {
  const sharp = loadDependency('sharp');
  const composite = process.argv[2] === '--loading-composite';
  // 合成稿使用核对过摘要的字节，避免校验过程中原路径被替换。
  const image = sharp(composite ? readFileSync(0) : process.argv[2], { animated: true, limitInputPixels: 100000000 });
  const metadata = await image.metadata();
  // 检查所有解码帧的实际透明度，允许不透明的 RGBA。无透明通道也完整解码，防止损坏的数据段通过。
  if (composite && metadata.hasAlpha) image.extractChannel('alpha');
  const pixels = await image.raw().toBuffer();
  if (composite) {
    const valid = !metadata.hasAlpha || pixels.every(value => value === 255);
    process.stdout.write(JSON.stringify({ valid }));
    return;
  }
  process.stdout.write(JSON.stringify({ width: metadata.width, height: metadata.pageHeight ?? metadata.height, pages: metadata.pages ?? 1, format: metadata.format, hasAlpha: metadata.hasAlpha }));
}

inspect().catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });
