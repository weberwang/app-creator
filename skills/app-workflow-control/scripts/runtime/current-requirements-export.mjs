import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath, WorkflowError } from './io.mjs';

/** 导出目录按四份正文共同寻址。已有目录只读复核，拒绝用重新生成掩盖手动改写。 */
export function exportCurrentRequirements(repo, result) {
  const { workItemId, markdown } = result.metadata;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(workItemId)) throw new WorkflowError('当前版文档需要合法的工作项 ID');
  const keys = [markdown.GDD === undefined ? 'PRD' : 'GDD', 'architecture', 'dataDictionary', 'design'];
  if (keys.some(key => !markdown[key])) throw new WorkflowError('当前版文档不完整');
  const digest = createHash('sha256').update(JSON.stringify(keys.map(key => [key, markdown[key]]))).digest('hex');
  const root = '.workflow-control/current-requirements/' + workItemId;
  const folder = root + '/' + digest;
  const target = repoPath(repo, folder).absolute;
  const files = Object.fromEntries(keys.map(key => [key, folder + '/' + key + '.md']));
  if (!existsSync(target)) {
    const parent = repoPath(repo, root).absolute;
    mkdirSync(parent, { recursive: true });
    const temporary = mkdtempSync(join(parent, '.export-'));
    try {
      // 同一文件系统整体发布，避免其他读取者看到只写出一部分的版本。
      for (const key of keys) writeFileSync(join(temporary, key + '.md'), markdown[key], { flag: 'wx' });
      renameSync(temporary, target);
      result.changed = true;
    } catch (error) {
      for (const key of keys) {
        const path = join(temporary, key + '.md');
        if (existsSync(path)) unlinkSync(path);
      }
      rmdirSync(temporary);
      if (!existsSync(target)) throw error;
    }
  }
  for (const key of keys) {
    const path = repoPath(repo, files[key]).absolute;
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile() || readFileSync(path, 'utf8') !== markdown[key]) {
      throw new WorkflowError('已导出的当前版文档缺失或已修改，拒绝覆盖 ' + files[key]);
    }
  }
  result.metadata.files = files;
  return result;
}
