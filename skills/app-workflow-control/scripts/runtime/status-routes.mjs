import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProfile } from './validation.mjs';

/** 插件包中的技能与控制器处于同一发行目录。 */
const bundledSkill = new URL('../../../app-3d-scene-workflow/SKILL.md', import.meta.url);
const pluginManifest = new URL('../../../../plugin.json', import.meta.url);

/** 使用当前插件版本的场景规范，独立安装模式使用目标项目入口。 */
function getSceneWorkflowPath(repo) {
  if (existsSync(pluginManifest) && existsSync(bundledSkill)) return fileURLToPath(bundledSkill);
  const installed = '.agents/skills/app-3d-scene-workflow/SKILL.md';
  try {
    if (statSync(resolve(repo, installed)).isFile()) return installed;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  }
  return null;
}

/** 只在当前栈安装了相应能力时给出阶段阅读入口，不改变工作项门禁。 */
export function inspectStatusRoutes(repo, work) {
  if (work.stageId !== 'scene-production' || work.workItemType !== 'SCENE'
    || work.visual?.designRoute !== 'world-3d' || !/^V[1-5]$/.test(work.visual?.stage ?? '')
    || ['BLOCKED', 'RETURN', 'COMPLETE'].includes(work.globalState)) return {};

  const profile = loadProfile(repo, work.stack);
  if (!profile.capabilitySkills?.includes('app-3d-scene-workflow')) return {};
  const path = getSceneWorkflowPath(repo);
  if (!path) return {};
  // 锚点只标识当前阶段的阅读位置，不表示该阶段已经获得执行批准。
  return { sceneWorkflow: { path, stage: work.visual.stage, anchor: `stage-${work.visual.stage.toLowerCase()}` } };
}
