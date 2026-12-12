import { existsSync, readdirSync } from 'node:fs';
import { readJson, repoPath } from './io.mjs';

/** 查找同项目同技术栈的正式项目，读取失败的无关旁支不影响当前任务。 */
export function registeredProjects(repo, work) {
  const folder = repoPath(repo, '.workflow-control/work-items').absolute;
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .flatMap(({ name }) => {
      const path = `.workflow-control/work-items/${name}`;
      try {
        const project = readJson(repo, path, '项目工作项');
        return project?.workItemType === 'PROJECT' && project.projectId === work.projectId && project.stack === work.stack
          ? [{ path, work: project }] : [];
      } catch { return []; }
    });
}
