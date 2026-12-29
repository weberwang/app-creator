import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, readdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { assertTechnicalRouteApproval } from '../../skills/app-workflow-control/scripts/runtime/stage3-technical-routes.mjs';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';
import { listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { reviewRecheck } from '../../skills/app-workflow-control/scripts/runtime/workshop-recheck.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';

/** 测试使用真实工作项和文件，候选、正文、提交参数分别走自己的边界。 */
const architecturePath = 'docs/技术方案.md';
const definitionPath = 'docs/候选.json';
const source = '# 技术方案\n\n[技术路线](./候选.json)\n\n## 接口\n统一读取资源。\n\n## 维护\n按版本检查。\n';

/** 展示、草稿回读和结果回读不共享内存，验证真实的跨窗口恢复。 */
async function project(t, goals = [routeGoal()], text = source) {
  const value = await routeFixture(t);
  const { repo, scope } = value;
  const args = { ...scope, architecturePath };
  await put(repo, architecturePath, text);
  await putJson(repo, definitionPath, { technicalRoutes: goals });
  /** 重开时只使用原工件路径，不由浏览器指定候选或预选。 */
  const show = () => callStage3ReviewTool(repo, 'show_stage3_review', args);
  /** 真实读工具不能签发确认令牌。 */
  const read = () => callStage3ReviewTool(repo, 'read_stage3_review', args);
  /** 复用卡片的写入协议，手工指定版本仅用来构造失效请求。 */
  const save = (card, technicalRoutes) => callStage3ReviewTool(repo, 'save_stage3_route_draft', {
    token: card.token, routeDraftVersion: card.routeDraftVersion, selectionDetails: { technicalRoutes },
  });
  /** 提交只需绑定本轮草稿，不能用客户端内容替换技术方案。 */
  const submit = (card, extra) => callStage3ReviewTool(repo, 'submit_stage3_review', {
    token: card.token, decision: 'APPROVED', routeDraftVersion: card.routeDraftVersion,
    selectionDetails: card.selectionDetails, ...extra,
  });
  return { ...value, show, read, save, submit };
}

test('无待选项时直接确认已有方案，已明确的决定、文档示例不生成选择题', async (t) => {
  const text = '# 技术方案\n\n## 技术路线决定\n沿用已确认的端内计算。\n\n```md\n[技术路线](./示例.json)\n- 待选路线：示例\n```\n';
  const { repo, show, advance } = await project(t, [], text);
  const card = await show();
  assert.equal(card.technicalRoutes, undefined);
  assert.equal(card.routePreviewRef, undefined);
  await assert.rejects(callStage3ReviewTool(repo, 'submit_stage3_review',
    { token: card.token, decision: 'APPROVED', selectionDetails: { technicalRoutes: [] } }), /没有需要选择/);
  const confirmed = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: card.token, decision: 'APPROVED' });
  assert.deepEqual(confirmed.reviewRef, card.reviewRef);
  assert.equal(confirmed.reviewText, text);
  await advance(confirmed);
});

test('候选必须完整且同级唯一，路径、待选标记、声明和影响范围在送审前校验', async (t) => {
  const { repo, show } = await project(t);
  const invalid = [
    [{ ...routeGoal(), id: '' }, /ID/],
    [{ ...routeGoal(), title: ' ' }, /名称/],
    [{ ...routeGoal(), description: '' }, /目标说明/],
    [{ ...routeGoal(), recommendedId: 'missing' }, /推荐项/],
    [{ ...routeGoal(), recommendationReason: '' }, /推荐理由/],
    [{ ...routeGoal(), options: routeGoal().options.slice(0, 1) }, /两个候选/],
    [{ ...routeGoal(), options: [routeGoal().options[0], routeGoal().options[0]] }, /重复/],
    [{ ...routeGoal(), affectedSections: undefined }, /影响范围/],
    [{ ...routeGoal(), affectedSections: ['不存在'] }, /影响章节/],
    [{ ...routeGoal(), affectedSections: ['接口', '接口'] }, /不唯一/],
    [{ ...routeGoal(), applied: { optionId: 'remote' } }, /首稿/],
    [{ ...routeGoal(), selectedId: 'remote' }, /字段无效/],
  ];
  for (const [goal, pattern] of invalid) {
    await putJson(repo, definitionPath, { technicalRoutes: [goal] });
    await assert.rejects(show(), pattern);
  }
  const badOptions = [
    [{ id: 'custom' }, /保留/], [{ description: '' }, /实现方式/], [{ advantages: [] }, /优点/],
    [{ disadvantages: null }, /缺点/], [{ impact: { ...routeGoal().options[0].impact, maintenance: '' } }, /maintenance/],
  ];
  for (const [change, pattern] of badOptions) {
    const goal = routeGoal();
    Object.assign(goal.options[1], change);
    await putJson(repo, definitionPath, { technicalRoutes: [goal] });
    await assert.rejects(show(), pattern);
  }
  await putJson(repo, definitionPath, { technicalRoutes: [routeGoal(), routeGoal()] });
  await assert.rejects(show(), /重复/);
  await put(repo, definitionPath, '{');
  await assert.rejects(show(), /JSON/);
  await putJson(repo, definitionPath, { technicalRoutes: [routeGoal()] });
  for (const bad of ['- 待选路线', '- 待选路线：missing', '- 待选路线：delivery\n- 待选路线：delivery', '[技术路线](./候选.json)']) {
    await put(repo, architecturePath, source + bad);
    await assert.rejects(show(), /待选路线|唯一/);
  }
  for (const bad of ['https://invalid.example/route.json', 'C:/route.json', '../../route.json', '/route.json']) {
    await put(repo, architecturePath, source.replace('./候选.json', bad));
    await assert.rejects(show(), /项目内|不能包含|路径/);
  }
  await put(repo, architecturePath, source + '- 待选路线：delivery\n');
  assert.equal((await show()).technicalRoutes.length, 1);
});

test('预选不改正文，确认后原路径保存 UTF-8 预览，校验实际选择与候选定义', async (t) => {
  const text = '\uFEFF' + (source + '- 待选路线：delivery\n').replaceAll('\n', '\r\n');
  const { repo, workPath, scope, show, read, submit } = await project(t, [routeGoal()], text);
  const card = await show();
  assert.equal(card.decision, 'PENDING');
  assert.equal(card.routeDraftVersion, 0);
  assert.deepEqual(card.selectionDetails.technicalRoutes, [{ targetId: 'delivery', optionId: 'local' }]);
  assert.equal(card.decisionRef, undefined);
  assert.equal((await read()).token, undefined);
  assert.equal((await read()).approval, undefined);
  assert.equal(await readFile(join(repo, architecturePath), 'utf8'), text);
  assert.match(card.reviewText, /技术路线决定[\s\S]*首次运行没有网络/);
  assert.deepEqual(card.reviewRef, { path: architecturePath });
  assert.deepEqual(card.routePreviewRef, card.reviewRef);
  assert.deepEqual((await show()).reviewVersion, card.reviewVersion);
  const approved = await submit(card);
  assert.deepEqual(approved.approval.targetRef, card.routePreviewRef);
  assert.deepEqual(approved.reviewRef, await frozenReview(repo, architecturePath));
  assert.equal(await readFile(join(repo, architecturePath), 'utf8'), '\uFEFF' + card.reviewText);
  assert.equal(approved.reviewText, card.reviewText);
  assert.equal(approved.decision, 'APPROVED');
  assert.deepEqual((await show()).decisionRef, approved.decisionRef);
  assert.deepEqual((await read()).approval, approved.approval);
  assert.deepEqual((await submit(card)).decisionRef, approved.decisionRef);
  const record = await readWork(repo, approved.decisionRef.path);
  assert.deepEqual(record.routeSourceRef, card.reviewRef);
  assert.deepEqual(record.targetRef, card.routePreviewRef);
  assert.deepEqual(record.basis.technicalRoutesRef, await frozenReview(repo, definitionPath));
  const history = await readWorkshopHistory({ projectPath: repo, ...scope, recordId: card.historyId });
  assert.deepEqual(history.record.events.map((item) => item.status), ['PENDING', 'APPROVED']);
  // 即使有人试图改写决定，最终正文与实际选择也必须可相互验证。
  record.selectionDetails.technicalRoutes[0].optionId = 'remote';
  assert.throws(() => assertTechnicalRouteApproval(repo, record, card.reviewText), /不一致/);
  await putJson(repo, definitionPath, { technicalRoutes: [{ ...routeGoal(), description: '增加离线要求' }] });
  const work = loadWork(repo, workPath);
  /** 说明文字原地修订后复用原决定，实际选项与已写入的决定冲突才要求处理。 */
  const results = () => listProjectWorkshopReviewResults(repo, workPath, work).filter((row) => row.kind === 'technical-plan');
  assert.equal(results()[0].currentDecision, true);
  const conflict = routeGoal();
  conflict.options[0].title = '改为远程交付';
  await putJson(repo, definitionPath, { technicalRoutes: [conflict] });
  const rows = results();
  assert.equal(rows[0].sourceChanged, true);
  assert.match(reviewRecheck(repo, work, workPath, rows[0], rows).key, /^[A-Za-z0-9_-]+$/);
});

test('目标独立选择，非法选项、漏选、重复、伪造确认、空自定义及草稿外输入不能绕过提交', async (t) => {
  const second = routeGoal('storage');
  second.options[1].id = 'mirror';
  second.options.push({ ...second.options[0], id: 'archive', title: '归档' });
  const { repo, show, read, save, submit } = await project(t, [routeGoal(), second]);
  const card = await show();
  const [a, b] = card.selectionDetails.technicalRoutes;
  const invalid = [
    [a], [a, a], [a, { ...b, targetId: 'fake' }], [a, { ...b, optionId: 'remote' }],
    [{ ...a, optionId: 'mirror' }, b], [a, { ...b, customText: '夹带修改' }],
    [{ ...a, note: 4 }, b], [a, { ...b, note: '测'.repeat(4001) }], [a, { ...b, applied: 'local' }],
  ];
  for (const technicalRoutes of invalid) {
    await assert.rejects(save(card, technicalRoutes));
    await assert.rejects(submit(card, { selectionDetails: { technicalRoutes } }));
  }
  await assert.rejects(submit(card, { decision: 'ROUTES_SELECTED' }), /决定无效/);
  await assert.rejects(submit(card, { architecturePath: 'other.md' }), /非法提交字段/);
  await assert.rejects(submit(card, { selectionDetails: undefined }), /技术路线/);
  await assert.rejects(submit(card, { routeDraftVersion: undefined }), /版本/);
  await assert.rejects(submit(card, { selectionDetails: { technicalRoutes: [{ ...a, optionId: 'remote' }, b] } }), /草稿/);
  const unfinished = await save(card, [{ ...a, optionId: 'custom', customText: ' ' }, b]);
  await assert.rejects(submit(unfinished), /自定义方案/);
  const user = { ...b, optionId: 'archive', note: '单独保留' };
  const saved = await save(unfinished, [user, a]);
  assert.deepEqual(saved.selectionDetails.technicalRoutes, [a, user]);
  assert.deepEqual((await show()).selectionDetails, saved.selectionDetails);
  assert.deepEqual((await read()).selectionDetails, saved.selectionDetails);
  const restored = await callStage3ReviewTool(repo, 'save_stage3_route_draft', { token: saved.token });
  assert.equal(restored.routeDraftVersion, saved.routeDraftVersion);
  assert.equal(restored.approval, undefined);
  const approval = await submit(restored);
  assert.equal(approval.decision, 'APPROVED');
  assert.equal(approval.feedback, undefined);
  assert.match(approval.reviewText, /归档.+单独保留/);
  assert.deepEqual(approval.selectionDetails, saved.selectionDetails);
});

test('工作项被占用期间可以无锁恢复原卡路线，仍须核对本轮材料', async (t) => {
  const { repo, workPath, show } = await project(t);
  const { token, selectionDetails } = await show();
  await withWorkLock(repo, workPath, async () => {
    const restored = await callStage3ReviewTool(repo, 'save_stage3_route_draft', { token });
    assert.deepEqual(restored.selectionDetails, selectionDetails);
    assert.equal(restored.routeDraftVersion, 0);
    await put(repo, architecturePath, source + '新增章节说明');
    const refreshed = await callStage3ReviewTool(repo, 'save_stage3_route_draft', { token });
    assert.match(refreshed.reviewText, /新增章节说明/);
    assert.deepEqual(refreshed.selectionDetails, selectionDetails);
    await put(repo, architecturePath, source.replace('./候选.json', './其他候选.json'));
    await putJson(repo, 'docs/其他候选.json', { technicalRoutes: [routeGoal()] });
    await assert.rejects(callStage3ReviewTool(repo, 'save_stage3_route_draft', { token }), /变化/);
  });
});

test('并发窗口共享版本，旧草稿、重复点击和不同决定不能覆盖已保存结果', async (t) => {
  const { repo, show, save, submit, read } = await project(t);
  const first = await show();
  const another = await show();
  const remote = { targetId: 'delivery', optionId: 'remote' };
  const writes = await Promise.allSettled([save(first, [remote]), save(another, [{ ...remote, note: '稍后执行' }])]);
  assert.equal(writes.filter((item) => item.status === 'fulfilled').length, 1);
  assert.match(writes.find((item) => item.status === 'rejected').reason.message, /版本/);
  const latest = await show();
  assert.equal(latest.routeDraftVersion, 1);
  await assert.rejects(save(first, [remote]), /版本/);
  await assert.rejects(submit(another), /版本/);
  const submits = await Promise.allSettled([submit(latest), submit(latest, { decision: 'REJECTED', feedback: '另一窗口' })]);
  assert.equal(submits.filter((item) => item.status === 'fulfilled').length, 1);
  const result = await read();
  const duplicate = await submit(latest, result.decision === 'REJECTED' ? { decision: 'REJECTED', feedback: '另一窗口' } : {});
  assert.deepEqual(duplicate.decisionRef, result.decisionRef);
  await assert.rejects(submit(latest, { decision: 'REJECTED', feedback: '覆盖结果' }), /已有审阅决定/);
  await assert.rejects(save(latest, [remote]), /已经提交，不能覆盖原选择/);
  const files = await readdir(join(repo, result.decisionRef.path, '..'));
  assert.equal(files.filter((name) => name.startsWith('decision-')).length, 1);
});

test('过期令牌不能读写或提交，换票后恢复选择，无关正文修订保留轮次，候选变化使旧票失效', async (t) => {
  const { repo, show, save, submit } = await project(t);
  const selected = [{ targetId: 'delivery', optionId: 'remote' }];
  const old = await save(await show(), selected);
  const epoch = new Date(0);
  await utimes(join(process.env.STAGE3_REVIEW_TOKENS_DIR, old.token + '.json'), epoch, epoch);
  await assert.rejects(callStage3ReviewTool(repo, 'save_stage3_route_draft', { token: old.token }), /过期/);
  await assert.rejects(save(old, selected), /过期/);
  await assert.rejects(submit(old), /过期/);
  const fresh = await show();
  assert.notEqual(fresh.token, old.token);
  assert.deepEqual(fresh.selectionDetails.technicalRoutes, selected);
  await put(repo, architecturePath, source.replace('按版本检查', '按周检查'));
  const next = await show();
  assert.equal(next.reviewVersion, fresh.reviewVersion);
  assert.match(next.reviewText, /按周检查/);
  assert.deepEqual(next.selectionDetails.technicalRoutes, selected);
  await putJson(repo, definitionPath, { technicalRoutes: [{ ...routeGoal(), recommendedId: 'remote' }] });
  await assert.rejects(submit(next), /变化/);
  await assert.rejects(save(next, selected), /变化/);
  assert.deepEqual((await show()).retainedRouteIds, []);
});

test('受影响章节包含子节，目标调序和同步推荐值仍可沿用原选择', async (t) => {
  const goal = routeGoal('delivery', ['接口']);
  const other = routeGoal('cache', ['接口']);
  const body = source.replace('统一读取资源', '### 资源来源\n统一读取资源');
  const { repo, show, save, submit, advance } = await project(t, [goal, other], body);
  const choices = [{ targetId: goal.id, optionId: 'remote' }, { targetId: other.id, optionId: 'local', note: '保留缓存' }];
  const selected = await submit(await save(await show(), choices));
  goal.recommendedId = 'remote';
  goal.applied = { optionId: 'remote' };
  await putJson(repo, definitionPath, { technicalRoutes: [other, goal] });
  await put(repo, architecturePath, body.replace('统一读取资源', '从网络获取资源并校验'));
  const approved = await show();
  assert.equal(approved.decision, 'APPROVED');
  assert.deepEqual(approved.routeSelectionRef, selected.decisionRef);
  assert.deepEqual(approved.selectionDetails.technicalRoutes, [choices[1], choices[0]]);
  await advance(approved);
});

for (const change of ['新增目标', '候选含义变化', '修改无关章节']) {
  test(`同步已选路线时${change}仍须审阅，不授予额外批准`, async (t) => {
    const goal = routeGoal('delivery', ['接口']);
    const { repo, show, save, submit } = await project(t, [goal]);
    const choice = { targetId: goal.id, optionId: 'remote', note: '减少安装体积' };
    const selected = await submit(await save(await show(), [choice]));
    assert.equal(selected.decision, 'ROUTES_SELECTED');
    goal.applied = { optionId: 'remote' };
    const goals = [goal];
    if (change === '新增目标') goals.push(routeGoal('cache'));
    if (change === '候选含义变化') goal.options[1].impact.maintenance = '另需跨区同步服务';
    await putJson(repo, definitionPath, { technicalRoutes: goals });
    const updated = source.replace('统一读取资源', '按需下载并校验资源');
    await put(repo, architecturePath, change === '修改无关章节' ? updated.replace('按版本检查', '强制每日检查') : updated);
    const pending = await show();
    assert.equal(pending.decision, 'PENDING');
    assert.equal(pending.approval, undefined);
    assert.ok(pending.token);
    assert.deepEqual(pending.selectionDetails.technicalRoutes[0], choice);
    if (change === '新增目标') assert.deepEqual(pending.reconfirmRouteIds, ['cache']);
  });
}

test('同一目标按定义和影响章节独立复用，候选顺序和无关正文变化不会重问已选路线', async (t) => {
  const first = routeGoal('one');
  const second = routeGoal('two');
  const third = routeGoal('three', ['接口']);
  const { repo, show, save, submit } = await project(t, [first, second, third]);
  const choices = [first, second, third].map(({ id }) => ({ targetId: id, optionId: id === 'three' ? 'local' : 'remote', note: '依据 ' + id }));
  const approved = await submit(await save(await show(), choices));
  first.options.reverse();
  second.options[1].impact.maintenance = '需维护异地镜像';
  await putJson(repo, definitionPath, { technicalRoutes: [second, first, third] });
  const edited = approved.reviewText.replace('统一读取资源', '区分远端和本地读取');
  await put(repo, architecturePath, edited);
  const fresh = await show();
  assert.deepEqual(fresh.retainedRouteIds, ['one']);
  assert.deepEqual(fresh.reconfirmRouteIds, ['two', 'three']);
  assert.deepEqual(fresh.selectionDetails.technicalRoutes, [
    { targetId: 'two', optionId: 'local' }, choices[0], { targetId: 'three', optionId: 'local' },
  ]);
  assert.equal(fresh.decision, 'PENDING');
  const amended = await submit(fresh);
  assert.equal(amended.decision, 'APPROVED');
  assert.equal(amended.reviewText.match(/## 技术路线决定/gu).length, 1);
  await put(repo, architecturePath, amended.reviewText.replace('依据 one', '手改选择'));
  await assert.rejects(show(), /末章|技术路线决定/);
});

test('实体属性草稿与路线草稿独立保留，普通修改意见不会吞掉本次改选，修订后同卡确认', async (t) => {
  const goal = routeGoal('delivery', ['接口']);
  const body = source + '\n## 共享数据\n[全局数据实体草案](./global.json)\n';
  const { repo, workPath, show, save, submit } = await project(t, [goal], body);
  const work = loadWork(repo, workPath);
  const global = { schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, scope: 'global',
    dataLayer: { records: [{ id: 'profile', name: '账号', meaning: '当前使用人',
      fields: [{ id: 'level', name: '等级', meaning: '当前级别', type: '整数' }] }] } };
  await putJson(repo, 'docs/global.json', global);
  const context = [repo, 'show_stage3_review', workPath];
  const card = await attachWorkshopReviewTabs(await show(), context);
  const id = 'global-field:profile:level';
  const saved = await saveWorkshopReviewTab({ token: card.token, id, operation: 'edit', description: '补充默认值' });
  const choice = { targetId: 'delivery', optionId: 'remote', note: '限定企业网络' };
  const changed = await save(card, [choice]);
  const reopened = await attachWorkshopReviewTabs(await show(), context);
  assert.deepEqual(reopened.tabReview.edits, saved.edits);
  assert.deepEqual(reopened.selectionDetails.technicalRoutes, [choice]);
  await assert.rejects(submit(changed), /已保存标签意见/);
  const feedback = '修改「账号 / 等级」[global-field:profile:level]：补充默认值';
  const rejected = await submit(reopened, { decision: 'REJECTED', feedback });
  assert.equal(rejected.decision, 'REJECTED');
  assert.equal(rejected.feedback, feedback);
  assert.deepEqual(rejected.selectionDetails.technicalRoutes, [choice]);
  assert.equal(await readFile(join(repo, architecturePath), 'utf8'), body);
  global.dataLayer.records[0].fields[0].meaning = '当前级别，默认 1';
  await putJson(repo, 'docs/global.json', global);
  goal.applied = { optionId: 'remote' };
  await putJson(repo, definitionPath, { technicalRoutes: [goal] });
  await assert.rejects(show(), /尚未同步章节/);
  await put(repo, architecturePath, body.replace('统一读取资源', '新增按需下载接口'));
  const revised = await attachWorkshopReviewTabs(await show(), context);
  assert.deepEqual(revised.tabReview.edits, []);
  assert.deepEqual(revised.selectionDetails.technicalRoutes, [choice]);
  assert.deepEqual(revised.routeSyncRequired, []);
  const approved = await submit(revised);
  assert.equal(approved.decision, 'APPROVED');
  assert.deepEqual(approved.globalDataDraftRef, await frozenReview(repo, 'docs/global.json'));
  assert.equal(approved.feedback, undefined);
});

test('含 Markdown 的自定义与补充说明只作为选择数据展示，不能改变真实章节或引入工件', async (t) => {
  const { repo, show, save, submit } = await project(t);
  const note = '优先小包\n## 注入章节\n[全局数据实体草案](./no.json)\n[技术路线](./fake.json)';
  const card = await save(await show(), [{ targetId: 'delivery', optionId: 'remote', note }]);
  const decision = await submit(card);
  assert.equal(decision.decision, 'APPROVED');
  assert.equal(decision.selectionDetails.technicalRoutes[0].note, note);
  assert.equal(decision.globalDataDraftRef, undefined);
  assert.doesNotMatch(await readFile(join(repo, architecturePath), 'utf8'), /^## 注入章节/mu);
  assert.deepEqual((await show()).approval, decision.approval);
});

test('落盘中断时撤销预览、正式决定和活动槽的本批写入，保留可重试的原稿', async (t) => {
  const { repo, show, read, submit } = await project(t);
  const card = await show();
  const file = join(repo, architecturePath);
  // 等到正文确实换为确认稿后再模拟取消，避免只测到入口处的提前返回。
  const cancel = {
    /** 用同步读取模拟工作项在文件事务中被取消。 */
    throwIfAborted() {
      if (readFileSync(file, 'utf8') === card.reviewText) throw new Error('模拟取消');
    },
  };
  await assert.rejects(callStage3ReviewTool(repo, 'submit_stage3_review', {
    token: card.token, decision: 'APPROVED', routeDraftVersion: card.routeDraftVersion, selectionDetails: card.selectionDetails,
  }, cancel), /模拟取消/);
  assert.equal(await readFile(file, 'utf8'), source);
  assert.deepEqual((await read()).reviewRef, card.reviewRef);
  assert.equal((await read()).decision, 'PENDING');
  const recovered = await submit(card);
  const files = await readdir(join(repo, recovered.decisionRef.path, '..'));
  assert.equal(files.filter((name) => name.startsWith('decision-')).length, 1);
  assert.deepEqual(recovered.approval.targetRef, card.routePreviewRef);
});
