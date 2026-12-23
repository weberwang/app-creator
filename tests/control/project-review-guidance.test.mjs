import assert from 'node:assert/strict';
import test from 'node:test';
import { STAGE2_MONETIZATION_OPTIONS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { languagePanel } from '../../skills/app-workflow-control/scripts/runtime/stage2-languages.mjs';
import { STAGE2_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { STAGE3_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { open, panel, sample } from './project-review-view-harness.mjs';

/** 在不加载交接客户端的独立审阅卡中读取真实提示，保留节点以验证后续原位更新。 */
async function guidedReview(uri, review) {
  const view = await panel(uri);
  await open(view, review);
  const status = view.getNode('status');
  assert.equal(status.textContent, '等待审阅。');
  const guide = status.previousElementSibling;
  assert.equal(guide.className, 'workshop-review-guide');
  return { ...view, guide, approve: view.getNode('approve'), feedback: view.getNode('feedback') };
}

test('立项必答提示指向实际跳转按钮，填写修改意见后允许退回，清空后恢复', async () => {
  const choiceGroups = [{ id: 'topic', title: '题材', multiple: false,
    options: [{ id: 'forest', label: '森林' }, { id: 'sea', label: '海岛' }] }];
  const { getNode, guide, approve, feedback } = await guidedReview(undefined, sample({ choiceGroups }));
  assert.ok(guide.textContent.includes(getNode('choice-jump').textContent));
  assert.equal(approve.disabled, true);
  feedback.value = '补充题材';
  feedback.dispatch('input');
  assert.match(guide.textContent, /提交修改意见/u);
  assert.equal(approve.disabled, false);
  feedback.value = '';
  feedback.dispatch('input');
  assert.match(guide.textContent, /还有 1 题待选/u);
  const input = getNode('choice-groups').firstChild.children[1].firstChild;
  input.checked = true;
  input.dispatch('change');
  assert.equal(approve.disabled, false);
  assert.match(guide.textContent, /首版.*确认审阅.*立项/u);
});

test('盈利与语言依次提示缺项，选齐后说明要核对的设置', async () => {
  const review = sample({ reviewKind: 'monetization', reviewText: '盈利与语言', reviewRef: sample().conceptRef,
    options: STAGE2_MONETIZATION_OPTIONS, ...languagePanel() });
  const { getNode, guide, approve } = await guidedReview(STAGE2_REVIEW_UI.resourceUri, review);
  const language = getNode('language-list').children.find(label => label.firstChild.checked).firstChild;
  language.checked = false;
  language.dispatch('change');
  assert.match(guide.textContent, /选择本版盈利模式/u);
  getNode('option-list').firstChild.firstChild.dispatch('change');
  assert.match(guide.textContent, /支持的界面语言.*至少/u);
  assert.equal(approve.disabled, true);
  language.checked = true;
  language.dispatch('change');
  assert.equal(approve.disabled, false);
  assert.match(guide.textContent, /默认语言.*确认审阅.*产品方案/u);
});

test('游戏试玩和交互原型打开后分别提示试玩目标与交付范围', async () => {
  for (const [reviewKind, expected] of [['core-loop', /玩完一轮.*确认审阅/u], ['prd-release-scope', /交付范围.*确认审阅/u]]) {
    const review = sample({ reviewKind, reviewText: '操作原型', reviewRef: sample().conceptRef,
      prototypeRef: sample().conceptRef, prototypeHtml: '<button>开始</button>' });
    const { getNode, guide, approve } = await guidedReview(STAGE2_REVIEW_UI.resourceUri, review);
    assert.match(guide.textContent, /打开 HTML 原型/u);
    assert.equal(approve.disabled, true);
    getNode('open-prototype').dispatch('click');
    assert.match(guide.textContent, expected);
    assert.equal(approve.disabled, false);
  }
});

test('技术方案的新属性草稿优先于退回提示，取消草稿后恢复修改意见入口', async () => {
  const review = sample({ reviewKind: 'technical-plan', reviewText: '全局数据', reviewRef: sample().conceptRef,
    globalEntities: [{ id: 'global-entity:profile', title: '用户', children: [] }],
    tabReview: { token: sample().token, edits: [] } });
  const { getNode, guide, approve, feedback } = await guidedReview(STAGE3_REVIEW_UI.resourceUri, review);
  assert.match(guide.textContent, /架构.*确认审阅/u);
  feedback.value = '补充用户信息';
  feedback.dispatch('input');
  getNode('field-add').dispatch('click');
  const field = getNode('field-add-description');
  field.value = '昵称';
  field.dispatch('input');
  assert.equal(approve.disabled, true);
  assert.match(guide.textContent, /保存新增请求.*取消/u);
  getNode('field-add-cancel').dispatch('click');
  assert.equal(approve.disabled, false);
  assert.match(guide.textContent, /提交修改意见/u);
});
