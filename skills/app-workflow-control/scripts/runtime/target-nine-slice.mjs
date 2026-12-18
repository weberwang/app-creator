import { WorkflowError } from './io.mjs';
import { validateNineSliceRuntime } from './app-nine-slice.mjs';
import { targetCells } from './target-preview-assets.mjs';
import { requireEqual } from './target-records.mjs';

/** V2.2 先核对正式源帧与切线。网格在素材清单中确定，不能用整个网格框计算拉伸。 */
export function checkSliceSource(stack, { width, height, slicePolicy }, label) {
  const sourceSize = { width, height };
  const border = slicePolicy?.border;
  const issues = validateNineSliceRuntime({ sourceSize, displaySize: sourceSize, border, slicePolicy }, label);
  if (issues.length) throw new WorkflowError(issues.join('；'));
  if (['cocos', 'phaser', 'threejs'].includes(stack) && !border.top && !border.bottom) {
    throw new WorkflowError(label + ' 当前栈九宫格合同不接受上下边均为零的三切片');
  }
}

/** V2.3 核对所有状态的实际单元，防止素材复用或取整后的窄格越过安全范围。 */
export function checkSliceAsset(row, production, bounds, label) {
  const { width, height, slicePolicy } = production;
  if (!slicePolicy || !row.nineSlice || row.fit !== undefined) {
    throw new WorkflowError(label + ' 需同时冻结 production.slicePolicy 和素材 nineSlice，且不能指定 fit');
  }
  requireEqual(row.nineSlice, slicePolicy.border, label + ' 九宫格切片');
  for (const displaySize of targetCells(row.grid, bounds, label)) {
    const issues = validateNineSliceRuntime({ sourceSize: { width, height }, border: row.nineSlice, displaySize, slicePolicy }, label);
    if (issues.length) throw new WorkflowError(issues.join('；'));
  }
}

/** V3 按消费组、状态、组件和实际格号核对，防止一个合格样本代替共用同一底图的其他实例。 */
export function validateSliceObservations(components, assets, observations, restoration) {
  const expected = new Map();
  const rows = new Map(assets.map(row => [row.componentId, row]));
  const actual = new Map(restoration.runtimeNodes.map(node => [node.id, node.bounds]));
  for (const { id, groupId, stateIds, production, bounds } of components) {
    if (!production?.slicePolicy) continue;
    const row = rows.get(id);
    if (!row?.nineSlice) throw new WorkflowError(id + ' 缺少九宫格素材');
    requireEqual(row.nineSlice, production.slicePolicy.border, id + ' 九宫格素材切片');
    for (const stateId of stateIds) {
      // 代表状态必须与同次运行节点一致，其他状态用各自的冻结组件框。
      const box = stateId === restoration.stateId ? actual.get(id) : bounds;
      for (const cell of targetCells(row.grid, box, id)) {
        expected.set(JSON.stringify([groupId, stateId, id, cell.cell]), { production, cell });
      }
    }
  }
  for (const { groupId, stateId, nineSlices = [] } of observations) {
    if (!Array.isArray(nineSlices)) throw new WorkflowError('V3 九宫格实测 nineSlices 须为数组');
    for (const sample of nineSlices) {
      const key = JSON.stringify([groupId, stateId, sample?.id, sample?.cell]);
      const plan = expected.get(key);
      if (!plan) throw new WorkflowError('V3 九宫格实测重复或未绑定当前组、状态和单元 ' + key);
      expected.delete(key);
      const { width, height, slicePolicy } = plan.production;
      const { sourceSize, border, displaySize, scale, transformScaleX, transformScaleY } = sample;
      requireEqual(sourceSize, { width, height }, key + ' 九宫格源帧');
      requireEqual(border, slicePolicy.border, key + ' 九宫格切片');
      const issues = validateNineSliceRuntime({ sourceSize, border, displaySize, scale, slicePolicy }, key);
      if (issues.length) throw new WorkflowError(issues.join('；'));
      if (transformScaleX !== 1 || transformScaleY !== 1) throw new WorkflowError(key + ' 九宫格合成变换倍率须为 1');
      if (Math.abs(displaySize.width - plan.cell.width) > 1e-4 || Math.abs(displaySize.height - plan.cell.height) > 1e-4) {
        throw new WorkflowError(key + ' 九宫格显示框与组件单元尺寸不一致');
      }
    }
  }
  if (expected.size) throw new WorkflowError('V3 缺少九宫格实测 ' + expected.keys().next().value);
}
