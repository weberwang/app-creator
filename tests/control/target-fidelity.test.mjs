import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDesignSize } from '../../skills/app-domain-toolkit/scripts/visual/design-size.mjs';
import { projectMeasurements } from '../../skills/app-workflow-control/scripts/runtime/target-measurements.mjs';
import { assertFidelity, fidelityChecks, runtimeSamples } from '../../skills/app-workflow-control/scripts/runtime/target-fidelity.mjs';
import { checkWorldHudFidelity } from '../../skills/app-workflow-control/scripts/runtime/target-hud.mjs';

/** 原稿使用双倍分辨率，设计坐标上两个组件水平相距 10 个单位。 */
function fixture() {
  const stateId = 'play', viewport = { width: 320, height: 480 };
  const design = { variants: [], designMapping: assessDesignSize(viewport, { width: 640, height: 960 }) };
  const input = { source: 'design-export', regions: [
    { stateId, id: 'icon', role: 'asset', bounds: { x: 20, y: 60, width: 80, height: 80 } },
    { stateId, id: 'title', role: 'text', value: '标题', bounds: { x: 120, y: 60, width: 160, height: 80 },
      visibleBounds: { x: 120, y: 80, width: 150, height: 40 } },
  ], relations: ['gapX', 'centerY', 'heightRatio'].map(metric => ({ stateId, from: 'icon', to: 'title', metric })) };
  const components = [
    { id: 'icon', role: 'asset', stateIds: [stateId], bounds: { x: 10, y: 30, width: 40, height: 40 } },
    { id: 'title', role: 'text', text: { value: '标题', fontSize: 20, fontFamily: '测试' }, stateIds: [stateId],
      bounds: { x: 60, y: 30, width: 80, height: 40 } },
  ];
  const baseline = projectMeasurements(null, { stateId, viewport }, design, input);
  return { stateId, viewport, design, input, components, baseline };
}

test('独立原图标注限制缺项、重复、越界、文案替换和关系净距偏离', () => {
  const { stateId, viewport, design, input, components, baseline } = fixture();
  /** 测试中不依赖项目文件，只使用独立标注。 */
  const project = regions => projectMeasurements(null, { stateId, viewport }, design, { ...input, regions });
  assert.throws(() => project([]), /measurements/);
  assert.throws(() => project([...input.regions, input.regions[0]]), /重复/);
  assert.throws(() => project([{ ...input.regions[0], bounds: { x: -1 } }]), /原图内/);
  /** 位置误差单看合法，组合距离已经超差。 */
  const layout = () => fidelityChecks(baseline, components, stateId, 'V2.2');
  assert.doesNotThrow(() => assertFidelity(layout()));
  components[0].bounds.x -= 2;
  components[1].bounds.x += 2;
  assert.throws(() => assertFidelity(layout()), /水平净距/);
  components[1].text.value = '另一标题';
  assert.throws(layout, /文案/);
});

test('相邻关系不依赖手填。完整底层可覆盖视口留边，局部对象不能借此放大', () => {
  const { stateId, viewport, design, input } = fixture();
  delete input.relations;
  const projected = projectMeasurements(null, { stateId, viewport }, design, input);
  assert.deepEqual(projected.relations.map(row => row.metric), ['gapX', 'centerY']);
  const sourceSize = { width: 628, height: 960 };
  design.designMapping = assessDesignSize(viewport, sourceSize);
  input.regions = [{ stateId, id: 'bg', role: 'asset', fullBleed: true, bounds: { x: 0, y: 0, ...sourceSize } }];
  const layer = projectMeasurements(null, { stateId, viewport }, design, input).regions.values().next().value;
  assert.deepEqual(layer.bounds, { x: 0, y: 0, ...viewport });
  input.regions[0].bounds.width--;
  assert.throws(() => projectMeasurements(null, { stateId, viewport }, design, input), /fullBleed/);
});

test('正式素材透明留白、文字墨迹偏心和运行采样缺失均能独立阻断', () => {
  const { components, baseline, stateId } = fixture();
  const samples = [
    { id: 'icon', bounds: components[0].bounds, visibleBounds: { x: 20, y: 40, width: 20, height: 20 } },
    { id: 'title', bounds: components[1].bounds, visibleBounds: { x: 60, y: 45, width: 75, height: 20 } },
  ];
  for (const stage of ['V2.4', 'V3']) {
    const checks = fidelityChecks(baseline, components, stateId, stage, samples);
    assert.throws(() => assertFidelity(checks), /可见区域/);
    assert.ok(checks.some(item => item.id === 'title' && item.delta === 5));
    assert.ok(checks.some(item => item.metric.includes('高度比') && item.status === 'block'));
  }
  delete samples[0].visibleBounds;
  assert.throws(() => assertFidelity(fidelityChecks(baseline, components, stateId, 'V3', samples)), /缺少有效实测/);
});

test('不同栈的左下与左上坐标在同一内容视口下还原为设计单位，保留原证据', () => {
  const { components, baseline, stateId, viewport } = fixture();
  const frame = { x: 10, y: 20, width: 640, height: 960 };
  for (const origin of ['bottom-left', 'top-left']) {
    const raw = { x: 30, y: origin === 'bottom-left' ? 840 : 80, width: 80, height: 80 };
    const report = { sampling: { origin, viewport: frame }, runtimeNodes: [{ id: 'icon', bounds: raw, visibleBounds: raw }] };
    const sample = runtimeSamples(report, { stateId, viewport }, baseline).runtimeNodes[0];
    assert.deepEqual(sample.bounds, components[0].bounds);
    assert.deepEqual(sample.visibleBounds, components[0].bounds);
    assert.equal(raw.x, 30);
    assert.throws(() => runtimeSamples({ ...report, variantNodes: [sample] }, { stateId, viewport }, baseline), /差异状态/);
  }
});

/** 所有位置都使用合成输入，模拟运行回读而不分析截图。 */
function measuredPair() {
  const ctx = fixture();
  const [icon, title] = ctx.components;
  const samples = [
    { id: icon.id, bounds: icon.bounds, visibleBounds: icon.bounds },
    { id: title.id, bounds: title.bounds, visibleBounds: { x: 60, y: 40, width: 75, height: 20 },
      fontSize: 20, fontFamily: '测试', value: '标题', missingGlyphs: 0, clipped: false, lineCount: 1, align: 'center' },
  ];
  return { ...ctx, samples };
}

test('原稿主体与外影分开比较，外框不动时仍阻断主体偏移、漏报和错误热区', () => {
  const { stateId, viewport, design, input, components, samples } = measuredPair();
  Object.assign(input.regions[0], { subjectBounds: { x: 24, y: 64, width: 24, height: 40 }, subjectAlpha: 128,
    hitBounds: { x: 10, y: 54, width: 96, height: 96 }, critical: true });
  const baseline = projectMeasurements(null, { stateId, viewport }, design, input);
  Object.assign(samples[0], { subjectBounds: { x: 12, y: 32, width: 12, height: 20 },
    hitBounds: { x: 5, y: 27, width: 48, height: 48 } });
  /** 两道门都必须对照同一份独立主体标注。 */
  const verify = stage => assertFidelity(fidelityChecks(baseline, components, stateId, stage, samples));
  verify('V3');
  samples[0].subjectBounds.x += 22;
  for (const stage of ['V2.4', 'V3']) assert.throws(() => verify(stage), /实体主体/);
  samples[0].subjectBounds.x -= 22;
  delete samples[0].hitBounds;
  assert.throws(() => verify('V3'), /点击范围/);
  delete samples[0].subjectBounds;
  assert.throws(() => verify('V2.4'), /缺少有效实测/);
});

test('原稿边界待核对时仍阻断相对正式图层的偏移，关键测量不能用原因代替', () => {
  const { stateId, viewport, design, input, components, samples } = measuredPair();
  const row = input.regions[1];
  delete row.visibleBounds;
  row.pendingReason = '外影与背景重叠';
  const baseline = projectMeasurements(null, { stateId, viewport }, design, input);
  const frozen = structuredClone(samples).map(sample => ({ ...sample, stateId }));
  samples[1].visibleBounds.x += 22;
  assert.throws(() => assertFidelity(fidelityChecks(baseline, components, stateId, 'V3', samples, frozen)), /冻结图层/);
  row.critical = true;
  assert.throws(() => projectMeasurements(null, { stateId, viewport }, design, input), /关键组件/);
});

test('原稿字重、实测字库、文案、基线和语言边界用例均须核对', () => {
  const { stateId, viewport, design, input, components, samples } = measuredPair();
  input.regions[1].typography = { fontWeight: 700 };
  const baseline = projectMeasurements(null, { stateId, viewport }, design, input);
  const text = components[1].text;
  /** 固定基准，仅改变实测字段。 */
  const run = () => assertFidelity(fidelityChecks(baseline, components, stateId, 'V3', samples));
  assert.throws(() => fidelityChecks(baseline, components, stateId, 'V2.2'), /fontWeight/);
  const style = { fontWeight: 700, fontRef: { path: 'font.ttf', sha256: 'a'.repeat(64) }, baseline: 20, maxLines: 1 };
  Object.assign(text, style, { cases: [{ id: 'long', value: 'Long title', language: 'en' }, { id: 'max', value: '100' }] });
  Object.assign(samples[1], style);
  assert.throws(run, /文字用例/);
  const cases = text.cases.map(row => ({ ...samples[1], ...row }));
  samples[1].cases = cases;
  run();
  for (const [key, wrong] of Object.entries({ value: '标题', fontFamily: '回退', fontSize: 19, fontRef: null,
    fontWeight: 500, lineCount: 2, missingGlyphs: 1, baseline: 24, clipped: true })) {
    const original = cases[0][key];
    cases[0][key] = wrong;
    assert.throws(run, /用例 long/);
    cases[0][key] = original;
  }
  delete samples[1].fontFamily;
  assert.throws(run, /字体回退/);
});

test('三维场景内 HUD 逐状态核对原稿和实际图文，世界组不参与二维测量', () => {
  const { stateId, viewport, components, samples } = measuredPair();
  const regions = components.map(({ id, role, text, bounds }, i) => ({
    id, role, stateId, bounds, visibleBounds: samples[i].visibleBounds, artTarget: id,
    ...(text && { text: { ...text, dynamic: true, color: '#ffffff' }, value: text.value }),
  }));
  const hud = { id: 'toolbar', kind: 'hud', art: [{ target: 'icon', kind: 'asset' }], stateIds: [stateId],
    hudRestoration: [{ stateId, viewport, regions, source: 'design-export' }] };
  const work = { stack: 'unity', visual: { designRoute: 'world-3d' } };
  /** 按真实组和状态匹配 HUD 观察。 */
  const check = () => checkWorldHudFidelity(null, work, { groups: [{ kind: 'world' }, hud] },
    [{ groupId: 'toolbar', stateId, hudNodes: samples }]);
  samples[1].color = '#ffffff';
  check();
  samples[1].value = '错误';
  assert.throws(check, /文案/);
  hud.hudRestoration = [];
  assert.throws(check, /HUD 独立标注/);
});
