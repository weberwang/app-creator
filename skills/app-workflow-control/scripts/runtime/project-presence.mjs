import { existsSync, readdirSync } from 'node:fs';
import { readJson, repoPath } from './io.mjs';

/** 在标准目录查找同项目、同栈的实际工作项，读取失败的无关旁支不影响当前任务。 */
export function projectWorkItems(repo, work, types) {
  const folder = repoPath(repo, '.workflow-control/work-items').absolute;
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .flatMap(({ name }) => {
      const path = `.workflow-control/work-items/${name}`;
      try {
        const project = readJson(repo, path, '项目工作项');
        return types.includes(project?.workItemType) && project.projectId === work.projectId && project.stack === work.stack
          ? [{ path, work: project }] : [];
      } catch { return []; }
    });
}

/** 只把正式登记的项目作为产品阶段门的来源。 */
export function registeredProjects(repo, work) {
  return projectWorkItems(repo, work, ['PROJECT']);
}
