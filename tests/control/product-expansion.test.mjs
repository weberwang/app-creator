import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeFixture } from './stage3-route-fixture.mjs';
import { miningChoice, miningPlan } from './stage2-gdd-fixture.mjs';
import { put, putJson } from './controller-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { productReviewSource } from '../../skills/app-workflow-control/scripts/runtime/product-spec-review.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { initializeWork, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertRequirementExploration, exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { v0ReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/v0-review.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { PROJECT_WORKSHOP_UI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 从产品定位签署后开始。独立的写入函数允许模拟两个窗口竞争同一版本。 */
async function setup(t, stack) {
  const { repo, workPath, scope, briefPath, approve } = await routeFixture(t, stack, { beforeIdeas: true });
  const work = loadWork(repo, workPath);
  const game = stack === 'phaser';
  const target = { repo, workItem: workPath };
  const args = { projectPath: repo, workItemPath: workPath, projectId: work.projectId };
  /** 默认使用一次真实读取的版本，也允许调用方指定已过期的版本。 */
  async function run(input) {
    if (!input) return productExpansion(target);
    const before = await productExpansion(target);
    return productExpansion({ ...target, input: { version: before.version, ...input } });
  }
  return { repo, workPath, briefPath, game, target, args, work, run, approve,
    show: () => callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, briefPath,
      kind: game ? 'gdd-game-loop' : 'prd-user-journey' }) };
}

for (const stack of ['phaser', 'flutter']) {
  test(stack + ' 工坊登记请求后由 CLI 追加联想，确认只交接手动勾选，复核签署来源', async t => {
    const { repo, workPath, run, args, show, game, briefPath } = await setup(t, stack);
    const original = await readFile(join(repo, 'docs/product.md'));
    const initial = await run();
    assert.equal(initial.status, 'missing');
    assert.match(initial.instruction, /输入.*跳过/);
    assert.equal(inspect({ repo, workItem: workPath }).metadata.productExpansion.status, 'missing');
    await assert.rejects(show(), /创意拓展/);
    // 在真实顺序中，定位之后可能还没有任何核心流程、范围或原型正文。
    const position = productReviewSource(game ? 'gdd-positioning' : 'prd-positioning', original.toString('utf8'), { path: briefPath });
    await put(repo, briefPath, position.text);
    const target = { ...args, version: initial.version };
    const text = game ? '锁链锁住、倒计时' : '按日期归档、多人共享';
    await withWorkshopMcp(repo, async call => {
      const board = (await call('read_product_expansion', args)).structuredContent;
      assert.equal(board.version, initial.version);
      assert.equal(board.productRef, undefined);
      const query = { ...target, request: { mode: 'input', text } };
      assert.ok((await call('request_product_expansion', { ...query, projectId: 'other' })).isError);
      const sent = await call('request_product_expansion', query);
      assert.ok(!sent.isError, sent.content[0].text);
      const pending = sent.structuredContent;
      assert.equal(pending.request.text, text);
      assert.ok(!pending.instruction.includes(text));
      assert.equal((await run()).productRef.path, initial.productRef.path);
      assert.ok((await call('confirm_product_expansion', { ...target, version: pending.version })).isError);
      const spec = await putJson(repo, 'fixtures/expand.json', { action: 'generate', version: pending.version,
        groups: [{ id: 'features', title: game ? '解谜机关' : '任务整理' }], ideas: [
          { id: 'first', groupId: 'features', title: game ? '锁链' : '日期归档', source: 'user', description: '用户明确要求的能力' },
          { id: 'second', groupId: 'features', title: game ? '倒计时' : '多人共享', source: 'user', description: '暂时不采用的内容' },
          { id: 'extra', groupId: 'features', title: game ? '冰冻' : '自定义标签', source: 'ai', description: '额外创意' },
        ] });
      const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
      const result = JSON.parse(execFileSync(process.execPath, [cli, 'expand-product', '--repo', repo,
        '--work-item', workPath, '--spec', spec], { encoding: 'utf8', windowsHide: true }));
      const review = result.metadata.productExpansion;
      assert.deepEqual(review.ideas.map(row => row.selected), [true, true, false]);
      const payload = { ...target, version: review.version, draft: { edits: [
        { id: 'first', description: '保留人工修改' }, { id: 'second', selected: false }, { id: 'extra', selected: true },
      ] } };
      const saved = await call('save_product_expansion_draft', payload);
      assert.ok(!saved.isError, saved.content[0].text);
      const current = saved.structuredContent;
      assert.ok((await call('save_product_expansion_draft', payload)).isError);
      assert.ok((await call('confirm_product_expansion', { ...target, version: current.version, ideas: [] })).isError);
      assert.deepEqual((await call('read_product_expansion', args)).structuredContent.ideas, current.ideas);
      const approved = await call('confirm_product_expansion', { ...target, version: current.version });
      assert.ok(!approved.isError, approved.content[0].text);
      assert.equal(approved.structuredContent.status, 'confirmed');
    });
    const current = await run();
    assert.deepEqual(current.scope.ideas.map(idea => idea.id), ['first', 'extra']);
    assert.equal(current.scope.ideas[0].description, '保留人工修改');
    assert.equal(current.scope.ideas[0].moduleIds, undefined);
    const product = await readFile(join(repo, briefPath), 'utf8');
    assert.ok(product.startsWith(position.text));
    assert.doesNotMatch(product, /## 完整游戏循环|## 完整用户流程/);
    assert.match(product, /## 已选创意[\s\S]*保留人工修改[\s\S]*额外创意/);
    assert.doesNotMatch(product, /暂时不采用的内容|idea:first/);
    // 代理补齐其余正式章节时保留原定位和已选内容，不会再要求确认同一轮创意。
    await put(repo, briefPath, original.toString('utf8') + product.slice(position.text.length));
    const review = await show();
    assert.match(review.reviewText, /## 已选创意[\s\S]*保留人工修改/);
    await run({ action: 'reopen' });
    await assert.rejects(show(), /创意拓展/);
    // 显式重开取消创意确认，尚未完成时也不能通过旧卡提交。
    const submission = { token: review.token, decision: 'APPROVED' };
    await assert.rejects(callStage2ReviewTool(repo, 'submit_stage2_review', submission), /创意拓展/);
    await run({ action: 'draft', draft: { edits: [{ id: 'first', description: '补充后的规则' }] } });
    await run({ action: 'confirm', userMessageRef: '重新确认创意' });
    const updated = await readFile(join(repo, briefPath), 'utf8');
    assert.equal(updated.match(/## 已选创意/gu).length, 1);
    assert.match(updated, /补充后的规则/);
    assert.doesNotMatch(updated, /保留人工修改/);
    const submitted = await callStage2ReviewTool(repo, 'submit_stage2_review', submission);
    assert.equal(submitted.decision, 'APPROVED');
    assert.equal(submitted.reviewVersion, review.reviewVersion);
    assert.match(submitted.reviewText, /补充后的规则/);
    await put(repo, briefPath, updated.replace('补充后的规则', '未确认的改写'));
    await assert.rejects(show(), /已选创意/);
    await run({ action: 'reopen' });
    await assert.rejects(run({ action: 'skip', userMessageRef: '不保留本次创意' }), /另外编辑/);
    assert.match(await readFile(join(repo, briefPath), 'utf8'), /未确认的改写/);
    assert.equal((await run()).status, 'review');
    await put(repo, briefPath, updated);
    await run({ action: 'skip', userMessageRef: '明确清空原选择' });
    assert.doesNotMatch(await readFile(join(repo, briefPath), 'utf8'), /已选创意|补充后的规则/);
  });
}

test('真实工坊可直接跳过，跳过不改产品原稿，不能直接覆盖决定', async t => {
  const { run, repo, args, show, briefPath } = await setup(t, 'flutter');
  const bytes = await readFile(join(repo, briefPath));
  const original = await run();
  await withWorkshopMcp(repo, async call => {
    const result = await call('confirm_product_expansion', { ...args, version: original.version, skip: true });
    assert.ok(!result.isError, result.content[0].text);
    assert.equal(result.structuredContent.skipped, true);
  });
  assert.deepEqual((await run()).scope.ideas, []);
  assert.deepEqual(await readFile(join(repo, briefPath)), bytes);
  await assert.rejects(run({ action: 'request', request: { mode: 'free' } }), /已确认/);
  assert.ok((await show()).token);
});

test('并发编辑按版本串行，旧档案不作为输入，原地修订保留请求，换路径隔离请求', async t => {
  const { run, repo, briefPath, approve } = await setup(t, 'phaser');
  const source = { identity: (await run()).sourceId };
  const path = '.workflow-control/product-expansion/' + source.identity + '.json';
  await putJson(repo, path, { identity: source.identity, decision: { plan: 'rich' } });
  const original = await readFile(join(repo, path));
  const start = await run();
  assert.equal(start.status, 'missing');
  const requests = await Promise.allSettled(['free', 'more'].map(mode =>
    run({ action: 'request', version: start.version, request: { mode } })));
  assert.equal(requests.filter(row => row.status === 'fulfilled').length, 1);
  assert.deepEqual(await readFile(join(repo, path)), original);
  const document = await readFile(join(repo, briefPath), 'utf8');
  const revised = document.replace('产品定位与体验目标的具体方案', '新的定位');
  const pending = await run();
  await put(repo, briefPath, revised);
  assert.deepEqual(await run(), pending);
  const otherPath = await put(repo, 'docs/other-product.md', revised);
  await approve(2, { kind: 'gdd-positioning', briefPath: otherPath }, miningChoice);
  const changed = await run();
  assert.notEqual(changed.sourceId, start.sourceId);
  assert.equal(changed.request, undefined);
});

test('同一 PRD 原地修订保留创意决定，显式重开后阻止送审和旧窗口覆盖', async t => {
  const { run, repo, briefPath, show } = await setup(t, 'flutter');
  await run({ action: 'request', request: { mode: 'free' } });
  await run({ action: 'generate', groups: [{ id: 'lists', title: '清单管理' }], ideas: [
    { id: 'sort', groupId: 'lists', title: '清单排序', description: '按日期排列清单。', source: 'ai' },
  ] });
  await run({ action: 'draft', draft: { edits: [], additions: [{ groupId: 'lists', title: '共享清单' }] } });
  const old = await run({ action: 'confirm', userMessageRef: '同意共享清单' });
  const document = await readFile(join(repo, briefPath), 'utf8');
  await put(repo, briefPath, document.replace('处理待办', '协同处理家庭待办'));
  assert.deepEqual(await run(), old);
  assert.match((await show()).reviewText, /共享清单/);
  const draft = await run({ action: 'reopen' });
  assert.equal(draft.status, 'review');
  assert.equal(draft.replacing, true);
  const shared = draft.ideas.find(idea => idea.title === '共享清单');
  assert.equal(shared.selected, true);
  assert.equal(shared.groupId, 'lists');
  await assert.rejects(show(), /创意拓展/);
  await assert.rejects(run({ action: 'reopen', version: old.version }), /创意已变化/);
  await run({ action: 'draft', draft: { edits: [{ id: shared.id, title: '家庭清单' }] } });
  await run({ action: 'confirm', userMessageRef: '确认家庭清单' });
  const updated = await readFile(join(repo, briefPath), 'utf8');
  assert.equal(updated.match(/## 已选创意/gu).length, 1);
  assert.match(updated, /协同处理家庭待办/);
  assert.match((await show()).reviewText, /家庭清单/);
});

test('正式资源只装配轻量创意清单和工坊交接客户端', async () => {
  const result = await readAppWorkshopResource(PROJECT_WORKSHOP_UI.resourceUri, { sharedCardClient: true });
  const html = result.contents[0].text;
  assert.match(html, /id="workshop-expansion"/);
  for (const name of ['mountWorkshopExpansion', 'request_product_expansion', 'save_product_expansion_draft', 'confirm_product_expansion']) {
    assert.ok(html.includes(name));
  }
  assert.doesNotMatch(html, /createExpansionCanvas|createExpansionSelection|产品全景拓展与首版规划/);
});

test('阶段 3 与 V0 只读正式需求和模块职责，不依赖创意草稿或分工注释', async t => {
  const { repo, workPath, scope, advance } = await routeFixture(t, 'phaser', { ideas: [
    { id: 'history', title: '个人回顾', description: '对照最近一次记录' },
  ] });
  const architecturePath = await put(repo, 'docs/architecture.md', miningPlan);
  const target = { repo, workItem: workPath };
  assert.equal(inspect(target).metadata.productExpansion, undefined);
  await assert.rejects(productExpansion(target), /阶段 2/);
  const card = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  await advance(await callStage3ReviewTool(repo, 'submit_stage3_review', { token: card.token, decision: 'APPROVED' }));
  const init = await initializeWork({ repo, args: { id: 'orders', type: 'MODULE', stack: 'phaser', objective: '查看订单变动' } });
  const workItem = init.metadata.workItemPath;
  const work = loadWork(repo, workItem);
  const args = { repo, workItem, loadWork };
  const analysis = { action: 'analyze', flow: ['查看结果', '返回订单'], analysis: '沿用已确认的对照设计',
    recommendation: '在订单页细化首次无记录状态', assistantMessageRef: '已展示订单模块的差异' };
  /** 每次按实际版本写入，确保错误来自归属判断。 */
  async function update(row, scope = 'module') {
    const current = await exploreRequirements({ ...args, scope });
    const basisVersion = current.metadata.requirementExploration[scope].basisVersion;
    const spec = await putJson(repo, 'fixtures/module-only.json', { ...row, basisVersion });
    return (await exploreRequirements({ ...args, scope, spec })).metadata.requirementExploration;
  }
  const initial = init.metadata.requirementExploration;
  assert.equal(initial.project.state, 'inherited');
  assert.equal(initial.module.inherited, undefined);
  assert.equal(initial.productExpansion, undefined);
  assert.equal(initial.module.playDepthRequired, undefined);
  assert.throws(() => assertRequirementExploration(repo, work), /当前模块/);
  await assert.rejects(update(analysis, 'project'), /只读/);
  const settled = await update(analysis);
  assert.equal(settled.module.state, 'settled');
  assert.doesNotThrow(() => assertRequirementExploration(repo, work));
  const detail = { id: 'M-1', title: '首次无记录', design: '首次隐藏对比列', decisionType: 'suggestion',
    priority: 'recommended', benefit: '避免误读', cost: '一个状态', impact: '仅订单页',
    delta: { kind: 'deepen', reason: '原设计没有明确首局行为' } };
  /** 展示一项待确认差异。 */
  const propose = change => update({ ...analysis, action: 'propose', proposals: [{ ...detail, ...change }] });
  for (const delta of [undefined, { ...detail.delta, reason: '' }, { ...detail.delta, designId: '旧编号' }]) {
    await assert.rejects(propose({ delta }));
  }
  await propose({});
  const snapshot = v0ReviewSnapshot(readAppWorkshop(repo, { workItemPath: workItem }));
  assert.equal(snapshot.requirementExploration.module.proposals[0].delta.kind, 'deepen');
  const picked = await update({ action: 'decide', userMessageRef: '接受首次隐藏', choices: [{ id: 'M-1', decision: 'accepted' }] });
  assert.equal(picked.handoff[0].delta.kind, 'deepen');
  await propose({ id: 'M-2', design: '只在云端保留成绩', delta: { ...detail.delta, kind: 'conflict' } });
  const conflict = await update({ action: 'decide', userMessageRef: '确认有冲突', choices: [{ id: 'M-2', decision: 'accepted' }] });
  assert.deepEqual(conflict.handoff.map(row => row.id), ['M-1']);
  assert.equal(conflict.conflicts[0].id, 'M-2');
  assert.throws(() => assertRequirementExploration(repo, work), /冲突/);
});
