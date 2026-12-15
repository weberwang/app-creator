import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { registeredProjects } from './project-presence.mjs';
import { bindWorkSource } from './work-source.mjs';

/** 读取同项目同栈的最终验收工作项，不把中途集成当作最终结果。 */
function finalItem(repo, work, path) {
  const relative = requireFile(repo, path, '最终集成工作项');
  const item = readJson(repo, relative, '最终集成工作项');
  if (item?.workItemType !== 'INTEGRATION' || item.integrationPurpose !== 'final'
    || item.projectId !== work.projectId || item.stack !== work.stack || item.globalState !== 'COMPLETE') {
    throw new WorkflowError('发布须绑定同项目同技术栈已完成的最终集成');
  }
  return { relative, item };
}

/** 已有完整项目实际发布前冻结唯一的最终集成工作项，准备任务不增加约束。 */
export function bindReleaseIntegration(repo, work, source) {
  if (work.workItemType !== 'RELEASE' || work.releaseIntent !== 'publish') {
    if (source !== undefined) throw new WorkflowError('最终集成来源仅适用于实际发布任务');
    return work;
  }
  if (!registeredProjects(repo, work).length && source === undefined) return work;
  let path = source;
  if (path === undefined) {
    const folder = repoPath(repo, '.workflow-control/work-items').absolute;
    const matches = existsSync(folder) ? readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json')).flatMap(({ name }) => {
        const candidate = `.workflow-control/work-items/${name}`;
        try { return [finalItem(repo, work, candidate).relative]; } catch { return []; }
      }) : [];
    if (matches.length !== 1) throw new WorkflowError('实际发布须指定唯一已完成的最终集成工作项');
    [path] = matches;
  }
  const { relative } = finalItem(repo, work, path);
  work.finalIntegrationRef = { path: relative, sha256: createHash('sha256').update(readFileSync(repoPath(repo, relative).absolute)).digest('hex') };
  return work;
}

/** 在执行与发布前复验冻结版本和最终集成全部状态、来源及执行证据。 */
export function assertReleaseIntegration(repo, work, inspectSource) {
  if (work.workItemType !== 'RELEASE' || work.releaseIntent !== 'publish') return;
  if (!work.finalIntegrationRef && !work.returnRecord?.previousFinalIntegrationRef && !registeredProjects(repo, work).length) return;
  const ref = work.finalIntegrationRef;
  if (!ref || typeof ref.path !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError('实际发布缺少已冻结的最终集成，请先用 rebind-upstream 重新绑定', 'UPSTREAM_CHANGED');
  const { relative, item } = finalItem(repo, work, ref.path);
  if (createHash('sha256').update(readFileSync(repoPath(repo, relative).absolute)).digest('hex') !== ref.sha256) {
    throw new WorkflowError('最终集成工作项版本已变化，请重新绑定并验收。使用 rebind-upstream 核对新版本', 'UPSTREAM_CHANGED');
  }
  if (typeof inspectSource !== 'function') throw new WorkflowError('发布缺少最终集成复验能力');
  const result = inspectSource(repo, bindWorkSource(item, relative));
  if (result?.status !== 'PASS') throw new WorkflowError(`最终集成复验未通过：${result?.blocking?.join('；') || '缺少有效结果'}`);
}
