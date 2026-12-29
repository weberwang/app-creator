import { readFileSync } from 'node:fs';
import { checkedPath } from '../verification/file-identities.mjs';

/** 复用同一正式转换记录版本，要求所有转换记录携带源稿冻结记录。 */
export const SVG_RASTERIZATION_VERSION = 'svg-rasterization/2.0';

/** 校验冻结记录文件引用的路径。 */
export function isSvgSourceReviewRef(ref) {
  return typeof ref?.path === 'string' && Boolean(ref.path.trim());
}

/** 核对当前源稿的机器冻结记录，并核对实际读取的记录与冻结版本一致。 */
export function readSvgSourceReview(projectRoot, reviewPath, { sourcePath, assetId, workItemId, candidateId }) {
  if (typeof reviewPath !== 'string' || !reviewPath.trim()) throw new Error('转换正式图片前必须提供 SVG 源稿冻结记录');
  const label = 'SVG 源稿冻结记录';
  let identity;
  let bytes;
  try {
    identity = checkedPath(projectRoot, reviewPath, label);
    bytes = readFileSync(identity.absolute);
  }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`${label}记录不存在，须先冻结当前源稿`);
    throw error;
  }
  let review;
  try { review = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error(`${label}不是有效 JSON`); }
  if (review?.schemaVersion !== '1.0' || review.stage !== 'ASSETS' || review.purpose !== 'svg-source'
    || review.status !== 'PASS' || 'decision' in review || 'userMessageRef' in review || !['objectId', 'workItemId', 'candidateId']
      .every((key) => typeof review[key] === 'string' && review[key].trim())) {
    throw new Error(`${label}未通过机器检查或资产身份无效`);
  }
  if (review.targetRef !== sourcePath) {
    throw new Error('当前 SVG 源稿与冻结记录的路径不一致，须重新冻结');
  }
  for (const [key, expected] of Object.entries({ objectId: assetId, workItemId, candidateId })) {
    if (expected !== undefined && review[key] !== expected) throw new Error(`${label}未绑定当前资产、工作项或候选`);
  }
  return { path: identity.relative };
}
