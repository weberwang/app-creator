import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rm, stat, utimes } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool, readWorkshopReviewOwner } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { createReviewReader } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { listWorkshopCardReviews } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { observeSibling } from './workshop-review-io-probe.mjs';

/** 完成的旁支仍参与全项目版本摘要，但不应参与显式目标的定位和开卡。 */
async function addSibling(repo, work) {
  const plan = await putJson(repo, 'approval/sibling.json', { workItemId: 'sibling' });
  const modulePlanRef = await frozenReview(repo, plan);
  const path = await putJson(repo, '.workflow-control/work-items/sibling.json', {
    ...work, workItemId: 'sibling', globalState: 'COMPLETE', visual: { ...work.visual, modulePlanRef },
  });
  const root = fs.realpathSync(repo);
  return { work: join(root, path), plan: join(root, plan) };
}

test('实体归属只在同一次总览内定位，未登记的路径不能改变默认项目', async t => {
  const { repo, workPath, work } = await setup(t);
  const otherPath = await putJson(repo, '.workflow-control/work-items/other.json',
    { ...work, projectId: 'other-project', workItemId: 'other', globalState: 'COMPLETE' });
  const outside = await putJson(repo, 'approval/unlisted.json', { ...work, projectId: 'unlisted', workItemId: 'unlisted' });
  const target = { projectPath: repo };
  /** 链接定位来自服务端，缺失时仍然选中最近活动项。 */
  const overview = (args, preferredWorkItemPath) => callAppWorkshopTool('read_app_workshop', args, undefined, { preferredWorkItemPath });
  const defaultOwner = readWorkshopReviewOwner(target);
  assert.equal(defaultOwner.current.path, workPath);
  assert.equal(defaultOwner.stageStamp, undefined);
  const located = overview(target, otherPath);
  assert.equal(located.current.projectId, 'other-project');
  assert.equal(located.selection, 'selected');
  const implicit = overview(target, outside);
  assert.equal(implicit.current.path, workPath);
  assert.equal(implicit.selection, 'latest-active');
  assert.equal(implicit.stageStamp, located.stageStamp);
  assert.equal(overview({ ...target, workItemPath: workPath }, otherPath).current.path, workPath);
});

test('显式 V1 送审和原卡换稿各至多取一次项目版本，开子卡不访问旁支', async t => {
  const { repo, workPath, work, manifestPath, manifest, save } = await setup(t);
  const sibling = await addSibling(repo, work);
  const probe = new URL('./workshop-review-io-probe.mjs', import.meta.url);
  const env = { NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + probe.href].filter(Boolean).join(' '),
    WORKSHOP_IO_PROBE: JSON.stringify(sibling) };
  const target = { projectPath: repo, workItemPath: workPath };
  const request = { ...target, review: 'stage5_review', manifestPath };
  await withWorkshopMcp(repo, async call => {
    /** 收到响应后按请求截取日志，避免将上一次的总览扫描计入子卡。 */
    async function invoke(name, args, stale = false) {
      const log = join(repo, 'review-io.log');
      const start = fs.statSync(log).size;
      const result = await call(name, args);
      const events = fs.readFileSync(log, 'utf8').slice(start);
      assert.equal(Boolean(result.isError), stale, result.content[0].text);
      if (stale) assert.match(result.content[0].text, /变化|失效|刷新|过期/);
      if (name === 'open_workshop_inline_review') assert.equal(events, '', '开子卡访问了旁支');
      else {
        // 首开包含全项目摘要，应有一次真实命中，防止路径变化导致探针静默失效。
        const scans = (events.match(/stamp/g) ?? []).length;
        if (name === 'show_app_workshop') assert.equal(scans, 1);
        else assert.ok(scans <= 1, name + ' 重复读取项目版本 ' + scans + ' 次');
      }
      return result.structuredContent;
    }
    const card = await invoke('show_app_workshop', request);
    assert.ok(card.focusReviewId && card.editorSession);
    assert.ok(card.workItems.some(item => item.id === 'sibling'));
    const open = { ...target, editorId: card.editorSession, reviewId: card.focusReviewId };
    const first = (await invoke('open_workshop_inline_review', open)).snapshot;
    assert.equal(first.title, manifest.title);
    // 原路径只改文案，现有入口可直接读取当前稿件。
    await save({ title: '修订后的模块方案' });
    assert.equal((await invoke('open_workshop_inline_review', open)).snapshot.title, '修订后的模块方案');
    const notice = await invoke('refresh_app_workshop', request);
    assert.equal(notice.reused, true);
    assert.equal(notice.refreshEditorId, card.editorSession);
    assert.ok(notice.focusReviewId);
    assert.equal(notice.focusReviewId, card.focusReviewId);
    assert.equal((await invoke('open_workshop_inline_review', open)).snapshot.title, '修订后的模块方案');
    const next = (await invoke('open_workshop_inline_review', { ...open, reviewId: notice.focusReviewId })).snapshot;
    assert.equal(next.title, '修订后的模块方案');
    assert.equal(next.reviewVersion, first.reviewVersion);
  }, { compact: true, env });
});

test('显式 V0 建议送审只读取指定工作项', async t => {
  const { repo, workPath, work } = await setup(t, { explore: false });
  const args = { repo, workItem: workPath, scope: 'module', loadWork };
  const { metadata } = await exploreRequirements(args);
  const spec = await putJson(repo, 'approval/proposal.json', {
    basisVersion: metadata.requirementExploration.module.basisVersion, action: 'propose', analysis: '提交失败后保留输入',
    flow: ['填写表单', '提交', '失败重试'], recommendation: '建议保留表单内容', assistantMessageRef: '已展示重试流程',
    monetization: { recommendation: '保留现有权益', reason: '不新增付费入口' },
    proposals: [{ id: 'retry', title: '失败重试', priority: 'essential', decisionType: 'suggestion',
      design: '失败后保留输入并提示重试', benefit: '避免重复输入', cost: '记录提交状态', impact: '修改提交按钮' }],
  });
  await exploreRequirements({ ...args, spec });
  const events = [];
  const restore = observeSibling(await addSibling(repo, work), event => events.push(event));
  try {
    const card = await callAppWorkshopTool('show_v0_review', { projectPath: repo, workItemPath: workPath });
    assert.equal(card.workItemPath, workPath);
    assert.equal(card.requirementExploration.module.proposals[0].id, 'retry');
    assert.deepEqual(events, []);
  } finally { restore(); }
});

/** 只统计真实文件读取次数，避免用受机器负载影响的耗时作断言。 */
async function measureReads(run) {
  const counts = new Map();
  const originals = { openSync: fs.openSync, readFileSync: fs.readFileSync };
  for (const [name, original] of Object.entries(originals)) {
    // 流式附件只计打开次数，JSON 只计 readFileSync，避免重复统计内部的 openSync。
    fs[name] = function track(path, ...args) {
      if ((name === 'openSync') === String(path).endsWith('.bin')) counts.set(path, (counts.get(path) ?? 0) + 1);
      return original.call(this, path, ...args);
    };
  }
  syncBuiltinESMExports();
  try { return { counts, rows: await run() }; }
  finally {
    Object.assign(fs, originals);
    syncBuiltinESMExports();
  }
}

test('审阅列表与历史按需读取共享附件，等长编辑后保留原决定', async (t) => {
  const { repo, workPath } = await createFixture();
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const work = { ...await readWork(repo, workPath), globalState: 'VALIDATING' };
  await putJson(repo, workPath, work);
  const common = await frozenReview(repo, await put(repo, 'review/common.bin', '1234'));
  const files = [];
  for (const reviewId of ['one', 'two']) {
    const manifestPath = await putJson(repo, 'review/' + reviewId + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: '4', kind: 'foundation-review',
      mode: 'all', reviewId, title: reviewId, items: [{ id: 'flow', title: '操作流程', artifacts: [common] }],
    });
    files.push(manifestPath);
    const card = await callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath: workPath, manifestPath });
    if (reviewId === 'one') {
      const result = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
      files.push(result.decisionRef.path);
    }
  }
  /** 当前卡片与历史页面共享核验规则，但两个请求不共享任何文件快照。 */
  const cards = () => listWorkshopCardReviews(repo, workPath, work, work.stageId);
  /** 读取单阶段历史，同时检验归档记录的动态失效状态。 */
  const history = async () => (await readWorkshopHistory({ projectPath: repo, workItemPath: workPath, stageId: work.stageId })).records;
  for (const run of [cards, history]) {
    const { counts, rows } = await measureReads(run);
    assert.equal(rows.filter((row) => row.kind === 'foundation-review').length, 2);
    assert.ok((counts.get(join(repo, common.path)) ?? 0) <= 1);
    for (const path of files) assert.equal(counts.get(join(repo, path)), 1, path);
    const indexes = [...counts].filter(([path]) => String(path).includes('indexes'));
    assert.equal(indexes.length, 1);
    assert.equal(indexes[0][1], 1);
  }
  const read = createReviewReader();
  assert.equal(read(repo, common, '附件', 4).bytes.length, 4);
  assert.throws(() => read(repo, common, '附件', 3), /超出允许大小/);
  const file = join(repo, common.path);
  const before = await stat(file);
  await put(repo, common.path, '4321');
  await utimes(file, before.atime, before.mtime);
  assert.equal(cards().some((row) => row.kind === 'foundation-review'), true);
  const changed = (await history()).filter((row) => row.kind === 'foundation-review');
  assert.deepEqual(changed.map((row) => row.status).sort(), ['APPROVED', 'PENDING']);
});
