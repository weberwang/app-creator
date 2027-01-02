import { projectReviewKey } from '../../skills/app-workflow-control/scripts/runtime/project-review-storage.mjs';
import { moduleDecision, prepareRuntimeReview } from './module-phase-fixture.mjs';
import { assertModuleDecision } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { assessChange, loadWork, reviseModule } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool, ENTITY_FILE_URI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { callEntityPanelTool } from '../../skills/app-workflow-control/scripts/runtime/module-entity-panel-tools.mjs';
import { finalizeEntityReview, inspectEntityReview } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review-store.mjs';
import { allowWorkshopEditorHandoff, callScopedWorkshopEditor, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { createWorkshopLocalEditor } from '../../skills/app-workflow-control/scripts/runtime/workshop-local-editor.mjs';
import { createFixture, frozenReview, prepareExploration, putJson, readWork } from './controller-fixture.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { callStage4StyleReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { attachWorkshopContinuation, callWorkshopContinuation, prepareWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';

/** 每个工作项在独立项目中创建审阅和重置令牌。 */
async function setup(t) {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'review-isolation' });
  const previous = {};
  for (const env of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR', 'V1_ENTITY_REVIEW_LINKS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR']) {
    previous[env] = process.env[env];
    process.env[env] = join(repo, 'test-tokens', env);
  }
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  await putJson(repo, workPath, work);
  /** 通过插件的真实入口读取阶段 5 和提交重置。 */
  const call = (name, args) => callAppWorkshopTool(name, { projectPath: repo, ...args });
  /** 只读取本模块 V1 的审阅。 */
  const list = async () => (await call('read_app_workshop_stage', {
    workItemPath: workPath, stageId: 'scene-production', visualStage: 'V1',
  })).reviews;
  return { repo, workPath, work, call, list };
}

test('同一 V 阶段只重置所选审阅，阶段状态、兄弟审阅和原文件保留', async (t) => {
  const { repo, workPath, work, call, list } = await setup(t);
  const cards = [];
  const { item: diagram } = await createModuleDiagramFixture(repo, 'reviews');
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'reviews/plan.json', moduleCardPlanFixture('submit', '模块方案')));
  diagram.artifacts.push(work.visual.modulePlanRef);
  await putJson(repo, workPath, work);
  await prepareExploration(repo, workPath);
  for (const kind of ['module-plan', 'display-requirements']) {
    const manifestPath = await putJson(repo, `reviews/${kind}.json`, {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind, reviewId: kind,
      mode: 'all', title: kind, items: kind === 'module-plan' ? [diagram] : [{ id: 'main', title: '当前设计' }],
    });
    const args = { workItemPath: workPath, manifestPath };
    const opened = await callStage5ReviewTool(repo, 'show_stage5_review', args);
    const decided = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: opened.token, decision: 'APPROVED' });
    cards.push({ opened, decided });
  }
  await waitForReviewCleanup();
  const active = await list();
  assert.equal(active.length, 2);
  const target = active.find(({ title }) => title === 'module-plan');
  assert.equal(target.decision, 'APPROVED');
  const before = await readFile(join(repo, workPath));
  const snapshot = { project: { path: repo }, current: { projectId: work.projectId },
    workItems: [{ path: workPath, projectId: work.projectId }] };
  const uri = 'ui://app-workshop/v5/project-workshop.html';
  const session = { scope: workshopEditorScope(uri, snapshot), snapshot };
  const differentSession = { scope: workshopEditorScope(uri, snapshot), snapshot };
  /** 使用本机浏览器的实际范围校验，再调用原有重置入口。 */
  async function edit(name, args, boundSession = session) {
    return (await callScopedWorkshopEditor(async (tool, params) => attachWorkshopContinuation(tool, params, { structuredContent: await call(tool, params) }),
      name, { projectPath: repo, ...args }, boundSession)).structuredContent;
  }
  const resetInputs = { workItemPath: workPath, reviewId: target.id, reason: '重新评估模块技术取舍' };
  await assert.rejects(edit('preview_app_workshop_review_reset', { ...resetInputs, projectPath: join(repo, 'different') }), /范围/);
  const pending = await edit('preview_app_workshop_review_reset', resetInputs);
  await assert.rejects(edit('apply_app_workshop_review_reset', { token: pending.token }, differentSession), /范围/);
  const { workshopContinuation, ...result } = await edit('apply_app_workshop_review_reset', { token: pending.token });
  assert.equal(session.scope.continuations.get(workshopContinuation.requestId).message, workshopContinuation.message);
  assert.ok(workshopContinuation.message.includes(resetInputs.reason));
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { projectPath: repo, workItemPath: workPath,
    requestId: workshopContinuation.requestId, claimId: randomUUID() });
  assert.equal(claim.node, 'scene-production/V1/module-plan');
  assert.deepEqual(claim.payload.context, { reviewId: target.id, batchId: 'module-plan' });
  assert.equal(session.revision, 1);
  const { record } = await edit('read_workshop_history', { workItemPath: workPath, recordId: target.historyId });
  assert.equal(record.status, 'RESET');
  assert.equal(record.decision, 'APPROVED');
  assert.equal(record.events.at(-1).feedback, resetInputs.reason);
  assert.deepEqual(result.impactPlan, pending.impactPlan);
  assert.ok(pending.impactPlan.rows.some(row => row.action === 'review' && row.target.includes('module-plan')));
  assert.ok(pending.impactPlan.rows.some(row => row.action === 'keep' && row.target.includes('display-requirements')));
  assert.equal(record.events.at(-1).impactSummary, pending.impactPlan.summary);
  const sibling = active.find(({ title }) => title === 'display-requirements');
  assert.equal((await edit('read_workshop_history', { workItemPath: workPath, recordId: sibling.historyId })).record.status, 'APPROVED');
  assert.equal(pending.review.id, target.id);
  assert.equal(pending.files[0].action, 'keep');
  await assert.rejects(call('apply_app_workshop_reset', { token: pending.token }), /只可用于重置指定审阅/);
  assert.equal(result.reviewId, target.id);
  assert.deepEqual(await call('apply_app_workshop_review_reset', { token: pending.token }), result);
  assert.deepEqual(await readFile(join(repo, workPath)), before);
  assert.deepEqual(Object.fromEntries((await list()).map(({ title, decision }) => [title, decision])),
    { 'module-plan': 'PENDING', 'display-requirements': 'APPROVED' });
  assert.equal(JSON.parse(await readFile(join(repo, cards[0].decided.decisionRef.path), 'utf8')).decision, 'APPROVED');
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', {
    token: cards[0].opened.token, decision: 'APPROVED',
  }), /变化/);
});

test('撤销数据实体决定后保留模块方案，旧表单版本不能重新确认', async (t) => {
  const { repo, workPath, work, call, list } = await setup(t);
  const planPath = await putJson(repo, 'reviews/entities.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    dataLayer: { records: [{ id: 'profile', meaning: '资料', fields: [{ id: 'name', meaning: '名称', type: '文本' }] }] },
  });
  const target = { planPath, reviewPath: 'reviews/entities-audit.json' };
  const first = inspectEntityReview(repo, target);
  const confirmed = await finalizeEntityReview(repo, target, {
    reviewVersion: first.reviewVersion, decisionRef: 'codex-panel:confirmed-entity', confirmAll: true,
  });
  work.visual.modulePlanRef = await frozenReview(repo, planPath);
  await putJson(repo, workPath, work);
  const row = (await list()).find(({ title }) => title === '数据实体审阅');
  assert.equal(row.decision, 'APPROVED');
  const pending = await call('preview_app_workshop_review_reset', {
    workItemPath: workPath, reviewId: row.id, reason: '重看实体确认',
  });
  await call('apply_app_workshop_review_reset', { token: pending.token });
  assert.deepEqual(await frozenReview(repo, planPath), work.visual.modulePlanRef);
  assert.equal((await list()).find(({ id }) => id === row.id).decision, 'PENDING');
  const current = inspectEntityReview(repo, target);
  assert.equal(current.finalizedAt, null);
  assert.notEqual(current.reviewVersion, confirmed.reviewVersion);
  await assert.rejects(finalizeEntityReview(repo, target, {
    reviewVersion: confirmed.reviewVersion, decisionRef: 'codex-panel:old-entity-form', confirmAll: true,
  }), /已更新/);
  assert.ok((await finalizeEntityReview(repo, target, {
    reviewVersion: current.reviewVersion, decisionRef: 'codex-panel:new-entity-form', confirmAll: true,
  })).finalizedAt);
});

test('编辑器只有提交真实决定后才能向原聊天交接', async () => {
  const snapshot = { token: 'same-review-token', decision: 'PENDING' };
  const uri = 'ui://app-workshop/v5/stage5-review.html';
  const session = { snapshot, scope: workshopEditorScope(uri, snapshot) };
  const handoff = '$app-creator-workshop:app-workflow-control 请读取当前审阅决定并继续处理。审阅记录 decisions/current.json';
  /** 模拟底层保存结果，验证浏览器适配层不能跨卡或自行构造决定。 */
  async function dispatch() {
    return { structuredContent: { decision: 'APPROVED', decisionRef: { path: 'decisions/current.json' } } };
  }
  assert.equal(allowWorkshopEditorHandoff(handoff, session), false);
  await assert.rejects(callScopedWorkshopEditor(dispatch, 'submit_stage5_review', { token: 'other' }, session), /范围/);
  await assert.rejects(callScopedWorkshopEditor(dispatch, 'submit_production_sketch_review', { token: snapshot.token }, session), /范围/);
  await callScopedWorkshopEditor(dispatch, 'submit_stage5_review', { token: snapshot.token }, session);
  assert.equal(session.revision, 1);
  assert.equal(allowWorkshopEditorHandoff(handoff, session), true);
  assert.equal(allowWorkshopEditorHandoff(handoff.replace('current.json', 'another.json'), session), false);
});

test('编辑器按真实拒绝记录交接 V2 单状态方案的修改意见', async () => {
  const snapshot = { token: 'single-state-review', decision: 'NOT_REQUIRED' };
  const session = { snapshot, scope: workshopEditorScope('ui://app-workshop/v5/v2-sketch-review.html', snapshot) };
  const instruction = '$app-creator-workshop:app-workflow-control 请读取 V2 草图审阅决定并继续处理。审阅记录 decisions/refine.json';
  /** 仅记录本次卡片的真实决定，交接阶段不得改换决定文件。 */
  async function dispatch() {
    return { structuredContent: { decision: 'REJECTED', decisionRef: { path: 'decisions/refine.json' } } };
  }
  assert.equal(allowWorkshopEditorHandoff(instruction, session), false);
  await callScopedWorkshopEditor(dispatch, 'submit_production_sketch_review', {
    token: snapshot.token, decision: 'REJECTED', feedback: '请调整单状态方案',
  }, session);
  assert.equal(allowWorkshopEditorHandoff(instruction, session), true);
  assert.equal(allowWorkshopEditorHandoff(instruction.replace('refine.json', 'another.json'), session), false);
});

test('实体文件预览派生的本机编辑器可封存实体，并向原卡提交一次继续请求', async (t) => {
  const { repo, work } = await setup(t);
  const planPath = await putJson(repo, 'reviews/browser-entities.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    dataLayer: { records: [{ id: 'profile', meaning: '资料', fields: [{ id: 'name', meaning: '名称', type: '文本' }] }] },
  });
  const target = { planPath, reviewPath: 'reviews/browser-entities-audit.json' };
  const shown = await callEntityPanelTool(repo, 'show_v1_entity', target);
  const { token } = shown;
  const snapshot = { ...await callEntityPanelTool(repo, 'read_v1_entity_panel', { token }), token };
  /** 使用真实实体控制器存储决定，测试只替换操作系统打开浏览器的动作。 */
  async function dispatch(name, args) {
    if (name === 'read_workshop_continuation') return { structuredContent: callWorkshopContinuation(name, args) };
    return attachWorkshopContinuation(name, args, { structuredContent: await callEntityPanelTool(repo, name, args) });
  }
  const editor = createWorkshopLocalEditor({
    readResource: readAppWorkshopResource,
    callTool: (name, args, session) => callScopedWorkshopEditor(dispatch, name, args, session),
    allowHandoff: allowWorkshopEditorHandoff,
    prepareHandoff: async (session, message) => ({ structuredContent: await prepareWorkshopContinuation(session, message, allowWorkshopEditorHandoff) }),
    launchBrowser() {},
  });
  t.after(() => editor.close());
  const editorId = editor.register({ uri: ENTITY_FILE_URI, snapshot, scope: workshopEditorScope(ENTITY_FILE_URI, snapshot) });
  const { url } = await editor.open(editorId);
  const { origin } = new URL(url);
  /** 模拟独立编辑器同源宿主的 HTTP 桥。 */
  async function rpc(method, params) {
    const response = await fetch(new URL('rpc', url), {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params }),
    });
    return { status: response.status, body: await response.json() };
  }
  const saved = await rpc('tools/call', { name: 'submit_v1_entity_panel', arguments: {
    action: 'finalize', token, reviewVersion: snapshot.reviewVersion,
  } });
  assert.equal(saved.status, 200);
  assert.ok(inspectEntityReview(repo, target).finalizedAt);
  assert.ok(editor.handoff(editorId).snapshot.finalizedAt);

  const text = `$app-creator-workshop:app-creator-workflow V1 数据实体已完成最终确认。请使用 list_v1_entities 和 linkToken 读取审阅记录并核对当前模块全部实体与真实确认，然后继续既有 V1 流程。令牌 ${token}`;
  const message = { role: 'user', content: [{ type: 'text', text }] };
  const sending = rpc('ui/message', message);
  let pending;
  for (let attempt = 0; attempt < 50 && !pending; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    pending = editor.handoff(editorId).handoff;
  }
  assert.match(pending?.text ?? '', /已确认.*下一审阅/u);
  assert.match(pending.text, /续作编号/u);
  assert.equal(pending.workshopContinuation.requestId, saved.body.structuredContent.workshopContinuation.requestId);
  assert.equal(pending.text.includes(token), false);
  assert.doesNotMatch(pending.text, /\$app-creator-workshop|\.json/u);
  assert.equal(editor.handoff(editorId, pending.id).handoff, null);
  assert.equal((await sending).status, 200);
  assert.equal((await rpc('ui/message', message)).status, 200);
  assert.equal(editor.handoff(editorId).handoff, null);
});

test('V4 修改意见不能定稿，换版后仅接受当前运行批次的实际确认', async (t) => {
  const { repo, workPath, call } = await setup(t);
  const initial = await prepareRuntimeReview(repo, workPath);
  /** 阶段放行从实际工作项重读活动槽，绝不接受另一个版本的决定。 */
  const check = ref => assertModuleDecision(repo, loadWork(repo, workPath), 'V4', 'runtime-acceptance', ref);
  const rejected = await moduleDecision(repo, workPath, 'V4', '顶部留白过大');
  assert.throws(() => check(rejected), /人工确认/);
  const result = await call('read_app_workshop_stage', { workItemPath: workPath, stageId: 'scene-production', visualStage: 'V4' });
  assert.equal(result.reviews[0].feedback, '顶部留白过大');
  const change = { scope: 'implementation', groupIds: ['main'], reason: '顶部留白过大' };
  const spec = await putJson(repo, 'revise-layout.json', change);
  const binding = { repo, workItem: workPath, spec };
  const { basisVersion } = assessChange(binding).metadata.impact;
  change.assessment = { basisVersion, display: {
    adjust: ['position'], verify: ['layout', 'size', 'input', 'adaptation', 'appearance'], reason: '修改顶部目标位置',
  } };
  await putJson(repo, spec, change);
  await assert.rejects(reviseModule(binding), /production 返回 V2/);
  // 已确认的布局目标保持原值，仅修正工程还原并复验各项，不在 V3 改写生产目标。
  change.assessment.display = { adjust: [], verify: ['layout', 'size', 'position', 'input', 'adaptation', 'appearance'],
    reason: '按原稿修正运行位置，复验周围区域' };
  await putJson(repo, spec, change);
  await reviseModule(binding);
  const work = await prepareRuntimeReview(repo, workPath);
  assert.deepEqual(work.visual.targetProgressRef, initial.visual.targetProgressRef);
  assert.notDeepEqual(work.moduleRunRef, initial.moduleRunRef);
  const approved = await moduleDecision(repo, workPath, 'V4');
  assert.equal(check(approved).decision, 'APPROVED');
  // 旧决定先被当前轮次校验拦截。用有效决定单独检查错绑证据，避免前一道检查掩盖路径校验。
  assert.throws(() => check(rejected), /V4 需要当前版本的人工确认/);
  const mismatched = loadWork(repo, workPath);
  mismatched.evidenceRef = { path: await putJson(repo, 'other-run.json', { workItemId: work.workItemId }) };
  assert.throws(() => assertModuleDecision(repo, mismatched, 'V4', 'runtime-acceptance', approved), /须绑定当前 evidenceRef/);
  await putJson(repo, work.evidenceRef.path, { workItemId: work.workItemId, version: 3 });
  assert.equal(check(approved).decision, 'APPROVED');
});

test('阶段 4 只读取当前活动轮次，历史决定不进入卡片', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', stack: 'unity', id: 'style-history' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const directory = `${work.evidenceRoot}/stage4-style-reviews`;
  const key = projectReviewKey(repo, workPath);
  const proposalPath = await putJson(repo, 'review/proposal.json', { schemaVersion: '1.0' });
  const targetRef = await frozenReview(repo, proposalPath);
  const record = {
    schemaVersion: '1.0', stage: 4, kind: 'global-style', workItemId: work.workItemId,
    projectId: work.projectId, stack: work.stack, generation: '11111111-1111-4111-8111-111111111111',
    targetRef, basis: {}, decision: 'APPROVED',
    userMessageRef: 'codex-panel:22222222-2222-4222-8222-222222222222', userText: '已确认夜间低多边形风格',
    selectedId: 'low-poly:harbor-night',
  };
  const oldPath = await putJson(repo, `${directory}/decision-33333333-3333-4333-8333-333333333333.json`, record);
  await putJson(repo, `${directory}/decision-44444444-4444-4444-8444-444444444444.json`, { ...record, workItemId: 'different' });
  await putJson(repo, `${directory}/decision-55555555-5555-4555-8555-555555555555.json`, { ...record, kind: 'other' });
  const slot = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack,
    generation: '66666666-6666-4666-8666-666666666666', reviewRef: targetRef, basis: record.basis };
  const slotPath = `${directory}/active-global-style-${key}.json`;
  await putJson(repo, slotPath, slot);
  /** 通过公开阶段读取接口核对当前轮次。 */
  const list = () => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, workItemPath: workPath, stageId: 'foundation-engineering',
  }).reviews;
  const [active, dataReview] = list();
  assert.equal(list().length, 2);
  assert.equal(active.decision, 'PENDING');
  assert.equal(dataReview.kind, 'foundation-data');
  assert.equal(dataReview.decision, 'NOT_REQUIRED');

  // 当前决定仍由活动槽绑定并正常展示。
  await putJson(repo, slotPath, { ...slot, generation: record.generation, decisionRef: await frozenReview(repo, oldPath) });
  const resolved = list();
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].decision, 'APPROVED');
  assert.equal(resolved[0].historical, undefined);
});

test('新审阅确认后清理无引用旧决定，保留受引用和当前决定', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', stack: 'unity', id: 'style-cleanup' });
  const previous = process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
  process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
    else process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  const sourcePath = await putJson(repo, 'research/source.json', { observation: '目标清晰' });
  const source = { fileRef: await frozenReview(repo, sourcePath) };
  const researchPath = await putJson(repo, 'research/research.json', {
    schemaVersion: '1.0', projectId: work.projectId, stack: work.stack,
    productResearch: Object.fromEntries(['market', 'competitor', 'audience'].map((key) => [key, { source, finding: '目标清晰' }])),
    artReferences: [{ source, observation: '目标清晰', applicability: '突出目标' }],
  });
  let proposalPath = 'review/style.json';
  const proposal = {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack,
    visualResearchRef: await frozenReview(repo, researchPath),
    recommendedId: 'low-poly', reason: '低多边形适合球场',
  };
  /** 通过正常审阅工具创建真实决定和新轮次。 */
  const show = () => callStage4StyleReviewTool(repo, 'show_stage4_style_review', { workItemPath: workPath, proposalPath });
  const submit = (panel, values) => callStage4StyleReviewTool(repo, 'submit_stage4_style_review', { token: panel.token, ...values });
  const choice = { decision: 'APPROVED', selectedId: 'low-poly' };
  await putJson(repo, proposalPath, proposal);
  const first = await submit(await show(), choice);
  // 首轮清理结束后再构造旧记录，避免提前删除尚未写入引用的决定。
  await waitForReviewCleanup();
  const oldRecord = JSON.parse(await readFile(join(repo, first.decisionRef.path), 'utf8'));
  const directory = first.decisionRef.path.slice(0, first.decisionRef.path.lastIndexOf('/'));
  const protectedPath = await putJson(repo, `${directory}/decision-11111111-1111-4111-8111-111111111111.json`, {
    ...oldRecord, userMessageRef: 'codex-panel:11111111-1111-4111-8111-111111111111',
  });
  await putJson(repo, 'art/generation.json', { decisionRef: { path: protectedPath } });
  const messageId = 'codex-panel:aaaa1111-1111-4111-8111-111111111111';
  const messagePath = await putJson(repo, `${directory}/decision-aaaa1111-1111-4111-8111-111111111111.json`, {
    ...oldRecord, userMessageRef: messageId,
  });
  const linkedPath = await putJson(repo, `${directory}/decision-bbbb1111-1111-4111-8111-111111111111.json`, {
    ...oldRecord, userMessageRef: 'codex-panel:bbbb1111-1111-4111-8111-111111111111',
  });
  await putJson(repo, 'art/evidence.json', { userMessage: messageId.toUpperCase(), reference: linkedPath.toUpperCase() });
  const utfPath = await putJson(repo, `${directory}/decision-cccc1111-1111-4111-8111-111111111111.json`, {
    ...oldRecord, userMessageRef: 'codex-panel:cccc1111-1111-4111-8111-111111111111',
  });
  const utfConsumer = await putJson(repo, 'docs/Library/reference.json', {});
  await writeFile(join(repo, utfConsumer), Buffer.concat([
    Buffer.from([0xff, 0xfe]), Buffer.from(utfPath.toUpperCase(), 'utf16le'),
  ]));
  proposalPath = 'review/style-2.json';
  await putJson(repo, proposalPath, { ...proposal, reason: '第二轮方向' });
  const pending = await show();
  await readFile(join(repo, first.decisionRef.path));
  const rejected = await submit(pending, { decision: 'REJECTED', feedback: '调整照明' });
  await waitForReviewCleanup();
  await readFile(join(repo, first.decisionRef.path));
  // 项目根目录的缓存不保护旧决定，嵌套的 docs/Library 仍属于项目文档。
  await putJson(repo, 'temp/reference.json', { path: first.decisionRef.path });
  await putJson(repo, 'lIbRaRy/reference.json', { path: rejected.decisionRef.path });
  await putJson(repo, proposalPath, { ...proposal, reason: '第三轮方向' });
  const approved = await submit(await show(), choice);
  assert.equal(Object.hasOwn(approved, 'cleanup'), false);
  // 同步检查提交返回时的文件状态，避免异步读取让后台清理抢先执行。
  assert.ok(existsSync(join(repo, first.decisionRef.path)));
  await waitForReviewCleanup();
  await assert.rejects(readFile(join(repo, first.decisionRef.path)), { code: 'ENOENT' });
  await assert.rejects(readFile(join(repo, rejected.decisionRef.path)), { code: 'ENOENT' });
  await readFile(join(repo, protectedPath));
  await readFile(join(repo, messagePath));
  await readFile(join(repo, linkedPath));
  await readFile(join(repo, utfPath));
  await readFile(join(repo, approved.decisionRef.path));
});
