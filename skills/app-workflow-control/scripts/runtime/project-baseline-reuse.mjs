import { fileIdentityKey } from './io.mjs';

/** 生产归属由项目、技术栈和工作项路径决定。另由阶段门回读真实项目状态和决定。 */
export function sameFoundationProject(repo, foundation, consumer) {
  if (foundation?.workItemType !== 'FOUNDATION' || foundation.stack !== consumer.stack || foundation.projectId !== consumer.projectId) return false;
  for (const key of ['productProjectRef', 'gameProjectRef']) {
    const source = foundation[key], target = consumer[key];
    if (!source && !target) continue;
    if (!source?.path || !target?.path || fileIdentityKey(repo, source.path) !== fileIdentityKey(repo, target.path)) return false;
  }
  return true;
}