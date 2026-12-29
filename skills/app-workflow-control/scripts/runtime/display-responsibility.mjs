import { WorkflowError } from './io.mjs';

/** 从实际控件使用范围和显式要素状态取并集，不能用短清单隐藏另一状态。 */
function screenElements(work, plan) {
  const mixed = work.visual?.designRoute === 'world-3d';
  const states = new Set((plan.entries ?? []).filter(e => e.kind === 'state').map(e => e.id));
  const result = new Map();
  for (const entry of plan.entries ?? []) {
    if (entry.kind !== 'element') continue;
    const controls = (plan.controls ?? []).filter(control => control.id === entry.id);
    const role = entry.displayRole;
    // 普通页面由既有二维视觉链覆盖。空间宿主不能凭未填写属性把已登记的界面当成世界模型。
    if (role === undefined && !mixed) continue;
    if (!['ui', 'hud', 'world'].includes(role)) {
      throw new WorkflowError('V1 要素 ' + entry.id + ' 缺少有效 displayRole，须区分世界、常驻 HUD 和界面');
    }
    if (role === 'hud' && mixed && !work.visual.hud?.scopeIds?.length) {
      throw new WorkflowError('V1 常驻 HUD 要素 ' + entry.id + ' 未登记宿主范围 visual.hud.scopeIds');
    }
    if (entry.stateIds !== undefined && (!Array.isArray(entry.stateIds) || !entry.stateIds.length ||
        new Set(entry.stateIds).size !== entry.stateIds.length)) {
      throw new WorkflowError('V1 显示要素 stateIds 缺失或重复 ' + entry.id);
    }
    const required = new Set([...(entry.stateIds ?? []), ...controls.map(c => c.stateId)]);
    if (entry.stateId !== undefined) required.add(entry.stateId);
    if (!required.size || [...required].some(id => !states.has(id))) {
      throw new WorkflowError('V1 要素 ' + entry.id + ' 须绑定实际适用状态 ' + [...required].join('、'));
    }
    result.set(entry.id, { entry, required });
  }
  if (mixed) for (const control of plan.controls ?? []) {
    if (!result.has(control.id)) throw new WorkflowError('V1 屏幕控件缺少显示要素 ' + control.id);
  }
  return result;
}

/** 提前在审阅和冻结时识别缺项，正式生产时继续校验每个消费组及状态。 */
export function assertDisplayResponsibilities(work, plan, groups) {
  const elements = screenElements(work, plan);
  if (!groups) return;
  for (const [id, { entry, required }] of elements) {
    const owners = groups.filter(group => (entry.groupId !== undefined && group.id === entry.groupId) || group.entryKeys?.includes('element:' + id)
      || group.compactControls?.some(control => control.id === id)
      || (entry.groupId === undefined && group.id === id));
    for (const owner of owners) {
      if (owner.kind !== entry.displayRole || (entry.groupId !== undefined && entry.groupId !== owner.id)) {
        throw new WorkflowError('V2 显示要素 ' + id + ' 与生产组 ' + owner.id + ' 分类或归属不符，期望 ' + entry.displayRole);
      }
    }
    for (const state of required) {
      if (!owners.some(group => group.stateIds?.includes(state))) {
        throw new WorkflowError('V2 缺少显示要素的实际消费组 ' + id + '/' + state);
      }
      // 同组其他区域的观测不能替代该要素。复合区域可以明确列出覆盖对象。
      if (work.visual?.designRoute !== 'world-3d' || entry.displayRole === 'world') continue;
      for (const owner of owners.filter(group => group.stateIds?.includes(state))) {
        const specs = owner[entry.displayRole + 'Restoration'];
        // 缺失整组标注由阶段门统一报告，本处核实已有标注与方案逐项对应。
        if (specs === undefined) continue;
        const regions = Array.isArray(specs) && specs.find(spec => spec?.stateId === state)?.regions;
        if (!Array.isArray(regions) || !regions.some(region => region?.id === id
          || (Array.isArray(region?.elementIds) && region.elementIds.includes(id)))) {
          throw new WorkflowError('V2 屏幕标注遗漏 ' + owner.id + '/' + state + '/' + id);
        }
      }
    }
  }
}
