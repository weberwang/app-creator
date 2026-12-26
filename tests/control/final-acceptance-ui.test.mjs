import assert from 'node:assert/strict';
import test from 'node:test';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 模拟同一候选版的七项结论，审阅标题和标签文案分别由原稿、验收清单提供。 */
function acceptance(canApprove) {
  const statuses = ['PASS', canApprove ? 'PASS' : 'FAIL', canApprove ? 'PASS' : 'PENDING', 'HUMAN', 'NA', 'PASS', 'HUMAN'];
  const checks = statuses.map((status, index) => ({
    id: `check-${index + 1}`, status, label: `7.${index + 1} ${index === 6 ? '综合评估与确认' : '验收项'}`,
  }));
  return sample({
    stage: '7', kind: 'final-acceptance', title: '整体验收', mode: 'all',
    finalAcceptance: { candidate: 'build-27', checks, canApprove },
    items: checks.map(({ id }) => ({ id, title: `详情 ${id}`, description: `证据 ${id}` })),
  });
}

/** 直接触发禁用按钮的回调，确保提交入口本身也拒绝绕过限制。 */
test('游戏整体验收展示七项实时结论，禁止批准时仍可切换详情并提交退修', async () => {
  const ui = await panel(undefined, 'inline');
  const state = acceptance(false);
  await open(ui, state);
  const nav = ui.getNode('item-nav');
  const summary = ui.getNode('acceptance-progress');
  assert.equal(nav.classList.contains('acceptance-tabs'), true);
  assert.equal(summary.hidden, false);
  assert.match(summary.textContent, /build-27.*共 7 项.*已通过 2.*需修复 1.*待验证 1.*待人工体验 2.*不适用 1/u);
  assert.deepEqual(Array.from(nav.children, button => button.children[1].textContent),
    ['已通过', '需修复', '待验证', '待人工体验', '不适用', '已通过', '待人工体验']);
  const approve = ui.getNode('approve'), feedback = ui.getNode('feedback');
  assert.equal(approve.disabled, true);
  assert.match(ui.getNode('status').previousElementSibling.textContent, /暂不能确认.*修改意见退回/u);
  const before = ui.requests.length;
  for (const [index, button] of nav.children.entries()) {
    button.dispatch('click');
    assert.equal(button.children[0].textContent, state.finalAcceptance.checks[index].label);
    assert.equal(button.getAttribute('aria-selected'), 'true');
    assert.equal(ui.getNode('item-description').textContent, state.items[index].description);
  }
  assert.equal(approve.disabled, true);
  approve.dispatch('click');
  assert.equal(ui.requests.length, before);
  feedback.value = '请补齐第二项的修复记录';
  feedback.dispatch('input');
  assert.equal(approve.disabled, false);
  assert.equal(approve.textContent, '提交修改意见');
  nav.children[1].dispatch('click');
  approve.dispatch('click');
  assert.equal(ui.current().params.name, 'submit_stage5_review');
  assert.deepEqual(structuredClone(ui.current().params.arguments),
    { token: state.token, decision: 'REJECTED', feedback: '请补齐第二项的修复记录' });
});

/** 待人工体验只提示用户核对，切换标签不改变结论，也不产生任何单项审批。 */
test('游戏验收在亲自体验提示后一次确认整卡，保留原提交协议', async () => {
  const ui = await panel(undefined, true);
  const state = acceptance(true);
  await open(ui, state);
  const approve = ui.getNode('approve');
  assert.match(ui.getNode('status').previousElementSibling.textContent, /亲自体验.*整卡.*确认整体验收/u);
  const final = ui.getNode('item-nav').children[6];
  final.dispatch('click');
  assert.equal(final.children[1].textContent, '待人工体验');
  assert.equal(approve.disabled, false);
  assert.equal(approve.textContent, '确认整体验收');
  approve.dispatch('click');
  approve.dispatch('click');
  assert.equal(ui.requests.filter(request => request.params?.name === 'submit_stage5_review').length, 1);
  assert.deepEqual(structuredClone(ui.current().params.arguments), { token: state.token, decision: 'APPROVED' });
});

/** 非游戏的阶段 7 仍展示普通审阅项，不要求候选版本或额外的验收结论。 */
test('普通整体验收沿用原标签和确认按钮', async () => {
  const ui = await panel(undefined, true);
  const { finalAcceptance, ...state } = acceptance(false);
  await open(ui, state);
  assert.equal(ui.getNode('item-nav').classList.contains('acceptance-tabs'), false);
  assert.equal(ui.getNode('acceptance-progress').hidden, true);
  assert.equal(ui.getNode('item-nav').children[0].children[0].textContent, state.items[0].title);
  assert.equal(ui.getNode('approve').textContent, '确认审阅');
  assert.equal(ui.getNode('approve').disabled, false);
});
