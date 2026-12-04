import { WorkflowError } from './io.mjs';

/** 限制卡片预览体积，原始高精度模型可作为同条目的正式工件关联。 */
export const V4_MODEL_PREVIEW_LIMIT = 16 * 1024 * 1024;

/** 校验自包含 GLB 2.0，预览文件不得请求其他文件或访问网络。 */
export function validateV4ModelPreview(bytes) {
  const invalid = () => new WorkflowError('模型预览需要有效的 GLB 2.0 文件');
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2
    || bytes.readUInt32LE(8) !== bytes.length || bytes.toString('ascii', 16, 20) !== 'JSON') throw invalid();
  const end = 20 + bytes.readUInt32LE(12);
  if (end <= 20 || end > bytes.length || end % 4 !== 0) throw invalid();
  let gltf;
  try { gltf = JSON.parse(bytes.toString('utf8', 20, end)); } catch { throw invalid(); }
  if (gltf?.asset?.version !== '2.0' || !Array.isArray(gltf.scenes) || !gltf.scenes.length) throw invalid();
  // 标准 GLB 使用 BIN 区和 bufferView 嵌入几何及贴图，拒绝外部 URI 和非模型数据。
  for (const key of ['buffers', 'images']) {
    const entries = gltf[key] ?? [];
    const embedded = key === 'buffers' ? /^data:application\/(?:octet-stream|gltf-buffer);base64,[A-Za-z0-9+/]+={0,2}$/
      : /^data:image\/(?:png|jpeg|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/;
    if (!Array.isArray(entries) || entries.some((entry) => !entry || typeof entry !== 'object'
      || (Object.hasOwn(entry, 'uri') && (typeof entry.uri !== 'string' || !embedded.test(entry.uri))))) {
      throw new WorkflowError('GLB 几何和贴图必须内嵌，不能使用外部 URI');
    }
  }
  if (end !== bytes.length && (end + 8 > bytes.length || bytes.readUInt32LE(end + 4) !== 0x004e4942
    || end + 8 + bytes.readUInt32LE(end) !== bytes.length)) throw invalid();
}
