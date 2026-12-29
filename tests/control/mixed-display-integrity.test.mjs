/** 仅检查三维宿主内各显示组的校验边界，所有标注与运行读数均为合成数据。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { assertGroupCapabilities } from '../../skills/app-workflow-control/scripts/runtime/production-integrity.mjs';
import { assertVisualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-gate.mjs';
import { checkWorldHudFidelity } from '../../skills/app-workflow-control/scripts/runtime/target-hud.mjs';

const repo = process.cwd();

/** 世界组始终覆盖全部状态，避免被旧的模块级状态检查提前拦截。 */
function scene(stack, role) {
  const work = { stack, visual: { designRoute: 'world-3d', modulePlanRef: { path: 'plan.json' } } };
  const stateIds = ['play', 'pause'];
  const plan = { entries: stateIds.map(id => ({ kind: 'state', id })), controls: [] };
  const world = { id: 'scene', kind: 'world', dependsOn: [], stateIds };
  const data = { groups: [world, { id: 'save', kind: 'service', dependsOn: [], stateIds: [] }] };
  const element = { kind: 'element', id: 'score', displayRole: role, groupId: 'overlay', stateIds: ['play'] };
  const group = { id: 'overlay', kind: role, dependsOn: ['scene'], stateIds: [...stateIds], art: [] };
  if (role) {
    if (role === 'hud') work.visual.hud = { scopeIds: ['score'] };
    plan.entries.push(element);
    plan.controls.push({ id: 'score', stateId: 'pause' });
    data.groups.push(group);
  }
  return { work, plan, data, element, group };
}

/** 让两态共享组件名，确保测试能识别跨状态借用实测数据。 */
function measure(group) {
  const bounds = { x: 18, y: 15, width: 22, height: 18 };
  const text = { value: '99', fontSize: 18, fontFamily: 'Arial', color: '#ffffff' };
  group[group.kind + 'Restoration'] = group.stateIds.map(stateId => ({
    stateId, source: 'annotation', viewport: { width: 320, height: 480 },
    regions: [{ id: 'score', role: 'text', stateId, value: text.value, bounds, text: { ...text, dynamic: true } }],
  }));
  return group.stateIds.map(stateId => ({
    stateId, groupId: group.id,
    [group.kind + 'Nodes']: [{ id: 'score', ...text, align: 'center', lineCount: 1, missingGlyphs: 0,
      clipped: false, bounds: { ...bounds }, visibleBounds: { ...bounds } }],
  }));
}

for (const stack of ['threejs', 'unity', 'cocos', 'roblox']) {
  test(stack + ' 纯世界和服务无需屏幕标注，允许声明二维豁免', () => {
    const { work, plan, data } = scene(stack);
    assertGroupCapabilities(work, plan, data, repo);
    checkWorldHudFidelity(repo, work, data, []);
    data.visualTarget = { mode: 'exempt', reason: '只交付三维世界', basisRef: work.visual.modulePlanRef };
    assertVisualTarget(repo, work, plan, data);
  });

  for (const source of ['control', 'assembly']) {
    test(stack + ' 存在 ' + source + ' 时元素须明确显示角色', () => {
      const { work, plan, data, element } = scene(stack, 'world');
      if (source === 'assembly') {
        plan.controls = [];
        element.assembly = 'fixed';
      }
      assertGroupCapabilities(work, plan, data, repo);
      delete element.displayRole;
      assert.throws(() => assertGroupCapabilities(work, plan, data, repo), WorkflowError);
      element.displayRole = 'service';
      assert.throws(() => assertGroupCapabilities(work, plan, data, repo), WorkflowError);
    });
  }

  test(stack + ' 常驻 HUD 须声明范围', () => {
    const { work, plan, data } = scene(stack, 'hud');
    work.visual.hud.scopeIds = [];
    assert.throws(() => assertGroupCapabilities(work, plan, data, repo), WorkflowError);
  });

  for (const role of ['hud', 'ui']) {
    const label = stack + ' ' + role + ' ';
    test(label + ' 支持指定组、条目键、紧凑控件和同名组绑定', () => {
      const { work, plan, data, element, group } = scene(stack, role);
      assertGroupCapabilities(work, plan, data, repo);
      delete element.groupId;
      group.entryKeys = ['element:score'];
      assertGroupCapabilities(work, plan, data, repo);
      delete group.entryKeys;
      group.compactControls = [...plan.controls];
      assertGroupCapabilities(work, plan, data, repo);
      delete group.compactControls;
      group.id = element.id;
      assertGroupCapabilities(work, plan, data, repo);
    });

    for (const [reason, change] of [
      ['未绑定', ({ element }) => delete element.groupId],
      ['错误分类', ({ group }) => { group.kind = 'world'; }],
      ['遗漏计划状态', ({ group }) => { group.stateIds = ['pause']; }],
      ['遗漏控件状态', ({ group }) => { group.stateIds = ['play']; }],
    ]) {
      test(label + ' 拒绝' + reason, () => {
        const fixture = scene(stack, role);
        change(fixture);
        const { work, plan, data } = fixture;
        assert.throws(() => assertGroupCapabilities(work, plan, data, repo), WorkflowError);
      });
    }

    test(label + ' 无视觉目标时仍须逐态标注', () => {
      const { work, plan, data, group } = scene(stack, role);
      assert.throws(() => checkWorldHudFidelity(repo, work, data), WorkflowError);
      assert.throws(() => assertVisualTarget(repo, work, plan, data), WorkflowError);
      measure(group);
      assertVisualTarget(repo, work, plan, data);
      checkWorldHudFidelity(repo, work, data);
      group[role + 'Restoration'].pop();
      assert.throws(() => checkWorldHudFidelity(repo, work, data), WorkflowError);
    });

    test(label + ' 同组其他区域不能代替实际要素，允许明确绑定的分件', () => {
      const { work, plan, data, group } = scene(stack, role);
      measure(group);
      const region = group[role + 'Restoration'][0].regions[0];
      region.id = 'label';
      assert.throws(() => assertGroupCapabilities(work, plan, data, repo), /overlay\/play\/score/);
      region.elementIds = ['score'];
      assertGroupCapabilities(work, plan, data, repo);
    });

    test(label + ' 实测须覆盖同组全部状态并与标注对照', () => {
      const { work, data, group } = scene(stack, role);
      const rows = measure(group);
      checkWorldHudFidelity(repo, work, data, rows);
      assert.throws(() => checkWorldHudFidelity(repo, work, data, rows.slice(0, 1)), WorkflowError);
      rows[1][role + 'Nodes'][0].bounds.x += 90;
      assert.throws(() => checkWorldHudFidelity(repo, work, data, rows), WorkflowError);
    });

    test(label + ' 不允许沿用纯世界的整项豁免', () => {
      const { work, plan, data, group } = scene(stack, role);
      measure(group);
      data.visualTarget = { mode: 'exempt', reason: '只交付三维世界', basisRef: work.visual.modulePlanRef };
      assert.throws(() => assertVisualTarget(repo, work, plan, data), WorkflowError);
    });
  }
}
