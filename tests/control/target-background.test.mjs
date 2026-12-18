import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTargetLayout, validateTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-layout.mjs';
import { backgroundTransform, validateBackgroundObservations } from '../../skills/app-workflow-control/scripts/runtime/target-background.mjs';
import { calculateFullBleedCoverTransform as cocos } from '../../skills/cocos-game-asset-integration/scripts/full-bleed-background-adapter.mjs';
import { calculateFullBleedCoverTransform as phaser } from '../../skills/phaser4-game-asset-integration/scripts/full-bleed-background-adapter.mjs';
import { calculateFullBleedCoverTransform as three } from '../../skills/threejs-game-asset-integration/scripts/full-bleed-background-adapter.mjs';

/** 以同一套三消构图覆盖长屏与平板，棋盘保留独立安全区。 */
function forest() {
  const viewport = { width: 1080, height: 1920 };
  const background = { protectedRect: { x: 180, y: 300, ...viewport },
    viewports: [{ width: 1080, height: 2520 }, { width: 1440, height: 1920 }, viewport] };
  const components = [
    { id: 'forest', groupId: 'stage', stateIds: ['play'], role: 'asset', bounds: { x: 0, y: 0, ...viewport },
      production: { width: 1440, height: 2520, transparent: false, background } },
    { id: 'board', groupId: 'stage', stateIds: ['play'], role: 'asset', bounds: { x: 40, y: 240, width: 1000, height: 1000 } },
  ];
  const decisions = components.map(({ id }, zOrder) => ({
    id, parentId: null, zOrder, axisAlignment: { horizontal: 'center', vertical: 'center' }, clipPolicy: 'none',
    responsiveRule: '独立适配', ...(zOrder ? { sizePolicy: 'fixed', overlaps: ['forest'] } : { root: 'viewport', sizePolicy: 'fit' }),
  }));
  return { stack: 'cocos', viewport, components, decisions, safeArea: { x: 20, y: 60, width: 1040, height: 1800 } };
}

test('手机和平板共同保护完整基准构图，布局换版不能手改出血', () => {
  const input = forest();
  const { nodes } = buildTargetLayout(input);
  const { background } = nodes[0];
  assert.deepEqual(background.bleed, { left: 180, top: 300, right: 180, bottom: 300 });
  assert.equal(background.viewports.length, 3);
  assert.equal(nodes[1].referenceId, 'safe-area');
  validateTargetLayout({ ...input, nodes });
  background.bleed.left--;
  assert.throws(() => validateTargetLayout({ ...input, nodes }), /重算/);
});

test('不同焦点与画幅的偏移、倍率和裁切与三个引擎适配器一致', () => {
  const source = { width: 1440, height: 2520 };
  const { background } = buildTargetLayout(forest()).nodes[0];
  for (const viewport of background.viewports) {
    for (const x of [0, 0.25, 0.5, 1]) {
      const points = { sourceFocus: { x, y: 1 - x }, targetPoint: { x: 0.3, y: 0.8 } };
      const actual = backgroundTransform(source, viewport, points);
      for (const adapter of [cocos, phaser, three]) {
        assert.deepEqual(actual, adapter({ sourceWidth: source.width, sourceHeight: source.height,
          viewportWidth: viewport.width, viewportHeight: viewport.height, ...points }));
      }
    }
  }
});

test('拒绝仅长屏可用的单轴出血、偏心越界和伪造的保护区', () => {
  const input = forest();
  const production = input.components[0].production;
  production.width = 1080;
  production.background.protectedRect.x = 0;
  assert.throws(() => buildTargetLayout(input), /1440×1920.*出血不足/);
  production.background.viewports.splice(1, 1);
  assert.doesNotThrow(() => buildTargetLayout(input));
  production.background.sourceFocus = { x: 0.5, y: 0.3 };
  assert.throws(() => buildTargetLayout(input), /侵入构图保护区/);
  production.background.sourceFocus.y = 2;
  assert.throws(() => buildTargetLayout(input), /焦点/);
  production.background.protectedRect.x = -1;
  assert.throws(() => buildTargetLayout(input), /protectedRect/);
});

test('底图不能充当前景父级、定位参照或改用拉伸', () => {
  for (const key of ['parentId', 'referenceId']) {
    const input = forest();
    // 参照用例先让两个节点同属视口根，避免通用跨分支检查提前拦截。
    if (key === 'referenceId') input.decisions[1].root = 'viewport';
    input.decisions[1][key] = 'forest';
    assert.throws(() => buildTargetLayout(input), /父级或定位参照/);
  }
  const input = forest();
  input.decisions[0].sizePolicy = 'stretch';
  assert.throws(() => buildTargetLayout(input), /全屏背景/);
  input.decisions[0].sizePolicy = 'fit';
  delete input.components[0].production.background;
  assert.throws(() => buildTargetLayout(input), /缺少 production.background/);
  input.decisions[0].sizePolicy = 'fixed';
  assert.throws(() => buildTargetLayout(input), /缺少 production.background/);
  input.stack = 'flutter';
  assert.doesNotThrow(() => buildTargetLayout(input));
});

test('V3 逐状态核对实测底图，不接收仅有可见框、输入穿透错误和漏报', () => {
  const input = forest();
  const { nodes } = buildTargetLayout(input);
  const backgrounds = nodes[0].background.viewports.map(viewport => {
    const { sourceSize } = nodes[0].background;
    const { x, y, displayWidth: width, displayHeight: height } = backgroundTransform(sourceSize, viewport, {});
    return { id: 'forest', sourceSize, receivesInput: false, viewport, bounds: { x, y, width, height } };
  });
  /** 用同一组的样本覆盖全部冻结视口。 */
  const verify = rows => validateBackgroundObservations(input.components, nodes, [{ groupId: 'stage', stateId: 'play', backgrounds: rows }]);
  verify(backgrounds);
  assert.throws(() => verify(backgrounds.slice(1)), /缺少背景画幅/);
  assert.throws(() => verify([...backgrounds, backgrounds[0]]), /重复/);
  const [base, tall, wide] = backgrounds;
  for (const change of [{ receivesInput: true }, { sourceSize: undefined }, { bounds: { x: 0, y: 0, ...tall.viewport } }]) {
    assert.throws(() => verify([base, { ...tall, ...change }, wide]), /V3 背景/);
  }
});
