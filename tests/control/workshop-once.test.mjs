import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { createFixture, frozenReview, prepareExploration, putJson, readWork } from './controller-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';

const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));
const SHOW = 'show_app_workshop';

/** 重连用例只复用临时项目，进程内会话随连接关闭彻底释放。 */
async function workshop(t, fixture) {
  const { repo, workPath } = fixture ?? await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'once' });
  const child = spawn(process.execPath, [MCP, '--compact-tools'], {
    cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: join(repo, 'tabs'), WORKSHOP_DASHBOARD_DIR: join(repo, 'dashboards'),
      STAGE1_CONCEPT_REVIEW_TOKENS_DIR: join(repo, 'tokens'), STAGE5_REVIEW_TOKENS_DIR: join(repo, 'module-tokens') },
  });
  const exited = once(child, 'exit');
  /** 先确认前一进程退出，再由新的 MCP 连接接收旧卡请求。 */
  async function close() {
    child.stdin.end();
    const [code] = await exited;
    assert.equal(code, 0);
  }
  t.after(async () => {
    if (child.exitCode === null) await close();
    if (!fixture) await rm(repo, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let sequence = 0;
  /** 一次写入同批调用，按请求编号关联乱序响应，避免把并发开卡测试变成串行测试。 */
  async function batch(method, params) {
    const ids = new Set();
    for (const input of params) {
      ids.add(++sequence);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: sequence, method, params: input }) + '\n');
    }
    const results = [];
    while (ids.size) {
      const { value, done } = await lines.next();
      assert.equal(done, false, '工坊提前断开连接');
      const packet = JSON.parse(value);
      assert.ok(ids.delete(packet.id));
      assert.ifError(packet.error);
      results.push(packet.result);
    }
    return results;
  }
  /** 对话标识由宿主提供，不混入业务工具参数。 */
  async function call(name, args, meta) {
    return (await batch('tools/call', [{ name, arguments: args, _meta: meta }]))[0];
  }
  await batch('initialize', [{ protocolVersion: '2025-11-25' }]);
  return { target: { projectPath: repo, workItemPath: workPath }, call, batch, close };
}

/** 首次展示需要真实的工坊外层会话和可挂载资源。 */
function opened(result) {
  assert.ok(!result.isError, result.content[0].text);
  assert.match(result._meta.ui.resourceUri, /project-workshop\.html$/);
  assert.ok(result.structuredContent.editorSession);
  return result.structuredContent;
}

/** 同轮复用不再要求宿主挂载第二张卡片。 */
function reused(result) {
  assert.ok(!result.isError, result.content[0].text);
  assert.equal(result.structuredContent.reused, true);
  assert.equal(result._meta?.ui, undefined);
  assert.equal(result.structuredContent.editorSession, undefined);
}

test('独立产出可在工坊补人工分，重放、换稿或重复刷新都不能覆盖用户评价', async (t) => {
  const { target, call } = await workshop(t);
  const file = join(target.projectPath, 'concept.txt');
  await writeFile(file, '测试产出');
  const criteria = Array.from({ length: 4 }, () => ({ score: 1, reason: '场景待补充' }));
  criteria.push({ method: 'human', score: null, reason: '等待用户评价' });
  const args = { ...target, qualitySources: ['concept.txt'], quality: { items: [{ id: 'draft', label: '方案', rubric: 'concept', criteria }] } };
  const card = opened(await call(SHOW, args));
  const stageId = card.current.stageId;
  /** 产出读取沿用阶段详情，不为评分创建任何审阅。 */
  const read = async () => (await call('read_app_workshop_stage', { ...target, stageId })).structuredContent;
  const before = await read();
  assert.equal(before.reviews.length, 0);
  const key = before.outputQualities[0].quality.qualityKey;
  const request = { editorId: card.editorSession, workItemPath: target.workItemPath, key,
    id: 'draft', ratings: [{ index: 4, score: 2, reason: '预算合适' }] };
  const rated = await call('rate_workshop_output', request);
  assert.ok(!rated.isError, rated.content[0].text);
  assert.equal(rated.structuredContent.score, 6);
  assert.equal((await call('rate_workshop_output', request)).isError, true);
  reused(await call('refresh_app_workshop', args));
  assert.equal((await read()).outputQuality.score, 6);
  const improved = structuredClone(args);
  improved.quality.reassessKey = rated.structuredContent.qualityKey;
  for (const c of improved.quality.items[0].criteria.slice(0, 4)) {
    c.score = 1.8;
    c.reason = '复核本轮场景覆盖和操作依据';
  }
  const result = await call('refresh_app_workshop', improved);
  reused(result);
  const score = result.structuredContent.qualityChange;
  assert.equal(score.score, 9.2);
  assert.notEqual(score.qualityKey, improved.quality.reassessKey);
  const detail = await read();
  assert.equal(detail.outputQuality.score, score.score);
  assert.equal(detail.outputQualities[0].quality.items[0].criteria[4].score, 2);
  assert.equal((await call('refresh_app_workshop', improved)).isError, true);
  await writeFile(file, '修改后的产出');
  assert.equal((await read()).outputQuality.score, 9.2);
  assert.equal((await call('rate_workshop_output', { ...request, key: rated.structuredContent.qualityKey })).isError, true);
});

test('工坊评分绑定本稿，人工补分和快捷改进不会代签，换稿后旧请求失效', async (t) => {
  const { target, call } = await workshop(t);
  const meta = { 'codex/thread-id': 'quality', 'codex/turn-id': 'round-1' };
  const args = { ...target, review: 'stage1_concept_review', conceptText: '收集萤火，点亮山谷。' };
  const criteria = [2, 1, 2, 1, 1].map(score => ({ score, reason: '缺少场景对比' }));
  const item = { id: 'valley', label: '山谷', rubric: 'concept', criteria };
  const manual = { method: 'human', score: null, reason: '待用户核对' };
  const quality = { target: 9, items: [{ ...item, criteria: [manual, ...criteria.slice(1)] }] };
  const fake = { ...manual, score: 2, evidence: '代填' };
  assert.equal((await call(SHOW, { ...args, quality: { items: [{ ...item, criteria: [fake, ...criteria.slice(1)] }] } }, meta)).isError, true);
  const card = opened(await call(SHOW, { ...args, quality }, meta));
  assert.equal(card.reviewEntries[0].quality.score, null);
  assert.equal(card.stages[0].quality.scored, 0);
  const locate = { editorId: card.editorSession, workItemPath: target.workItemPath, reviewId: card.focusReviewId };
  const openedReview = await call('open_workshop_inline_review', locate, meta);
  const { snapshot, html } = openedReview.structuredContent;
  assert.match(html, /workshop_quality_action/);
  assert.equal(snapshot.quality.items[0].criteria[0].method, 'human');
  /** 使用和实际嵌入卡相同的受限转发入口。 */
  const act = input => call('call_workshop_inline_review', { editorId: snapshot.editorSession,
    name: 'workshop_quality_action', arguments: { token: snapshot.token, key: snapshot.qualityKey, ...input } }, meta);
  const optimize = { action: 'optimize', ids: ['valley'], target: 9 };
  assert.equal((await act(optimize)).isError, true);
  const rate = { action: 'rate', id: item.id, ratings: [{ index: 0, score: 1.5, reason: '需要更具体的人群说明' }] };
  const rated = await act(rate);
  assert.ok(!rated.isError, rated.content[0].text);
  const key = rated.structuredContent.qualityKey;
  assert.equal(rated.structuredContent.quality.score, 6.5);
  assert.equal((await act(rate)).isError, true);
  assert.equal((await act({ ...optimize, key, target: 6 })).isError, true);
  const request = await act({ ...optimize, key });
  assert.match(request.structuredContent.message, /\$app-score-to-target.*9\/10.*valley.*缺少场景对比/);
  assert.ok(request.structuredContent.message.includes(snapshot.historyId));
  const current = (await call('open_workshop_inline_review', locate, meta)).structuredContent.snapshot;
  assert.equal(current.quality.score, 6.5);
  assert.equal(current.decision, 'PENDING');
  reused(await call('refresh_app_workshop', { ...args, conceptText: '第二稿，加入登山者和山谷夜行的对比。', quality: { items: [item] } }, meta));
  assert.equal((await act({ ...optimize, key })).isError, true);
  const [entry] = (await call('read_app_workshop', target, meta)).structuredContent.reviewEntries;
  assert.equal(entry.quality.score, 7);
  assert.equal(entry.quality.previousScore, 6.5);
  const archived = await call('read_workshop_history', { ...target, recordId: snapshot.historyId }, meta);
  assert.equal(archived.structuredContent.record.qualityKey, key);
  assert.equal(archived.structuredContent.record.quality.items[0].score, 6.5);
  reused(await call('refresh_app_workshop', { ...args, conceptText: '第三稿，等待补充证据。' }, meta));
  assert.equal((await call('read_app_workshop', target, meta)).structuredContent.reviewEntries[0].quality, undefined);
});

test('失败不占首次展示，重复查看和换稿复用同一工坊，原卡可进入新稿', async (t) => {
  const { target, call, batch } = await workshop(t);
  const meta = { 'codex/thread-id': 'thread-a', 'codex/turn-id': 'turn-1' };
  const args = { ...target, review: 'stage1_concept_review', conceptText: '第一稿，沿山谷收集萤火。' };
  assert.equal((await call('refresh_app_workshop', target, meta)).isError, true);
  assert.equal((await call(SHOW, { ...args, manifestPath: 'wrong.json' }, meta)).isError, true);
  const first = opened(await call(SHOW, args, meta));
  /** 旧卡只读取后端登记的刷新序号，不主动触发再次开卡。 */
  async function refreshState(revision) {
    const state = await call('read_workshop_refresh', { editorId: first.editorSession, revision }, meta);
    assert.ok(!state.isError, state.content[0].text);
    return state.structuredContent;
  }
  reused(await call(SHOW, target, meta));
  assert.equal((await refreshState(0)).revision, 1);
  const conceptText = '第二稿，用萤火点亮整条山路。';
  const receipt = await call('refresh_app_workshop', { ...args, conceptText }, meta);
  reused(receipt);
  assert.equal(receipt.structuredContent.refreshEditorId, first.editorSession);
  assert.equal(receipt.structuredContent.refreshRevision, 2);
  assert.match(receipt.structuredContent.chatNotice, /新审阅.*刷新/);
  const updated = await refreshState(1);
  assert.equal(updated.changed, true);
  assert.equal(updated.revision, 2);
  const dashboard = await call('read_app_workshop', target, meta);
  const [entry] = dashboard.structuredContent.reviewEntries;
  assert.notEqual(entry.id, first.focusReviewId);
  assert.equal(updated.focusReviewId, entry.id);
  assert.equal(updated.workItemPath, target.workItemPath);
  const current = await call('open_workshop_inline_review', {
    editorId: first.editorSession, workItemPath: target.workItemPath, reviewId: entry.id,
  }, meta);
  assert.equal(current.structuredContent?.snapshot.conceptText, conceptText, current.content[0].text);
  // 同卡并发查询各自立即返回；之后的静默刷新由下一次查询读取。
  const request = { name: 'read_workshop_refresh', arguments: { editorId: first.editorSession, revision: 2 }, _meta: meta };
  for (const result of await batch('tools/call', [request, request])) {
    assert.deepEqual(result.structuredContent, { revision: 2, changed: false });
  }
  reused(await call('refresh_app_workshop', target, meta));
  assert.deepEqual(await refreshState(2), { revision: 3, changed: true, workItemPath: target.workItemPath });
  opened(await call(SHOW, { ...target, reopen: true }, meta));
  assert.deepEqual(await refreshState(3), { revision: 3, changed: false, retired: true });
  reused(await call(SHOW, target, meta));
  opened(await call(SHOW, target, { ...meta, 'codex/turn-id': 'turn-2' }));
  opened(await call(SHOW, target, { ...meta, 'codex/thread-id': 'thread-b' }));
});

test('没有宿主轮次时并发请求同一项目也只开一次，其他项目可各自首开', async (t) => {
  const { target, call, batch } = await workshop(t);
  const request = { name: SHOW, arguments: target };
  const responses = await batch('tools/call', [request, request]);
  assert.equal(responses.filter((response) => response._meta?.ui).length, 1);
  for (const response of responses) (response._meta?.ui ? opened : reused)(response);
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'other' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  opened(await call(SHOW, { projectPath: repo, workItemPath: workPath }));
  reused(await call(SHOW, target));
});

test('原卡查询可发现阶段推进和回退，首轮前的变更不遗漏，已消费的变更不重复刷新', async (t) => {
  const fixture = await createFixture({ type: 'PROJECT', id: 'stage-refresh' });
  const { repo, workPath } = fixture;
  const { target, call } = await workshop(t, fixture);
  // Windows 不能删除进程的当前工作目录，先执行夹具的关闭钩子再清理项目。
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const shown = opened(await call(SHOW, target));
  const poll = { ...target, editorId: shown.editorSession, revision: shown.refreshRevision };

  /** 被动通知只提示原卡重读总览，不携带新卡或自动进入审阅的指令。 */
  async function verifyNotice(response, previous, stageId) {
    assert.ok(!response.isError, response.content[0].text);
    const update = response.structuredContent;
    assert.equal(update.changed, true);
    assert.equal(update.revision, previous.revision + 1);
    assert.equal(typeof update.stageStamp, 'string');
    assert.notEqual(update.stageStamp, previous.stageStamp);
    assert.equal(update.focusReviewId, undefined);
    assert.equal(update.editorSession, undefined);
    assert.equal(response._meta?.ui, undefined);
    const dashboard = await call('read_app_workshop', target);
    assert.ok(!dashboard.isError, dashboard.content[0].text);
    assert.equal(dashboard.structuredContent.current.stageId, stageId);
    assert.equal(dashboard.structuredContent.stageStamp, update.stageStamp);
    return update;
  }

  // 模拟外部控制器在卡片挂载至首次查询之间已经推进阶段。
  const advanced = { ...work, stageId: 'requirements-scope', revision: work.revision + 1 };
  await atomicWriteJson(repo, workPath, advanced);
  const first = await verifyNotice(await call('read_workshop_refresh', poll),
    { revision: poll.revision, stageStamp: shown.stageStamp }, advanced.stageId);

  const query = { ...poll, revision: first.revision };
  assert.deepEqual((await call('read_workshop_refresh', query)).structuredContent, { revision: first.revision, changed: false });
  await atomicWriteJson(repo, workPath, { ...work, revision: advanced.revision + 1 });
  await verifyNotice(await call('read_workshop_refresh', query), first, work.stageId);
});

test('原工坊在工作项未推进时也能收到子卡落盘的审阅决定，无需额外调用刷新工具', { timeout: 15000 }, async (t) => {
  const { target, call } = await workshop(t);
  const before = await readWork(target.projectPath, target.workItemPath);
  const shown = opened(await call(SHOW, { ...target, review: 'stage1_concept_review', conceptText: '穿过山谷，收集萤火。' }));
  const editorId = shown.editorSession;
  const child = await call('open_workshop_inline_review', { ...target, editorId, reviewId: shown.focusReviewId });
  const { token, editorSession } = child.structuredContent.snapshot;
  const submitted = await call('call_workshop_inline_review', { editorId: editorSession, name: 'submit_stage1_concept_review',
    arguments: { token, decision: 'APPROVED' } });
  assert.equal(submitted.structuredContent?.decision, 'APPROVED', submitted.content[0].text);
  assert.deepEqual(await readWork(target.projectPath, target.workItemPath), before);
  // 决定已写入时，直接按磁盘版本报告变化。
  const update = await call('read_workshop_refresh', { ...target, editorId, revision: shown.refreshRevision });
  assert.equal(update.structuredContent.changed, true);
  assert.equal(update.structuredContent.revision, shown.refreshRevision + 1);
  assert.notEqual(update.structuredContent.stageStamp, shown.stageStamp);
  const refreshed = await call('read_app_workshop', target);
  assert.equal(update.structuredContent.stageStamp, refreshed.structuredContent.stageStamp);
  assert.ok(!refreshed.structuredContent.reviewEntries.some((entry) => entry.id === shown.focusReviewId && entry.openable));
  const again = await call('refresh_app_workshop', { ...target, review: 'stage1_concept_review', conceptText: '穿过山谷，收集萤火。' });
  assert.equal(again.structuredContent?.reused, true, again.content[0].text);
  assert.deepEqual(again.structuredContent.decisionRef, submitted.structuredContent.decisionRef);
  assert.equal(again.structuredContent.focusReviewId, undefined);
  assert.equal(again.structuredContent.continuationReceipt, undefined);
});

test('立项卡回执超时后可回读并原样重试，冲突提交不得复用，同路径编辑保持旧回执', { timeout: 15000 }, async (t) => {
  const { target, call, batch } = await workshop(t);
  const read = 'read_project_review_submission';
  const submit = 'submit_stage1_concept_review';
  const [{ tools }] = await batch('tools/list', [{}]);
  assert.ok(!tools.some((tool) => tool.name === read));
  const conceptPath = 'concept.md';
  await writeFile(join(target.projectPath, conceptPath), '穿过山谷，收集萤火。');
  const shown = opened(await call(SHOW, { ...target, review: 'stage1_concept_review', conceptPath }));
  const child = await call('open_workshop_inline_review', { ...target, editorId: shown.editorSession, reviewId: shown.focusReviewId });
  assert.ok(!child.isError, child.content[0].text);
  const snapshot = child.structuredContent.snapshot;
  const { token, editorSession, reviewVersion } = snapshot;
  /** 原卡只持有本轮令牌，恢复时不传入首次提交的任何回执字段。 */
  const invoke = (name, args = {}) => call('call_workshop_inline_review', { editorId: editorSession, name, arguments: { token, ...args } });
  const pending = await invoke(read);
  assert.ok(!pending.isError, pending.content[0].text);
  assert.ok(token && reviewVersion);
  assert.equal(pending.structuredContent.token, token);
  assert.equal(pending.structuredContent.reviewVersion, reviewVersion);
  assert.equal(pending.structuredContent.decision, 'PENDING');
  assert.equal(pending.structuredContent.workshopContinuation, undefined);

  // 回读紧跟首次提交发出，即使原操作仍在落盘，也只能拿到同一份已登记的决定。
  const input = { decision: 'REJECTED', feedback: '补充萤火的用途。' };
  const [saved, concurrent] = await batch('tools/call', [submit, read].map((name) => ({
    name: 'call_workshop_inline_review', arguments: { editorId: editorSession, name, arguments: { token, ...(name === submit && input) } },
  })));
  assert.ok(!saved.isError, saved.content[0].text);
  const { decisionRef, workshopContinuation } = saved.structuredContent;
  assert.ok(decisionRef?.path && workshopContinuation?.requestId);
  /** 反复回读、重提和冲突后的结果必须指向同一份正式决定与同一次续作。 */
  function verifyReceipt(result) {
    assert.ok(!result.isError, result.content[0].text);
    const receipt = result.structuredContent;
    assert.equal(receipt.decision, input.decision);
    assert.equal(receipt.feedback, input.feedback);
    assert.deepEqual(receipt.decisionRef, decisionRef);
    assert.equal(receipt.workshopContinuation.requestId, workshopContinuation.requestId);
    assert.equal(receipt.workshopContinuation.projectPath, snapshot.projectPath);
    assert.equal(receipt.workshopContinuation.workItemPath, snapshot.workItemPath);
  }
  verifyReceipt(concurrent);
  verifyReceipt(await invoke(read));
  assert.equal((await invoke(read, { token: 'other' })).isError, true);
  assert.equal((await invoke(read, { decision: 'APPROVED' })).isError, true);
  assert.equal((await invoke('read_stage5_submission')).isError, true);
  verifyReceipt(await invoke(submit, input));
  assert.equal((await invoke(submit, { ...input, feedback: '改成白天。' })).isError, true);
  assert.equal((await invoke(submit, { decision: 'APPROVED' })).isError, true);
  verifyReceipt(await invoke(read));
  await writeFile(join(target.projectPath, conceptPath), '用萤火点亮山路。');
  verifyReceipt(await invoke(read));
});

/** 重连与回读都使用绑定当前模块方案的正式清单，保证两次打开核对的是同一份材料。 */
async function preparePageReview(repo, workPath) {
  await prepareExploration(repo, workPath);
  const work = { ...await readWork(repo, workPath), globalState: 'PROPOSAL' };
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'approval/feature.json', moduleCardPlanFixture('submit', '模块功能方案')));
  await putJson(repo, workPath, work);
  const { item } = await createModuleDiagramFixture(repo);
  item.artifacts.push(work.visual.modulePlanRef);
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'module-plan',
    reviewId: 'module', title: '模块方案', mode: 'all', items: [item] };
  const manifestPath = await putJson(repo, 'approval/input.json', manifest);
  return { manifest, manifestPath };
}

test('卡内提交回读复用已登记的决定和续作，拒绝跨令牌和未提交的请求', async (t) => {
  const fixture = await createFixture({ type: 'PAGE' });
  const { repo, workPath } = fixture;
  const { call, target } = await workshop(t, fixture);
  // Windows 要先关闭以临时项目为当前目录的服务进程。
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { manifest, manifestPath } = await preparePageReview(repo, workPath);
  const shown = opened(await call(SHOW, { ...target, review: 'stage5_review', manifestPath }));
  const child = await call('open_workshop_inline_review', { ...target, editorId: shown.editorSession, reviewId: shown.focusReviewId });
  const { editorSession, token } = child.structuredContent.snapshot;
  /** 所有请求都经过同一个已授权的真实子会话。 */
  const invoke = (name, args = {}) => call('call_workshop_inline_review', { editorId: editorSession, name, arguments: { token, ...args } });
  const read = 'read_stage5_submission';
  assert.equal((await invoke(read)).isError, true);
  const saved = await invoke('submit_stage5_review', { decision: 'REJECTED', feedback: '调整模块' });
  assert.ok(!saved.isError, saved.content[0].text);
  assert.equal((await invoke('read_project_review_submission')).isError, true);
  assert.equal((await invoke(read, { token: 'other' })).isError, true);
  const recovered = await invoke(read);
  assert.ok(!recovered.isError, recovered.content[0].text);
  assert.equal(recovered.structuredContent.feedback, '调整模块');
  assert.deepEqual(recovered.structuredContent.decisionRef, saved.structuredContent.decisionRef);
  assert.equal(recovered.structuredContent.workshopContinuation.projectPath, child.structuredContent.snapshot.projectPath);
  assert.equal(recovered.structuredContent.workshopContinuation.workItemPath, child.structuredContent.snapshot.workItemPath);
  assert.equal(recovered.structuredContent.workshopContinuation.requestId, saved.structuredContent.workshopContinuation.requestId);
  await putJson(repo, manifestPath, { ...manifest, title: '下一版方案' });
  const current = (await invoke(read)).structuredContent;
  assert.deepEqual(current.decisionRef, saved.structuredContent.decisionRef);
  assert.equal(current.feedback, '调整模块');
  // 已退回的意见保留至下一次显式送审，普通文案编辑不清空原决定。
  const overview = await call('read_app_workshop_stage', { ...target, stageId: 'scene-production', moduleOverview: true });
  const row = overview.structuredContent.moduleOverview.find(row => row.workItemPath === workPath);
  assert.equal(row.reviews[0].decision, 'REJECTED');
});

test('模块方案重启后按原入口恢复，已换代的模块稿不能复用旧卡', async (t) => {
  const fixture = await createFixture({ type: 'PAGE' });
  const { repo, workPath } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { manifestPath } = await preparePageReview(repo, workPath);
  const first = await workshop(t, fixture);
  const meta = { threadId: 'module' };
  const shown = opened(await first.call(SHOW, { ...first.target, review: 'stage5_review', manifestPath }, meta));
  const args = { ...first.target, editorId: shown.editorSession, reviewId: shown.focusReviewId };
  const original = await first.call('open_workshop_inline_review', args, meta);
  assert.ok(!original.isError, original.content[0].text);
  await first.close();
  const next = await workshop(t, fixture);
  const resumed = await next.call('open_workshop_inline_review', args, meta);
  assert.ok(!resumed.isError, resumed.content[0].text);
  assert.equal(resumed.structuredContent.snapshot.reconnectKey, original.structuredContent.snapshot.reconnectKey);
  await next.close();
  const current = await readWork(repo, workPath);
  // 模块重置以证据目录区分轮次，reviewRound 由总览计算，不是工作项输入字段。
  await putJson(repo, workPath, { ...current, evidenceRoot: current.evidenceRoot + '-next' });
  const last = await workshop(t, fixture);
  const retired = await last.call('open_workshop_inline_review', args, meta);
  await last.close();
  assert.equal(retired.isError, true);
});

test('数值工作台直接从本地制作源恢复，无需缓存原会话', async (t) => {
  const fixture = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'balance-reconnect' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  await writeFile(join(fixture.repo, 'balance-source.md'), '# 关卡节奏\n玩家完成十关，每关获得金币。\n');
  const first = await workshop(t, fixture);
  const meta = { threadId: 'balance' };
  const shown = opened(await first.call(SHOW, { projectPath: fixture.repo, review: 'game_balance',
    modelPath: 'balance.json', gddPath: 'balance-source.md' }, meta));
  const { modelPath, gddPath } = shown.reviewEntries.find((entry) => entry.id === shown.focusReviewId).balanceSource;
  const args = { projectPath: fixture.repo, editorId: shown.editorSession, workItemPath: '@project',
    reviewId: shown.focusReviewId, modelPath, gddPath };
  const before = (await first.call('open_workshop_inline_review', args, meta)).structuredContent.snapshot;
  await first.close();
  await assert.rejects(access(join(fixture.repo, 'dashboards')), { code: 'ENOENT' });
  const next = await workshop(t, fixture);
  const poll = await next.call('read_workshop_refresh', { ...first.target, editorId: shown.editorSession, revision: 0 }, meta);
  assert.deepEqual(poll.structuredContent, { revision: 1, changed: true, reconnected: true });
  const result = await next.call('open_workshop_inline_review', args, meta);
  assert.ok(!result.isError, result.content[0].text);
  const after = result.structuredContent.snapshot;
  assert.equal(after.reconnectKey, before.reconnectKey);
  assert.notEqual(after.token, before.token);
  const preview = await next.call('call_workshop_inline_review', { editorId: after.editorSession,
    name: 'preview_game_balance', arguments: { token: after.token, model: after.model } }, meta);
  assert.ok(preview.structuredContent?.candidate, preview.content[0].text);
  await next.close();
});

test('无凭据重连可更换对话和连接编号，按项目区分同名工作项，不重放提交', async (t) => {
  const fixture = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'recover' });
  const other = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'recover' });
  t.after(async () => {
    for (const { repo } of [fixture, other]) await rm(repo, { recursive: true, force: true });
  });
  const first = await workshop(t, fixture);
  const meta = { threadId: 'original', turnId: 'before' };
  const input = { ...first.target, review: 'stage1_concept_review', conceptText: '雨夜巡逻，寻找遗失的地图。' };
  const a = opened(await first.call(SHOW, input, meta));
  const b = opened(await first.call(SHOW, { ...input, projectPath: other.repo, workItemPath: other.workPath, conceptText: '另一项目。' }, meta));
  const request = { ...first.target, editorId: a.editorSession, reviewId: a.focusReviewId };
  const poll = { ...first.target, editorId: a.editorSession, revision: 7 };
  const child = (await first.call('open_workshop_inline_review', request, meta)).structuredContent.snapshot;
  await first.close();
  await assert.rejects(access(join(fixture.repo, 'dashboards')), { code: 'ENOENT' });
  const next = await workshop(t, fixture);
  const missing = await next.call('call_workshop_inline_review', {
    editorId: child.editorSession, name: 'read_stage5_review_image', arguments: {}
  }, meta);
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent?.inlineSessionMissing, true, missing.content[0].text);
  const wrong = { ...request, projectPath: other.repo, editorId: b.editorSession };
  assert.equal((await next.call('open_workshop_inline_review', wrong, meta)).isError, true);
  const second = await next.call('open_workshop_inline_review', { ...wrong, reviewId: b.focusReviewId }, meta);
  assert.equal(second.structuredContent?.snapshot.conceptText, '另一项目。', second.content[0].text);
  const result = await next.call('open_workshop_inline_review', request, meta);
  assert.equal(result.structuredContent?.snapshot.conceptText, input.conceptText, result.content[0].text);
  assert.equal(result.structuredContent.snapshot.decision, 'PENDING');
  assert.equal((await next.call('open_workshop_inline_review', request, { threadId: 'other' })).structuredContent.snapshot.decision, 'PENDING');
  const resumed = (await next.call('read_workshop_refresh', poll, meta)).structuredContent;
  assert.deepEqual(resumed, { revision: 8, changed: true, reconnected: true });
  assert.deepEqual((await next.call('read_workshop_refresh', { ...poll, revision: 8 }, meta)).structuredContent,
    { revision: 8, changed: false });
  assert.equal(result.structuredContent.snapshot.reconnectKey, child.reconnectKey);
  reused(await next.call('refresh_app_workshop', { ...input, conceptText: '替换为新方案。' }, meta));
  assert.equal((await next.call('read_workshop_refresh', { ...poll, revision: 8 }, meta)).structuredContent.revision, 9);
  assert.equal((await next.call('open_workshop_inline_review', request, meta)).isError, true);
  opened(await next.call(SHOW, { ...next.target, reopen: true }, meta));
  assert.equal((await next.call('open_workshop_inline_review', request, meta)).isError, true);
  await next.close();
  const last = await workshop(t, fixture);
  const fresh = { ...first.target, revision: 7 };
  assert.deepEqual((await last.call('read_workshop_refresh', fresh, { threadId: 'new' })).structuredContent,
    { revision: 8, changed: true, reconnected: true });
  const current = (await last.call('read_app_workshop', first.target)).structuredContent.reviewEntries.find((entry) => entry.openable);
  const updated = await last.call('open_workshop_inline_review', { ...first.target, reviewId: current.id });
  assert.equal(updated.structuredContent?.snapshot.conceptText, '替换为新方案。', updated.content[0].text);
  const noId = await last.call('open_workshop_inline_review', { projectPath: other.repo, workItemPath: other.workPath, reviewId: b.focusReviewId });
  assert.equal(noId.structuredContent?.snapshot.conceptText, '另一项目。', noId.content[0].text);
  await last.close();
});

test('同稿复评原子写回，刷新回执、原卡、阶段和历史同步，过期键不能改分或新建审阅', async t => {
  const { target, call } = await workshop(t);
  const stageId = 'commercial-initiation';
  const args = { ...target, review: 'stage1_concept_review', conceptText: '夜行路线与沿途的灯光。' };
  /** 五维同一量表重评，只改有证据的四个维度，保留用户在原卡的判断。 */
  const grade = score => ({ target: 9, items: [{ id: 'path', label: '路线', rubric: 'concept',
    criteria: [{ method: 'human', score: null, reason: '由用户判断' },
      ...Array.from({ length: 4 }, () => ({ score, reason: '已逐项复验路线说明' }))] }] });
  const card = opened(await call(SHOW, { ...args, quality: grade(1) }));
  const locate = { editorId: card.editorSession, workItemPath: target.workItemPath, reviewId: card.focusReviewId };
  const before = (await call('open_workshop_inline_review', locate)).structuredContent.snapshot;
  const rated = await call('call_workshop_inline_review', { editorId: before.editorSession,
    name: 'workshop_quality_action', arguments: { token: before.token, action: 'rate', key: before.qualityKey,
      id: 'path', ratings: [{ index: 0, score: 1.5, reason: '路线明确' }] } });
  assert.equal(rated.structuredContent.quality.score, 5.5);
  const quality = { ...grade(2), reassessKey: rated.structuredContent.qualityKey };
  const updated = await call('refresh_app_workshop', { ...target, quality });
  reused(updated);
  const change = updated.structuredContent.qualityChange;
  assert.equal(change.score, 9.5);
  assert.equal(change.historyId, before.historyId);
  assert.notEqual(change.qualityKey, quality.reassessKey);
  assert.equal(change.items, undefined);
  const notice = (await call('read_workshop_refresh', { ...target, editorId: card.editorSession,
    revision: 0, noticeOnly: true })).structuredContent;
  assert.deepEqual(notice.qualityChange, change);
  assert.equal(notice.focusReviewId, undefined);
  assert.equal((await call('refresh_app_workshop', { ...target, quality })).isError, true);
  assert.equal((await call('refresh_app_workshop', { ...args, conceptText: '不得创建新稿', quality })).isError, true);
  const next = (await call('open_workshop_inline_review', locate)).structuredContent.snapshot;
  assert.equal(next.historyId, before.historyId);
  assert.equal(next.qualityKey, change.qualityKey);
  assert.equal(next.quality.score, 9.5);
  assert.equal(next.quality.items[0].criteria[0].reason, '路线明确');
  assert.equal(next.decision, 'PENDING');
  const dashboard = (await call('read_app_workshop', target)).structuredContent;
  assert.equal(dashboard.stages.find(stage => stage.id === stageId).quality.score, 9.5);
  assert.equal(dashboard.reviewEntries[0].quality.score, 9.5);
  const history = (await call('read_workshop_history', target)).structuredContent;
  assert.equal(history.total, 1);
  assert.equal(history.records[0].quality.score, 9.5);
  const archived = (await call('read_workshop_history', { ...target, recordId: before.historyId })).structuredContent;
  assert.equal(archived.record.qualityKey, change.qualityKey);
  assert.equal(archived.record.quality.score, 9.5);
});
