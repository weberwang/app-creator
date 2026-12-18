import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { hasDraftMarker } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { releaseFile, releaseFileCurrent } from './platform-release-files.mjs';

/** 文字字段与实际平台填写位对应，长度约束按字符或字节分别记录。 */
const field = (id, label, options = {}) => ({ id, label, ...options });
const title = field('listing-title', '商店标题', { required: true });
const description = field('description', '详细介绍', { required: true });
const shortDescription = field('short-description', '简短介绍', { required: true });
const category = field('genre', '类型或分类', { required: true });
const tags = field('tags', '标签');
const controls = field('controls', '操作说明', { required: true });
const privacyUrl = field('privacy-url', '隐私政策网址', { required: true, url: true });

/** 各渠道公共填写稿白名单，账号、构建参数和签名材料不进入填写稿。 */
const COPY_FIELDS = {
  steam: [title, shortDescription, description, tags, field('developer', '开发者'), field('publisher', '发行商')],
  itchio: [title, field('short-description', '短描述'), description, category, tags, field('controls', '操作说明'),
    field('ai-disclosure', '生成式 AI 使用声明')],
  'youtube-playables': [title, description, category, field('developer', '开发者', { required: true }),
    field('publisher', '发行商', { required: true }), field('listing-language', '标题及描述语言', { required: true }),
    field('accessibility', '可访问性功能')],
  crazygames: [title, { ...description, plain: true }, controls, category, { ...tags, maxItems: 5 },
    field('tools', '制作工具', { required: true }), field('orientation', '移动端方向'), field('fullscreen', '全屏支持')],
  'wechat-minigame': [{ ...title, label: '正式中文名称' }, field('short-name', '中文简称', { required: true }), description,
    field('scenes', '场景整体介绍', { required: true }), field('gameplay', '完整玩法介绍', { required: true }),
    field('systems', '游戏系统介绍', { required: true })],
  'douyin-minigame': [title, description, category, field('controls', '操作说明')],
  taptap: [title, description, field('tagline', '推荐语'), field('developer-notes', '开发者的话'), category, tags],
  'google-play': [{ ...title, maxLength: 30 }, { ...shortDescription, maxLength: 80 },
    { ...description, maxLength: 4000 }, privacyUrl, category, field('preview-video-url', '预览视频网址', { url: true }),
    field('release-notes', '版本更新说明')],
  'app-store': [{ ...title, maxLength: 30 }, field('subtitle', '副标题', { maxLength: 30 }),
    { ...description, maxLength: 4000, plain: true }, field('promotional-text', '推广文本', { maxLength: 170 }),
    field('keywords', '关键词', { required: true, maxBytes: 100 }),
    field('support-url', '支持网站', { required: true, url: true }), privacyUrl, category, field('release-notes', '版本更新说明')],
};

/** 多文件槽位按原始用途标记，供列表预览和 ZIP 内清单使用。 */
const SCREENSHOT_GROUPS = [
  { id: 'scene-screenshots', label: '场景截图', kind: 'image', min: 3 },
  { id: 'gameplay-screenshots', label: '玩法截图', kind: 'image', min: 3 },
  { id: 'system-screenshots', label: '游戏系统截图', kind: 'image', min: 3 },
];
/** 基础平台素材的已知尺寸和数量，设备专用槽位依实际渠道另核。 */
const SLOT_RULES = {
  'google-play': { 'app-icon': { size: [512, 512], formats: ['png'] }, cover: { size: [1024, 500], formats: ['png', 'jpeg'] },
    screenshots: { min: 2, formats: ['png', 'jpeg'] } },
  crazygames: { 'cover-landscape': { size: [1920, 1080] }, 'cover-portrait': { size: [800, 1200] }, 'cover-square': { size: [800, 800] } },
  'youtube-playables': { 'thumbnail-landscape': { ratio: [16, 9] }, 'thumbnail-portrait': { ratio: [5, 7] }, 'thumbnail-square': { ratio: [1, 1] } },
  'wechat-minigame': { 'app-icon': { min: 1 } },
};
const INLINE_BYTES = 2 * 1024 * 1024;

/** 以现有材料目录复用公开图片和视频，排除引擎启动配置及构建脚本。 */
export function platformMaterialContract(spec) {
  const uploads = spec.materials.filter(({ id, kind }) =>
    (kind === 'image' && id !== 'startup-image' && (id !== 'app-icon' || !['youtube-playables', 'crazygames'].includes(spec.id)))
      || (kind === 'file' && id.startsWith('video-')))
    .map(({ id, label, kind, required }) => ({ id, label, kind: kind === 'file' ? 'video' : kind, min: required ? 1 : 0, ...SLOT_RULES[spec.id]?.[id] }));
  if (spec.id === 'wechat-minigame') uploads.push(...SCREENSHOT_GROUPS);
  return { fields: COPY_FIELDS[spec.id], uploads };
}

/** 校验公开填写稿的长度、纯文本和实际可填写的网址格式。 */
function validCopy(definition, value) {
  if (!value || [...value].length > (definition.maxLength ?? 4000) || Buffer.byteLength(value) > (definition.maxBytes ?? 16000)
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) return false;
  if (definition.plain && /<\/?[a-z][^>]*>/iu.test(value)) return false;
  if (definition.maxItems && value.split(/[,，\n]/u).filter((part) => part.trim()).length > definition.maxItems) return false;
  if (!definition.url) return true;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

/** 检查公开上传素材的实际文件签名，图片与视频的规格另由执行方按渠道核验。 */
async function publicFile(repo, source, slot) {
  const ref = releaseFile(repo, source);
  const extension = extname(ref.path).toLowerCase();
  const descriptor = openSync(repoPath(repo, ref.path).absolute, 'r');
  const header = Buffer.alloc(16);
  let bytes;
  try { bytes = header.subarray(0, readSync(descriptor, header, 0, header.length, 0)); }
  finally { closeSync(descriptor); }
  let valid = false;
  if (slot.kind === 'video') valid = ['.mp4', '.mov'].includes(extension)
    && ['ftyp', 'moov', 'mdat', 'wide'].includes(bytes.toString('ascii', 4, 8));
  else if (extension === '.png') valid = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  else if (['.jpg', '.jpeg'].includes(extension)) valid = bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  else if (extension === '.webp') valid = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!valid) throw new WorkflowError(`${slot.label}的实际文件格式与上传槽位不匹配`);
  if (slot.formats || slot.size || slot.ratio) {
    const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
    const { format, width, height } = await sharp(repoPath(repo, ref.path).absolute, { limitInputPixels: 40_000_000 }).metadata();
    if ((slot.formats && !slot.formats.includes(format)) || (slot.size && (width !== slot.size[0] || height !== slot.size[1]))
      || (slot.ratio && width * slot.ratio[1] !== height * slot.ratio[0])) return null;
  }
  return ref;
}

/** 同一平台的一次导出只接收声明的字段和上传槽位，避免输入被静默覆盖。 */
function byId(rows, definitions, label) {
  const result = new Map();
  for (const row of rows ?? []) {
    if (!definitions.some(({ id }) => id === row.id) || result.has(row.id)) throw new WorkflowError(`${label}存在未知或重复项目：${row.id}`);
    result.set(row.id, row);
  }
  return result;
}

/** 合并原卡已填写资料与本次生成稿，并把无依据或待采集的项目留在待补项。 */
export async function collectPlatformMaterials(repo, spec, item, draft) {
  const contract = platformMaterialContract(spec);
  const text = byId(draft.fields, contract.fields, '平台文案');
  const files = byId(draft.uploads, contract.uploads, '上传素材');
  const missing = (draft.missing ?? []).map(({ label, reason }) => ({ label: label.trim(), reason: reason.trim() }));
  const fields = [];
  for (const definition of contract.fields) {
    const { id, label, required } = definition;
    const value = (text.get(id)?.value ?? item.materials[id]?.value ?? '').trim();
    // 公开填写稿只收录正式文案，网址按原有地址规则核对，避免把路径当作产品文字。
    if (!definition.url && hasDraftMarker(value)) missing.push({ label, reason: '请按正式方案补充文案' });
    else if (validCopy(definition, value)) fields.push({ id, label, value });
    else if (required || value) missing.push({ label, reason: value ? '内容不符合此字段的格式或长度要求' : '待补充已核实的填写内容' });
  }
  const uploads = [];
  const screenshotHashes = new Set();
  for (const slot of contract.uploads) {
    const supplied = files.get(slot.id)?.paths;
    const saved = item.materials[slot.id];
    const paths = supplied ?? (saved?.path && releaseFileCurrent(repo, saved, true) ? [saved.path] : []);
    const hashes = SCREENSHOT_GROUPS.some(({ id }) => id === slot.id) ? screenshotHashes : new Set();
    let count = 0;
    for (const path of paths) {
      const ref = await publicFile(repo, path, slot);
      if (!ref) {
        missing.push({ label: slot.label, reason: '有素材的尺寸、比例或格式不符合要求，暂未打包' });
        continue;
      }
      if (hashes.has(ref.sha256)) continue;
      hashes.add(ref.sha256);
      count++;
      uploads.push({ id: slot.id, label: slot.label, path: ref.path, sha256: ref.sha256 });
    }
    if (count < slot.min) missing.push({ label: slot.label, reason: `还需 ${slot.min - count} 个不同的有效文件` });
    else if (saved?.path && !supplied && !count) missing.push({ label: slot.label, reason: '已登记素材文件缺失或发生变化' });
  }
  return { fields, uploads, missing };
}

/** 经确认的本地 ZIP 才能回读，小包直接下载，大包保留磁盘路径。 */
export function readPlatformMaterialsArchive(repo, output) {
  if (!output || output.bytes > INLINE_BYTES || !releaseFileCurrent(repo, output, true)) {
    throw new WorkflowError('此物料 ZIP 当前不可直接下载，请使用卡片中的本地路径');
  }
  const descriptor = openSync(repoPath(repo, output.path).absolute, 'r');
  const buffer = Buffer.alloc(output.bytes + 1);
  let length = 0;
  try {
    // 只回传和导出记录完全一致的字节，避免将后来替换的文件送到界面。
    while (length < buffer.length) {
      const chunk = readSync(descriptor, buffer, length, buffer.length - length, length);
      if (!chunk) break;
      length += chunk;
    }
  } finally { closeSync(descriptor); }
  const bytes = buffer.subarray(0, length);
  if (length !== output.bytes || createHash('sha256').update(bytes).digest('hex') !== output.sha256) throw new WorkflowError('物料 ZIP 已变化，请重新导出');
  return { name: basename(output.path), mimeType: 'application/zip', data: bytes.toString('base64') };
}

/** 只把可以通过当前卡片传输的导出记录标记为可下载。 */
export function platformMaterialsDownloadable(output) {
  return Boolean(output && output.bytes <= INLINE_BYTES);
}
