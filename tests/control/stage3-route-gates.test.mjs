import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertProjectReady } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { miningPlan } from './stage2-gdd-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';

/** 送审材料放在同一子目录，确保链接相对于方案解析。 */
const architecturePath = 'docs/architecture.md';
/** 候选文件与方案分开存放，以便单独校验所选路线。 */
const definitionPath = 'docs/routes.json';

/** 测试只从原卡的公开快照读取令牌和选择版本。 */
function confirm(repo, { token, routeDraftVersion, selectionDetails }) {
  return callStage3ReviewTool(repo, 'submit_stage3_review', { token, routeDraftVersion, selectionDetails, decision: 'APPROVED' });
}

/** 模拟卡内真实改选，改选本身不能直接签发批准。 */
function choose(repo, { token, routeDraftVersion }, technicalRoutes) {
  return callStage3ReviewTool(repo, 'save_stage3_route_draft', { token, routeDraftVersion, selectionDetails: { technicalRoutes } });
}

/** 从原审阅历史回看时必须呈现当时实际选择的实现，不能把首屏推荐或当前文件当作已批准内容。 */
async function assertHistory(repo, scope, recordId, card) {
  const { record } = await readWorkshopHistory({ projectPath: repo, ...scope, recordId });
  assert.equal(record.decision, card.decision);
  assert.deepEqual(record.content.selectionDetails, card.selectionDetails);
  assert.deepEqual(record.content.technicalRoutes, card.technicalRoutes);
  assert.equal(record.content.reviewText, card.reviewText);
  const event = record.events.findLast(({ status }) => status === card.decision);
  assert.deepEqual(event.changes.technicalRoutes, card.selectionDetails.technicalRoutes);
}

for (const stack of ['flutter', 'phaser']) {
  test(stack + ' 的路线改选只确认一次，同步完整后阶段 4 按路径核验真实选择', async (t) => {
    const { repo, workPath, scope, advance } = await routeFixture(t, stack);
    const target = { ...scope, architecturePath };
    /** 使用真实基础工程初始化入口检查门禁，避免只检查项目卡片状态。 */
    const foundation = (id) => initializeWork({ repo, args: { id, stack, type: 'FOUNDATION', objective: '验证交付路线' } });
    /** 每次打开都重新解析引用的技术方案，而非把候选作为未绑定的客户端参数传入。 */
    const show = () => callStage3ReviewTool(repo, 'show_stage3_review', target);
    const sections = ['模块规划', '资源制作方式', '运行依赖', '接口', '验证方法', '验收条件'];
    const goal = routeGoal('delivery', sections);
    const secondary = routeGoal('logging');
    const definition = { technicalRoutes: [goal, secondary] };
    await putJson(repo, definitionPath, definition);
    const body = ['# 技术方案', '[技术路线](./routes.json)', '- 待选路线：delivery', '- 待选路线：logging',
      miningPlan.replace('首版优先制作。', '首版优先制作。资源在本地读取。'),
      '## 资源制作方式', '构建安装包', '## 运行依赖', '本地磁盘', '## 接口', '读取本地路径',
      '## 验证方法', '离线启动', '## 验收条件', '离线可用'].join('\n\n');
    await put(repo, architecturePath, body);
    const first = await show();
    assert.equal(first.decision, 'PENDING');
    await assert.rejects(foundation('pending'), /阶段 3|尚未完成/);
    const choices = [{ targetId: goal.id, optionId: 'remote', note: '减少安装包体积' },
      { targetId: secondary.id, optionId: 'remote' }];
    const draft = await choose(repo, first, choices);
    assert.deepEqual(draft.routeSyncRequired, [goal.id]);
    const selected = await confirm(repo, draft);
    assert.equal(selected.decision, 'ROUTES_SELECTED');
    assert.equal(selected.approval, undefined);
    assert.equal(selected.feedback, undefined);
    assert.deepEqual(selected.selectionDetails.technicalRoutes, choices);
    assert.deepEqual((await show()).decisionRef, selected.decisionRef);
    assert.equal(await readFile(join(repo, architecturePath), 'utf8'), body);
    await assert.rejects(advance(selected), /人工确认|当前轮次/);
    await assert.rejects(foundation('unresolved'), /阶段 3|尚未完成/);

    // 不能只删除引用或声明已切换实现，六处实际章节都需要同步。
    await put(repo, architecturePath, miningPlan);
    await assert.rejects(show(), /技术路线|同步/);
    goal.applied = { optionId: 'remote' };
    await putJson(repo, definitionPath, definition);
    await put(repo, architecturePath, body);
    await assert.rejects(show(), /模块规划/);
    const updated = body.replace('本地读取', '联网下载').replace('构建安装包', '生成增量包').replace('本地磁盘', '下载服务')
      .replace('读取本地路径', '请求下载地址').replace('离线启动', '验证断点续传');
    await put(repo, architecturePath, updated);
    await assert.rejects(show(), /验收条件/);
    await put(repo, architecturePath, updated.replace('离线可用', '下载后校验摘要'));
    const approved = await show();
    assert.equal(approved.decision, 'APPROVED');
    assert.equal(approved.token, undefined);
    assert.equal(approved.userMessageRef, selected.userMessageRef);
    assert.deepEqual(approved.routeSelectionRef, selected.decisionRef);
    assert.deepEqual(approved.selectionDetails.technicalRoutes, choices);
    assert.deepEqual(approved.routeSyncRequired, []);
    assert.deepEqual(approved.retainedRouteIds, [goal.id, secondary.id]);
    assert.deepEqual(approved.reconfirmRouteIds, []);
    await assert.rejects(confirm(repo, draft));
    assert.deepEqual((await show()).decisionRef, approved.decisionRef);
    assert.deepEqual(approved.reviewRef, approved.routePreviewRef);
    assert.deepEqual(approved.reviewRef, approved.approval.targetRef);
    assert.deepEqual(approved.reviewRef, await frozenReview(repo, architecturePath));
    const record = await readWork(repo, approved.decisionRef.path);
    assert.deepEqual(record.targetRef, approved.reviewRef);
    assert.deepEqual(record.basis.technicalRoutesRef, await frozenReview(repo, definitionPath));
    assert.deepEqual(record.selectionDetails.technicalRoutes, choices);
    const final = await readFile(join(repo, architecturePath), 'utf8');
    assert.equal(final, approved.reviewText);
    assert.match(final, /下载后校验摘要/);
    assert.match(final, /按需下载/);
    assert.match(final, /减少安装包体积/);
    assert.doesNotMatch(final, /待选路线/);
    await assertHistory(repo, scope, first.historyId, selected);
    await assertHistory(repo, scope, approved.historyId, approved);

    // 原始授权必须来自本工作项、对应实际选择，重新排版 JSON 不改变授权。
    const original = await readWork(repo, selected.decisionRef.path);
    await putJson(repo, selected.decisionRef.path, { ...original, workItemId: 'other' });
    await assert.rejects(advance(approved));
    const forged = structuredClone(original);
    forged.selectionDetails.technicalRoutes[0].optionId = 'local';
    await putJson(repo, selected.decisionRef.path, forged);
    await assert.rejects(advance(approved));
    await put(repo, selected.decisionRef.path, JSON.stringify(original, null, 2) + '\n');

    // 分别验证所选候选和正文决定被改写时的门禁，普通说明可原地完善。
    const conflict = structuredClone(definition);
    conflict.technicalRoutes[0].options[1].title = '本地读取';
    await putJson(repo, definitionPath, conflict);
    await assert.rejects(advance(approved));
    const changed = { technicalRoutes: [{ ...goal, recommendationReason: '假设网络环境已变化' }, secondary] };
    await putJson(repo, definitionPath, changed);
    const wrongChoice = final.replace('按需下载', '随包交付');
    await put(repo, architecturePath, wrongChoice);
    await assert.rejects(advance(approved));
    await put(repo, architecturePath, final.replace('下载后校验摘要', '下载后验证完整性'));
    await advance(approved);
    assert.equal(loadWork(repo, workPath).globalState, 'COMPLETE');
    const created = await foundation('ready');
    const work = loadWork(repo, created.metadata.workItemPath);
    assert.doesNotThrow(() => assertProjectReady(repo, work));
    await putJson(repo, definitionPath, conflict);
    assert.throws(() => assertProjectReady(repo, work));
    await assert.rejects(foundation('stale'));
    await putJson(repo, definitionPath, definition);
    assert.doesNotThrow(() => assertProjectReady(repo, work));
    await put(repo, architecturePath, wrongChoice);
    assert.throws(() => assertProjectReady(repo, work));
    await put(repo, architecturePath, final.replace('下载后校验摘要', '下载后验证完整性'));
    assert.doesNotThrow(() => assertProjectReady(repo, work));
    await assertHistory(repo, scope, approved.historyId, approved);
  });
}

test('自定义路线只确认一次，原文与影响章节同步后可从历史回读，重置不复活旧票', async (t) => {
  const { repo, scope, workPath, advance } = await routeFixture(t);
  const goal = routeGoal('cache');
  const definition = { technicalRoutes: [goal] };
  const original = '# 技术方案\n[技术路线](./routes.json)\n\n## 运行依赖\n磁盘\n';
  await put(repo, architecturePath, original);
  await putJson(repo, definitionPath, definition);
  /** 每次从工作项重开，避免测试依赖浏览器内存。 */
  const show = () => callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  const initial = await show();
  const customText = '随包提供索引，按需下载并缓存增量包';
  const choice = { targetId: goal.id, optionId: 'custom', customText, note: '保留上一次有效缓存' };
  const selected = await confirm(repo, await choose(repo, initial, [choice]));
  assert.equal(selected.decision, 'ROUTES_SELECTED');
  assert.equal(selected.approval, undefined);
  await assert.rejects(advance(selected));
  goal.affectedSections = ['运行依赖'];
  // 自定义方案可能首次引入实际影响范围。把原章节标题填进清单，不能代替分析和修订正文。
  goal.applied = { optionId: 'custom', customText };
  await putJson(repo, definitionPath, definition);
  await assert.rejects(show(), /运行依赖|同步|技术路线/);
  goal.applied = { optionId: 'custom', customText: '仅下载增量包' };
  await putJson(repo, definitionPath, definition);
  await put(repo, architecturePath, original.replace('磁盘', '磁盘缓存与增量包服务'));
  await assert.rejects(show(), /同步|技术路线/);
  goal.applied.customText = customText;
  await putJson(repo, definitionPath, definition);
  const approved = await show();
  assert.deepEqual(approved.selectionDetails.technicalRoutes, [choice]);
  assert.deepEqual(approved.routeSyncRequired, []);
  assert.equal(approved.userMessageRef, selected.userMessageRef);
  assert.equal(approved.decision, 'APPROVED');
  assert.ok(approved.reviewText.includes(customText));
  assert.ok(approved.reviewText.includes(choice.note));
  const row = listProjectWorkshopReviewResults(repo, workPath, loadWork(repo, workPath)).find(({ kind }) => kind === 'technical-plan');
  const preview = await previewWorkshopReviewReset(repo, { ...scope, reviewId: row.id, reason: '复核选定实现' });
  await applyWorkshopReviewReset(repo, preview.token);
  await assert.rejects(confirm(repo, initial));
  await assert.rejects(advance(approved));
  const reset = await show();
  assert.notEqual(reset.reviewVersion, initial.reviewVersion);
  assert.equal(reset.decision, 'PENDING');
  assert.equal(reset.approval, undefined);
  await assertHistory(repo, scope, initial.historyId, selected);
  await assertHistory(repo, scope, approved.historyId, approved);
});
