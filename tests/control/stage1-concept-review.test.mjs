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
  async function approve(path) {
    const card = await callStage1ConceptReviewTool(repo, SHOW_STAGE1_CONCEPT_REVIEW, { workItemPath, conceptPath: path });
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
  await assert.rejects(advance(pendingSpec), /Grilling/);
  const round = JSON.stringify({
    schemaVersion: '1.0', workItemId: 'game', status: 'CLOSED', userMessageRef: 'user:grilling',
    decisions: [{ question: '提前撤离的取舍是什么？', answer: '减少本轮可带回的矿物', userMessageRef: 'user:grilling' }],
  });
  await writeFile(join(repo, 'grilling.json'), round);
  const grillingRef = { path: 'grilling.json', sha256: createHash('sha256').update(round).digest('hex') };
  await writeFile(join(repo, 'concept-final.md'), '风暴前撤离会减少可带回的矿物。');
  const finalApproval = await approve('concept-final.md');
  const finalSpec = { ...pendingSpec, conceptRef: finalApproval.targetRef, grillingRef };
  await assert.rejects(advance(finalSpec), /变更复核/);
  await assert.rejects(advance({ ...finalSpec, finalApproval: { ...finalApproval, cardDecisionRef: approval.cardDecisionRef } }), /卡片决定.*不匹配/);
  const passed = await advance({ ...finalSpec, finalApproval });
  assert.match(passed.metadata.progress, /^进度 2·/);
  assert.throws(() => callStage1ConceptReviewTool(repo, READ, { workItemPath, conceptPath }), /不处于游戏立项阶段/);
  await advanceGameStage({ repo, workItem: workItemPath, returnTo: 1, reason: '重新评估立项方案', loadWork });
  await assert.rejects(advance({ ...finalSpec, finalApproval }), /须重新确认当前阶段的审阅卡/);
  const renewed = await approve('concept-final.md');
  assert.match((await advance({ ...finalSpec, finalApproval: renewed })).metadata.progress, /^进度 2·/);
});

test('MCP 公开展示和读取工具，将提交限制在卡片，并返回宿主资源', async (t) => {
  const { repo, workItemPath, conceptPath } = await fixture(t);
  const uri = STAGE1_CONCEPT_REVIEW_UI.resourceUri;
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'resources/read', params: { uri } },
    { id: 4, method: 'tools/call', params: { name: SHOW_STAGE1_CONCEPT_REVIEW, arguments: { workItemPath, conceptPath } } },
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
  assert.equal(tools.find((tool) => tool.name === SHOW_STAGE1_CONCEPT_REVIEW)._meta.ui.resourceUri, uri);
  assert.equal(tools.find((tool) => tool.name === READ).annotations.readOnlyHint, true);
  assert.deepEqual(tools.find((tool) => tool.name === SUBMIT)._meta.ui.visibility, ['app']);
  assert.match(responses.get(3).contents[0].text, /submit_stage1_concept_review/);
  const opened = responses.get(4);
  assert.equal(opened._meta.ui.resourceUri, uri);
  assert.equal(opened.structuredContent.decision, 'PENDING');
  assert.equal(opened.structuredContent.items.length, 2);
  assert.equal(opened.structuredContent.tabReview.token, opened.structuredContent.token);
  const approved = await callStage1ConceptReviewTool(repo, SUBMIT, { token: opened.structuredContent.token, decision: 'APPROVED' });
  assert.equal(approved.decision, 'APPROVED');
});
