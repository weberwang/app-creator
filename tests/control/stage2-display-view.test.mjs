import assert from 'node:assert/strict';
import test from 'node:test';
import { STAGE2_MONETIZATION_OPTIONS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { languagePanel } from '../../skills/app-workflow-control/scripts/runtime/stage2-languages.mjs';
import { open, panel, sample } from './project-review-view-harness.mjs';

/** 用实际阶段 2 卡片和服务端候选检验屏幕设置与语言设置的联动。 */
async function openMode(overrides = {}) {
  const ui = await panel('ui://app-workshop/v5/stage2-review.html');
  const review = sample({
    reviewKind: 'monetization', reviewText: '确认本版范围', reviewRef: sample().conceptRef,
    options: STAGE2_MONETIZATION_OPTIONS, ...languagePanel(undefined, 'phaser'), ...overrides,
  });
  await open(ui, review);
  return { ui, review, approve: ui.getNode('approve'), display: ui.getNode('display-list').children };
}

/** 按选项标识操作原生输入节点，先改变勾选状态再发出事件。 */
function choose(ui, list, id) {
  const input = ui.getNode(list).children.find((label) => label.firstChild.value === id).firstChild;
  input.checked = true;
  input.dispatch('change');
}

test('游戏朝向初始留空，单选切换后更改语言保留朝向，提交及重开只认已批准的选择', async () => {
  const { ui, review, approve, display } = await openMode();
  assert.equal(ui.getNode('display').hidden, false);
  assert.deepEqual(display.map((label) => label.children[1].textContent),
    ['竖屏 · 1080×1920 · 按宽适配', '横屏 · 1920×1080 · 按高适配']);
  assert.ok(display.every(({ firstChild }) => firstChild.type === 'radio' && !firstChild.checked));
  choose(ui, 'option-list', 'ads');
  assert.equal(approve.disabled, true);
  const count = ui.requests.length;
  approve.dispatch('click');
  assert.equal(ui.requests.length, count);
  assert.match(ui.getNode('notice').textContent, /屏幕朝向与设计分辨率/u);
  choose(ui, 'display-list', 'portrait');
  assert.equal(approve.disabled, false);
  choose(ui, 'display-list', 'landscape');
  choose(ui, 'language-list', 'ja');
  assert.deepEqual(display.map(({ firstChild }) => firstChild.checked), [false, true]);
  approve.dispatch('click');
  const { id, params } = ui.current();
  const selectionDetails = { languages: ['en', 'ja'], defaultLanguage: 'en', allowLanguageSwitch: false, orientation: 'landscape' };
  assert.equal(params.name, 'submit_stage2_review');
  assert.deepEqual(structuredClone(params.arguments), { token: review.token, decision: 'APPROVED', selectedId: 'ads', selectionDetails });
  assert.ok(display.every(({ firstChild }) => firstChild.disabled));
  const saved = { ...review, ...params.arguments, decisionRef: { path: 'mode.json' } };
  await ui.deliver({ id, result: { structuredContent: saved } });
  assert.equal(ui.current().method, 'ui/message');
  const reopened = await openMode({ ...saved, languageDefaults: { ...review.languageDefaults, orientation: 'portrait' } });
  assert.equal(reopened.ui.getNode('display').disabled, true);
  assert.deepEqual(reopened.display.map(({ firstChild }) => firstChild.checked), [false, true]);
  assert.ok(reopened.display.every(({ firstChild }) => firstChild.disabled));
});

test('未选朝向仍能退回，仅提交修改意见，回执后隐藏草稿', async () => {
  const { ui, review, approve } = await openMode();
  choose(ui, 'option-list', 'ads');
  const feedback = '请补充两种布局的操作示意。';
  ui.getNode('feedback').value = feedback;
  ui.getNode('feedback').dispatch('input');
  assert.equal(approve.disabled, false);
  approve.dispatch('click');
  const { id, params } = ui.current();
  assert.deepEqual(structuredClone(params.arguments), { token: review.token, decision: 'REJECTED', feedback });
  await ui.deliver({ id, result: { structuredContent: { ...review, ...params.arguments, decisionRef: { path: 'mode.json' } } } });
  assert.equal(ui.getNode('display').hidden, true);
  assert.equal(ui.current().method, 'ui/message');
});

test('已有项目可预选，批准回执篡改方向或设计基准时保留原选择，缺失方向的决定不能回显', async () => {
  const { ui, review, approve, display } = await openMode(languagePanel({ languages: ['en'], defaultLanguage: 'en', orientation: 'portrait' }, 'phaser'));
  assert.equal(display[0].firstChild.checked, true);
  choose(ui, 'option-list', 'ads');
  const saved = { ...review, decision: 'APPROVED', selectedId: 'ads', decisionRef: { path: 'mode.json' }, selectionDetails: review.languageDefaults };
  for (const change of [
    { selectionDetails: { ...review.languageDefaults, orientation: 'landscape' } },
    { displayOptions: review.displayOptions.map((option) => ({ ...option, width: 640 })) },
  ]) {
    approve.dispatch('click');
    assert.equal(ui.current().params.arguments.selectionDetails.orientation, 'portrait');
    await ui.deliver({ id: ui.current().id, result: { structuredContent: { ...saved, ...change } } });
    assert.match(ui.getNode('notice').textContent, /无法读取/u);
    assert.equal(display[0].firstChild.checked, true);
    assert.equal(display[0].firstChild.disabled, false);
    assert.equal(approve.disabled, false);
  }
  assert.equal(ui.requests.some(({ method }) => method === 'ui/message'), false);
  const reopened = await openMode({ ...saved, selectionDetails: languagePanel().languageDefaults });
  assert.equal(reopened.ui.getNode('review').hidden, true);
  assert.match(reopened.ui.getNode('connection').textContent, /无法读取/u);
});
