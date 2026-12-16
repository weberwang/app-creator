import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { readTargetJson, requireEqual, saveTargetJson } from './target-records.mjs';

/** 保留原本的父子顺序，按稳定标识替换整条决策或组件。增量输入不能用重复标识覆盖前一条。 */
function overlayRows(previous, patch, removed, label) {
  if (!Array.isArray(patch)) throw new WorkflowError(label + ' 增量必须为数组');
  const rows = new Map(previous.filter(row => !removed.has(row.id)).map(row => [row.id, row]));
  const seen = new Set();
  for (const row of patch) {
    if (!row?.id || seen.has(row.id) || removed.has(row.id)) throw new WorkflowError(label + ' 增量存在重复或已移除标识');
    seen.add(row.id);
    rows.set(row.id, row);
  }
  return [...rows.values()];
}

/** 沿用已签发的同一母稿时，只提交局部差异。组合后仍须完整复算所有受影响的参照和尺寸。 */
export function resolveTargetLayout(repo, brief, spec) {
  if (brief.mode === 'new') {
    if (spec.removeIds !== undefined) throw new WorkflowError('新稿须给出完整拆解');
    return spec;
  }
  const origin = readTargetJson(repo, brief.sourceGroupsRef, '复用分组').visualTarget;
  const { components } = readTargetJson(repo, origin.decompositionRef, '原组件表');
  const { decisions } = readTargetJson(repo, origin.layoutRef, '原布局推理');
  const ids = spec?.removeIds ?? [];
  if (!Array.isArray(ids) || ids.length !== new Set(ids).size || ids.some(id => !components.some(item => item.id === id))) {
    throw new WorkflowError('只可移除原组件表中的唯一标识');
  }
  const removed = new Set(ids);
  return {
    components: overlayRows(components, spec?.components ?? [], removed, '组件'),
    decisions: overlayRows(decisions, spec?.decisions ?? [], removed, '布局决策'),
  };
}

/** 仅沿用未变化的区域、制作约束和目标源。控制器自动生成本轮复用依据，用户无需逐组重做。 */
export async function resolveTargetAssets(repo, work, directory, brief, layout, tasksRef, data, spec) {
  if (brief.mode !== 'reuse') return spec;
  const assets = spec?.assets ?? [];
  if (!Array.isArray(assets)) throw new WorkflowError('assets 必须为数组');
  const origin = readTargetJson(repo, brief.sourceGroupsRef, '复用分组').visualTarget;
  const manifest = readTargetJson(repo, origin.manifestRef, '原始素材清单');
  requireEqual(manifest.tasksRef, origin.tasksRef, '旧清单的制作任务');
  const previous = readTargetJson(repo, origin.tasksRef, '原始制作任务');
  const tasks = new Map(previous.tasks.map(task => [task.componentId, task]));
  const prior = new Map(manifest.assets.map(row => [row.componentId, row]));
  const supplied = new Set(assets.map(row => row?.componentId));
  const merged = [...assets];
  for (const [index, task] of layout.tasks.entries()) {
    const { componentId, groupId, artTarget } = task;
    if (supplied.has(componentId)) continue;
    const old = prior.get(componentId);
    const current = data.groups.find(group => group.id === groupId)?.art?.find(row => row.target === artTarget);
    if (!old || !isDeepStrictEqual(tasks.get(componentId), task) || !isDeepStrictEqual(current?.assetRef, old.assetRef)) {
      throw new WorkflowError(componentId + ' 的区域、制作约束或资源已变化，必须补交本轮生产或复用记录');
    }
    const recordRef = await saveTargetJson(repo, directory + '/assets/references/reuse-' + index + '.json', {
      kind: 'asset-reuse', workItemId: work.workItemId, componentId, assetRef: old.assetRef, tasksRef,
      sourceRef: origin.manifestRef, reason: '母稿、参考区域、适用状态、尺寸和正式素材身份未变',
    });
    merged.push({ ...old, recordRef });
  }
  return { assets: merged };
}
