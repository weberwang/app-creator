import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { PRODUCT_REVIEW_TITLES } from './product-spec-review.mjs';
import { workshopMarkdownLinks } from './app-workshop-markdown.mjs';
import { drawioContentHash } from './drawio-preview.mjs';
import { repoPath, requireFile, WorkflowError } from './io.mjs';

/** 立项构想没有 kind。各组只解析本次送审原文，独立图件与原卡共用一次决定。 */
const titles = new Map([
  [undefined, '立项构想图'], ['critical-decisions', '关键决定图'], ['monetization', '盈利方案图'],
  ['core-loop', '核心循环试玩图'], ['technical-plan', '技术设计图'],
  ...Object.entries(PRODUCT_REVIEW_TITLES).map(([kind, title]) => [kind, title + '图']),
  ['gdd-game-loop', '游戏循环图'], ['prd-user-journey', '用户流程图'],
]);
const sourceLabel = '审阅图源文件';
const previewLabel = '审阅图预览';
const sourceLimit = 16 * 1024 * 1024;
const previewLimit = 2 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** 从文档相对路径解析图件。归一化后由项目引用校验根目录和符号链接。 */
function diagramPath(documentPath, href, label) {
  let path;
  try { path = decodeURIComponent(href); }
  catch { throw new WorkflowError(`${label}路径编码无效`); }
  if (!path || posix.isAbsolute(path) || /^[A-Za-z][\w+.-]*:/u.test(path) || /[\\?#]/u.test(path)) {
    throw new WorkflowError(`${label}须使用项目内的文档相对路径`);
  }
  return posix.join(posix.dirname(documentPath), path);
}

/** 同一次文件读取用于摘要和预览，防止实际显示图件与冻结版本不一致。 */
function readDiagramArtifact(repo, path, label, extension, limit) {
  if (typeof path !== 'string' || posix.extname(path).toLowerCase() !== extension) {
    throw new WorkflowError(`${label}须为 ${extension} 文件`);
  }
  const relative = requireFile(repo, path, label);
  const { absolute } = repoPath(repo, relative, label);
  const limitMiB = limit / (1024 * 1024);
  if (statSync(absolute).size > limit) throw new WorkflowError(`${label}须小于或等于 ${limitMiB} MiB`);
  const bytes = readFileSync(absolute);
  if (!bytes.length || bytes.length > limit) throw new WorkflowError(`${label}为空或超过 ${limitMiB} MiB`);
  if (extension === '.png' && (bytes.length < 33 || !bytes.subarray(0, 8).equals(pngSignature)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR'
    || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20))) {
    throw new WorkflowError(`${label}必须为有效的 PNG 图片`);
  }
  return { ref: { path: relative, sha256: createHash('sha256').update(bytes).digest('hex') }, bytes };
}

/** 图件有一项就须成对登记，其他章节的链接不进入本轮决定。 */
export function readProjectReviewDiagram(repo, documentPath, text, kind) {
  const title = titles.get(kind);
  if (!title) return;
  const links = workshopMarkdownLinks(text);
  const sources = links.filter(({ label }) => label === sourceLabel);
  const previews = links.filter(({ label }) => label === previewLabel);
  if (!sources.length && !previews.length) return;
  if (!documentPath) throw new WorkflowError('内联稿由工坊直接生成图解；登记独立审阅图请使用项目内的 Markdown 文件');
  if (sources.length !== 1 || previews.length !== 1) {
    throw new WorkflowError('审阅图须各登记一个「审阅图源文件」与「审阅图预览」链接');
  }
  const source = readDiagramArtifact(repo, diagramPath(documentPath, sources[0].href, sourceLabel), sourceLabel, '.drawio', sourceLimit);
  const preview = readDiagramArtifact(repo, diagramPath(documentPath, previews[0].href, previewLabel), previewLabel, '.png', previewLimit);
  const refs = { sourceRef: source.ref, previewRef: preview.ref };
  // 辅助比对值仅保存在服务端审阅槽，决定和面板仍绑定完整文件摘要。
  return { refs, drawioHash: drawioContentHash(source.bytes), preview: { title, ...refs, previewData: preview.bytes.toString('base64') } };
}

/** 推进阶段时复核图件字节，即使引用它们的 Markdown 未改动。 */
export function assertProjectReviewDiagram(repo, binding) {
  if (binding === undefined) return;
  const { sourceRef, previewRef } = binding ?? {};
  const source = readDiagramArtifact(repo, sourceRef?.path, sourceLabel, '.drawio', sourceLimit);
  const preview = readDiagramArtifact(repo, previewRef?.path, previewLabel, '.png', previewLimit);
  if (source.ref.sha256 !== sourceRef.sha256 || preview.ref.sha256 !== previewRef.sha256) {
    throw new WorkflowError('审阅图源文件或预览已变化，请重新打开卡片');
  }
}
