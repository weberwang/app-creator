import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { zipFiles } from '../../../app-domain-toolkit/scripts/animation/atlas-editor/web/io.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { releaseFile } from './platform-release-files.mjs';

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_UPLOADS = 128;
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/u;
const REQUEST_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;

/** 将用户资料限制为可安全写入的普通文字。 */
function text(value, label, max = 12000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new WorkflowError(`${label}无效`);
  }
  return value.trim();
}

/** 构建过程读取源文件的真实版本，避免检查后被替换造成错绑。 */
async function readUpload(repo, upload, signal) {
  const path = repoPath(repo, upload.path, '平台上传文件');
  const before = await lstat(path.absolute);
  if (!before.isFile() || before.isSymbolicLink() || !before.size || before.size > MAX_ARCHIVE_BYTES) {
    throw new WorkflowError('平台上传文件为空、过大或不是普通文件');
  }
  const handle = await open(path.absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (before.dev !== opened.dev || before.ino !== opened.ino || before.size !== opened.size
      || before.mtimeMs !== opened.mtimeMs || before.ctimeMs !== opened.ctimeMs) throw new WorkflowError('上传文件已变化');
    signal?.throwIfAborted();
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (opened.size !== after.size || opened.mtimeMs !== after.mtimeMs || opened.ctimeMs !== after.ctimeMs
      || bytes.length !== opened.size || createHash('sha256').update(bytes).digest('hex') !== upload.sha256) {
      throw new WorkflowError('上传文件已变化，请重新核对材料');
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

/** 将已核对的填写稿和上传文件写成独立的平台材料 ZIP。 */
export async function writePlatformMaterialsArchive(repo, { platformId, platformLabel, requestId, fields, uploads, missing }, signal) {
  if (!ID.test(platformId ?? '') || !REQUEST_ID.test(requestId ?? '')) throw new WorkflowError('平台或请求标识无效');
  const label = text(platformLabel, '平台名称', 200);
  if (!Array.isArray(fields) || !Array.isArray(uploads) || !Array.isArray(missing)
    || fields.length > 200 || uploads.length > MAX_UPLOADS || missing.length > 200) throw new WorkflowError('平台材料清单无效');
  const projectedFields = fields.map((field) => ({ id: text(field.id, '字段标识', 100),
    label: text(field.label, '字段名称', 300), value: text(field.value, '填写内容') }));
  const gaps = missing.map((item) => ({ label: text(item.label, '缺项名称', 300), reason: text(item.reason, '缺项原因', 1000) }));
  const files = [];
  const slots = [];
  let total = 0;
  for (const [index, upload] of uploads.entries()) {
    if (!ID.test(upload.id ?? '') || !/^[a-f0-9]{64}$/u.test(upload.sha256 ?? '')) throw new WorkflowError('上传槽位或摘要无效');
    const extension = extname(upload.path ?? '').toLowerCase();
    if (!/^\.[a-z0-9]{1,8}$/u.test(extension)) throw new WorkflowError('上传文件类型无效');
    const bytes = await readUpload(repo, upload, signal);
    total += bytes.length;
    if (total > MAX_ARCHIVE_BYTES) throw new WorkflowError('平台上传材料超过打包大小上限');
    const name = `上传素材/${upload.id}-${String(index + 1).padStart(3, '0')}${extension}`;
    files.push({ name, blob: new Blob([bytes]) });
    slots.push({ id: upload.id, label: text(upload.label, '上传槽位名称', 300), path: name, sha256: upload.sha256 });
  }
  const manifest = { platformId, platformLabel: label, fields: projectedFields, uploads: slots, missing: gaps };
  const drafts = projectedFields.map(({ label: name, value }) => `${name}\n${value}`).join('\n\n');
  files.unshift({ name: '填写稿.txt', blob: new Blob([drafts], { type: 'text/plain;charset=utf-8' }) },
    { name: '物料清单.json', blob: new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }) });
  if (gaps.length) files.push({ name: '待补项.txt', blob: new Blob([gaps.map(({ label: name, reason }) => `${name}：${reason}`).join('\n')]) });
  signal?.throwIfAborted();
  const zip = await zipFiles(files);
  if (zip.size > MAX_ARCHIVE_BYTES + 4 * 1024 * 1024) throw new WorkflowError('平台材料包超过大小上限');
  const relative = `.workflow-control/platform-release/exports/${platformId}-materials-${requestId}.zip`;
  let target = repoPath(repo, relative, '材料包路径');
  await mkdir(dirname(target.absolute), { recursive: true });
  target = repoPath(repo, relative, '材料包路径');
  const temporary = `${target.absolute}.${randomUUID()}.tmp`;
  const bytes = Buffer.from(await zip.arrayBuffer());
  let handle;
  let temporaryCreated = false;
  try {
    handle = await open(temporary, 'wx', 0o600);
    temporaryCreated = true;
    await handle.writeFile(bytes);
    await handle.close();
    handle = undefined;
    signal?.throwIfAborted();
    try {
      // 原子硬链接不覆盖现有文件，同一请求重试仅复用完全一致的输出。
      await link(temporary, target.absolute);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = await lstat(target.absolute);
      if (!existing.isFile() || existing.isSymbolicLink() || existing.size !== bytes.length
        || !bytes.equals(await readFile(target.absolute))) throw new WorkflowError('同一请求的材料包已存在且内容不同');
    }
  } finally {
    await handle?.close();
    if (temporaryCreated) await unlink(temporary).catch(() => {});
  }
  // 移除临时硬链接会改变同一文件的元数据，清理完成后再登记 ZIP 身份。
  return releaseFile(repo, relative, { format: true });
}
