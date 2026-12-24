import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath, WorkflowError } from './io.mjs';
import { currentRequirements } from './current-requirements.mjs';

/** 登记与验证在工作项提交后调用，重试从归档重建，不依赖上次导出的文件。 */
export async function syncCurrentRequirements(repo, workItem, loadWork, verifyFoundation) {
  const result = currentRequirements(repo, workItem, loadWork, verifyFoundation);
  const { files, workingFiles } = exportCurrentRequirements(repo, result).metadata;
  return { files, workingFiles };
}

/** 将两版文档放在同一快照中发布。已有目录只读复核，拒绝用重新生成掩盖手动改写。 */
export function exportCurrentRequirements(repo, result) {
  const { workItemId, markdown, workingMarkdown } = result.metadata;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(workItemId)) throw new WorkflowError('当前版文档需要合法的工作项 ID');
  const keys = [markdown.GDD === undefined ? 'PRD' : 'GDD', 'architecture', 'dataDictionary', 'design'];
  const entries = keys.flatMap(key => [[key + '.md', markdown[key]], ['working-' + key + '.md', workingMarkdown?.[key]]]);
  if (entries.some(([, body]) => !body)) throw new WorkflowError('当前版文档不完整');
  const digest = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  const root = '.workflow-control/current-requirements/' + workItemId;
  const folder = root + '/' + digest;
  const target = repoPath(repo, folder).absolute;
  if (!existsSync(target)) {
    const parent = repoPath(repo, root).absolute;
    mkdirSync(parent, { recursive: true });
    const temporary = mkdtempSync(join(parent, '.export-'));
    try {
      // 同一文件系统整体发布，避免其他读取者看到只写出一部分的版本。
      for (const [name, body] of entries) writeFileSync(join(temporary, name), body, { flag: 'wx' });
      renameSync(temporary, target);
      result.changed = true;
    } catch (error) {
      for (const [name] of entries) {
        const path = join(temporary, name);
        if (existsSync(path)) unlinkSync(path);
      }
      rmdirSync(temporary);
      if (!existsSync(target)) throw error;
    }
  }
  for (const [name, body] of entries) {
    const file = folder + '/' + name;
    const path = repoPath(repo, file).absolute;
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile() || readFileSync(path, 'utf8') !== body) {
      throw new WorkflowError('已导出的当前版文档缺失或已修改，拒绝覆盖 ' + file);
    }
  }
  result.metadata.files = Object.fromEntries(keys.map(key => [key, folder + '/' + key + '.md']));
  result.metadata.workingFiles = Object.fromEntries(keys.map(key => [key, folder + '/working-' + key + '.md']));
  return result;
}
