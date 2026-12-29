import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { currentRequirements } from './current-requirements.mjs';
import { withWorkLockSync } from './work-lock.mjs';

/** 登记与验证在工作项提交后调用，重试从归档重建，不依赖上次导出的文件。 */
export async function syncCurrentRequirements(repo, workItem, loadWork, verifyFoundation) {
  const result = currentRequirements(repo, workItem, loadWork, verifyFoundation);
  const { files, workingFiles } = exportCurrentRequirements(repo, result).metadata;
  return { files, workingFiles };
}

/** 只比较上次由控制器写入的正文，用于保护手改。索引仅保留当前一套文档，不积累修订历史。 */
function outputText(bytes) {
  return bytes === null ? null : bytes.toString('utf8');
}

/** 只允许替换项目内独占的普通文件，索引也要接受同样的检查。 */
function readOutput(repo, file) {
  const { absolute } = repoPath(repo, file);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw new WorkflowError('当前版文档类型或链接异常，拒绝覆盖 ' + file);
  return readFileSync(absolute);
}

/** 同目录原子替换，提交前重新核对预检时的字节，避免覆盖期间发生的手改。 */
function replaceOutput(repo, file, body, expected) {
  const { absolute } = repoPath(repo, file);
  const temporary = absolute + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, body, { flag: 'wx', mode: 0o600 });
    if (outputText(readOutput(repo, file)) !== expected) throw new WorkflowError('当前版文档已变化，拒绝覆盖 ' + file);
    renameSync(temporary, absolute);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

/** 先检查全部文件，再写入有变化的正文。中断时索引同时记录替换前后的正文，允许下次从实际进度继续。 */
function publish(repo, folder, index, entries) {
  const raw = readOutput(repo, index);
  let state;
  if (raw !== null) {
    try { state = JSON.parse(raw); }
    catch { throw new WorkflowError('当前版文档索引损坏，拒绝覆盖 ' + index); }
  }
  const before = {};
  const next = {};
  const changed = [];
  for (const [name, body] of entries) {
    const file = folder + '/' + name;
    const actual = outputText(readOutput(repo, file));
    // 未登记的文件不能直接接管。只有初次生成中断时，待写入的文件才允许尚不存在。
    const previous = raw === null ? null : state?.files?.[name];
    const pending = state?.pending?.[name];
    const validPrevious = (previous === null && (raw === null || state?.pending)) || typeof previous === 'string';
    const validPending = state?.pending === undefined || typeof pending === 'string';
    if (!validPrevious || !validPending) {
      throw new WorkflowError('当前版文档索引损坏，拒绝覆盖 ' + index);
    }
    if (actual !== previous && actual !== pending) {
      throw new WorkflowError('已导出的当前版文档缺失或已修改，拒绝覆盖 ' + file);
    }
    before[name] = actual;
    next[name] = outputText(body);
    if (actual !== next[name]) changed.push([name, body]);
  }
  let expected = outputText(raw);
  if (changed.length) {
    const prepared = JSON.stringify({ files: before, pending: next }, null, 2) + '\n';
    replaceOutput(repo, index, prepared, expected);
    expected = outputText(prepared);
    for (const [name, body] of changed) replaceOutput(repo, folder + '/' + name, body, before[name]);
  }
  if (!changed.length && !state?.pending) return false;
  replaceOutput(repo, index, JSON.stringify({ files: next }, null, 2) + '\n', expected);
  return true;
}

/** 每个工作项的两版文档共用固定目录及导出锁，调用方可长期持有返回的相对路径。 */
export function exportCurrentRequirements(repo, result) {
  const { workItemId, markdown, workingMarkdown } = result.metadata;
  if (typeof workItemId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(workItemId)) {
    throw new WorkflowError('当前版文档需要合法的工作项 ID');
  }
  const keys = [markdown.GDD === undefined ? 'PRD' : 'GDD', 'architecture', 'dataDictionary', 'design'];
  const entries = keys.flatMap(key => [[key + '.md', markdown[key]], ['working-' + key + '.md', workingMarkdown?.[key]]]);
  if (entries.some(([, body]) => !body)) throw new WorkflowError('当前版文档不完整');
  const folder = '.workflow-control/current-requirements/' + workItemId;
  const index = folder + '/.index.json';
  result.changed = withWorkLockSync(repo, index, () => publish(repo, folder, index, entries));
  result.metadata.files = Object.fromEntries(keys.map(key => [key, folder + '/' + key + '.md']));
  result.metadata.workingFiles = Object.fromEntries(keys.map(key => [key, folder + '/working-' + key + '.md']));
  return result;
}
