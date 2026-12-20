import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { assertCompactControls } from '../../skills/app-workflow-control/scripts/runtime/compact-controls.mjs';
import {
  buildTargetLayout, validateTargetLayout, validateRuntimeLayout,
} from '../../skills/app-workflow-control/scripts/runtime/target-layout.mjs';
import { axisAlignmentOffset as cocos } from '../../skills/cocos-domain-contracts/scripts/layout-node-parent-geometry.mjs';
import { axisAlignmentOffset as phaser } from '../../skills/phaser-domain-contracts/scripts/layout-node-parent-geometry.mjs';
import { axisAlignmentOffset as threejs } from '../../skills/threejs-domain-contracts/scripts/layout-node-parent-geometry.mjs';

/** 代表状态和差异状态共用根、容器与文本，两个互斥图标使用同一位置。 */
function layoutFixture(stack = 'phaser') {
  const shared = ['ready', 'done'];
  const components = [
    { id: 'board', role: 'container', stateIds: shared, bounds: { x: 30, y: 60, width: 260, height: 360 } },
    { id: 'start', role: 'asset', stateIds: ['ready'], bounds: { x: 42, y: 85, width: 60, height: 50 } },
    { id: 'title', role: 'text', stateIds: shared, bounds: { x: 120, y: 85, width: 130, height: 50 } },
    { id: 'finish', role: 'asset', stateIds: ['done'], bounds: { x: 42, y: 85, width: 60, height: 50 } },
  ].map(row => ({ ...row, groupId: 'main', name: row.id }));
  const decisions = components.map(({ id }, index) => ({
    id, parentId: index ? 'board' : null, axisAlignment: { horizontal: 'right', vertical: 'bottom' },
    zOrder: index, clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '保留右下边距',
  }));
  return {
    stack, viewport: { width: 320, height: 480 },
    safeArea: { x: 10, y: 20, width: 300, height: 432 }, components, decisions,
  };
}

/** 定向构造布局错误，确保控制器只抛可归类的流程错误。 */
function invalidLayout(change, message) {
  const input = layoutFixture();
  change(input);
  assert.throws(() => buildTargetLayout(input), { name: 'WorkflowError', message });
}

/** 用反向遍历模拟实际引擎回读，避免把运行遍历顺序当作绘制层序。 */
function runtimeFixture(input = layoutFixture(), stateId = 'ready') {
  const { nodes } = buildTargetLayout(input);
  const runtimeNodes = nodes.filter((_, i) => input.components[i].stateIds.includes(stateId))
    .map(({ id, parentId, zOrder, bounds }) => ({ id, parentId, zOrder, bounds: { ...bounds } })).reverse();
  return { ...input, nodes, stateId, runtimeNodes };
}

/** 将弹窗层和蒙版置于非零安全区之外，两个差异状态共用同一层。 */
function dialogLayout() {
  const { viewport, safeArea, stack } = layoutFixture();
  const components = ['layer', 'shade'].map((id, i) => ({
    id, name: i ? '结算弹窗背景蒙版' : '弹窗层', role: i ? 'solid' : 'container',
    groupId: 'dialog', stateIds: ['ready', 'done'], bounds: { x: 0, y: 0, ...viewport },
  }));
  const decisions = components.map(({ id }, i) => ({
    id, parentId: i ? 'layer' : null, ...(!i && { root: 'viewport' }), zOrder: i,
    axisAlignment: { horizontal: 'center', vertical: 'center' },
    sizePolicy: 'stretch', clipPolicy: 'none', responsiveRule: '四边拉伸',
  }));
  return { viewport, safeArea, stack, components, decisions, layerType: 'modal' };
}

test('V2 蒙版和宿主只能沿完整视口拉伸，不能降级、漏态或依赖安全区', () => {
  const input = dialogLayout();
  const { nodes } = buildTargetLayout(input);
  assert.equal(nodes[1].dialogBackdrop, 'modal');
  assert.deepEqual(nodes[1].hitBounds, { x: 0, y: 0, ...input.viewport });
  validateTargetLayout({ ...input, nodes });
  for (const edit of [
    data => { data.components[1].bounds.width--; },
    data => { data.components[1].bounds = data.safeArea; },
    data => { data.components[1].name = '普通图层'; },
    data => { data.components[1].dialogBackdrop = 'non-modal'; },
    data => { data.components[1].stateIds.pop(); },
    data => { data.decisions[1].sizePolicy = 'fixed'; },
    data => { data.decisions[0].sizePolicy = 'fixed'; },
    data => { data.decisions[0].root = 'safe-area'; data.safeArea = { x: 0, y: 0, ...data.viewport }; },
    data => { data.decisions[1].referenceId = 'safe-area'; },
    data => { data.decisions[0].clipPolicy = 'mask'; },
  ]) {
    const data = dialogLayout();
    edit(data);
    assert.throws(() => buildTargetLayout(data), /蒙版/);
  }
  // 非模态蒙版只约束绘制，不截断面板以外的宿主输入。
  input.layerType = 'popup';
  input.components[1].dialogBackdrop = 'non-modal';
  assert.equal(buildTargetLayout(input).nodes[1].hitBounds, undefined);
  input.components[1].bounds.height--;
  assert.throws(() => buildTargetLayout(input), /蒙版/);
});

test('V3 蒙版与父层严格核对四边，实测输入框不能漏报或缩进安全区', () => {
  const input = dialogLayout();
  const { nodes } = buildTargetLayout(input);
  const runtimeNodes = structuredClone(nodes);
  /** 使用实测节点单独改变每种边界，确认不受普通栅格容差豁免。 */
  const check = () => validateRuntimeLayout({ ...input, nodes, stateId: 'ready', runtimeNodes });
  check();
  for (const sample of runtimeNodes) {
    sample.bounds.width -= 0.25;
    assert.throws(check, /蒙版/);
    sample.bounds.width += 0.25;
  }
  for (const hitBounds of [undefined, input.safeArea, { ...nodes[1].bounds, x: 1 }]) {
    runtimeNodes[1].hitBounds = hitBounds;
    assert.throws(check, /输入范围/);
  }
});

test('布局技能示例可直接生成、冻结及核对运行节点', () => {
  const guide = readFileSync(new URL('../../skills/app-ui-layout/references/target-layout.md', import.meta.url), 'utf8');
  // 按用途定位示例，避免新增图文几何示例后误把它当作运行树。
  const examples = Array.from(guide.matchAll(/```json\s+([\s\S]+?)```/g), match => JSON.parse(match[1]));
  const input = examples.find(item => item.components && item.decisions);
  const sample = examples.find(item => item.runtimeNodes);
  const button = examples.find(item => item.id === 'swap');
  assert.ok(input && sample && button);
  const spec = { id: 'swap', stateId: 'preview', condition: 'ordinary', semantic: { action: 'preview', object: 'skin' },
    presentation: { icons: ['下一款'], visibleText: ['换款'], stateFeedback: 'press' }, accessibleName: '换款' };
  assertCompactControls([spec], { groups: [{ id: 'popup', kind: 'ui', stateIds: ['preview'], compactControls: [button] }] });
  const layout = buildTargetLayout(input);
  assert.deepEqual(layout.nodes[1].offset, { x: -16, y: 0 });
  validateTargetLayout({ ...input, ...layout });
  validateRuntimeLayout({ ...input, ...layout, ...sample });
});

test('相同名称的控件既可保留整图，也能仅因独立复用或仅因运行时变化拆层', () => {
  const input = layoutFixture();
  const { components } = input;
  const [root, icon] = components;
  root.name = icon.name = '设置按钮';
  icon.layering = { reuseIds: [], runtimeIds: [], reason: '各部分始终一起使用，整件按压缩放' };
  const { layers: whole } = buildTargetLayout(input);
  assert.equal(whole.size, 1);
  assert.equal(whole.get(icon.id).mode, 'whole');
  delete icon.layering;
  // 同一个图案也可能被其他位置复用，或在同一业务状态下单独旋转。
  for (const [reuse, runtime] of [[true, false], [false, true], [true, true]]) {
    root.layering = { reuseIds: reuse ? [icon.id] : [], runtimeIds: runtime ? [icon.id] : [],
      reason: [reuse && '图案另用于导航', runtime && '图案独立旋转'].filter(Boolean).join('，') };
    const { nodes, layers } = buildTargetLayout(input);
    assert.deepEqual(validateTargetLayout({ ...input, nodes }).layers, layers);
    assert.deepEqual(layers.get(icon.id), { ownerId: root.id, mode: 'layer', reuse, runtime, reason: root.layering.reason });
    assert.equal(layers.get('title').mode, 'layer');
  }
});

test('分层依据必须引用本控件的实际子层，禁止无依据拆图或以两张互斥整图替代共用层', () => {
  const input = layoutFixture();
  const { components } = input;
  const [root, icon] = components;
  /** 从真实布局入口验证分层依据与本轮父子关系。 */
  const check = () => buildTargetLayout(input).layers;
  assert.equal(check().size, 0);
  const rule = { reuseIds: [], runtimeIds: ['start'], reason: '前景单独更换' };
  for (const [change, message] of [
    [{ reason: '  ' }, /拆图依据/],
    [{ runtimeIds: ['start', 'start'] }, /不重复/],
    [{ reuseIds: 'start' }, /reuseIds/],
    [{ runtimeIds: [] }, /固定外观/],
    [{ runtimeIds: ['unrelated'] }, /子组件/],
    [{ runtimeIds: ['board'] }, /子组件/],
    [{ mode: 'whole' }, /拆图依据/],
  ]) {
    root.layering = { ...rule, ...change };
    assert.throws(check, message);
  }
  delete root.layering;
  icon.layering = rule;
  assert.throws(check, /容器分层/);
  delete icon.layering;
  root.layering = rule;
  // 同组、同一定位参照都不能代替父子归属。
  input.decisions[1].parentId = null;
  input.decisions[1].referenceId = root.id;
  assert.throws(check, /本控件/);
  input.decisions[1].parentId = root.id;
  input.decisions[2].parentId = null;
  assert.throws(check, /重复制作整图/);
  // 即使实际指明叠放位置，声明整图的控件也不能继续派发独立子层。
  root.role = 'asset';
  root.layering = { ...rule, runtimeIds: [] };
  for (const decision of input.decisions.slice(1)) {
    decision.parentId = root.id;
    decision.overlaps = [root.id];
  }
  assert.throws(check, /已选择整图/);
});

test('V2.2 沿用三栈双轴推导与 Unity 相对停靠，靠近左上也保留指定右下布局', () => {
  for (const stack of ['phaser', 'cocos', 'unity', 'threejs']) {
    const input = layoutFixture(stack);
    const { nodes } = buildTargetLayout(input);
    assert.deepEqual(nodes[1].relativePosition, { left: 12, top: 25, right: 188, bottom: 285 });
    assert.deepEqual(nodes[1].offset, { x: -188, y: -285 });
    assert.equal(nodes[1].selfAnchor, 'bottom-right');
    assert.equal(nodes[1].referenceAnchor, 'bottom-right');
    assert.equal(nodes[0].referenceId, 'safe-area');
    assert.deepEqual(nodes[0].parentTargetBounds, input.safeArea);
    validateTargetLayout({ ...input, nodes: JSON.parse(JSON.stringify(nodes)) });
    for (const horizontal of ['left', 'center', 'right']) {
      for (const vertical of ['top', 'center', 'bottom']) {
        input.decisions[1].axisAlignment = { horizontal, vertical };
        const node = buildTargetLayout(input).nodes[1];
        for (const offset of [phaser, cocos, threejs]) {
          assert.deepEqual(node.offset, offset(node.parentTargetBounds, node.bounds, node.axisAlignment));
        }
      }
    }
  }
});

test('V2.2 可以相对兄弟或祖先定位，四边距离始终使用真实父级', () => {
  const input = layoutFixture();
  input.decisions[1].referenceId = 'title';
  input.decisions[1].axisAlignment = { horizontal: 'center', vertical: 'top' };
  const { nodes } = buildTargetLayout(input);
  assert.deepEqual(nodes[1].offset, { x: -113, y: 0 });
  assert.equal(nodes[1].relativePosition.left, 12);
  validateRuntimeLayout(runtimeFixture(input));
  input.decisions[1].referenceId = 'safe-area';
  assert.deepEqual(buildTargetLayout(input).nodes[1].offset, { x: -88, y: 65 });
});

test('V2.2 拒绝遗漏、换序、重名、错误父链、互斥参照和浮层内部逃逸', () => {
  invalidLayout(({ decisions }) => decisions.pop(), /逐项覆盖/);
  invalidLayout(({ decisions }) => decisions.reverse(), /顺序/);
  invalidLayout(({ components, decisions }) => { components[2].id = decisions[2].id = 'start'; }, /重复/);
  invalidLayout(({ decisions }) => { decisions[1].parentId = 'missing'; }, /不存在/);
  invalidLayout(({ decisions }) => { decisions[0].parentId = 'title'; }, /循环/);
  invalidLayout(({ decisions }) => {
    decisions[1].referenceId = 'title';
    decisions[2].referenceId = 'start';
  }, /循环/);
  invalidLayout(({ decisions }) => { decisions[1].referenceId = 'finish'; }, /全部使用状态/);
  invalidLayout(({ components }) => { components[0].stateIds = ['done']; }, /全部使用状态/);
  invalidLayout(({ decisions }) => {
    decisions[0].floatingKind = 'popup';
    decisions[1].referenceId = 'viewport';
  }, /逃出/);
});

test('V2.2 联动检查尺寸、轴向、层序、安全区和视口，不能靠裁切掩盖越界', () => {
  invalidLayout(({ decisions }) => { decisions[2].axisAlignment.horizontal = 'nearest'; }, /axisAlignment/);
  invalidLayout(({ decisions }) => { delete decisions[1].axisAlignment; }, /axisAlignment/);
  invalidLayout(({ decisions }) => { decisions[2].sizePolicy = 'auto-guess'; }, /尺寸策略/);
  invalidLayout(({ decisions }) => { decisions[2].zOrder = -1; }, /层序/);
  invalidLayout(({ decisions }) => { decisions[2].responsiveRule = ' '; }, /适配/);
  invalidLayout(({ decisions }) => { decisions[1].offset = { x: 0, y: 0 }; }, /字段/);
  invalidLayout(({ components }) => { components[1].bounds.height = 0; }, /尺寸/);
  invalidLayout(({ components }) => { components[1].bounds.width = 20.3; }, /整数像素/);
  invalidLayout(({ components, decisions }) => {
    decisions[2].clipPolicy = 'clip';
    components[2].bounds.width = 171;
  }, /越出/);
  invalidLayout(({ safeArea }) => { safeArea.width = 311; }, /safeArea/);
  invalidLayout(({ safeArea }) => { safeArea.x = 10.5; }, /整数像素/);
  invalidLayout(({ components }) => { components[0].bounds.x = 4; }, /安全区/);
  const input = layoutFixture();
  input.decisions[0].root = 'viewport';
  input.components[0].bounds = { x: 0, y: 0, width: 320, height: 480 };
  assert.equal(buildTargetLayout(input).nodes[0].referenceId, 'viewport');
  input.components[0].bounds.x = -1;
  assert.throws(() => buildTargetLayout(input), /越出/);
});

test('突出非根面板保留负边距，声明不能放宽根边界、安全区、祖先裁切或实测约束', () => {
  const input = layoutFixture();
  input.components[1].bounds.x = input.safeArea.x;
  assert.throws(() => buildTargetLayout(input), /越出/);
  input.decisions[1].visualOverflow = { reason: '关闭按钮有意突出边框' };
  const run = runtimeFixture(input);
  assert.equal(run.nodes[1].relativePosition.left, -20);
  validateRuntimeLayout(run);
  // 半像素内的合法栅格误差也不能把突出部分推入安全区外。
  run.runtimeNodes.find(item => item.id === 'start').bounds.x -= 0.25;
  assert.throws(() => validateRuntimeLayout(run), /安全区/);
  input.decisions[0].clipPolicy = 'clip';
  assert.throws(() => buildTargetLayout(input), /祖先.*裁切/);
  input.decisions[0].clipPolicy = 'none';
  input.components[1].bounds.x = 9;
  assert.throws(() => buildTargetLayout(input), /安全区/);
  invalidLayout(({ decisions }) => { decisions[0].visualOverflow = { reason: '根部' }; }, /非根/);
  invalidLayout(({ decisions }) => { decisions[1].visualOverflow = { reason: ' ' }; }, /中文/);
});

test('V2.2 和 V3 同状态相交时必须由上层逐项声明，互斥状态无需重复布局', () => {
  const input = layoutFixture();
  input.components[2].bounds.x = 90;
  assert.throws(() => buildTargetLayout(input), /遮挡/);
  input.decisions[2].overlaps = ['start'];
  input.decisions[3].overlaps = ['title'];
  validateRuntimeLayout(runtimeFixture(input, 'ready'));
  validateRuntimeLayout(runtimeFixture(input, 'done'));
  input.decisions[2].zOrder = 1;
  assert.throws(() => buildTargetLayout(input), /遮挡/);
  invalidLayout(({ decisions }) => { decisions[1].overlaps = ['finish']; }, /未对应/);
  invalidLayout(({ decisions }) => { decisions[0].overlaps = ['title']; }, /容器/);
});

test('冻结复用时重新计算几何和决策，拒绝手改、换序和过期坐标', () => {
  const input = layoutFixture();
  for (const alter of [
    nodes => nodes.reverse(), nodes => nodes.pop(), nodes => { nodes[1].bounds.x++; },
    nodes => { nodes[1].offset.y++; }, nodes => { nodes[1].relativePosition.left++; },
    nodes => { nodes[1].referenceAnchor = 'top-center'; }, nodes => { nodes[1].axisAlignment.vertical = 'top'; },
  ]) {
    const { nodes } = buildTargetLayout(input);
    alter(nodes);
    assert.throws(() => validateTargetLayout({ ...input, nodes }), WorkflowError);
  }
  const { nodes } = buildTargetLayout(input);
  input.components[2].bounds.width--;
  assert.throws(() => validateTargetLayout({ ...input, nodes }), /重算/);
});

test('V3 核对实际代表状态的身份、层级、尺寸和四边取整，工件不能放大容差', () => {
  const input = runtimeFixture();
  input.runtimeNodes[0].bounds.x += 0.5;
  input.runtimeNodes[0].bounds.width -= 1;
  validateRuntimeLayout(input);
  for (const alter of [
    row => { row.stateId = 'unknown'; }, row => { row.runtimeNodes.pop(); },
    row => { row.runtimeNodes[0].id = 'finish'; }, row => { row.runtimeNodes[1].id = 'title'; },
    row => { row.runtimeNodes[0].parentId = null; }, row => { row.runtimeNodes[0].zOrder++; },
    row => { row.runtimeNodes[0].bounds.height = NaN; }, row => { row.safeArea.height++; },
    row => { row.runtimeNodes[0].bounds.x += 5; row.tolerance = 100; },
    row => { row.runtimeNodes[0].bounds.x += 0.4; row.runtimeNodes[0].bounds.width += 0.4; },
  ]) {
    const data = runtimeFixture();
    alter(data);
    assert.throws(() => validateRuntimeLayout(data), WorkflowError);
  }
  const adjacent = layoutFixture();
  adjacent.components[2].bounds.x = 102;
  const shifted = runtimeFixture(adjacent);
  shifted.runtimeNodes[0].bounds.x -= 0.1;
  assert.throws(() => validateRuntimeLayout(shifted), /遮挡/);
});

test('动态容器以数据来源、生成规则和样本数量约束还原，禁止固定节点冒充容器', () => {
  const input = layoutFixture();
  input.components[0].assembly = 'dynamic-container';
  assert.throws(() => buildTargetLayout(input), /dynamic/);
  const decision = input.decisions[0];
  decision.sizePolicy = 'dynamic';
  decision.dynamic = { source: 'board', rule: '按实际关卡行列装配', minCount: 1, maxCount: 80 };
  const sample = runtimeFixture(input);
  const board = sample.runtimeNodes.find(row => row.id === 'board');
  assert.throws(() => validateRuntimeLayout(sample), /itemCount/);
  board.itemCount = 64;
  validateRuntimeLayout(sample);
  board.itemCount = 81;
  assert.throws(() => validateRuntimeLayout(sample), /itemCount/);
  input.components[0].role = 'asset';
  assert.throws(() => buildTargetLayout(input), /动态容器/);
  input.components[0].role = 'container';
  decision.dynamic.minCount = 81;
  assert.throws(() => buildTargetLayout(input), /数量范围/);
});
