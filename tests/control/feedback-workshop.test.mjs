/** 工坊沿用同一份 V2 反馈方案，后续阶段不能把方案当作运行证据或审阅决定。 */
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { createFixture, frozenReview, putJson, readWork } from './controller-fixture.mjs';

/** 仅登记生产清单，刻意留空运行材料和审批记录。 */
async function feedbackFixture(t, stack = 'phaser') {
  const { repo, workPath } = await createFixture({ type: stack === 'phaser' ? 'SCENE' : 'MODULE', stack });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  if (work.visual) work.visual.stage = 'V4';
  else work.moduleStage = 'V4';
  const jump = { event: '起跳', functionId: 'private-jump', gameFeel: '按下立即起跳', juice: '脚下扬尘', fallback: '保留起跳姿势' };
  const groups = {
    schemaVersion: '1.0', workItemId: work.workItemId,
    groups: [
      { id: 'character', name: '角色', kind: 'world', feedbackEvents: [jump] },
      { id: 'movement', name: '移动', kind: 'logic', feedbackEvents: [
        { ...jump, event: '着陆', gameFeel: '停止下落'.repeat(50), juice: '短促落地声', fallback: '静音时保留落地姿势' },
        { ...jump, event: '转向' }, { ...jump, event: '冲刺' },
      ] },
    ],
  };
  /** 重新冻结修改过的生产材料，区分清单内容问题和引用失效。 */
  async function freeze() {
    work.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'spec/groups.json', groups));
    await putJson(repo, workPath, work);
  }
  await freeze();
  /** 经正式查询工具读取指定模块阶段。 */
  function preview(visualStage) {
    return callAppWorkshopTool('read_app_workshop_stage', {
      projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage,
    });
  }
  return { repo, workPath, work, groups, freeze, preview };
}

/** 只选择反馈方案，以便同时断言其他卡片仍可读。 */
function feedback(detail) {
  return detail.summaries.filter(({ title }) => title === '操作手感与反馈');
}

test('V2 至 V4 展示同一份精简方案，手感长文不遮挡表现反馈，不新增记录和决定', async (t) => {
  const { preview } = await feedbackFixture(t);
  assert.deepEqual(feedback(await preview('V1')), []);
  for (const stage of ['V2', 'V3', 'V4']) {
    const detail = await preview(stage);
    const summaries = feedback(detail);
    assert.equal(summaries.length, 1);
    const [{ text, items }] = summaries;
    assert.match(text, /生产方案.*4 个事件.*前 3 个/u);
    assert.equal(items.length, 3);
    assert.match(items[0], /起跳.*操作手感.*按下立即起跳.*表现反馈.*脚下扬尘.*保留起跳姿势/u);
    assert.match(items[1], /着陆.*停止下落.*….*短促落地声.*静音时保留落地姿势/u);
    assert.match(items[2], /转向/u);
    assert.doesNotMatch(JSON.stringify(summaries), /冲刺|private-|通过|验收完成/u);
    assert.deepEqual(detail.reviews, []);
    assert.deepEqual(detail.records.map(({ title }) => title), stage === 'V2' ? ['生产分组'] : []);
  }
});

test('失效、改写、未冻结或未绑定当前工作项的生产清单均隐藏反馈方案', async (t) => {
  const { repo, workPath, work, groups, freeze, preview } = await feedbackFixture(t);
  /** 生产和后续阶段分别校验同一份冻结清单。 */
  async function checkHidden() {
    for (const stage of ['V2', 'V3', 'V4']) assert.deepEqual(feedback(await preview(stage)), []);
    assert.ok((await preview('V1')).summaries.some(({ text }) => text === work.objective));
  }
  const { path } = work.productionGroupsRef;
  work.invalidatedRefs = [{ path, state: 'V2' }];
  await putJson(repo, workPath, work);
  await checkHidden();
  delete work.invalidatedRefs;
  await putJson(repo, workPath, work);
  groups.groups[0].feedbackEvents[0].juice = '落叶飞起';
  await putJson(repo, path, groups);
  await checkHidden();
  delete work.productionGroupsRef.sha256;
  await putJson(repo, workPath, work);
  await checkHidden();
  groups.workItemId = 'another';
  await freeze();
  await checkHidden();
  delete groups.workItemId;
  await freeze();
  await checkHidden();
});

test('普通应用和无新反馈的纯数据扩关保留原有分组摘要', async (t) => {
  const app = await feedbackFixture(t, 'flutter');
  const game = await feedbackFixture(t);
  game.groups.groups = [{ id: 'more', name: '扩关数据', kind: 'data' }];
  game.groups.noFeedbackReason = '沿用首批关卡的操作和反馈';
  await game.freeze();
  for (const { preview } of [app, game]) {
    const production = await preview('V2');
    assert.ok(production.summaries.some(({ title }) => title === '生产分组'));
    assert.deepEqual(feedback(production), []);
    assert.deepEqual(feedback(await preview('V3')), []);
    assert.deepEqual(feedback(await preview('V4')), []);
  }
});
