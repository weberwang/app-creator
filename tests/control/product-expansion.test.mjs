import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeFixture } from './stage3-route-fixture.mjs';
import { confirmIdeas } from './product-expansion-fixture.mjs';
import { miningPlan } from './stage2-gdd-fixture.mjs';
import { put, putJson } from './controller-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';
import { expansionSource, readExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { initializeWork, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertRequirementExploration, exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { v0ReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/v0-review.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { PROJECT_WORKSHOP_UI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 从真实阶段 2 结束处开始。独立的写入函数允许模拟两个窗口竞争同一版本。 */
async function setup(t, stack) {
  const { repo, workPath, scope, advance } = await routeFixture(t, stack, { expand: false });
  const work = loadWork(repo, workPath);
  const game = stack === 'phaser';
  const architecturePath = await put(repo, 'docs/architecture.md', game ? miningPlan : '## 模块规划\n结果页复用既有记录。');
  const target = { repo, workItem: workPath };
  const args = { projectPath: repo, workItemPath: workPath, projectId: work.projectId };
  /** 默认使用一次真实读取的版本，也允许调用方指定已过期的版本。 */
  async function run(input) {
    if (!input) return productExpansion(target);
    const before = await productExpansion(target);
    return productExpansion({ ...target, input: { version: before.version, ...input } });
  }
  return { repo, workPath, architecturePath, game, target, args, work, run, advance,
    show: () => callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath }) };
}

for (const stack of ['phaser', 'flutter']) {
  test(stack + ' 工坊登记请求后由 CLI 追加联想，确认只交接手动勾选，复核签署来源', async t => {
    const { repo, workPath, run, args, work, show, architecturePath, game, advance } = await setup(t, stack);
    const original = await readFile(join(repo, 'docs/product.md'));
    const initial = await run();
    assert.equal(initial.status, 'missing');
    assert.match(initial.instruction, /输入.*跳过/);
    await assert.rejects(show(), /创意拓展/);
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
    assert.deepEqual(await readFile(join(repo, 'docs/product.md')), original);
    await assert.rejects(show(), /缺少.*分工/);
    await put(repo, architecturePath, '<!-- idea:first modules:orders -->\n<!-- idea:extra modules:result -->\n\n'
      + (game ? miningPlan : '## 模块规划\n订单与结果页。'));
    const review = await show();
    assert.doesNotMatch(review.reviewText, /idea:first/);
    await advance(await callStage3ReviewTool(repo, 'submit_stage3_review', { token: review.token, decision: 'APPROVED' }));
    assert.equal(inspect({ repo, workItem: workPath }).status, 'PASS');
    const path = expansionSource(work).path;
    const record = JSON.parse(await readFile(join(repo, path), 'utf8'));
    record.ideas[0].description = '篡改后的正式创意';
    await putJson(repo, path, record);
    assert.throws(() => readExpansion(repo, work), /已确认/);
    assert.equal(inspect({ repo, workItem: workPath }).status, 'BLOCKED');
  });
}

test('真实工坊可直接跳过，跳过不需要生成或分配模块，也不能再覆盖', async t => {
  const { run, repo, args, show } = await setup(t, 'flutter');
  const original = await run();
  await withWorkshopMcp(repo, async call => {
    const result = await call('confirm_product_expansion', { ...args, version: original.version, skip: true });
    assert.ok(!result.isError, result.content[0].text);
    assert.equal(result.structuredContent.skipped, true);
  });
  assert.deepEqual((await run()).scope.ideas, []);
  await assert.rejects(run({ action: 'request', request: { mode: 'free' } }), /已确认/);
  assert.ok((await show()).token);
});

test('并发编辑按版本串行，旧版档案不作为新输入，阶段 2 原型漂移阻止继续生成', async t => {
  const { run, repo, work } = await setup(t, 'phaser');
  const source = expansionSource(work);
  const path = '.workflow-control/product-expansion/' + source.identity + '.json';
  await putJson(repo, path, { identity: source.identity, decision: { plan: 'rich' } });
  const original = await readFile(join(repo, path));
  const start = await run();
  assert.equal(start.status, 'missing');
  const requests = await Promise.allSettled(['free', 'more'].map(mode =>
    run({ action: 'request', version: start.version, request: { mode } })));
  assert.equal(requests.filter(row => row.status === 'fulfilled').length, 1);
  assert.deepEqual(await readFile(join(repo, path)), original);
  await put(repo, 'prototype.html', '重做了原型');
  await assert.rejects(run(), /依据已变化/);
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

test('绑定阶段 2.5 后 V0 只核对当前模块差异，拒绝重提已选内容和跨模块继承', async t => {
  const { repo, workPath, show, advance, architecturePath } = await setup(t, 'phaser');
  await confirmIdeas(repo, workPath, [0, 1, 5].map(i =>
    ({ id: 'D-' + i, title: '创意' + i, description: '独立设计内容' + i })));
  await put(repo, architecturePath, '<!-- idea:D-0 modules:orders -->\n<!-- idea:D-1 modules:orders -->\n<!-- idea:D-5 modules:elsewhere -->\n\n' + miningPlan);
  const card = await show();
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
    const basisSha256 = current.metadata.requirementExploration[scope].basisSha256;
    const spec = await putJson(repo, 'fixtures/module-only.json', { ...row, basisSha256 });
    return (await exploreRequirements({ ...args, scope, spec })).metadata.requirementExploration;
  }
  const initial = init.metadata.requirementExploration;
  assert.equal(initial.project.state, 'inherited');
  assert.deepEqual(initial.module.inherited.map(row => row.id), ['D-0', 'D-1']);
  assert.equal(initial.module.playDepthRequired, undefined);
  assert.throws(() => assertRequirementExploration(repo, work), /当前模块/);
  await assert.rejects(update(analysis, 'project'), /只读/);
  const settled = await update(analysis);
  assert.equal(settled.module.state, 'settled');
  assert.doesNotThrow(() => assertRequirementExploration(repo, work));
  const detail = { id: 'M-1', title: '首次无记录', design: '首次隐藏对比列', decisionType: 'suggestion',
    priority: 'recommended', benefit: '避免误读', cost: '一个状态', impact: '仅订单页',
    delta: { kind: 'deepen', designId: 'D-0', reason: '原设计没有明确首局行为' } };
  /** 展示一项待确认差异。 */
  const propose = change => update({ ...analysis, action: 'propose', proposals: [{ ...detail, ...change }] });
  for (const invalid of [{ id: 'D-0' }, { delta: undefined }, { design: '独立设计内容0。' },
    ...['D-2', 'D-3', 'D-4', 'D-5'].map(designId => ({ delta: { ...detail.delta, designId } }))]) await assert.rejects(propose(invalid));
  await propose({});
  const snapshot = v0ReviewSnapshot(readAppWorkshop(repo, { workItemPath: workItem }));
  assert.equal(snapshot.requirementExploration.module.proposals[0].delta.designId, 'D-0');
  const picked = await update({ action: 'decide', userMessageRef: '接受首次隐藏', choices: [{ id: 'M-1', decision: 'accepted' }] });
  assert.equal(picked.handoff[0].delta.kind, 'deepen');
  await propose({ id: 'M-2', design: '只在云端保留成绩', delta: { ...detail.delta, kind: 'conflict' } });
  const conflict = await update({ action: 'decide', userMessageRef: '确认有冲突', choices: [{ id: 'M-2', decision: 'accepted' }] });
  assert.deepEqual(conflict.handoff.map(row => row.id), ['M-1']);
  assert.equal(conflict.conflicts[0].id, 'M-2');
  assert.throws(() => assertRequirementExploration(repo, work), /冲突/);
});
