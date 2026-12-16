import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { advanceGameStage } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage2ReviewTool, SHOW_STAGE2_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { listProjectWorkshopReviewResults, resetProjectWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { approveGdd, approveMonetization, gddGroups, gddText, prototypeHtml } from './stage2-gdd-fixture.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { attachWorkshopContinuation, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';

/** 在隔离项目通过阶段 1，生成真实可校验的阶段 2 工件。 */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'stage2-project-review-'));
  const repo = join(root, 'project');
  await mkdir(repo);
  const original = process.env.STAGE2_REVIEW_TOKENS_DIR;
  const previousStage1 = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.STAGE2_REVIEW_TOKENS_DIR = join(root, 'tokens');
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(root, 'stage1-tokens');
  t.after(async () => {
    if (original === undefined) delete process.env.STAGE2_REVIEW_TOKENS_DIR;
    else process.env.STAGE2_REVIEW_TOKENS_DIR = original;
    if (previousStage1 === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previousStage1;
    await rm(root, { recursive: true, force: true });
  });
  const { metadata: { workItemPath } } = await initializeWork({
    repo, args: { id: 'game', type: 'PROJECT', stack: 'phaser', objective: '设计轨道采矿' },
  });

  /** 按流程记录使用实际文件路径和冻结摘要。 */
  async function put(path, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), text);
    return { path, sha256: createHash('sha256').update(text).digest('hex') };
  }

  /** 使用正常阶段推进路径检查卡片决定是否足以放行。 */
  async function advance(stage, spec) {
    const { path: specPath } = await put(`stages/${stage}.json`, {
      schemaVersion: '1.0', workItemId: 'game', projectId: 'default-project', stack: 'phaser', stage, ...spec,
    });
    return advanceGameStage({ repo, workItem: workItemPath, specPath, loadWork });
  }

  const conceptText = '收集矿石并在风暴前返回飞船。';
  const grillingRef = await put('stages/grilling.json', {
    schemaVersion: '1.0', workItemId: 'game', status: 'CLOSED', userMessageRef: 'user:grilling',
    decisions: [{ question: '在哪结束？', answer: '返回船舱', userMessageRef: 'user:grilling' }],
  });
  const shown = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { workItemPath, conceptText });
  const conceptRef = shown.conceptRef;
  assert.equal(conceptRef.inline, true);
  const { approval } = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: shown.token, decision: 'APPROVED' });
  await advance(1, { conceptRef, grillingRef, grillingAfterUserMessageRef: approval.userMessageRef, approval });
  const coreBrief = await put('docs/core.md', '启动原型，采矿达到目标后返回船舱，观察结算反馈。');
  const prototype = await put('prototype/start.html', prototypeHtml);
  const monetizationBrief = await put('docs/monetization.md', '本版推荐暂无商业化，以完整免费循环验证核心体验。');
  const core = { kind: 'core-loop', briefPath: coreBrief.path, prototypePath: prototype.path };
  const monetization = { kind: 'monetization', briefPath: monetizationBrief.path };
  const productRef = await put('docs/product.md', gddText());
  return { repo, workItemPath, put, advance, core, monetization, coreBrief, prototype, productRef,
    /** 展示新卡或只读回看当前稿。 */
    card: (target, name = SHOW_STAGE2_REVIEW) => callStage2ReviewTool(repo, name, { workItemPath, ...target }),
    /** 模拟卡片用户提交，业务凭据由持久层生成。 */
    submit: (card, args) => callStage2ReviewTool(repo, 'submit_stage2_review', { token: card.token, ...args }),
  };
}

/** 每次换稿都使用相同的推荐模式，确保设计只来自用户的实际选择。 */
test('盈利卡回读和续作只确定本版边界，具体盈利点留到模块 V1，退回和换稿不沿用旧方案', async (t) => {
  const { repo, card, submit } = await fixture(t);
  const original = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = join(repo, 'continuations');
  t.after(() => {
    if (original === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR;
    else process.env.WORKSHOP_CONTINUATION_STATE_DIR = original;
  });
  /** 通过原卡登记真实来源，领取时不携带任何来自调用方的推荐或选择。 */
  async function register(result) {
    const wrapped = await attachWorkshopContinuation('submit_stage2_review', {}, { structuredContent: result });
    return { requestId: wrapped.structuredContent.workshopContinuation.requestId, claimId: randomUUID() };
  }
  const target = { kind: 'monetization' };
  const first = await card({ ...target, briefText: '推荐广告，等待确认。' });
  assert.equal((await card(target, 'read_stage2_review')).designInstruction, undefined);
  const rejected = await submit(first, { decision: 'REJECTED', feedback: '重新说明选择依据' });
  assert.equal((await card(target, 'read_stage2_review')).designInstruction, undefined);
  assert.match((await callWorkshopContinuation('claim_workshop_continuation', await register(rejected))).instruction, /按意见修订/u);
  let prior;
  let revision = 0;
  for (const [selectedId, expected] of [
    ['iap', /内购.*免费体验.*增值权益/u], ['ads', /广告.*核心体验.*初期模拟/u],
    ['hybrid', /内购和广告.*免费体验.*已购权益/u], ['paid-download', /商店购买.*不重复收费/u],
    ['none', /免费路径.*不增加收费或广告依赖/u],
  ]) {
    const pending = await card({ ...target, briefText: `第 ${++revision} 稿仍推荐广告。` });
    if (prior) await assert.rejects(callWorkshopContinuation('claim_workshop_continuation', prior), /交接依据/u);
    const approved = await submit(pending, { decision: 'APPROVED', selectedId });
    const read = await card(target, 'read_stage2_review');
    assert.deepEqual(read.approval, approved.approval);
    assert.match(read.designInstruction, expected);
    assert.doesNotMatch(read.designInstruction, /定价|频控|发放|叠加|资格恢复/u);
    if (selectedId !== 'none') assert.match(read.designInstruction, /触发点和盈利功能点留到阶段 5 V1/u);
    else assert.doesNotMatch(read.designInstruction, /盈利功能点/u);
    prior = await register(approved);
    const claim = await callWorkshopContinuation('claim_workshop_continuation', prior);
    assert.ok(claim.instruction.startsWith(read.designInstruction));
    assert.match(claim.instruction, /GDD 分组/u);
  }
  // 续作账本仅存决定引用，不保存策划指令或选择副本。
  assert.doesNotMatch(await readFile(join(repo, 'continuations/continuations.json'), 'utf8'), /盈利功能点|selectedId/u);
});

test('阶段 2 两类审阅分别绑定方案与原型，修订会使旧卡片失效', async (t) => {
  const { repo, workItemPath, card, submit, put, core, monetization, prototype, productRef } = await fixture(t);
  await assert.rejects(card({ ...core, prototypePath: undefined }), /须提供原型路径/);
  const modeCard = await card(monetization);
  assert.deepEqual(modeCard.options.map(({ id }) => id), ['iap', 'ads', 'hybrid', 'paid-download', 'none']);
  await assert.rejects(card(core), /GDD|确认|试玩/);
  await assert.rejects(card({ kind: 'gdd-positioning', briefPath: productRef.path }), /盈利模式/);
  await assert.rejects(submit(modeCard, { decision: 'APPROVED' }), /选择有效的盈利模式/);
  const selected = await submit(modeCard, { decision: 'APPROVED', selectedId: 'paid-download' });
  await approveGdd(repo, workItemPath, productRef.path);
  const loopCard = await card(core);
  assert.deepEqual(loopCard.prototypeRef, prototype);
  assert.equal(loopCard.prototypeHtml, prototypeHtml);
  assert.equal(modeCard.prototypeHtml, undefined);
  assert.equal(loopCard.options, undefined);
  await transitionWork({ repo, workItem: workItemPath, to: 'BLOCKED', args: { reason: '等待两项审阅' } });
  await assert.rejects(submit(loopCard, { decision: 'APPROVED', selectedId: 'none' }), /不接受盈利模式选项/);
  assert.equal(selected.selectedId, 'paid-download');
  assert.equal(selected.approval.userText, '确认盈利模式：付费下载');
  assert.equal((await card(core, 'read_stage2_review')).decision, 'PENDING');
  await assert.rejects(submit(modeCard, { decision: 'APPROVED', selectedId: 'ads' }), /已有审阅决定/);

  await put(prototype.path, prototypeHtml.replace('采矿原型', '采矿原型修订版'));
  await assert.rejects(submit(loopCard, { decision: 'APPROVED' }), /原型或轮次已变化/);
  const revised = await card(core);
  const rejected = await submit(revised, { decision: 'REJECTED', feedback: '补充结算提示' });
  assert.equal(rejected.feedback, '补充结算提示');
  assert.equal(rejected.approval, undefined);
  assert.deepEqual((await card(monetization, 'read_stage2_review')).approval, selected.approval);
});

test('直接送审盈利与试玩说明，活动表仅保留一次，提交后正文只存于正式决定', async (t) => {
  const { repo, workItemPath, card, submit, advance, prototype, productRef } = await fixture(t);
  const target = { kind: 'monetization', briefText: '下载前按商店标价一次付费。' };
  await assert.rejects(card({ ...target, briefPath: productRef.path }), /只能提供一个/);
  await assert.rejects(card({ ...target, kind: 'gdd-positioning' }), /正式文档/);
  const pending = await card(target);
  assert.equal((await card(target)).token, pending.token);
  const mode = await submit(pending, { decision: 'APPROVED', selectedId: 'paid-download' });
  assert.equal((await card({ kind: target.kind }, 'read_stage2_review')).reviewText, target.briefText);
  assert.equal(JSON.parse(await readFile(join(repo, mode.decisionRef.path), 'utf8')).inlineText, target.briefText);
  const gddReviews = await approveGdd(repo, workItemPath, productRef.path);
  const loop = await submit(await card({ kind: 'core-loop', briefText: '试玩采矿结算。', prototypePath: prototype.path }), { decision: 'APPROVED' });
  const dir = dirname(join(repo, mode.decisionRef.path));
  const files = (await readdir(dir)).filter((name) => name.startsWith('active-'));
  assert.equal(files.length, 1);
  const table = JSON.parse(await readFile(join(dir, files[0]), 'utf8'));
  assert.deepEqual(Object.keys(table).sort(), ['monetization', ...gddGroups, 'core-loop'].sort());
  assert.ok(Object.values(table).every((row) => !Object.hasOwn(row, 'inlineText')));
  await advance(2, { productRef, prototypeRef: prototype, gddReviews, monetizationReview: mode.approval,
    approval: loop.approval, gameLoop: { start: '出发', action: '收集', resolution: '返航', feedback: '提示', result: '结算', next: '继续' } });
});

test('阶段 2 只接受当前原型及其试玩说明和实际选择的盈利模式凭据', async (t) => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, coreBrief, prototype, productRef } = await fixture(t);
  const mode = await submit(await card(monetization), { decision: 'APPROVED', selectedId: 'ads' });
  const gddReviews = await approveGdd(repo, workItemPath, productRef.path);
  const loop = await submit(await card(core), { decision: 'APPROVED' });
  const spec = {
    productRef,
    prototypeRef: prototype,
    gameLoop: { start: '进入矿区', action: '收集矿石', resolution: '返回船舱', feedback: '显示结算', result: '矿石入库', next: '再次出发' },
    approval: loop.approval,
    monetizationReview: mode.approval,
  };
  spec.gddReviews = gddReviews;
  assert.deepEqual(loop.approval.reviewRef, coreBrief);
  await assert.rejects(advance(2, { ...spec, monetizationReview: { ...mode.approval, selectedId: 'none' } }), /实际选择/);
  await assert.rejects(advance(2, { ...spec, approval: { ...loop.approval, cardDecisionRef: mode.decisionRef } }), /卡片决定.*不匹配/);
  await put(core.briefPath, '修改后的试玩说明');
  await assert.rejects(advance(2, spec), /审阅说明.*SHA-256/);
  const updated = await submit(await card(core), { decision: 'APPROVED' });
  const done = await advance(2, { ...spec, approval: updated.approval });
  assert.match(done.metadata.progress, /^进度 3·/);
  await assert.rejects(card(core), /不处于产品定义阶段/);
});

test('盈利模式必须有当前有效的人工作出选择，待审、退回和旧决定不能放行', async (t) => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, prototype, productRef } = await fixture(t);
  const first = await card(monetization);
  await assert.rejects(submit(first, { decision: 'APPROVED' }), /选择有效的盈利模式/);
  const previous = await submit(first, { decision: 'APPROVED', selectedId: 'ads' });
  const gddReviews = await approveGdd(repo, workItemPath, productRef.path);
  const loop = await submit(await card(core), { decision: 'APPROVED' });
  const spec = {
    productRef, prototypeRef: prototype, gddReviews, approval: loop.approval,
    gameLoop: { start: '进场', action: '采矿', resolution: '撤离', feedback: '奖励', result: '入库', next: '再次出发' },
  };
  await assert.rejects(advance(2, spec), /盈利模式/);
  await assert.rejects(advance(2, spec), /盈利模式/);

  // 换稿产生新一轮后，旧通过记录即使文件仍有效也不能代替当前用户决定。
  const revisedPath = (await put('docs/monetization-next.md', '本版推荐暂无商业化。')).path;
  const revised = await card({ kind: 'monetization', briefPath: revisedPath });
  await assert.rejects(advance(2, { ...spec, monetizationReview: previous.approval }), /盈利模式.*重新确认/);
  await submit(revised, { decision: 'REJECTED', feedback: '需要说明完整免费体验' });
  await assert.rejects(advance(2, spec), /盈利模式/);
  await assert.rejects(advance(2, { ...spec, monetizationReview: previous.approval }), /盈利模式.*重新确认/);

  await put(revisedPath, '完整免费体验，本版暂无商业化。');
  const approved = await submit(await card({ kind: 'monetization', briefPath: revisedPath }), {
    decision: 'APPROVED', selectedId: 'none',
  });
  await assert.rejects(advance(2, { ...spec, monetizationReview: approved.approval }), /盈利模式.*GDD/);
  const nextGdd = await approveGdd(repo, workItemPath, productRef.path);
  const nextLoop = await submit(await card(core), { decision: 'APPROVED' });
  assert.match((await advance(2, { ...spec, gddReviews: nextGdd, approval: nextLoop.approval, monetizationReview: approved.approval })).metadata.progress, /^进度 3·/);
});

test('多组审阅只读取一次共用文档、决定和其他工作项，下一次查询重新核对依赖', async (t) => {
  const { repo, workItemPath, productRef, put } = await fixture(t);
  await approveGdd(repo, workItemPath, productRef.path);
  const work = loadWork(repo, workItemPath);
  const other = '.workflow-control/work-items/other.json';
  await put(other, {});
  const original = fs.readFileSync;
  const reads = new Map();
  /** 仅在同步读取期间记录实际打开的路径，避免把建档或后续换稿计入结果。 */
  fs.readFileSync = function (path, ...args) {
    reads.set(path, (reads.get(path) ?? 0) + 1);
    return original.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  let rows;
  try {
    rows = listProjectWorkshopReviewResults(repo, workItemPath, work);
  } finally {
    fs.readFileSync = original;
    syncBuiltinESMExports();
  }
  const groups = rows.filter((row) => gddGroups.includes(row.kind));
  assert.equal(groups.length, gddGroups.length);
  assert.ok(groups.every((row) => row.resettable));
  for (const path of [other, productRef.path, ...groups.map((row) => row.reviewRef.path)]) {
    assert.equal(reads.get(join(repo, path)), 1, path);
  }
  await put(other, { source: groups[0].reviewRef });
  const next = listProjectWorkshopReviewResults(repo, workItemPath, work);
  assert.equal(next.find((row) => row.kind === groups[0].kind).resettable, false);
  assert.equal(next.find((row) => row.kind === groups[1].kind).resettable, true);
  await put(other, '{');
  assert.ok(listProjectWorkshopReviewResults(repo, workItemPath, work).every((row) => !row.resettable));
});

test('单卡重置盈利模式使 GDD 和核心循环依据失效', async (t) => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, prototype, productRef } = await fixture(t);
  const modeCard = await card(monetization);
  const mode = await submit(modeCard, { decision: 'APPROVED', selectedId: 'ads' });
  const gddReviews = await approveGdd(repo, workItemPath, productRef.path);
  const loop = await submit(await card(core), { decision: 'APPROVED' });
  const work = loadWork(repo, workItemPath);
  const results = listProjectWorkshopReviewResults(repo, workItemPath, work);
  assert.deepEqual(results.filter(({ kind }) => ['monetization', 'core-loop'].includes(kind))
    .map(({ title, decision }) => [title, decision]), [['盈利模式', 'APPROVED'], ['核心循环试玩', 'APPROVED']]);
  const chosen = results.find(({ title }) => title === '盈利模式');
  assert.equal(chosen.resettable, true);
  await withWorkLock(repo, workItemPath, () => resetProjectWorkshopReview(repo, workItemPath, work, chosen));
  assert.equal((await card(monetization, 'read_stage2_review')).decision, 'PENDING');
  assert.throws(() => card(core, 'read_stage2_review'), /先确认 GDD 三组方案/);
  await assert.rejects(submit(modeCard, { decision: 'APPROVED', selectedId: 'ads' }), /轮次已变化/);
  await assert.rejects(withWorkLock(repo, workItemPath, () => resetProjectWorkshopReview(repo, workItemPath, work, chosen)), /变化/);

  const spec = {
    productRef, prototypeRef: prototype,
    gameLoop: { start: '进入矿区', action: '收集矿石', resolution: '返回船舱', feedback: '显示结算', result: '矿石入库', next: '再次出发' },
    approval: loop.approval, monetizationReview: mode.approval,
  };
  spec.gddReviews = gddReviews;
  await assert.rejects(advance(2, spec), /重置后须重新确认/);
  await assert.rejects(advance(2, { ...spec, monetizationReview: undefined }), /盈利模式/);
  await put(monetization.briefPath, '修订后的盈利模式说明');
  await card(monetization);
  await assert.rejects(advance(2, { ...spec, monetizationReview: undefined }), /盈利模式/);
  const freshMode = await submit(await card(monetization), { decision: 'APPROVED', selectedId: 'none' });
  await assert.rejects(advance(2, { ...spec, monetizationReview: freshMode.approval }), /盈利模式.*GDD/);
  const nextGdd = await approveGdd(repo, workItemPath, productRef.path);
  const nextLoop = await submit(await card(core), { decision: 'APPROVED' });
  await advance(2, { ...spec, gddReviews: nextGdd, approval: nextLoop.approval, monetizationReview: freshMode.approval });
  const history = listProjectWorkshopReviewResults(repo, workItemPath, loadWork(repo, workItemPath));
  assert.ok(history.every(({ resettable }) => !resettable));
});

test('分组确认及版本范围、成长与验收复审绑定当前产品文档', async (t) => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, prototype } = await fixture(t);
  let productRef = await put('docs/product.md', gddText());
  const target = (kind) => ({ kind, briefPath: productRef.path });
  const spec = {
    productRef, prototypeRef: prototype,
    gameLoop: { start: '进场', action: '采矿', resolution: '撤离', feedback: '显示奖励', result: '保存奖励', next: '再次出发' },
  };
  spec.monetizationReview = await approveMonetization(repo, workItemPath, monetization.briefPath);
  await assert.rejects(card(core), /GDD|确认|试玩/);
  await assert.rejects(advance(2, spec));
  await assert.rejects(card(target('gdd-release-scope')));
  // 同一组中的次要章节也必须存在、唯一且有正文，不能只展示主章节后确认。
  for (const invalid of [gddText().replace('## 体验表达', '## 新标题'), gddText().replace('体验表达的具体方案。', ''),
    gddText() + '\n## 体验表达\n重复正文']) {
    await put(productRef.path, invalid);
    assert.throws(() => card(target('gdd-positioning'), 'read_stage2_review'), /体验表达/);
  }
  await put(productRef.path, gddText());
  const approvals = {};
  for (const kind of gddGroups.slice(0, -1)) {
    const selected = await card(target(kind));
    assert.equal(selected.items.length, 2);
    if (kind === 'gdd-game-loop') assert.deepEqual(selected.items.map(({ title }) => title), ['完整游戏循环', '核心规则与状态']);
    approvals[kind] = (await submit(selected, { decision: 'APPROVED' })).approval;
  }
  const lastCard = await card(target('gdd-release-scope'));
  assert.equal(lastCard.reviewLabel, '版本范围、成长与验收');
  assert.deepEqual(lastCard.items.map(({ title }) => title), ['内容与进程', '持续游玩设计', '首版范围与产品决定', '试玩证据与验收']);
  assert.deepEqual(lastCard.reviewRef, productRef);
  await assert.rejects(card(target('gdd-replayability')), /核心循环审阅/);
  const rejected = await submit(lastCard, { decision: 'REJECTED', feedback: '请一起讨论新的策略变化' });
  assert.equal(rejected.feedback, '请一起讨论新的策略变化');
  await assert.rejects(card(core), /GDD|确认|试玩/);
  await assert.rejects(advance(2, { ...spec, gddReviews: approvals }));

  // 修改一个章节后，仅复审受影响内容和最终整份文档。
  productRef = await put(productRef.path, gddText('增加装备组合及其解锁规则。'));
  const unchanged = await card(target('gdd-positioning'), 'read_stage2_review');
  assert.deepEqual(unchanged.approval, approvals['gdd-positioning']);
  const revised = await submit(await card(target('gdd-game-loop')), { decision: 'APPROVED' });
  approvals['gdd-game-loop'] = revised.approval;
  const finalCard = await card(target('gdd-release-scope'));
  approvals['gdd-release-scope'] = (await submit(finalCard, { decision: 'APPROVED' })).approval;
  const frozen = JSON.parse(await readFile(join(repo, approvals['gdd-release-scope'].cardDecisionRef.path), 'utf8'));
  assert.deepEqual(frozen.basis.sectionDecisions, { 'gdd-positioning': approvals['gdd-positioning'].cardDecisionRef,
    'gdd-game-loop': revised.approval.cardDecisionRef });
  await assert.rejects(advance(2, { ...spec, productRef, gddReviews: { ...approvals, 'gdd-replayability': approvals['gdd-release-scope'] } }), /三组/);
  await assert.rejects(advance(2, { ...spec, productRef, gddReviews: { ...approvals, 'gdd-game-loop': undefined } }));
  const loop = await submit(await card(core), { decision: 'APPROVED' });
  const done = await advance(2, { ...spec, productRef, approval: loop.approval, gddReviews: approvals });
  assert.match(done.metadata.progress, /^进度 3·/);
});

test('最终试玩只接受可操作 HTML，并绑定当前 GDD 决定和原型版本', async (t) => {
  const { repo, workItemPath, put, card, submit, advance, core, monetization, productRef, prototype } = await fixture(t);
  const gddReviews = await approveGdd(repo, workItemPath, productRef.path);
  for (const [path, content] of [
    ['prototype/notes.md', '# 按键说明'],
    ['prototype/empty.html', '<!doctype html><html><body><p>只有文字</p></body></html>'],
    ['prototype/script.html', '<script>document.body.textContent = "开始"</script>'],
    ['prototype/external.html', '<!doctype html><html><body><button>采矿</button><script src="game.js"></script></body></html>'],
    ['prototype/module-import.html', '<!doctype html><html><body><button>采矿</button><script type="module">import "./game.js";</script></body></html>'],
  ]) {
    await put(path, content);
    await assert.rejects(card({ ...core, prototypePath: path }), /HTML|html|原型|脚本/);
  }
  const pending = await card(core);
  assert.equal(pending.prototypeHtml, prototypeHtml);
  const approved = await submit(pending, { decision: 'APPROVED' });
  const receipt = JSON.parse(await readFile(join(repo, approved.decisionRef.path), 'utf8'));
  assert.deepEqual(receipt.basis.gddDecisionRef, gddReviews['gdd-release-scope'].cardDecisionRef);
  const spec = {
    productRef, prototypeRef: prototype, gddReviews, approval: approved.approval,
    monetizationReview: await approveMonetization(repo, workItemPath, monetization.briefPath),
    gameLoop: { start: '进场', action: '采矿', resolution: '撤离', feedback: '显示奖励', result: '保存奖励', next: '再次出发' },
  };

  // 文档变化后旧试玩不能作为新定稿的通过凭据。
  const revisedRef = await put(productRef.path, gddText('增加装备组合及其解锁规则。'));
  await assert.rejects(advance(2, { ...spec, productRef: revisedRef }), /GDD|SHA-256|确认|试玩/);
  await assert.rejects(card(core), /GDD|确认|试玩/);
  const revisedGdd = { ...gddReviews };
  const revisedRule = await card({ kind: 'gdd-game-loop', briefPath: productRef.path });
  revisedGdd['gdd-game-loop'] = (await submit(revisedRule, { decision: 'APPROVED' })).approval;
  const revisedFinal = await card({ kind: 'gdd-release-scope', briefPath: productRef.path });
  revisedGdd['gdd-release-scope'] = (await submit(revisedFinal, { decision: 'APPROVED' })).approval;
  await assert.rejects(advance(2, { ...spec, productRef: revisedRef, gddReviews: revisedGdd }), /GDD|确认|试玩/);
  const current = await card(core);
  assert.notEqual(current.reviewVersion, pending.reviewVersion);
  await assert.rejects(submit(pending, { decision: 'APPROVED' }), /变化|GDD|确认/);
  const revisedLoop = await submit(current, { decision: 'APPROVED' });
  await put(prototype.path, prototypeHtml.replace('采矿原型', '新采矿原型'));
  await assert.rejects(advance(2, { ...spec, productRef: revisedRef, gddReviews: revisedGdd, approval: revisedLoop.approval }), /SHA-256|原型/);
  const updatedPrototype = await put(prototype.path, prototypeHtml.replace('采矿原型', '新采矿原型'));
  const newLoop = await submit(await card(core), { decision: 'APPROVED' });
  assert.match((await advance(2, { ...spec, productRef: revisedRef, prototypeRef: updatedPrototype,
    gddReviews: revisedGdd, approval: newLoop.approval })).metadata.progress, /^进度 3·/);
});
