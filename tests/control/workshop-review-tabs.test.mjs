import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab, withWorkshopTabSubmission } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';

test('标签操作独立保存，重新打开同版可恢复且新版隔离', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const scope = ['test-project', 'show_stage5_review', { workItemPath: 'module.json' }];
  const snapshot = { decision: 'PENDING', token: 'a'.repeat(32), reviewVersion: 1,
    items: [{ id: 'ready', title: '就绪' }, { id: 'busy', title: '处理中' }] };
  const first = await attachWorkshopReviewTabs(snapshot, scope);
  const { token } = first.tabReview;
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'other', operation: 'delete' }), /不包含该标签/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'ready', operation: 'confirm' }), /操作无效/);
  const resumed = await attachWorkshopReviewTabs({ ...snapshot, token: 'd'.repeat(32) }, scope);
  assert.deepEqual(resumed.tabReview.edits, []);
  // 终审服务失败后仍可保存各项修改和删除。
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, () => {
    throw new Error('正式审阅服务暂不可用');
  }), /正式审阅服务暂不可用/);
  await saveWorkshopReviewTab({ token, id: 'ready', operation: 'edit', description: '显示确认入口' });
  const both = await saveWorkshopReviewTab({ token, id: 'busy', operation: 'delete' });
  assert.deepEqual(both.edits.map(({ id, operation }) => [id, operation]), [['ready', 'edit'], ['busy', 'delete']]);
  const reopening = await attachWorkshopReviewTabs({ ...snapshot, token: 'b'.repeat(32) }, scope);
  assert.deepEqual(reopening.tabReview.edits, both.edits);
  const cleared = await saveWorkshopReviewTab({ token: reopening.tabReview.token, id: 'busy', operation: 'clear' });
  assert.deepEqual(cleared.edits.map(({ id }) => id), ['ready']);
  await saveWorkshopReviewTab({ token: reopening.tabReview.token, id: 'busy', operation: 'delete' });
  const revised = await attachWorkshopReviewTabs({ ...snapshot, token: 'c'.repeat(32), reviewVersion: 2 }, scope);
  assert.deepEqual(revised.tabReview.edits, []);
  await assert.rejects(attachWorkshopReviewTabs({ ...snapshot, reviewVersion: 2 }, scope), /已绑定另一版本/);
  const single = await attachWorkshopReviewTabs({ ...snapshot, token: 's'.repeat(32), items: [
    { ...snapshot.items[0], children: [{ id: 'field', title: '字段' }] },
  ] }, scope);
  const child = await saveWorkshopReviewTab({ token: single.tabReview.token, id: 'field', operation: 'delete' });
  assert.deepEqual(child.edits, [{ id: 'field', label: '字段', operation: 'delete' }]);

  let submitted = 0;
  /** 记录是否进入真正的审批动作，过期视图不应改变正式审阅。 */
  const submit = () => ++submitted;
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, submit), /重新打开/);
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'REJECTED', feedback: '修改「就绪」[ready]：显示确认入口' }, submit), /重新打开/);
  assert.equal(submitted, 0);
  await withWorkshopTabSubmission({ token, decision: 'REJECTED', feedback: '修改「就绪」[ready]：显示确认入口\n删除「处理中」[busy]' }, submit);
  assert.equal(submitted, 1);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'busy', operation: 'clear' }), /已经提交/);
});
