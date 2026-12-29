import { assessDesignSize } from '../../../app-domain-toolkit/scripts/visual/design-size.mjs';
import { WorkflowError } from './io.mjs';
import { assertFidelity, fidelityChecks, runtimeSamples } from './target-fidelity.mjs';
import { projectMeasurements } from './target-measurements.mjs';
import { bindTargetFonts } from './target-assets.mjs';

/** 同一三维宿主可包含常驻界面与独立弹窗。两类屏幕元素按组实测，不把世界模型投影成二维 UI。 */
export function checkWorldHudFidelity(repo, work, plan, observations) {
  if (work.visual?.designRoute !== 'world-3d') return;
  for (const group of plan.groups) {
    if (!['hud', 'ui'].includes(group.kind)) continue;
    const prefix = group.kind;
    const label = prefix.toUpperCase();
    const specs = group[prefix + 'Restoration'];
    const states = new Set(group.stateIds);
    if (!Array.isArray(specs) || !states.size || specs.length !== states.size) {
      throw new WorkflowError(group.id + ' 须在 ' + prefix + 'Restoration 逐状态提供 ' + prefix.toUpperCase() + ' 独立标注');
    }
    const art = new Map(group.art?.map(entry => [entry.target, entry.kind]));
    const consumed = new Set();
    for (const spec of specs) {
      const { stateId, viewport, regions, fonts } = spec ?? {};
      if (!states.delete(stateId)) throw new WorkflowError(group.id + ' ' + label + ' 标注状态重复或不属于该组');
      if (!Array.isArray(regions) || !regions.length) throw new WorkflowError(group.id + '/' + stateId + ' 缺少屏幕区域标注');
      const designMapping = assessDesignSize(viewport, viewport);
      const baseline = projectMeasurements(repo, { stateId, viewport }, { designMapping, variants: [] }, spec);
      const components = regions.map(({ id, role, text, bounds, artTarget }) => {
        if (role !== 'text') {
          if (art.get(artTarget) !== role) throw new WorkflowError(id + ' ' + label + ' 美术目标与分组不一致');
          consumed.add(artTarget);
        }
        return { id, role, text, bounds, stateIds: [stateId] };
      });
      assertFidelity(fidelityChecks(baseline, components, stateId, 'V2.2'));
      const bound = bindTargetFonts(repo, { stack: work.stack }, { components }, fonts);
      if (!observations) continue;
      // 每个状态必须来自当前组自己的原始运行观察，不能借用其他机位或状态的同名节点。
      const row = observations.find(entry => entry.groupId === group.id && entry.stateId === stateId);
      const { runtimeNodes } = runtimeSamples({ runtimeNodes: row?.[prefix + 'Nodes'], sampling: row?.[prefix + 'Sampling'] }, spec, baseline);
      if (runtimeNodes.length !== regions.length || runtimeNodes.some(node => node.stateId && node.stateId !== stateId)) {
        throw new WorkflowError(group.id + ' ' + label + ' 实测节点未覆盖本状态 ' + stateId);
      }
      assertFidelity(fidelityChecks(baseline, bound.components, stateId, 'V3', runtimeNodes));
    }
    if (art.size !== consumed.size) throw new WorkflowError(group.id + ' ' + label + ' 存在未标注的美术目标');
  }
}
