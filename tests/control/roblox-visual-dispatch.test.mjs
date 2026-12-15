/** 通过公共入口校验 Roblox 视觉材料分派；合成数据不构成实际运行或人工验收。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { validateDomainTarget } from '../../skills/app-workflow-control/scripts/runtime/domain-target-check.mjs';
import { validateSingleDomainTarget } from '../../skills/app-workflow-control/scripts/runtime/single-domain-check.mjs';
import { createRobloxVisualFixture, writeRobloxFixture } from '../helpers/roblox-fixture.mjs';

/** 调用真实公共子进程入口，确保安装后的相对路径与领域加载也得到覆盖。 */
function validate(fixture, stage, layer) {
  return layer ? validateSingleDomainTarget(fixture.repo, fixture.work, stage) : validateDomainTarget(fixture.repo, fixture.work, fixture.target, stage);
}

for (const layer of [false, true]) {
  for (const stage of ['V2', 'V3']) {
    test(`Roblox ${layer ? '显示层' : '场景'} ${stage} 公共入口分派并拒绝原生身份错绑`, (t) => {
      const fixture = createRobloxVisualFixture(t, { stage, layer });
      assert.equal(validate(fixture, stage, layer), true);
      fixture.visual.studio.studioId = 'other-studio';
      fixture.saveVisual();
      assert.throws(() => validate(fixture, stage, layer), /Studio|studio|身份/);
    });
  }
}

test('Roblox 视觉公共入口拒绝跨宿主、阶段与原生摘要变化', (t) => {
  const scene = createRobloxVisualFixture(t, { stage: 'V2' });
  scene.envelope.visualStage = 'LAYOUT';
  scene.saveVisual();
  assert.throws(() => validate(scene, 'V2', false), /阶段/);
  const layer = createRobloxVisualFixture(t, { stage: 'V2', layer: true });
  layer.envelope.hostId = 'other-host';
  layer.saveVisual();
  assert.throws(() => validate(layer, 'V2', true), /宿主/);
  layer.envelope.hostId = layer.work.visual.hostId;
  layer.saveVisual();
  writeRobloxFixture(layer.repo, layer.envelope.robloxEvidenceRef.path, '被替换的原生证据');
  assert.throws(() => validate(layer, 'V2', true), /SHA-256|摘要/);
});
