/** 随插件交付的离线回归。直接读取生产模板，运行时不依赖源码仓库的测试夹具。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readMonetizationScope } from './runtime/monetization-scope.mjs';
import { assertControlObservations, assertPlacementPlan, plannedControls } from './runtime/module-placements.mjs';
import { assertDesignControls } from './runtime/control-design.mjs';
import { assertPlacementObservations } from './runtime/placement-observations.mjs';
import { prepareGenerationPrompt } from '../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';

/** 保留工具示例原始渠道和选择，删行后须一次列出两个遗漏形式。 */
test('产品模板明确停用依据，只有激励时指出插页、横幅缺项', () => {
  const url = new URL('../../app-domain-toolkit/references/monetization.md', import.meta.url);
  const template = readFileSync(url, 'utf8');
  const channel = readMonetizationScope(template, 'ads').get('工具应用首版 · Web');
  assert.deepEqual([...channel.formats.values()], ['simulated', 'inapplicable', 'deferred']);
  const partial = template.split(/\r?\n/u).filter(line => !/\| (?:插页|Banner 横幅) \|/u.test(line)).join('\n');
  assert.throws(() => readMonetizationScope(partial, 'ads'), /缺少插页、Banner 横幅/);
});

/** 游戏示例只补原方案已有的条目。规则、数值、清单及观察均取自同一份公开示例。 */
test('V1 到 V3 复用点位，拦截实际提示词换倍率、重复发放和取消后扣留基础结果', () => {
  const url = new URL('../references/monetization-placements.md', import.meta.url);
  const text = readFileSync(url, 'utf8');
  const [fragment, { generationInputs }, observation] = [...text.matchAll(/~~~json\r?\n([\s\S]*?)\r?\n~~~/gu)].map(match => JSON.parse(match[1]));
  const plan = { ...fragment, monetization: { mode: 'ads', basis: '当前结算页可自愿观看广告取得额外收益' },
    entries: [{ kind: 'element', id: 'base' }, { kind: 'element', id: 'extra' }, { kind: 'state', id: 'result' },
      { kind: 'function', id: 'settle', requirementId: 'reward', trigger: '主动点击', resolution: '有效确认后按本局结算',
        acceptance: '核对本局入账和取消', command: 'node --test' }],
    rules: { flows: [{ functionIds: ['settle'], stateIds: ['result'] }] } };
  const work = { visual: { stage: 'V1' } };
  assertPlacementPlan(work, plan);
  const controlSpecs = plannedControls(plan);
  assert.deepEqual(controlSpecs, generationInputs.controlSpecs);
  const { prompt, issues } = prepareGenerationPrompt(generationInputs);
  assert.deepEqual(issues, []);
  /** 模拟只替换已发送的清单，保持原始简报和制作输入不动。 */
  const submit = actual => assertDesignControls('', work, { controlSpecs }, { stateId: 'result', generationInputs, observedVisibleText: ['100', 'x2'], prompt: actual });
  submit(prompt);
  assert.throws(() => submit(prompt.replace('"x2"', '"x3"')), /result\.extra.*控件 extra.*实际.*x3.*期望.*x2/);
  // 冻结设计与运行记录分别构造，避免用实测值反推期望。
  const compactControls = [{ id: 'extra', stateId: 'result', bounds: { x: 32, y: 240, width: 96, height: 44 }, fontSize: 20,
    icon: { x: 54, y: 250, width: 24, height: 24 }, text: { x: 82, y: 250, width: 24, height: 24 } }];
  assertControlObservations(plan, [observation], { groups: [{ id: 'result-ui', kind: 'ui', stateIds: ['result'], compactControls }],
    visualTarget: { viewport: { width: 320, height: 480 } } });
  /** 在同一状态重放已确认的请求，检查多条回调合计的实际入账。 */
  const verify = () => assertPlacementObservations(plan.placements, [observation]);
  verify();
  const [completed, cancelled] = observation.placementRuns;
  observation.placementRuns.push({ ...completed, grants: 0, sequence: ['confirmed'] });
  verify();
  observation.placementRuns.pop();
  observation.placementRuns.push(completed);
  assert.throws(verify, /result\.extra.*grants.*实际 2/);
  observation.placementRuns.pop();
  cancelled.baseKept = false;
  assert.throws(verify, /result\.extra.*baseKept/);
});
