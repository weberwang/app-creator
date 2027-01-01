import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { advanceGameStage } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage1ConceptReviewTool, SHOW_STAGE1_CONCEPT_REVIEW, STAGE1_CONCEPT_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

const READ = 'read_stage1_concept_review';
const SUBMIT = 'submit_stage1_concept_review';
const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

/** 从真实控制器创建隔离项目，卡片令牌也只写入临时目录。 */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'stage1-concept-card-'));
  const repo = join(root, 'project');
  await mkdir(repo);
  t.after(async () => {
    // 销毁目录前等待最后一轮后台清理释放文件句柄和工作项锁。
    await waitForReviewCleanup();
    await rm(root, { recursive: true, force: true });
  });
  // 在测试进程中覆盖令牌位置，不接触用户的插件数据。
  const previous = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(root, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previous;
  });
  const result = await initializeWork({ repo, args: { id: 'game', type: 'PROJECT', stack: 'phaser', objective: '太空采矿' } });
  const workItemPath = result.metadata.workItemPath;
  const conceptPath = 'concept.md';
  const conceptText = '## 玩法\n驾驶采矿船收集矿物。\n\n## 题材与吸引力\n在风暴抵达前选择撤离。\n';
  await writeFile(join(repo, conceptPath), conceptText);
  return { repo, workItemPath, conceptPath, conceptText };
}

test('内联立项重开、改稿及关键决定隔离，过期卡不能覆盖新稿', async (t) => {
  const { repo, workItemPath, conceptText } = await fixture(t);
  const args = { workItemPath, conceptText };
  const first = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, args);
  await assert.rejects(callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { ...args, conceptText: '字'.repeat(22000) }), /64 KiB/);
  const revised = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { ...args, conceptText: '修订后的构想' });
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: first.token, decision: 'APPROVED' }), /变化/);
  await assert.rejects(callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { ...args, kind: 'critical-decisions' }), /先重新确认立项构想/);
  const approved = await callStage1ConceptReviewTool(repo, SUBMIT, { token: revised.token, decision: 'APPROVED' });
  const later = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { ...args, kind: 'critical-decisions' });
  const restored = callStage1ConceptReviewTool(repo, READ, { workItemPath });
  assert.deepEqual(restored.approval, approved.approval);
  assert.equal(restored.conceptText, '修订后的构想');
  await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { ...args, conceptText: '新的立项' });
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: later.token, decision: 'APPROVED' }), /立项构想/);
});

test('关键决定仅识别实际问题，普通清单、引用和代码示例不产生必答项', async (t) => {
  const { repo, workItemPath, conceptText } = await fixture(t);
  const initial = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, conceptText });
  await callStage1ConceptReviewTool(repo, SUBMIT, { token: initial.token, decision: 'APPROVED' });
  const args = { workItemPath, kind: 'critical-decisions', conceptText: [
    '## 关键决定', '### 开发任务', '- 启动', '- 结算', '', '> ### 多选：说明', '> - 火星', '> - 月球', '',
    '~~~md', '### 单选：示例', '- 左', '- 右', '~~~', '', '### 出发地点（二选一）', '1. 港口', '2. 车站',
  ].join('\n') };
  const card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, args);
  assert.deepEqual(card.choiceGroups.map(row => row.title), ['出发地点']);
  assert.equal(card.choiceGroups[0].multiple, false);
  assert.match(card.reviewOverview, /开发任务/);
  const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }];
  const approved = await callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED', choiceAnswers });
  assert.match(approved.approval.userText, /出发地点：车站/);
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED',
    choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] }), /已有审阅决定/);
  const invalid = { ...args, conceptText: '### 单选：目的地\n- 月球\n- 月球（推荐）' };
  await assert.rejects(callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, invalid), /重名/);
  assert.deepEqual(callStage1ConceptReviewTool(repo, READ, args).choiceAnswers, choiceAnswers);
});

test('构想同卡单选和多选必须逐组作答，推荐不代选，确认按原稿顺序回读', async (t) => {
  const { repo, workItemPath, conceptText } = await fixture(t);
  const target = { workItemPath, conceptText: [
    conceptText, '### 单选：撤离方式', '- 手动返航（推荐）', '- 自动返航', '',
    '### 多选：随船装备', '- 探测器', '- 机械臂（推荐）', '- 储矿箱',
  ].join('\n') };
  const card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  assert.deepEqual(card.choiceGroups, [
    { id: 'q1', title: '撤离方式', multiple: false, options: [
      { id: 'o1', label: '手动返航', recommended: true }, { id: 'o2', label: '自动返航' },
    ] },
    { id: 'q2', title: '随船装备', multiple: true, options: [
      { id: 'o1', label: '探测器' }, { id: 'o2', label: '机械臂', recommended: true }, { id: 'o3', label: '储矿箱' },
    ] },
  ]);
  assert.doesNotMatch(card.reviewBodyHtml, /撤离方式|随船装备|手动返航|探测器/);
  assert.equal(card.choiceAnswers, undefined);
  const single = { groupId: 'q1', optionIds: ['o2'] };
  const multi = { groupId: 'q2', optionIds: ['o1', 'o3'] };
  const approval = { token: card.token, decision: 'APPROVED' };
  // 不合法的选择不能消费令牌，也不能让有推荐项的未答问题自动通过。
  for (const choiceAnswers of [undefined, [multi], [single], [single, { ...multi, optionIds: ['o4'] }],
    [{ ...single, optionIds: ['o1', 'o2'] }, multi], [single, multi, { ...single, groupId: 'q3' }]]) {
    await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { ...approval, choiceAnswers }));
  }
  const done = await callStage1ConceptReviewTool(repo, SUBMIT, {
    ...approval, choiceAnswers: [{ ...multi, optionIds: ['o3', 'o1'] }, single],
  });
  assert.deepEqual(done.choiceAnswers, [single, multi]);
  assert.match(done.approval.userText, /自动返航.*探测器.*储矿箱/su);
  assert.doesNotMatch(done.approval.userText, /手动返航|机械臂/);
  const restored = callStage1ConceptReviewTool(repo, READ, { workItemPath });
  assert.deepEqual(restored.choiceAnswers, [single, multi]);
  assert.deepEqual(restored.approval, done.approval);
});

test('构想换稿后相同选项编号不能沿用旧令牌，退回只记录修改意见', async (t) => {
  const { repo, workItemPath, conceptText } = await fixture(t);
  const target = { workItemPath, conceptText: conceptText + '\n### 单选：出发点\n- 母舰\n- 基地' };
  const first = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  const revised = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, {
    ...target, conceptText: target.conceptText.replace('母舰', '前哨站'),
  });
  const choiceAnswers = [{ groupId: 'q1', optionIds: ['o1'] }];
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: first.token, decision: 'APPROVED', choiceAnswers }));
  const rejection = { token: revised.token, decision: 'REJECTED', feedback: '补充两地的航程差异' };
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { ...rejection, choiceAnswers }));
  const rejected = await callStage1ConceptReviewTool(repo, SUBMIT, rejection);
  assert.equal(rejected.feedback, rejection.feedback);
  assert.equal(rejected.choiceAnswers, undefined);
});

test('展示真实构想，拒绝后保留意见，修订后只允许新卡片确认', async (t) => {
  const { repo, workItemPath, conceptPath, conceptText } = await fixture(t);
  const target = { workItemPath, conceptPath };
  const pending = callStage1ConceptReviewTool(repo, READ, target);
  assert.equal(pending.decision, 'PENDING');
  assert.equal(pending.conceptText, conceptText);
  assert.equal(pending.token, undefined);
  let card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  await transitionWork({ repo, workItem: workItemPath, to: 'BLOCKED', args: { reason: '等待用户审阅' } });
  const rejected = { token: card.token, decision: 'REJECTED', feedback: '交代风暴前的撤离代价' };
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { ...rejected, feedback: '' }), /填写修改意见/);
  const response = await callStage1ConceptReviewTool(repo, SUBMIT, rejected);
  assert.equal(response.feedback, rejected.feedback);
  assert.equal(response.approval, undefined);
  assert.deepEqual(await callStage1ConceptReviewTool(repo, SUBMIT, rejected), response);
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' }), /已有审阅决定/);

  await writeFile(join(repo, conceptPath), `${conceptText}\n抛弃部分矿物可加速撤离。`);
  // 原地修订不能改写已退回的决定。显式送审后才开始下一轮。
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' }), /已有审阅决定/);
  assert.equal(callStage1ConceptReviewTool(repo, READ, target).decision, 'REJECTED');
  card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  assert.equal(card.decision, 'PENDING');
  assert.match(card.conceptText, /抛弃部分矿物/);
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, rejected), /轮次已变化/);
  const approved = await callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' });
  assert.equal(approved.approval.userText, '确认立项构想');
  assert.deepEqual(approved.approval.targetRef, card.conceptRef);
  assert.deepEqual(callStage1ConceptReviewTool(repo, READ, target).approval, approved.approval);
  assert.equal((await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target)).decision, 'APPROVED');
  assert.equal(loadWork(repo, workItemPath).stageId, 'commercial-initiation');
  await advanceGameStage({ repo, workItem: workItemPath, returnTo: 1, reason: '重新确定玩法规则', loadWork });
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' }), /轮次已变化/);
});

test('真实 Markdown 章节按标题层级投影，围栏内标题保留为正文', async (t) => {
  const { repo, workItemPath, conceptPath } = await fixture(t);
  await writeFile(join(repo, conceptPath), '# 构想\n简介\n\n## **玩法**\n玩法说明\n### 操作\n[移动][controls]\n### 结果\n得分\n\n## 题材\n世界说明\n```md\n### 示例标题\n```\n\n[controls]: https://example.com/controls\n');
  const card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, conceptPath });
  assert.equal(card.reviewOverview, '# 构想\n简介');
  assert.deepEqual(card.items.map(({ title }) => title), ['玩法', '题材']);
  assert.deepEqual(card.items[0].children.map(({ title }) => title), ['操作', '结果']);
  assert.match(card.items[0].children[0].descriptionHtml, /href="https:\/\/example\.com\/controls"/u);
  assert.match(card.items[1].description, /### 示例标题/);
  assert.equal(card.items[1].children, undefined);
  assert.equal(new Set([card.items[0].id, card.items[1].id, ...card.items[0].children.map(({ id }) => id)]).size, 4);
});

test('阶段提交校验卡片凭据和 Grilling，最终构想改用另一份文件时需要再次确认', async (t) => {
  const { repo, workItemPath, conceptPath } = await fixture(t);

  /** 模拟宿主卡片的用户点击，保留真实文件绑定供控制器检查。 */
  async function approve(path, kind) {
    const card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, conceptPath: path, kind });
    if (kind) {
      assert.equal(card.reviewLabel, '关键决定与修订后的构想');
      assert.deepEqual(card.items.map(item => item.title), ['关键决定', '修订后的构想']);
    }
    return (await callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' })).approval;
  }

  /** 走正式阶段入口，使用同一工作项和真实文件路径。 */
  async function advance(spec) {
    const specPath = 'stage1.json';
    await writeFile(join(repo, specPath), JSON.stringify({
      schemaVersion: '1.0', workItemId: 'game', projectId: 'default-project', stack: 'phaser', stage: 1, ...spec,
    }));
    return advanceGameStage({ repo, workItem: workItemPath, specPath, loadWork });
  }

  const approval = await approve(conceptPath);
  const pendingSpec = { approval, conceptRef: approval.targetRef, grillingAfterUserMessageRef: approval.userMessageRef };
  await assert.rejects(advance({ ...pendingSpec, approval: { ...approval, cardDecisionRef: undefined } }), /卡片决定/);
  await assert.rejects(advance({ ...pendingSpec, approval: { ...approval, cardDecisionRef: undefined, userMessageRef: 'user:concept' } }), /卡片决定/);
  await assert.rejects(advance(pendingSpec), /Grilling/);
  const round = JSON.stringify({
    schemaVersion: '1.0', workItemId: 'game', status: 'CLOSED', userMessageRef: 'user:grilling',
    decisions: [{ question: '提前撤离的取舍是什么？', answer: '减少本轮可带回的矿物', userMessageRef: 'user:grilling' }],
  });
  await writeFile(join(repo, 'grilling.json'), round);
  const grillingRef = { path: 'grilling.json' };
  const kind = 'critical-decisions';
  for (const conceptText of ['## 修订后的构想\n开采后撤离', '## 关键决定\n撤离\n## 修订后的构想\n',
    '## 关键决定\n撤离\n## 修订后的构想\n修改\n## 修订后的构想\n重复']) {
    await assert.rejects(callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, kind, conceptText }), /唯一的二级标题/);
  }
  const diagram = '[审阅图源文件](./route.drawio)\n[审阅图预览](./route.png)';
  await writeFile(join(repo, 'concept-final.md'), '## 关键决定\n允许提前撤离。\n## 修订后的构想\n风暴前撤离会减少可带回的矿物。\n' + diagram);
  await writeFile(join(repo, 'route.drawio'), '<mxfile/>');
  await writeFile(join(repo, 'route.png'), syntheticDesignPng('立项', 6, 6));
  const finalApproval = await approve('concept-final.md', kind);
  const finalSpec = { ...pendingSpec, conceptRef: finalApproval.targetRef, grillingRef };
  await assert.rejects(advance(finalSpec), /变更复核/);
  await assert.rejects(advance({ ...pendingSpec, grillingRef }), /关键决定/);
  await assert.rejects(advance({ ...finalSpec, finalApproval, grillingAfterUserMessageRef: finalApproval.userMessageRef }), /Grilling/);
  await assert.rejects(advance({ ...finalSpec, finalApproval: { ...finalApproval, cardDecisionRef: approval.cardDecisionRef } }), /卡片决定.*不匹配/);
  await writeFile(join(repo, 'concept-new.md'), '重新考虑的方案。');
  const newer = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, kind, conceptPath: 'concept-new.md' });
  await callStage1ConceptReviewTool(repo, SUBMIT, { token: newer.token, decision: 'REJECTED', feedback: '请重新设计' });
  await assert.rejects(advance({ ...finalSpec, finalApproval }), /当前阶段的审阅卡/);
  finalSpec.finalApproval = await approve('concept-final.md', kind);
  await rm(join(repo, 'route.png'));
  assert.deepEqual(callStage1ConceptReviewTool(repo, READ, { workItemPath, kind, conceptPath: 'concept-final.md' }).approval, finalSpec.finalApproval);
  const passed = await advance(finalSpec);
  assert.match(passed.metadata.progress, /^进度 2·/);
  assert.throws(() => callStage1ConceptReviewTool(repo, READ, { workItemPath, conceptPath }), /不处于立项阶段/);
  await advanceGameStage({ repo, workItem: workItemPath, returnTo: 1, reason: '重新评估立项方案', loadWork });
  await assert.rejects(advance({ ...finalSpec, finalApproval }), /须重新确认当前阶段的审阅卡/);
  const renewedInitial = await approve(conceptPath);
  await assert.rejects(approve('concept-final.md', kind), /审阅图预览/);
  await writeFile(join(repo, 'route.png'), syntheticDesignPng('重新立项', 6, 6));
  const renewed = await approve('concept-final.md', kind);
  await assert.rejects(advance({ ...finalSpec, finalApproval: renewed }), /绑定初次确认/);
  assert.match((await advance({ ...finalSpec, finalApproval: renewed, approval: renewedInitial,
    grillingAfterUserMessageRef: renewedInitial.userMessageRef })).metadata.progress, /^进度 2·/);
});

test('MCP 公开展示和读取工具，将提交限制在卡片，并返回宿主资源', async (t) => {
  const { repo, workItemPath, conceptPath } = await fixture(t);
  const uri = STAGE1_CONCEPT_REVIEW_UI.resourceUri;
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'resources/read', params: { uri } },
    { id: 4, method: 'tools/call', params: { name: 'show_app_workshop', arguments: { review: 'stage1_concept_review', workItemPath, conceptPath } } },
  ];
  const processResult = spawnSync(process.execPath, [MCP], { cwd: repo, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: join(repo, 'review-tab-state') },
    input: `${requests.map((request) => JSON.stringify({ jsonrpc: '2.0', ...request })).join('\n')}\n`, timeout: 15000 });
  assert.equal(processResult.status, 0, processResult.error?.message || processResult.stderr);
  const responses = new Map(processResult.stdout.trim().split(/\r?\n/).map((line) => {
    const { id, result, error } = JSON.parse(line);
    assert.ifError(error);
    return [id, result];
  }));
  const tools = responses.get(2).tools;
  const workshop = tools.find((tool) => tool.name === 'show_app_workshop');
  assert.ok(workshop.inputSchema.properties.review.enum.includes('stage1_concept_review'));
  assert.equal(tools.some((tool) => tool.name === SHOW_STAGE1_CONCEPT_REVIEW), false);
  assert.equal(tools.find((tool) => tool.name === READ).annotations.readOnlyHint, true);
  assert.deepEqual(tools.find((tool) => tool.name === SUBMIT)._meta.ui.visibility, ['app']);
  assert.match(responses.get(3).contents[0].text, /submit_stage1_concept_review/);
  const opened = responses.get(4);
  assert.equal(opened._meta.ui.resourceUri, workshop._meta.ui.resourceUri);
  const { reviewEntries, focusReviewId } = opened.structuredContent;
  assert.equal(reviewEntries.length, 1);
  assert.equal(reviewEntries[0].id, focusReviewId);
  assert.equal(reviewEntries[0].decision, 'PENDING');
  assert.equal(reviewEntries[0].openable, true);
  assert.equal(reviewEntries[0].workItemPath, workItemPath);
  assert.equal(reviewEntries[0].stageId, 'commercial-initiation');
  assert.equal(Object.hasOwn(reviewEntries[0], 'token'), false);
});

test('历史按送审轮次保留原文和独立状态，换稿、重开和来源删除不会覆盖决定', async (t) => {
  const { repo, workItemPath, conceptText, conceptPath } = await fixture(t);
  /** 从历史入口读取，不打开审阅或重发令牌。 */
  const history = (query = {}) => readWorkshopHistory({ projectPath: repo, workItemPath, ...query });
  /** 同一来源的多次送审由真实卡片分配代次。 */
  const show = (path = conceptPath) => callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, conceptPath: path });
  const first = await show();
  await show();
  assert.equal((await history()).total, 1);
  const rejected = { token: first.token, decision: 'REJECTED', feedback: '补充撤离规则' };
  await callStage1ConceptReviewTool(repo, SUBMIT, rejected);
  await callStage1ConceptReviewTool(repo, SUBMIT, rejected);
  await writeFile(join(repo, conceptPath), '第二稿');
  const second = await show();
  await writeFile(join(repo, conceptPath), '第二稿补充');
  const refreshed = await show();
  assert.equal(refreshed.reviewVersion, second.reviewVersion);
  assert.equal(refreshed.conceptText, '第二稿补充');
  // 更换实际来源路径才替代未决定的一轮，保留两份相互独立的历史。
  const finalPath = 'final-concept.md';
  await writeFile(join(repo, finalPath), '第三稿');
  const final = await show(finalPath);
  assert.notEqual(final.reviewVersion, second.reviewVersion);
  await callStage1ConceptReviewTool(repo, SUBMIT, { token: final.token, decision: 'APPROVED' });
  const page = await history({ limit: 2 });
  assert.equal(page.total, 3);
  assert.deepEqual(page.records.map((row) => row.status), ['APPROVED', 'SUPERSEDED']);
  const [old] = (await history({ offset: 2 })).records;
  await rm(join(repo, finalPath));
  await rm(join(repo, conceptPath));
  const { record } = await history({ recordId: old.id });
  assert.equal(record.status, 'REJECTED');
  assert.equal(record.feedback, rejected.feedback);
  assert.equal(record.content.conceptText, conceptText);
  assert.deepEqual(record.events.map((event) => event.status), ['PENDING', 'REJECTED']);
  assert.ok(!JSON.stringify(record).includes(first.token));
  assert.equal((await history({ status: 'STALE' })).total, 1);
  await assert.rejects(history({ recordId: '0'.repeat(64) }), /不属于/);
});
