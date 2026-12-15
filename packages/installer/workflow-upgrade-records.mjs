/** 盘点工作项中直接声明的记录引用，供升级后有边界地核对项目资料。 */
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const WORK_ITEMS = '.workflow-control/work-items';
const STATES = new Set([
  'INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING',
  'PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING',
  'COMPLETE', 'BLOCKED', 'RETURN',
]);

/** 校验项目内路径及其现存父级，读取前拒绝链接和逃逸。 */
function checkedPath(project, value) {
  if (typeof value !== 'string' || !value || /[\\:\u0000-\u001f\u007f]/u.test(value) || isAbsolute(value)
    || value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('路径不符合项目相对路径约定');
  }
  const target = resolve(project, value);
  const local = relative(project, target);
  if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new Error('路径越出项目');
  }
  let current = project;
  for (const segment of value.split('/')) {
    current = join(current, segment);
    let item;
    try { item = lstatSync(current); }
    catch (error) {
      if (error.code === 'ENOENT') return { target, missing: true };
      throw new Error('无法读取路径');
    }
    if (item.isSymbolicLink()) throw new Error('路径包含符号链接或目录联接');
  }
  return { target, missing: false };
}

/** 只识别合同中的具名引用对象，跳过用户消息、命令和任意正文。 */
function referencesOf(record) {
  const found = [];
  const history = new Set(['invalidatedRefs', 'returnRecord', 'transitionHistory']);
  const visualReviews = /^visual\.(?:reviews|targets\[\]\.reviews|hud\.targets\[\]\.reviews)\.(V2|LAYOUTDecomposition|LAYOUTLayout|ASSETS|V3)$/;
  const visualTarget = /^visual\.(?:targets\[\]|hud\.targets\[\])\.referenceTarget$/;
  /** 引用集合可能嵌套在视觉、阶段、数组或集成结构中。 */
  function visit(value, key = '', ref = '', location = '') {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const child of value) visit(child, key, ref, `${location}[]`);
      return;
    }
    // RETURN 留存的作废记录只表示历史，不属于当前工作项引用。
    const currentRef = visualReviews.test(location) ? `reviews.${key}`
      : visualTarget.test(location) ? 'referenceTarget'
        : /Refs?$/.test(key) ? key : ref;
    if (currentRef && typeof value.path === 'string') {
      found.push({ path: value.path, kind: currentRef });
      return;
    }
    for (const [childKey, child] of Object.entries(value)) {
      if (!location && history.has(childKey)) continue;
      visit(child, childKey, currentRef, location ? `${location}.${childKey}` : childKey);
    }
  }
  visit(record);
  return found;
}

/** 在约定工作项目录中读取当前文件，输出真实引用及需人工复核的缺口。 */
export function inspectUpgradeRecords(projectRoot) {
  const project = resolve(projectRoot);
  const workItems = [];
  const issues = [];
  let directory;
  try {
    directory = checkedPath(project, WORK_ITEMS);
    if (directory.missing) return { workItems, issues };
    if (!lstatSync(directory.target).isDirectory()) throw new Error('工作项目录不是普通目录');
  } catch (error) {
    issues.push({ path: WORK_ITEMS, reason: error.message });
    return { workItems, issues };
  }
  let names;
  try { names = readdirSync(directory.target).sort(); }
  catch {
    issues.push({ path: WORK_ITEMS, reason: '无法读取工作项目录' });
    return { workItems, issues };
  }
  for (const name of names) {
    if (!name.endsWith('.json') || /[\u0000-\u001f\u007f]/u.test(name)) continue;
    const path = `${WORK_ITEMS}/${name}`;
    try {
      const file = checkedPath(project, path);
      if (file.missing || !lstatSync(file.target).isFile()) throw new Error('工作项不是普通文件');
      let record;
      try { record = JSON.parse(readFileSync(file.target, 'utf8')); }
      catch { throw new Error('工作项无法读取或不是有效 JSON'); }
      if (!record || typeof record !== 'object' || Array.isArray(record)
        || typeof record.workItemId !== 'string' || !record.workItemId.trim()
        || !STATES.has(record.globalState)) throw new Error('工作项身份或状态未知');
      const scope = record.globalState === 'COMPLETE' ? 'history' : 'active';
      const references = [];
      const seen = new Set();
      for (const ref of referencesOf(record)) {
        try {
          const target = checkedPath(project, ref.path);
          const identity = `${ref.kind}\0${ref.path}`;
          if (seen.has(identity)) continue;
          seen.add(identity);
          references.push(ref);
          // 已结案引用可能随历史证据归档，保留声明供追溯，不当作当前缺口。
          if (scope === 'history') continue;
          if (target.missing) issues.push({ path: ref.path, reason: '工作项声明的引用文件不存在' });
          else if (!lstatSync(target.target).isFile()) issues.push({ path: ref.path, reason: '工作项声明的引用不是普通文件' });
        } catch (error) {
          if (scope === 'active') issues.push({ path, reason: `${ref.kind} 引用无效：${error.message}` });
        }
      }
      workItems.push({
        path, state: record.globalState, scope, references,
      });
    } catch (error) {
      issues.push({ path, reason: error.message });
    }
  }
  return { workItems, issues };
}
