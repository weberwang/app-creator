import { WorkflowError } from './io.mjs';
import { digest, HASH, readReferenced } from './stage5-review-records.mjs';

// 引擎自定义格式及材质依赖由作者在附件上明确标记，检查报告不作为模型源。
const MODEL_FILE = /\.(?:fbx|obj|mtl|glb|gltf|blend|dae|usd[acz]?|abc|3ds|max|ma|mb|c4d|ply|stl|mesh|prefab|rbxm|rbxmx)$/iu;

/** 只绑定同一条目的导出来源。正式 GLB 本身已是可交互预览，无需再次绑定自己。 */
function sourceFiles(kind, item) {
  const files = item.artifacts ?? [];
  if (kind === 'module-plan' && item.id === 'module-design-diagram') {
    return files.filter((ref) => /\.drawio$/iu.test(ref?.path));
  }
  if (kind !== 'asset-review' || !item.model) return [];
  return files.filter((ref) => ref?.sha256 !== item.model.sha256 &&
    (ref?.role === 'model-source' || MODEL_FILE.test(ref?.path)));
}

/** 在读取图片或模型前复核原件，避免送审之后源文件被覆盖、预览字节却仍然有效。 */
export function verifyPreviewSources(repo, kind, item) {
  for (const ref of sourceFiles(kind, item)) readReferenced(repo, ref, '预览源文件');
}

/** 校验导出时记录的源摘要集合。改文件名、调整附件顺序或重复列出同一原件不改变版本。 */
export function collectPreviewSources(manifest) {
  const diagram = manifest.kind === 'module-plan';
  if (!diagram && manifest.kind !== 'asset-review') return;
  const entries = new Map();
  for (const item of manifest.items) {
    const preview = diagram ? item.image : item.model;
    if (!preview || (diagram && item.id !== 'module-design-diagram')) continue;
    const expected = [...new Set(sourceFiles(manifest.kind, item).map((ref) => ref.sha256))].sort();
    const hashes = preview.sourceHashes === undefined ? [] : preview.sourceHashes;
    if (!Array.isArray(hashes) || hashes.length !== expected.length ||
      [...hashes].sort().some((hash, index) => typeof hash !== 'string' || !HASH.test(hash) || hash !== expected[index])) {
      const field = diagram ? 'image.sourceHashes' : 'model.sourceHashes';
      throw new WorkflowError(`审阅项 ${item.id} 的 ${field} 与正式源文件不一致，请重新导出并登记本次来源摘要`);
    }
    // 同一批次不同条目的相同预览不能代替来源不同的两件成品。
    const fingerprint = digest(Buffer.from(JSON.stringify(expected)));
    if (entries.has(preview.sha256) && entries.get(preview.sha256) !== fingerprint) {
      throw new WorkflowError('同一份预览不能绑定不同版本的源文件');
    }
    entries.set(preview.sha256, fingerprint);
  }
  if (entries.size) return Object.fromEntries(entries);
}
