import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { advanceGameStage } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage1ConceptReviewTool, SHOW_STAGE1_CONCEPT_REVIEW, STAGE1_CONCEPT_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callAppWorkshopTool, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { allowWorkshopEditorHandoff, callScopedWorkshopEditor, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { createWorkshopLocalEditor } from '../../skills/app-workflow-control/scripts/runtime/workshop-local-editor.mjs';
import { createOrcaPanelInbox } from '../../skills/app-workflow-control/scripts/runtime/workshop-orca-panel-inbox.mjs';
import { createWorkshopPanel } from '../../packages/orca-plugin/worker.mjs';

const READ = 'read_stage1_concept_review';
const SUBMIT = 'submit_stage1_concept_review';
const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

/** 从真实控制器创建隔离项目，卡片令牌也只写入临时目录。 */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'stage1-concept-card-'));
  const repo = join(root, 'project');
  await mkdir(repo);
  t.after(() => rm(root, { recursive: true, force: true }));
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
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' }), /稿|构想/);
  assert.equal(callStage1ConceptReviewTool(repo, READ, target).decision, 'PENDING');
  card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  const approved = await callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' });
  assert.equal(approved.approval.userText, '确认立项构想');
  assert.deepEqual(approved.approval.targetRef, card.conceptRef);
  assert.deepEqual(callStage1ConceptReviewTool(repo, READ, target).approval, approved.approval);
  assert.equal((await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target)).decision, 'APPROVED');
  assert.equal(loadWork(repo, workItemPath).stageId, 'commercial-initiation');
  await advanceGameStage({ repo, workItem: workItemPath, returnTo: 1, reason: '重新确定玩法规则', loadWork });
  await assert.rejects(callStage1ConceptReviewTool(repo, SUBMIT, { token: card.token, decision: 'APPROVED' }), /轮次已变化/);
});

test('Orca 侧栏先保存阶段决定，再向绑定的原聊天回传并合并重试', async (t) => {
  const { repo, workItemPath, conceptPath } = await fixture(t);
  const target = { workItemPath, conceptPath };
  const snapshot = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  const { resourceUri: uri } = STAGE1_CONCEPT_REVIEW_UI;
  const sessionId = 'f29f50a0-fd46-4532-8583-d79b6681d70d';
  const deliveries = [];
  /** 模拟预校验后绑定原聊天的投递函数。 */
  async function deliver(text, recovery) {
    assert.equal(callStage1ConceptReviewTool(repo, READ, target).decision, 'APPROVED');
    deliveries.push({ text, recovery });
    if (deliveries.length === 1) throw new Error('测试模拟首次回执丢失');
  }
  deliver.workspaceIds = ['local-workspace'];
  /** 用阶段真实提交入口保存决定，让回环路由继续使用同一权限校验。 */
  async function dispatch(name, args) {
    return { structuredContent: await callStage1ConceptReviewTool(repo, name, args) };
  }
  const editor = createWorkshopLocalEditor({
    readResource: readAppWorkshopResource,
    callTool: (name, args, session) => callScopedWorkshopEditor(dispatch, name, args, session),
    allowHandoff: allowWorkshopEditorHandoff,
    launchBrowser: async () => assert.fail('Orca 侧栏不得启动浏览器'),
  });
  t.after(() => editor.close());
  const id = editor.register({ uri, snapshot, scope: workshopEditorScope(uri, snapshot), projectPath: repo });
  const [card, duplicate] = await Promise.all([editor.openInOrca(id, sessionId, deliver), editor.openInOrca(id, `orca_session_id:${sessionId}`, deliver)]);
  assert.deepEqual(duplicate, card);
  assert.equal(card.title, snapshot.title);
  await assert.rejects(editor.openInOrca(id, '0c5e94cd-58a9-4164-bd3d-6a2fd8f8cd76', deliver), /另一个 Orca 对话/);
  const directory = join(repo, 'test-inbox');
  await createOrcaPanelInbox({ directory }).publish({ id, sessionId, ...card });
  const panel = createWorkshopPanel({ host: { async call(name) {
    return name === 'workspace.readContext' ? { workspaceId: 'local-workspace' }
      : { workspaces: [{ id: 'local-workspace', hostId: 'local', path: repo }] };
  } } }, async () => ({ createOrcaPanelInbox: () => createOrcaPanelInbox({ directory }), callAppWorkshopTool, readAppWorkshopResource }));
  t.after(() => panel.close());
  const { workspaceHandle } = await panel.readWorkshop();
  const panelInput = { workspaceHandle, reviewId: id };
  assert.deepEqual((await panel.readReviews(panelInput)).data, [{ id, title: card.title }]);
  assert.match((await panel.readReview(panelInput)).data.html, /阶段 1 立项构想/);

  /** 走真实 worker 和 MCP 回环协议，只把 Orca 宿主及发送回执替换成测试实例。 */
  async function rpc(method, params) {
    return (await panel.callReview({ ...panelInput, method, params })).data;
  }
  assert.equal((await rpc('snapshot', {})).snapshot.token, snapshot.token);
  const saved = await rpc('tools/call', { name: SUBMIT, arguments: { token: snapshot.token, decision: 'APPROVED' } });
  const { decisionRef } = saved.structuredContent;
  const text = `$app-creator-workshop:app-workflow-control 请读取阶段 1 立项构想审阅决定并继续处理。审阅记录 ${decisionRef.path}`;
  const message = { role: 'user', content: [{ type: 'text', text }] };
  await assert.rejects(rpc('ui/message', { ...message, content: [{ type: 'text', text: `${text} 其他记录` }] }), /继续/);
  assert.equal(deliveries.length, 0);
  await assert.rejects(rpc('ui/message', message), /首次回执丢失/);
  assert.deepEqual(await rpc('ui/message', message), {});
  await rpc('tools/call', { name: SUBMIT, arguments: { token: snapshot.token, decision: 'APPROVED' } });
  assert.deepEqual(await rpc('ui/message', message), {});
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].recovery, deliveries[1].recovery);
  assert.equal(editor.handoff(id).handoff, null);

  // 已确认的稿件重新送审时，侧栏仍能读取合法的无令牌快照。
  const decided = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, target);
  assert.equal(decided.token, undefined);
  const scope = workshopEditorScope(uri, decided, { allowReadOnly: true });
  const decidedId = editor.register({ uri, snapshot: decided, scope, projectPath: repo });
  const decidedCard = await editor.openInOrca(decidedId, sessionId, deliver);
  await createOrcaPanelInbox({ directory }).publish({ id: decidedId, sessionId, ...decidedCard });
  const decidedInput = { workspaceHandle, reviewId: decidedId };
  assert.equal((await panel.callReview({ ...decidedInput, method: 'snapshot' })).data.snapshot.decision, 'APPROVED');
  await assert.rejects(panel.callReview({ ...decidedInput, method: 'tools/call', params: {
    name: SUBMIT, arguments: { token: snapshot.token, decision: 'APPROVED' },
  } }), /超出当前工坊编辑器的范围/);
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

test('阶段提交校验卡片凭据和 Grilling，最终构想变更后需要再次确认', async (t) => {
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

  /** 走正式阶段入口，使用同一工作项和真实冻结引用。 */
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
  const grillingRef = { path: 'grilling.json', sha256: createHash('sha256').update(round).digest('hex') };
  const kind = 'critical-decisions';
  for (const conceptText of ['## 修订后的构想\n开采后撤离', '## 关键决定\n撤离\n## 修订后的构想\n',
    '## 关键决定\n撤离\n## 修订后的构想\n修改\n## 修订后的构想\n重复']) {
    await assert.rejects(callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, kind, conceptText }), /唯一的二级标题/);
  }
  await writeFile(join(repo, 'concept-final.md'), '## 关键决定\n允许提前撤离。\n## 修订后的构想\n风暴前撤离会减少可带回的矿物。');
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
  const passed = await advance(finalSpec);
  assert.match(passed.metadata.progress, /^进度 2·/);
  assert.throws(() => callStage1ConceptReviewTool(repo, READ, { workItemPath, conceptPath }), /不处于立项阶段/);
  await advanceGameStage({ repo, workItem: workItemPath, returnTo: 1, reason: '重新评估立项方案', loadWork });
  await assert.rejects(advance({ ...finalSpec, finalApproval }), /须重新确认当前阶段的审阅卡/);
  const renewedInitial = await approve(conceptPath);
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
  const show = () => callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, conceptPath });
  const first = await show();
  await show();
  assert.equal((await history()).total, 1);
  const rejected = { token: first.token, decision: 'REJECTED', feedback: '补充撤离规则' };
  await callStage1ConceptReviewTool(repo, SUBMIT, rejected);
  await callStage1ConceptReviewTool(repo, SUBMIT, rejected);
  await writeFile(join(repo, conceptPath), '第二稿');
  await show();
  await writeFile(join(repo, conceptPath), '第三稿');
  const final = await show();
  await callStage1ConceptReviewTool(repo, SUBMIT, { token: final.token, decision: 'APPROVED' });
  const page = await history({ limit: 2 });
  assert.equal(page.total, 3);
  assert.deepEqual(page.records.map((row) => row.status), ['APPROVED', 'SUPERSEDED']);
  const [old] = (await history({ offset: 2 })).records;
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
