import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, WorkflowError } from './io.mjs';
import { imageType, readReferenced } from './stage5-review-records.mjs';

/** 源图和修订图均按项目内的文件身份及内容摘要核对，文件名相似不足以表明同一版本。 */
function sameImage(repo, a, b) {
  return Boolean(a?.path && b?.path && a.sha256 === b.sha256 && fileIdentityKey(repo, a.path) === fileIdentityKey(repo, b.path));
}

/** 只从明确登记的本轮拆解数据自动取图。其他附件可能是原稿、图标或其他状态，不能按顺序猜图。 */
export function resolveDecompositionImage(repo, manifest, read = readReferenced) {
  if (manifest.kind !== 'decomposition') return manifest;
  if (!Array.isArray(manifest.items)) throw new WorkflowError('拆解清单缺少审阅项');
  const item = manifest.items.find((entry) => entry?.id === 'approved-v2-source');
  const refs = manifest.items.flatMap((entry) => entry?.artifacts ?? []).filter((ref) => ref?.role === 'decomposition');
  if (!refs.length) return manifest;
  if (refs.length !== 1) throw new WorkflowError('请只指定一份当前拆解数据');
  if (!Array.isArray(item?.artifacts) || !item.artifacts.includes(refs[0])) {
    throw new WorkflowError('当前拆解数据须登记在 approved-v2-source 的 artifacts 中');
  }
  const { bytes } = read(repo, refs[0], '当前拆解数据', 1024 * 1024);
  let draft;
  try { draft = JSON.parse(bytes); } catch { throw new WorkflowError('当前拆解数据必须是 JSON'); }
  const spec = manifest.v3;
  if (draft?.stage !== 'V3' || draft.workItemId !== manifest.workItemId || draft.targetId !== manifest.reviewId
    || !sameImage(repo, draft.originalV2Source, item.image) || !draft.source?.path
    || !Array.isArray(draft.elements) || !Array.isArray(spec?.elements) || !spec.canvas
    || !isDeepStrictEqual(draft.canvas, spec?.canvas)) {
    throw new WorkflowError('当前拆解数据的工作项、目标、V2 原图或画布与审阅清单不符');
  }
  // 防止更新了技术稿和预览，仍在新图上叠加旧坐标。编号顺序不影响标注身份。
  const regions = new Map(draft.elements.map((entry) => [entry?.id, entry]));
  if (regions.size !== spec.elements.length || regions.size !== draft.elements.length ||
    spec.elements.some((entry) => !entry?.id || regions.get(entry.id)?.number !== entry.number ||
      !isDeepStrictEqual(regions.get(entry.id)?.bounds, entry.bounds))) {
    throw new WorkflowError('当前拆解数据的编号或位置已变化，请同步更新 v3.elements');
  }
  if (spec.revisionImage !== undefined && !sameImage(repo, spec.revisionImage, draft.source)) {
    throw new WorkflowError('修订图与当前拆解数据的 source 不一致，请移除过期声明或同步更新');
  }
  if (sameImage(repo, draft.source, item.image) || spec.revisionImage !== undefined) return manifest;
  return { ...manifest, v3: { ...spec, revisionImage: draft.source } };
}

/** 原稿继续证明 V2 目标身份。显式登记的修订图只接管拆解和布局的编号底图。 */
export function decompositionImage(manifest) {
  const item = manifest.items.find(({ id }) => id === 'approved-v2-source');
  const revision = manifest.v3?.revisionImage;
  if (revision === undefined) return item?.image;
  if (!item?.image) throw new WorkflowError('拆解修订图须保留 approved-v2-source 的 V2 原图');
  return revision;
}

/** 送审、确认和场景门禁均核验同一份文件，失效时不能退回旧图继续使用新坐标。 */
export function verifyRevisionImage(repo, manifest, read = readReferenced) {
  const image = decompositionImage(manifest);
  const { bytes } = read(repo, image, '拆解修订图', 15 * 1024 * 1024);
  imageType(bytes);
}

/** 仅在展示修订稿前读取图片头，按浏览器采用的方向检查标注画布，避免缩放错位。 */
export async function assertRevisionCanvas(repo, { manifest, v3 }) {
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  const { bytes } = readReferenced(repo, decompositionImage(manifest), '拆解修订图', 15 * 1024 * 1024);
  let metadata;
  try { metadata = await sharp(bytes).metadata(); }
  catch { throw new WorkflowError('无法读取拆解修订图的像素尺寸'); }
  const { width, height } = metadata.autoOrient ?? metadata;
  if (width !== v3.canvas.width || height !== v3.canvas.height) {
    throw new WorkflowError('拆解修订图的像素尺寸须与 v3.canvas 一致，请同步更新画布和标注');
  }
}

/** 布局只消费已确认拆解的底图、画布及编号，布局自己的附件不参与选图。 */
export function layoutDesignSource({ manifest, v3 }) {
  const image = decompositionImage(manifest);
  if (!image) return;
  return { image, preview: { itemId: 'approved-v2-source', canvas: v3.canvas, ...(v3.revised && { revised: true }),
    elements: v3.elements.map(({ id, number, title, bounds }) => ({ id, number, title, bounds })) } };
}
