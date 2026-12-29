import { WorkflowError } from './io.mjs';
import { drawioSources } from './drawio-preview.mjs';
import { readReferenced } from './stage5-review-records.mjs';

// 引擎自定义格式及材质依赖由作者在附件上明确标记，检查报告不作为模型源。
const MODEL_FILE = /\.(?:fbx|obj|mtl|glb|gltf|blend|dae|usd[acz]?|abc|3ds|max|ma|mb|c4d|ply|stl|mesh|prefab|rbxm|rbxmx)$/iu;

/** 只绑定同一条目的导出来源。正式 GLB 本身已是可交互预览，无需再次绑定自己。 */
function sourceFiles(kind, item) {
  if (kind === 'module-plan' && item.id === 'module-design-diagram') {
    return drawioSources(item);
  }
  if (kind !== 'asset-review' || !item.model) return [];
  return (item.artifacts ?? []).filter((ref) => ref?.path !== item.model.path &&
    (ref?.role === 'model-source' || MODEL_FILE.test(ref?.path)));
}

/** 在读取图片或模型前复核原件，避免送审之后源文件被覆盖、预览字节却仍然有效。 */
export function verifyPreviewSources(repo, kind, item) {
  for (const ref of sourceFiles(kind, item)) readReferenced(repo, ref, '预览源文件');
}

/** 预览与源文件按条目对应，同一预览不能同时声明两组不同的原件。 */
export function collectPreviewSources(manifest) {
  const diagram = manifest.kind === 'module-plan';
  if (!diagram && manifest.kind !== 'asset-review') return;
  const entries = new Map();
  for (const item of manifest.items) {
    const preview = diagram ? item.image : item.model;
    if (!preview || (diagram && item.id !== 'module-design-diagram')) continue;
    const paths = [...new Set(sourceFiles(manifest.kind, item).map(ref => ref.path))].sort();
    if (!paths.length) continue;
    const pair = JSON.stringify(paths);
    if (entries.has(preview.path) && entries.get(preview.path) !== pair) throw new WorkflowError('同一预览引用了不同的源文件');
    entries.set(preview.path, pair);
  }
  if (entries.size) return Object.fromEntries(entries);
}
