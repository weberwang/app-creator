import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadProfile } from './validation.mjs';

/** 只在当前栈安装了相应能力时给出阶段阅读入口，不改变工作项门禁。 */
export function inspectStatusRoutes(repo, work) {
  if (work.stageId !== 'scene-production' || work.workItemType !== 'SCENE'
    || work.visual?.designRoute !== 'world-3d' || !/^V[1-5]$/.test(work.visual?.stage ?? '')
    || ['BLOCKED', 'RETURN', 'COMPLETE'].includes(work.globalState)) return {};

  const path = '.agents/skills/app-3d-scene-workflow/SKILL.md';
  const profile = loadProfile(repo, work.stack);
  if (!profile.capabilitySkills?.includes('app-3d-scene-workflow')) return {};
  try {
    if (!statSync(resolve(repo, path)).isFile()) return {};
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return {};
    throw error;
  }
  // 锚点只标识当前阶段的阅读位置，不表示该阶段已经获得执行批准。
  return { sceneWorkflow: { path, stage: work.visual.stage, anchor: `stage-${work.visual.stage.toLowerCase()}` } };
}
