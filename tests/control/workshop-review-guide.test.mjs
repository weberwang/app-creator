import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 用宿主发布的卡片脚本核对选择、反馈和审批状态同步，不要求浏览器或真机。 */
test('工坊和 Codex 中的选稿引导都随选项和修改意见原位变化', async () => {
  for (const host of ['inline', true]) {
    const ui = await panel(undefined, host);
    await open(ui, sample({ stage: '4', kind: 'global-style-sketches', hasCharacters: true }));
    const status = ui.getNode('status'), approve = ui.getNode('approve');
    const guide = status.previousElementSibling;
    assert.equal(guide.getAttribute('aria-live'), 'polite');
    assert.equal(approve.disabled, true);
    assert.match(guide.textContent, /勾选「选择此项」/u);
    ui.getNode('selection').dispatch('change');
    assert.equal(approve.disabled, false);
    assert.match(guide.textContent, /选中的方向.*点击「确认审阅」/u);
    ui.getNode('feedback').value = '调整构图';
    ui.getNode('feedback').dispatch('input');
    assert.equal(guide, status.previousElementSibling);
    assert.match(guide.textContent, /提交修改意见，本次不确认通过/u);
    assert.equal(status.textContent, '确认后提交修改意见。');
  }
});

/** 隔离回执和卡片重绘的先后顺序，核对同一提交区始终只有一条提示。 */
function surface() {
  const window = {}, nodes = [];
  const document = { createElement: () => ({ setAttribute() {} }), getElementById: () => null };
  runInNewContext(readFileSync(new URL('../../skills/app-workflow-control/assets/workshop-review-guide.js', import.meta.url), 'utf8'),
    { window, document });
  const elements = { status: { before: node => nodes.push(node) }, approve: { textContent: '重试发送' } };
  return { guide: window.workshopReviewGuide, elements, nodes, hint: () => nodes[0].textContent };
}

test('已保存、交接中、结果未知、断线、恢复与下一审阅就绪分别指向可用操作', () => {
  const { guide, elements, nodes, hint } = surface();
  const snapshot = { decision: 'REJECTED' };
  guide.stage5(elements, snapshot, {});
  assert.match(hint(), /点击「重试发送」通知 Codex/u);
  guide.delivery('delivering');
  assert.match(hint(), /等待回执/u);
  guide.delivery('delivery-unknown');
  guide.stage5(elements, snapshot, {});
  assert.match(hint(), /查询状态.*不要重复发送/u);
  guide.connection(true);
  assert.match(hint(), /恢复连接/u);
  guide.connection(false);
  assert.match(hint(), /查询状态/u);
  guide.delivery('blocked');
  assert.match(hint(), /重试继续/u);
  guide.delivery('waiting');
  assert.match(hint(), /等 Codex 调整/u);
  guide.delivery('review-ready');
  assert.match(hint(), /工坊待办打开新审阅/u);
  guide.delivery('completed');
  assert.match(hint(), /本轮已完成/u);
  assert.equal(nodes.length, 1);
});

test('正式设计稿加载失败时可退修，同组既有通过也有退修时按批次提交', () => {
  const { guide, elements, hint } = surface();
  const snapshot = { kind: 'formal-design', decision: 'PENDING' };
  const state = { designReview: { failed: new Map(), valid: true }, ready: false };
  elements.approve.disabled = true;
  guide.stage5(elements, snapshot, state);
  assert.match(hint(), /等待所有设计稿加载/u);
  state.designReview.failed.set('master', '失败');
  guide.stage5(elements, snapshot, state);
  assert.match(hint(), /重试加载失败的设计稿/u);
  elements.approve.disabled = false;
  elements.approve.textContent = '提交修改意见';
  state.feedback = true;
  guide.stage5(elements, snapshot, state);
  assert.match(hint(), /本次不确认通过/u);
  snapshot.delivery = { peers: [{ id: 'second' }] };
  elements.approve.textContent = '一次提交 2 项';
  guide.stage5(elements, snapshot, state);
  assert.match(hint(), /确认与退修数量.*一次提交 2 项/u);
  assert.doesNotMatch(hint(), /不确认通过/u);
  guide.stage5(elements, snapshot, { ...state, groupBlocked: true });
  assert.match(hint(), /同组未就绪/u);
});
