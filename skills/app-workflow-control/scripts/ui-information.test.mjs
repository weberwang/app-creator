/** 随插件交付的非商业界面回归。只核对结构与文字读数，不分析图片或代替用户验收。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { controlCopy } from '../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { prepareGenerationPrompt } from '../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { assertControlComponents, assertDesignControls } from './runtime/control-design.mjs';
import { assertControlObservations, assertPlacementPlan, assertSharedPresentation, plannedControls } from './runtime/module-placements.mjs';

/** 使用公共规范原例，保证文档、V1 简报、制作输入和实际控件之间没有另一个样例口径。 */
function example() {
  const path = new URL('../../app-domain-toolkit/references/ui-copy-principles.md', import.meta.url);
  const source = readFileSync(path, 'utf8').split('### 控件表达与交接')[1];
  return JSON.parse(source.split('```json')[1].split('```')[0]);
}

/** 只建立可见模块实际需要的状态与同名要素，不引入任何盈利点位。 */
function page(...controls) {
  const states = [...new Set(controls.map(row => row.stateId))];
  const elements = [...new Set(controls.map(row => row.id))];
  return { controls, entries: [...states.map(id => ({ kind: 'state', id })), ...elements.map(id => ({ kind: 'element', id }))] };
}

/** 通过工坊方案检查入口验证，每个用例独立构造实际输入。 */
function verify(plan) {
  assertPlacementPlan({ visual: { stage: 'V1' } }, plan);
}

/** 动态数值、图标、语义和读屏各有独立职责。 */
test('余额、领取和库存仅按明确语义生成数值，拒绝旧标签、读屏回填或未登记元素', () => {
  const spec = example();
  const plan = page(spec);
  verify(plan);
  const missing = { entries: plan.entries };
  assert.throws(() => verify(missing), /缺少 controls/);
  missing.entries[1].control = false;
  verify(missing);
  delete missing.entries[1].control;
  spec.visibleText = ['领取100金币'];
  assert.throws(() => verify(plan), /只在 presentation/);
  delete spec.visibleText;
  delete spec.presentation.visibleText;
  spec.accessibleName = '角色已拥有{value}枚金币';
  for (const [action, expected] of [['balance', '100'], ['inventory', '×100'], ['claim', '+100']]) {
    spec.semantic.action = action;
    verify(plan);
    const [projected] = plannedControls(plan);
    assert.deepEqual(controlCopy(projected, []).visibleText, [expected]);
    assert.deepEqual(projected.presentation.icons, ['coin']);
  }
  spec.semantic.context = ['金币', '领取'];
  for (const text of ['金币 +100', '领取 +100', '+1000', '-100']) {
    spec.presentation.visibleText = [text];
    assert.throws(() => verify(plan), /重复上下文|semantic.value/);
  }
  spec.presentation.visibleText = [];
  assert.throws(() => verify(plan), /semantic.value/);
});

/** 直接可辨的图形与状态不加同义标签，重要后果和针对目标用户的文字保留。 */
test('工具栏、等待态、删除确认和辅助文字按具体用途决定', () => {
  const spec = { id: 'gear', stateId: 'toolbar', semantic: { action: 'open', object: 'settings' },
    presentation: { icons: ['设置'], visibleText: [], stateFeedback: 'press' }, accessibleName: '打开设置' };
  const plan = page(spec);
  verify(plan);
  spec.presentation.visibleText = ['设置'];
  assert.throws(() => verify(plan), /重复图标含义/);
  spec.exception = { text: '设置', reason: 'accessibility', basis: '低视力模式提供常驻的放大文字标签' };
  verify(plan);
  delete spec.exception;
  spec.presentation = { icons: [], visibleText: ['点击进入下一关'], stateFeedback: 'press' };
  spec.semantic = { action: 'open', object: 'next' };
  assert.throws(() => verify(plan), /精简操作/);
  spec.presentation.visibleText = ['下一关'];
  verify(plan);
  spec.semantic = { action: 'load', object: 'save', context: ['等待中'] };
  spec.presentation = { icons: [], visibleText: ['等待中'], stateFeedback: 'loading' };
  assert.throws(() => verify(plan), /重复上下文或状态/);
  spec.presentation.visibleText = [];
  verify(plan);
  spec.semantic = { action: 'delete', object: 'save', requiredText: ['删除存档'] };
  spec.presentation = { icons: ['垃圾桶'], visibleText: [], stateFeedback: 'press' };
  spec.accessibleName = '删除存档，无法恢复';
  assert.throws(() => verify(plan), /重要操作/);
  spec.presentation.visibleText = ['删除'];
  assert.throws(() => verify(plan), /缺少必要文字/);
  spec.presentation.visibleText = ['删除存档'];
  verify(plan);
  spec.semantic = { action: 'pay', object: 'order', requiredText: ['¥12'] };
  spec.accessibleName = '支付十二元';
  spec.presentation = { icons: [], visibleText: ['支付 ¥120'], stateFeedback: 'press' };
  assert.throws(() => verify(plan), /缺少必要文字/);
  spec.presentation.visibleText = ['支付 ¥12'];
  verify(plan);
});

/** 游戏无字控件从方案贯通出图与运行，辅助语义不得回填为画面文字。 */
test('游戏首关保留无字重试图标和读屏名称，拒绝额外教学文案', () => {
  const spec = { id: 'retry', stateId: 'first', semantic: { action: 'restart', object: 'puzzle' },
    presentation: { icons: ['retry-loop'], visibleText: [], stateFeedback: 'press' }, accessibleName: '重新尝试本关' };
  const plan = page(spec);
  verify(plan);
  const controlSpecs = plannedControls(plan);
  const inputs = { artifact: { kind: '游戏 HUD', purpose: '首关拼图' }, stateId: 'first', mode: 'explore', controlSpecs,
    sections: [{ id: 'retry', origin: 'decision', text: '角落仅绘制回转箭头图标。', iconMeaning: 'retry-loop',
      visibleTextIndexes: [], accessibleName: spec.accessibleName }], requiredVisibleText: [] };
  const { prompt, issues } = prepareGenerationPrompt(inputs);
  assert.deepEqual(issues, []);
  assert.ok(!prompt.includes(spec.accessibleName));
  const row = { stateId: 'first', generationInputs: inputs, prompt, observedVisibleText: [] };
  assertDesignControls('', {}, { controlSpecs }, row);
  // 仅有图标时仍须验证命中区和真实布局，不预留文字空槽。
  const layout = { bounds: { x: 0, y: 0, width: 48, height: 48 }, icon: { x: 8, y: 8, width: 32, height: 32 } };
  const group = { id: 'main', kind: 'hud', stateIds: ['first'], compactControls: [{ id: 'retry', stateId: 'first', ...layout }] };
  const actual = { id: 'retry', iconMeaning: 'retry-loop', visibleText: [], accessibleName: spec.accessibleName, stateFeedback: 'press',
    visible: true, hitBounds: layout.bounds, layout };
  /** 以同一组控件读数复验，防止空清单在运行阶段被当作未指定。 */
  const observe = () => assertControlObservations(plan, [{ groupId: 'main', stateId: 'first', controls: [actual] }], { groups: [group] });
  observe();
  actual.visibleText.push('点击这里重新开始');
  assert.throws(observe, /visibleText/);
  inputs.sections[0].text += '顶部添加文字「拖动拼片」。';
  assert.ok(prepareGenerationPrompt(inputs).issues.length);
});

/** 同屏同组才合并说明，共享模板跨模块核对，数值不同仍允许复用。 */
test('标题与正文、相邻控件重复说明按状态和用途隔离，跨页共享表达核对模板', () => {
  const title = { id: 'title', stateId: 'error', interactive: false, semantic: { action: 'show', object: 'upload', group: 'error' },
    presentation: { icons: [], visibleText: ['上传失败'], stateFeedback: 'none' }, accessibleName: '上传失败' };
  const body = { ...title, id: 'body' };
  assert.throws(() => verify(page(title, body)), /重复说明/);
  verify(page(title, { ...body, stateId: 'retry' }));
  verify(page(title, { ...body, semantic: { ...body.semantic, object: 'photo' } }));
  const coin = example();
  coin.semantic.sharedKey = 'coin-bonus';
  coin.presentation.visibleText = ['+{value}'];
  const other = structuredClone(coin);
  other.semantic.value = 20;
  const plans = [page(coin), page(other)];
  assertSharedPresentation(plans);
  other.presentation.icons = ['gem'];
  assert.throws(() => assertSharedPresentation(plans), /共享表达 coin-bonus/);
});

/** 方向属于同一份 presentation。生成原文必须保留方向，不能把内部字段或排版指令当成可见文案。 */
test('图文方向从 V1 传到实际制图指令，同组和跨页均核对共享方向', () => {
  const spec = { id: 'next', stateId: 'form', compactGroup: 'actions',
    semantic: { action: 'advance', object: 'private-form', sharedKey: 'form-action' },
    presentation: { icons: ['arrow'], visibleText: ['下一步'], stateFeedback: 'press' }, accessibleName: '继续填写资料' };
  for (const [arrangement, instruction] of [['icon-top', '图标在上'], ['icon-bottom', '文字在上'],
    ['icon-left', '图标在左'], ['icon-right', '文字在左']]) {
    spec.presentation.arrangement = arrangement;
    const plan = page(spec);
    verify(plan);
    const controlSpecs = plannedControls(plan);
    const inputs = { artifact: { kind: '应用页面', purpose: '填写资料' }, stateId: 'form', mode: 'explore', controlSpecs,
      sections: [{ id: 'next', origin: 'decision', text: '主按钮显示箭头。', iconMeaning: 'arrow',
        visibleTextIndexes: [0], accessibleName: spec.accessibleName }], requiredVisibleText: ['下一步'] };
    const { prompt, issues } = prepareGenerationPrompt(inputs);
    assert.deepEqual(issues, []);
    assert.ok(prompt.includes(instruction));
    assert.doesNotMatch(prompt, /icon-|private-form|继续填写资料/);
    const row = { stateId: 'form', generationInputs: inputs, prompt, observedVisibleText: ['下一步'] };
    assertDesignControls('', {}, { controlSpecs }, row);
    row.prompt = prompt.replace(instruction, '改变排列');
    assert.throws(() => assertDesignControls('', {}, { controlSpecs }, row), /遗漏制作内容/);
  }
  const other = structuredClone(spec);
  other.id = 'save';
  other.presentation.arrangement = 'icon-top';
  assert.throws(() => verify(page(spec, other)), /排列方向/);
  assert.throws(() => assertSharedPresentation([page(spec), page(other)]), /共享表达/);
  spec.presentation.arrangement = 'diagonal';
  assert.throws(() => verify(page(spec)), /arrangement/);
  other.presentation.icons = [];
  assert.throws(() => verify(page(other)), /arrangement/);
});

/** 真实交稿读数、拆解和运行回读都必须与当态控件一致，不借助提示词判断图片质量。 */
test('非游戏页面拒绝清单外加字、成稿错字、未归属节点、读屏与状态漂移', () => {
  const spec = { id: 'next', stateId: 'form', semantic: { action: 'advance', object: 'private-form' },
    presentation: { icons: [], visibleText: ['下一步'], stateFeedback: 'press' }, accessibleName: '继续填写收件信息' };
  const plan = page(spec);
  const controlSpecs = plannedControls(plan);
  spec.presentation.visibleText[0] = '已修改';
  assert.deepEqual(controlSpecs[0].presentation.visibleText, ['下一步']);
  spec.presentation.visibleText[0] = '下一步';
  const inputs = { artifact: { kind: '应用页面', purpose: '填写资料' }, stateId: 'form', mode: 'explore', controlSpecs,
    sections: [{ id: 'next', origin: 'decision', text: '底部主按钮居中。', visibleTextIndexes: [0], accessibleName: spec.accessibleName }],
    requiredVisibleText: ['下一步'] };
  const { prompt, issues } = prepareGenerationPrompt(inputs);
  assert.deepEqual(issues, []);
  assert.doesNotMatch(prompt, /private-form|继续填写收件信息|advance|激励广告/);
  const row = { stateId: 'form', generationInputs: inputs, prompt, observedVisibleText: ['下一步'] };
  /** 使用真实交稿入口，覆盖登记与再次打开审阅时共用的检查。 */
  const submit = () => assertDesignControls('', {}, { controlSpecs }, row);
  submit();
  assert.throws(() => assertDesignControls('', {}, { controlSpecs },
    { ...row, variants: [{ stateId: 'hidden', prompt: '在背景另加标题' }] }), /hidden.*generationInputs/);
  inputs.requiredVisibleText.push('继续填写收件信息');
  assert.match(prepareGenerationPrompt(inputs).issues.join(), /未归属/);
  inputs.requiredVisibleText.pop();
  for (const actual of [undefined, [], ['下—步'], ['下一步', '继续填写收件信息']]) {
    row.observedVisibleText = actual;
    assert.throws(submit, /observedVisibleText/);
  }
  const part = { role: 'text', text: { value: '下一步' }, elementIds: ['next'], stateIds: ['form'] };
  assertControlComponents({ controlSpecs }, [part]);
  assert.throws(() => assertControlComponents({ controlSpecs }, [part, { ...part, elementIds: ['extra'] }]), /唯一归属/);
  const actual = { id: 'next', visibleText: ['下一步'], accessibleName: spec.accessibleName, stateFeedback: 'press',
    visible: true, hitBounds: { x: 0, y: 0, width: 100, height: 44 } };
  /** 按同一个实际显示组逐项变异，防止其他检查掩盖目标错误。 */
  const observe = patch => assertControlObservations(plan, [{ groupId: 'main', stateId: 'form', controls: [{ ...actual, ...patch }] }],
    { groups: [{ id: 'main', kind: 'ui' }] });
  observe({});
  assert.throws(() => observe({ visibleText: ['下一步', '继续'] }), /visibleText/);
  assert.throws(() => observe({ stateFeedback: 'loading' }), /stateFeedback/);
  assert.throws(() => observe({ accessibleName: '取消' }), /accessibleName/);
});
