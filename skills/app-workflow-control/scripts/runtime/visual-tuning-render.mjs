import { parentPort, workerData } from 'node:worker_threads';
import sharp from '../../../app-skill-runtime/sharp.mjs';
import '../../assets/visual-tuner-core.js';

/** 始终从冻结原图重放，按原始方向与透明度输出，避免预览缩略图降低正式稿分辨率。 */
async function renderDraft({ bytes, recipe }) {
  const core = globalThis.WorkshopVisualTunerCore;
  const image = sharp(Buffer.from(bytes), { limitInputPixels: 16777216, failOn: 'error' });
  const meta = await image.metadata();
  if ((meta.pages ?? 1) !== 1) throw new Error('多帧图须按动画工作流处理');
  core.validateSize(meta.width, meta.height);
  const { data, info: { width, height } } = await image.rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = core.render(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height, recipe);
  const output = await sharp(Buffer.from(pixels.buffer), { raw: { width, height, channels: 4 } }).png().toBuffer();
  // 小图的 Buffer 可能与其他对象共用 Node 内存池，不得直接转移底层缓冲区。
  const owned = Uint8Array.from(output);
  parentPort.postMessage(owned, [owned.buffer]);
}

await renderDraft(workerData);
