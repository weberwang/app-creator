import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { advanceGameStage } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage2ReviewTool, readStage2Submission, SHOW_STAGE2_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { listProjectWorkshopReviewResults, resetProjectWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { approveGdd, approveMonetization, landscapeGame, gddGroups, gddText, miningChoice, miningQuestion, prototypeHtml } from './stage2-gdd-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { attachWorkshopContinuation, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { bindReviewQuality, takeWorkshopQuality, qualityAction } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { planProjectReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-project-reset.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 在隔离项目通过阶段 1，生成真实可校验的阶段 2 工件。 */
async function fixture(t, mode = 'none') {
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

  /** 按流程记录实际的项目相对路径。 */
  async function put(path, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), text);
    return { path };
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
  const productRef = await put('docs/product.md', gddText('', mode));
  return { repo, workItemPath, put, advance, core, monetization, coreBrief, prototype, productRef,
    /** 展示新卡或只读回看当前稿。 */
    card: (target, name = SHOW_STAGE2_REVIEW) => callStage2ReviewTool(repo, name, { workItemPath, ...target }),
    /** 模拟卡片用户提交，业务凭据由持久层生成。 */
    submit: (card, args) => callStage2ReviewTool(repo, 'submit_stage2_review', { token: card.token, ...args }),
  };
}

test('微信渠道只在 GDD 末组推荐，阶段 3 与发布面板继承实签的能力和证据边界', async t => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, prototype, productRef } = await fixture(t);
  const source = gddText().replace('首版 Web', '首版 微信小游戏')
    .replace('持续游玩设计的具体方案。', '微信运营类型：街机\n结算后可选择重玩。');
  await put(productRef.path, source);
  const monetizationReview = await approveMonetization(repo, workItemPath, monetization.briefPath);
  const gddReviews = {};
  for (const kind of gddGroups.slice(0, -1)) {
    const panel = await card({ kind, briefPath: productRef.path });
    assert.ok(!panel.choiceGroups?.some(row => row.wechat));
    gddReviews[kind] = (await submit(panel, { decision: 'APPROVED', ...(kind === 'gdd-positioning' && miningChoice) })).approval;
    if (kind === 'gdd-positioning') await confirmExpansion(repo, workItemPath);
  }
  const kind = 'gdd-release-scope';
  const panel = await card({ kind, briefPath: productRef.path });
  const question = panel.choiceGroups.at(-1);
  assert.equal(question.wechat, true);
  assert.ok(question.options.find(row => row.operation === 'challenge').recommended);
  assert.equal(panel.choiceAnswers, undefined);
  /** 模拟由用户点选，故意不采用已标注为推荐的擂台赛。 */
  const select = (...keys) => submit(panel, { decision: 'APPROVED', choiceAnswers: [
    { groupId: question.id, optionIds: question.options.filter(row => keys.includes(row.operation)).map(row => row.id) },
  ] });
  await assert.rejects(select('share', 'none'), /暂不接入/);
  gddReviews[kind] = (await select('daily', 'analytics')).approval;
  const approval = (await submit(await card(core), { decision: 'APPROVED' })).approval;
  const done = await advance(2, { productRef, prototypeRef: prototype, monetizationReview, gddReviews, approval,
    gameLoop: { start: '进场', action: '采矿', resolution: '撤离', feedback: '显示奖励', result: '保存奖励', next: '再次出发' } });
  assert.deepEqual(done.metadata.wechatOperations.selected, ['daily', 'analytics']);
  assert.ok(done.metadata.wechatOperations.events.includes('daily_finish'));
  const scope = { projectPath: repo, workItemPath, platformId: 'wechat-minigame' };
  const result = await callAppWorkshopTool('read_app_workshop_stage', { ...scope, stageId: 'release', view: 'detail' });
  const platform = result.platformRelease.platforms[0];
  assert.equal(platform.wechatOperations.source, 'gdd');
  assert.deepEqual(platform.wechatOperations.plan, done.metadata.wechatOperations);
  await assert.rejects(callAppWorkshopTool('save_platform_release', { ...scope, revision: platform.revision,
    section: 'wechat-operations', itemId: 'plan', value: '{"genre":"idle","selected":[]}' }), /阶段 2/);
});

test('游戏定位送审须提供两到三个不同的核心玩法单选项且仅推荐一项', async t => {
  const { repo, workItemPath, put, productRef, monetization, card } = await fixture(t);
  await approveMonetization(repo, workItemPath, monetization.briefPath);
  const target = { kind: 'gdd-positioning', briefPath: productRef.path };
  // 保留完整定位与视角豁免，使拒绝原因只来自核心玩法题。
  const question = '### 单选：核心玩法\n- 点击（推荐）\n- 蓄力';
  for (const invalid of [
    '', question.replace('核心玩法', '主要体验'), question.replace('单选', '多选'),
    question.replace('\n- 蓄力', ''), question + '\n- 滑动\n- 拖拽', question.replace('蓄力', '点击'),
    question.replace('（推荐）', ''), question + '（推荐）',
  ]) {
    await put(productRef.path, gddText().replace(miningQuestion, invalid));
    await assert.rejects(card(target), /核心玩法/u, invalid);
  }
});

test('玩家可对三种核心玩法提出混搭修改意见，无需先选定一种', async t => {
  const { repo, workItemPath, put, productRef, monetization, card, submit } = await fixture(t);
  await approveMonetization(repo, workItemPath, monetization.briefPath);
  const text = gddText().replace(miningQuestion, miningQuestion.replace('核心玩法 · 采矿', '核心玩法') + '\n- 滑动开采，沿矿脉划动');
  await put(productRef.path, text);
  const panel = await card({ kind: 'gdd-positioning', briefPath: productRef.path });
  assert.equal(panel.choiceGroups[0].options.length, 3);
  assert.equal(panel.choiceAnswers, undefined);
  await assert.rejects(submit(panel, { decision: 'APPROVED', choiceAnswers: [{ groupId: 'q1', optionIds: ['o1', 'o2'] }] }), /核心玩法/u);
  const feedback = '普通矿石点击采集，遇到硬矿时改为蓄力开采。';
  const rejected = await submit(panel, { decision: 'REJECTED', feedback });
  assert.equal(rejected.decision, 'REJECTED');
  assert.equal(rejected.feedback, feedback);
  assert.equal(rejected.choiceAnswers, undefined);
});

test('固定平面重新选择玩法后，即使原型与正文未变也不沿用旧循环和试玩', async t => {
  const { repo, workItemPath, productRef, core, card, submit } = await fixture(t);
  const briefPath = productRef.path;
  await approveGdd(repo, workItemPath, briefPath);
  await submit(await card(core), { decision: 'APPROVED' });
  const work = loadWork(repo, workItemPath);
  const positioning = listProjectWorkshopReviewResults(repo, workItemPath, work).find(row => row.kind === 'gdd-positioning');
  await withWorkLock(repo, workItemPath, () => resetProjectWorkshopReview(repo, workItemPath, work, positioning));
  await submit(await card({ kind: 'gdd-positioning', briefPath }), {
    decision: 'APPROVED', choiceAnswers: [{ groupId: 'q1', optionIds: ['o2'] }],
  });
  await confirmExpansion(repo, workItemPath);
  // 只换选择，不动共享文件，以免误把文件版本变化当成实选校验。
  for (const kind of ['gdd-game-loop', 'gdd-release-scope']) {
    const panel = await card({ kind, briefPath });
    assert.equal(panel.decision, 'PENDING', kind);
    await submit(panel, { decision: 'APPROVED' });
  }
  assert.equal((await card(core)).decision, 'PENDING');
});

test('产品定位分组只收集本组的选择题，确认后回读用户实际选择', async t => {
  const { repo, workItemPath, put, productRef, monetization, card, submit } = await fixture(t);
  await approveMonetization(repo, workItemPath, monetization.briefPath);
  // 同一份产品定义中另一个送审分组的问题不能进入当前卡，也不能阻塞本组确认。
  const text = gddText()
    .replace('产品定位与体验目标的具体方案。', '先明确体验目标。\n\n### 单选：主要体验\n- 休闲探索（推荐）\n- 限时挑战')
    .replace('完整游戏循环的具体方案。', '选择结算规则。\n\n### 单选：结算时机\n- 立即结算\n- 到站结算');
  await put(productRef.path, text);
  const target = { kind: 'gdd-positioning', briefPath: productRef.path };
  const panel = await card(target);
  assert.deepEqual(panel.choiceGroups.map(group => group.title), ['主要体验', '核心玩法 · 采矿']);
  assert.equal(panel.choiceGroups[1].multiple, false);
  assert.deepEqual(panel.choiceGroups[1].options.map(option => option.recommended), [true, undefined]);
  assert.equal(panel.choiceAnswers, undefined);
  await assert.rejects(submit(panel, { decision: 'APPROVED' }));
  // 只回答普通题时，不得用核心玩法的推荐项补全用户决定。
  const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }, { groupId: 'q2', optionIds: ['o2'] }];
  await assert.rejects(submit(panel, { decision: 'APPROVED', choiceAnswers: choiceAnswers.slice(0, 1) }), /选择/u);
  const done = await submit(panel, { decision: 'APPROVED', choiceAnswers });
  assert.match(done.approval.userText, /限时挑战/);
  assert.match(done.approval.userText, /蓄力开采/);
  assert.doesNotMatch(done.approval.userText, /休闲探索|结算时机|逐次采矿/);
  const restored = card(target, 'read_stage2_review');
  assert.deepEqual(restored.choiceAnswers, choiceAnswers);
  assert.deepEqual(restored.approval, done.approval);
});

/** 同一矿区使用两张独立的合成图验证候选、操作与图片路径。 */
async function cameraFixture(t) {
  const context = await fixture(t);
  const { repo, put, workItemPath, card, submit, productRef, monetization } = context;
  await approveMonetization(repo, workItemPath, monetization.briefPath);
  const text = gddText().replace(/视角豁免：[^\n]+/, '矿工沿轨道移动，发现矿石并返回入口。');
  await put(productRef.path, text);
  const target = { kind: 'game-camera', briefPath: 'docs/camera.json' };
  const positioning = { kind: 'gdd-positioning', briefPath: productRef.path };
  const gameLoop = { kind: 'gdd-game-loop', briefPath: productRef.path };
  const candidates = ['side', 'above'].map((id, index) => ({
    id, label: index ? '从上方识别矿脉' : '侧面观察落点', view: index ? '正俯视' : '侧视',
    benefit: '矿车与目标都在本屏内', risk: '边缘会裁掉后续路线', controls: '按方向键移动矿车', cost: '复用矿车图块',
    settings: { 运动: '沿轨道', 朝向与镜像: '左右镜像', 镜头移动: '跟随矿车', 显示范围: '前方六格', 遮挡: '无' },
    images: { 主图: 'docs/' + id + '.png' },
  }));
  for (const item of candidates) await writeFile(join(repo, item.images.主图), syntheticDesignPng(item.id, 5, 4));
  const source = { dimension: '2d', scene: '矿区收集再返回', recommendedIds: ['above', 'side'],
    reason: '俯视便于判断返回方向，侧视便于观察落点', candidates };
  await put(target.briefPath, source);
  await assert.rejects(card(target), /先确认.*产品方案/);
  await submit(await card(positioning), { decision: 'APPROVED', ...miningChoice });
  await assert.rejects(card(target), /创意拓展/);
  await confirmExpansion(repo, workItemPath);
  return { ...context, target, gameLoop, candidates, source, text };
}

test('游戏视角送审时检查对比图，确认后只核对清单与签署参数', async t => {
  const { repo, workItemPath, target, gameLoop, candidates, source, card, submit, put } = await cameraFixture(t);
  await assert.rejects(card(gameLoop), /游戏视角/);
  const first = await card(target);
  assert.equal(first.camera.dimension, '2d');
  assert.deepEqual(first.camera.recommendedIds, ['above', 'side']);
  assert.ok(!first.reviewText.includes('"candidates"'));
  assert.equal(first.selectedId, undefined);
  await assert.rejects(submit(first, { decision: 'APPROVED' }), /视角/);
  await assert.rejects(submit(first, { decision: 'APPROVED', selectedId: 'fake' }), /视角/);
  await submit(first, { decision: 'REJECTED', feedback: '重新生成侧面图' });
  await assert.rejects(card(gameLoop), /游戏视角/);
  const path = join(repo, candidates[0].images.主图);
  await writeFile(path, syntheticDesignPng('revision', 6, 4));
  const next = await card(target);
  assert.notEqual(next.reviewVersion, first.reviewVersion);
  const settings = { ...candidates[0].settings, 显示范围: '前方八格' };
  await writeFile(path, '图像损坏');
  await assert.rejects(submit(next, { decision: 'APPROVED', selectedId: 'side', selectionDetails: { settings } }), /图片|视角图/);
  await writeFile(path, syntheticDesignPng('revision', 6, 4));
  const done = await submit(next, { decision: 'APPROVED', selectedId: 'side', selectionDetails: { settings } });
  assert.equal(done.approval.selectedId, 'side');
  assert.deepEqual(done.approval.selectionDetails, { settings });
  assert.deepEqual(card(target, 'read_stage2_review').approval, done.approval);
  const { record } = await readWorkshopHistory({ projectPath: repo, workItemPath, recordId: next.historyId });
  assert.equal(record.assets.length, 2);
  assert.ok(record.content.selectionDetails.settings.some(row => row.name === '显示范围' && row.value === '前方八格'));
  assert.doesNotMatch(JSON.stringify(record.content), /base64,|docs\/side.png/);
  const loop = await card(gameLoop);
  await writeFile(path, syntheticDesignPng('another', 7, 4));
  /** 投影仍核对候选 JSON 的图件路径，展示图片不再参与签署后的校验。 */
  const results = () => listProjectWorkshopReviewResults(repo, workItemPath, loadWork(repo, workItemPath));
  const revised = results().find(row => row.kind === 'game-camera');
  assert.equal(revised.currentDecision, true);
  assert.equal(revised.recheckSource.unavailable, false);
  assert.deepEqual((await card(target)).approval, done.approval);
  await rm(path);
  assert.deepEqual(readStage2Submission(next.token).approval, done.approval);
  const rows = results();
  assert.equal(rows.find(row => row.kind === 'game-camera').recheckSource.unavailable, false);
  assert.equal(rows.find(row => row.kind === 'gdd-game-loop').sourceChanged, undefined);
  assert.equal(rows.find(row => row.kind === 'gdd-positioning').productCurrent, true);
  await writeFile(path, syntheticDesignPng('new version', 7, 4));
  assert.deepEqual(results().find(row => row.kind === 'game-camera').recheckSource.currentRefs, revised.recheckSource.currentRefs);
  const other = structuredClone(source);
  other.candidates[0].images.主图 = 'docs/other.png';
  await writeFile(join(repo, 'docs/other.png'), await readFile(path));
  await put(target.briefPath, other);
  await assert.rejects(submit(loop, { decision: 'APPROVED' }), /游戏视角/);
  await put(target.briefPath, source);
  assert.equal((await submit(loop, { decision: 'APPROVED' })).decision, 'APPROVED');
});

test('视角评分与候选一一对应，快捷改进不代签，重置只影响视角和下游', async t => {
  const { repo, workItemPath, card, submit, target, candidates, gameLoop, productRef, core, put, text } = await cameraFixture(t);
  const items = candidates.map(({ id, label }) => ({ id, label, rubric: 'gameCamera',
    criteria: [1, 2, 2, 2, 2].map(score => ({ score, reason: '核对矿车行进时的可见范围' })) }));
  const params = { projectPath: repo, workItemPath, review: 'stage2_review', ...target, quality: { items } };
  assert.throws(() => takeWorkshopQuality({ ...params, quality: { items: items.slice(1) } }), /逐个对应/);
  const panel = await card(target);
  await bindReviewQuality(panel, takeWorkshopQuality(params).input);
  assert.equal(panel.quality.score, 8.5);
  const session = { snapshot: panel, scope: { token: panel.token } };
  const request = { action: 'optimize', token: panel.token, key: panel.qualityKey, target: 9, ids: ['side'] };
  assert.match((await qualityAction(session, request)).structuredContent.message, /game-camera/);
  assert.equal(card(target, 'read_stage2_review').decision, 'PENDING');
  const selectionDetails = { settings: candidates[0].settings, additionalViews: [{ id: 'above', settings: candidates[1].settings }] };
  const approved = await submit(panel, { decision: 'APPROVED', selectedId: 'side', selectionDetails });
  assert.deepEqual(approved.approval.selectionDetails, selectionDetails);
  assert.match(approved.approval.userText, /侧面观察落点.*从上方识别矿脉/su);
  // 同一轮重试不得悄悄取消已签署的辅助视角。
  await assert.rejects(submit(panel, { decision: 'APPROVED', selectedId: 'side',
    selectionDetails: { settings: candidates[0].settings } }), /已有审阅决定/);
  await assert.rejects(qualityAction(session, request), /变化/);
  const { record } = await readWorkshopHistory({ projectPath: repo, workItemPath, recordId: panel.historyId });
  assert.equal(record.quality.score, 8.5);
  await submit(await card(gameLoop), { decision: 'APPROVED' });
  await submit(await card({ kind: 'gdd-release-scope', briefPath: productRef.path }), { decision: 'APPROVED' });
  await submit(await card(core), { decision: 'APPROVED' });
  const work = loadWork(repo, workItemPath);
  const rows = listProjectWorkshopReviewResults(repo, workItemPath, work);
  const camera = rows.find(row => row.kind === 'game-camera');
  const { affectedIds } = planProjectReviewReset(repo, workItemPath, work, rows, camera, '修改主视角');
  assert.deepEqual(rows.filter(row => affectedIds.includes(row.id)).map(row => row.kind),
    ['game-camera', 'gdd-game-loop', 'gdd-release-scope', 'core-loop']);
  const position = rows.find(row => row.kind === 'gdd-positioning');
  const reset = planProjectReviewReset(repo, workItemPath, work, rows, position, '调整目标玩家');
  assert.deepEqual(rows.filter(row => reset.affectedIds.includes(row.id)).map(row => row.kind),
    ['gdd-positioning', 'game-camera', 'gdd-game-loop', 'gdd-release-scope', 'core-loop']);
  // 同一路径改定位文案时，原选择及评分直接沿用，无需触发重置或补签。
  await put(productRef.path, text.replace('矿工沿轨道移动', '新手矿工沿轨道移动'));
  const updated = await card({ kind: 'gdd-positioning', briefPath: productRef.path });
  assert.match(updated.reviewText, /新手矿工/);
  assert.deepEqual(updated.decisionRef, position.reviewRef);
  assert.equal(updated.token, undefined);
  const restored = card(target, 'read_stage2_review');
  assert.equal(restored.decision, 'APPROVED');
  assert.equal(restored.approval.selectedId, 'side');
  assert.deepEqual(restored.approval.selectionDetails, selectionDetails);
  assert.equal(restored.approval.userMessageRef, approved.approval.userMessageRef);
  assert.deepEqual(restored.decisionRef, approved.decisionRef);
  assert.equal(restored.inheritedFrom, undefined);
  assert.equal(card(gameLoop, 'read_stage2_review').decision, 'APPROVED');
  const current = await card(target);
  assert.equal(current.token, undefined);
  const refreshed = await readWorkshopHistory({ projectPath: repo, workItemPath, recordId: current.historyId });
  assert.equal(refreshed.record.quality.score, 8.5);
});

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
    // 改稿后既可改为多语，也可缩回单语，交接内容须与本轮决定一致。
    const selectionDetails = revision % 2 ? { languages: ['en', 'ja'], defaultLanguage: 'ja', allowLanguageSwitch: true, orientation: 'portrait' } : landscapeGame;
    const approved = await submit(pending, { decision: 'APPROVED', selectedId, selectionDetails });
    const read = await card(target, 'read_stage2_review');
    assert.deepEqual(read.approval, approved.approval);
    assert.deepEqual(read.approval.selectionDetails, selectionDetails);
    assert.deepEqual(read.selectionDetails, selectionDetails);
    assert.ok(read.designInstruction.includes(JSON.stringify(selectionDetails)));
    assert.match(read.designInstruction, revision % 2 ? /竖屏 · 1080×1920 · 按宽适配/ : /横屏 · 1920×1080 · 按高适配/);
    assert.ok(read.designInstruction.includes('按设备语言初始化，未匹配时使用 ' + selectionDetails.defaultLanguage));
    assert.match(read.designInstruction, selectionDetails.allowLanguageSwitch ? /在设置中加入语言切换.*跟随系统.*重启/ : /不添加语言切换入口/);
    assert.match(read.designInstruction, expected);
    assert.equal(read.designInstruction.includes('激励视频、插页和 Banner 横幅'), ['ads', 'hybrid'].includes(selectedId));
    assert.doesNotMatch(read.designInstruction, /定价|频控|发放|叠加|资格恢复/u);
    if (selectedId !== 'none') {
      assert.match(read.designInstruction, /逐渠道.*盈利机会.*用户场景.*额外价值.*取舍依据.*负责模块.*暂缓.*复核条件.*不适用/u);
      assert.match(read.designInstruction, /阶段 5 V1.*机会编号.*触发点和盈利功能点/u);
    } else {
      assert.match(read.designInstruction, /免填盈利机会清单.*不得采用/u);
      assert.doesNotMatch(read.designInstruction, /盈利功能点/u);
    }
    prior = await register(approved);
    const claim = await callWorkshopContinuation('claim_workshop_continuation', prior);
    assert.ok(claim.instruction.startsWith(read.designInstruction));
    assert.match(claim.instruction, /GDD 分组/u);
  }
  // 续作账本仅存决定引用，不保存策划指令或选择副本。
  assert.doesNotMatch(await readFile(join(repo, 'continuations/continuations.json'), 'utf8'), /盈利功能点|selectedId|defaultLanguage/u);
});

test('客户端必须明确选择支持语言和默认语言，退回、其他卡与重复提交均不能改写决定', async (t) => {
  const { card, submit, monetization, productRef } = await fixture(t);
  const pending = await card(monetization);
  assert.deepEqual(pending.languageOptions.map(({ id }) => id), ['zh-CN', 'en', 'ja', 'ru', 'es']);
  assert.deepEqual(pending.languageDefaults, { languages: ['en'], defaultLanguage: 'en', allowLanguageSwitch: false });
  assert.equal(pending.selectionDetails, undefined);
  const choice = { decision: 'APPROVED', selectedId: 'none' };
  await assert.rejects(submit(pending, choice), /语言/);
  for (const selectionDetails of [
    { languages: [], defaultLanguage: 'en' },
    { languages: ['en', 'en'], defaultLanguage: 'en' },
    { languages: ['en', '不合法的语言'], defaultLanguage: 'en' },
    { languages: ['fr-CA'], defaultLanguage: 'fr-CA' },
    { languages: ['es'] },
    { languages: ['ru', 'es'], defaultLanguage: 'zh-CN' },
    { languages: ['en'], defaultLanguage: 'en', allowLanguageSwitch: true },
    { languages: ['en', 'ja'], defaultLanguage: 'en', allowLanguageSwitch: 'false' },
  ]) await assert.rejects(submit(pending, { ...choice, selectionDetails }), /语言/);
  await assert.rejects(submit(pending, { decision: 'REJECTED', feedback: '调整语言', selectionDetails: landscapeGame }), /语言/);
  assert.deepEqual(pending.displayOptions.map(item => [item.id, item.width, item.height, item.fitAxis]),
    [['portrait', 1080, 1920, 'width'], ['landscape', 1920, 1080, 'height']]);
  for (const orientation of [undefined, 'both', ['portrait', 'landscape']]) {
    await assert.rejects(submit(pending, { ...choice, selectionDetails: { ...landscapeGame, orientation } }), /屏幕朝向/);
  }
  const selectionDetails = { languages: ['ru', 'es'], defaultLanguage: 'es', allowLanguageSwitch: true, orientation: 'portrait' };
  const approved = await submit(pending, { ...choice, selectionDetails });
  assert.deepEqual(approved.approval.selectionDetails, selectionDetails);
  const recovered = readStage2Submission(pending.token);
  assert.deepEqual(recovered.decisionRef, approved.decisionRef);
  assert.deepEqual(recovered.selectionDetails, selectionDetails);
  assert.deepEqual((await submit(pending, { ...choice, selectionDetails })).decisionRef, approved.decisionRef);
  await assert.rejects(submit(pending, { ...choice, selectionDetails: { ...selectionDetails, defaultLanguage: 'ru' } }), /已有审阅决定/);
  await assert.rejects(submit(pending, { ...choice, selectionDetails: { ...selectionDetails, allowLanguageSwitch: false } }), /已有审阅决定/);
  const section = await card({ kind: 'gdd-positioning', briefPath: productRef.path });
  assert.equal(section.languageOptions, undefined);
  await assert.rejects(submit(section, { decision: 'APPROVED', selectionDetails, ...miningChoice }), /语言/);
});

/** 同稿同步已确认的项目语言不应替换原决定，也不能使已通过的下游审阅失效。 */
test('同稿回传改选后的语言，读取和展示均保留原决定、GDD 与试玩凭据', async (t) => {
  const { repo, workItemPath, card, submit, monetization, productRef, core } = await fixture(t, 'ads');
  const pending = await card(monetization);
  const selectionDetails = { languages: ['en', 'es'], defaultLanguage: 'es', allowLanguageSwitch: false, orientation: 'portrait' };
  const mode = await submit(pending, { decision: 'APPROVED', selectedId: 'ads', selectionDetails });
  const gdd = await approveGdd(repo, workItemPath, productRef.path);
  const loop = await submit(await card(core), { decision: 'APPROVED' });
  for (const name of ['read_stage2_review', SHOW_STAGE2_REVIEW]) {
    const current = await card({ ...monetization, languageDefaults: selectionDetails }, name);
    assert.deepEqual(current.approval, mode.approval);
    assert.equal(current.token, undefined);
    assert.deepEqual(current.selectionDetails, selectionDetails);
  }
  assert.deepEqual(readStage2Submission(pending.token).decisionRef, mode.decisionRef);
  const final = { kind: 'gdd-release-scope', briefPath: productRef.path };
  assert.deepEqual((await card(final, 'read_stage2_review')).approval, gdd[final.kind]);
  assert.deepEqual((await card(core, 'read_stage2_review')).approval, loop.approval);

  // 仅更改默认语种也属于新的范围选择，未重新确认前不能继续使用下游决定。
  const changed = await card({ ...monetization, languageDefaults: { ...selectionDetails, defaultLanguage: 'en' } });
  assert.equal(changed.decision, 'PENDING');
  await assert.rejects(card(final), /盈利模式/);
});

test('已有项目可带入额外语言，预选变化使旧令牌失效，换稿只预选上轮真实决定', async (t) => {
  const { card, submit, monetization, put, productRef } = await fixture(t);
  const initial = await card(monetization);
  await assert.rejects(card({ ...monetization, languageDefaults: { languages: ['en', 'EN'], defaultLanguage: 'en' } }), /语言/);
  const languageDefaults = { languages: ['fr-CA', 'en'], defaultLanguage: 'fr-CA', allowLanguageSwitch: false };
  const current = await card({ ...monetization, languageDefaults });
  assert.notEqual(current.reviewVersion, initial.reviewVersion);
  assert.deepEqual(current.languageDefaults, languageDefaults);
  assert.ok(current.languageOptions.some(({ id }) => id === 'fr-CA'));
  assert.deepEqual((await card(monetization, 'read_stage2_review')).languageDefaults, languageDefaults);
  const choice = { decision: 'APPROVED', selectedId: 'none' };
  await assert.rejects(submit(initial, { ...choice, selectionDetails: landscapeGame }), /轮次已变化/);
  const selectionDetails = { languages: ['ja', 'fr-CA'], defaultLanguage: 'ja', allowLanguageSwitch: true, orientation: 'landscape' };
  await submit(current, { ...choice, selectionDetails });
  assert.deepEqual((await card(monetization, 'read_stage2_review')).approval.selectionDetails, selectionDetails);

  // 同一路径直接保留用户决定，另换方案文件才需依据上轮实际选择再次确认。
  await put(monetization.briefPath, '更新了免费体验承诺。');
  const same = await card(monetization);
  assert.equal(same.decision, 'APPROVED');
  assert.deepEqual(same.approval.selectionDetails, selectionDetails);
  assert.equal(same.token, undefined);
  const other = await put('docs/other-monetization.md', same.reviewText);
  const revised = await card({ ...monetization, briefPath: other.path });
  assert.deepEqual(revised.languageDefaults, selectionDetails);
  assert.equal(revised.decision, 'PENDING');
  assert.equal(revised.approval, undefined);
  await assert.rejects(card({ kind: 'gdd-positioning', briefPath: productRef.path }), /盈利模式/);
  await assert.rejects(submit(revised, choice), /语言/);
  await submit(revised, { ...choice, selectionDetails });
  assert.equal((await card({ kind: 'gdd-positioning', briefPath: productRef.path })).decision, 'PENDING');
});

test('阶段 2 两类审阅分别引用方案与原型，原地修订保留轮次，换路径阻止旧卡提交', async (t) => {
  const { repo, workItemPath, card, submit, put, core, monetization, prototype, productRef } = await fixture(t, 'paid-download');
  await assert.rejects(card({ ...core, prototypePath: undefined }), /须提供原型路径/);
  const modeCard = await card(monetization);
  assert.deepEqual(modeCard.options.map(({ id }) => id), ['iap', 'ads', 'hybrid', 'paid-download', 'none']);
  await assert.rejects(card(core), /GDD|确认|试玩/);
  await assert.rejects(card({ kind: 'gdd-positioning', briefPath: productRef.path }), /盈利模式/);
  await assert.rejects(submit(modeCard, { decision: 'APPROVED', selectionDetails: landscapeGame }), /选择有效的盈利模式/);
  const selected = await submit(modeCard, { decision: 'APPROVED', selectedId: 'paid-download', selectionDetails: landscapeGame });
  await approveGdd(repo, workItemPath, productRef.path);
  const loopCard = await card(core);
  assert.deepEqual(loopCard.prototypeRef, prototype);
  assert.equal(loopCard.prototypeHtml, prototypeHtml);
  assert.equal(modeCard.prototypeHtml, undefined);
  assert.equal(loopCard.options, undefined);
  await transitionWork({ repo, workItem: workItemPath, to: 'BLOCKED', args: { reason: '等待两项审阅' } });
  await assert.rejects(submit(loopCard, { decision: 'APPROVED', selectedId: 'none' }), /不接受盈利模式选项/);
  assert.equal(selected.selectedId, 'paid-download');
  assert.match(selected.approval.userText, /^确认盈利模式：付费下载\n.*语言/su);
  assert.equal((await card(core, 'read_stage2_review')).decision, 'PENDING');
  await assert.rejects(submit(modeCard, { decision: 'APPROVED', selectedId: 'ads', selectionDetails: landscapeGame }), /已有审阅决定/);

  const updatedHtml = prototypeHtml.replace('采矿原型', '采矿原型修订版');
  await put(prototype.path, updatedHtml);
  const refreshed = await card(core);
  assert.equal(refreshed.reviewVersion, loopCard.reviewVersion);
  assert.equal(refreshed.prototypeHtml, updatedHtml);
  const other = await put('prototype/other.html', updatedHtml);
  const revised = await card({ ...core, prototypePath: other.path });
  assert.notEqual(revised.reviewVersion, loopCard.reviewVersion);
  await assert.rejects(submit(loopCard, { decision: 'APPROVED' }), /原型或轮次已变化/);
  const rejected = await submit(revised, { decision: 'REJECTED', feedback: '补充结算提示' });
  assert.equal(rejected.feedback, '补充结算提示');
  assert.equal(rejected.approval, undefined);
  assert.deepEqual((await card(monetization, 'read_stage2_review')).approval, selected.approval);
});

test('直接送审盈利与试玩说明，活动表仅保留一次，提交后正文只存于正式决定', async (t) => {
  const { repo, workItemPath, card, submit, advance, prototype, productRef } = await fixture(t, 'paid-download');
  const target = { kind: 'monetization', briefText: '下载前按商店标价一次付费。' };
  await assert.rejects(card({ ...target, briefPath: productRef.path }), /只能提供一个/);
  await assert.rejects(card({ ...target, kind: 'gdd-positioning' }), /正式文档/);
  const pending = await card(target);
  assert.equal((await card(target)).token, pending.token);
  const mode = await submit(pending, { decision: 'APPROVED', selectedId: 'paid-download', selectionDetails: landscapeGame });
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

/** 其他章节、过期卡片和推荐稿都不能替代本轮分渠道形式评估。 */
test('广告 GDD 末组列全遗漏，补齐暂缓和不适用后允许只启用激励，提交前换稿重查', async t => {
  const { repo, workItemPath, card, submit, put, monetization, productRef } = await fixture(t, 'ads');
  await submit(await card(monetization), { decision: 'APPROVED', selectedId: 'ads', selectionDetails: landscapeGame });
  const briefPath = productRef.path;
  const complete = gddText('', 'ads').replace('| 版本与渠道 | 形式 |', '### 各渠道形式\n\n| 版本与渠道 | 形式 |');
  const incomplete = complete.replace(/^\| 首版 Web \| (?:插页|Banner 横幅).*$/gmu, '')
    + '\n\n## 过期的演示稿\n\n' + complete.slice(complete.indexOf('| 版本与渠道 | 形式 |'), complete.indexOf('## 试玩证据与验收'));
  await put(briefPath, incomplete);
  for (const kind of gddGroups.slice(0, 2)) {
    await submit(await card({ kind, briefPath }), { decision: 'APPROVED', ...(kind === 'gdd-positioning' && miningChoice) });
    if (kind === 'gdd-positioning') await confirmExpansion(repo, workItemPath);
  }
  const target = { kind: gddGroups.at(-1), briefPath };
  await assert.rejects(card(target), /首版 Web.*缺少插页、Banner 横幅评估/u);
  // 其他章节中的机会清单不能替代本版范围，移出范围章后须要求补评。
  await put(briefPath, complete.replace('| 版本与渠道 | 机会编号 |', '## 示例\n\n| 版本与渠道 | 机会编号 |'));
  await assert.rejects(card(target), /首版 Web.*缺少盈利机会评估/u);
  await put(briefPath, complete);
  const pending = await card(target);
  await put(briefPath, incomplete);
  await assert.rejects(submit(pending, { decision: 'APPROVED' }), /缺少插页|变化|变更|失效|过期/u);
  await put(briefPath, complete);
  assert.equal((await submit(await card(target), { decision: 'APPROVED' })).decision, 'APPROVED');
});

test('阶段 2 只接受当前原型及其试玩说明和实际选择的盈利模式凭据', async (t) => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, coreBrief, prototype, productRef } = await fixture(t, 'ads');
  const mode = await submit(await card(monetization), { decision: 'APPROVED', selectedId: 'ads', selectionDetails: landscapeGame });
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
  await assert.rejects(advance(2, { ...spec, monetizationReview: { ...mode.approval,
    selectionDetails: { ...landscapeGame, orientation: 'portrait' } } }), /屏幕朝向与用户实际选择不一致/);
  for (const selectionDetails of [undefined, { languages: ['en'], defaultLanguage: 'en', orientation: 'landscape' }]) {
    await assert.rejects(advance(2, { ...spec, monetizationReview: { ...mode.approval, selectionDetails } }), /语言/);
  }
  await assert.rejects(advance(2, { ...spec, approval: { ...loop.approval, cardDecisionRef: mode.decisionRef } }), /卡片决定.*不匹配/);
  await put(core.briefPath, '修改后的试玩说明');
  const other = await put('docs/other-loop.md', '修改后的试玩说明');
  await assert.rejects(advance(2, { ...spec, approval: { ...loop.approval, reviewRef: other } }), /试玩说明/);
  const updated = await card(core);
  assert.equal(updated.reviewText, '修改后的试玩说明');
  assert.deepEqual(updated.approval, loop.approval);
  const done = await advance(2, spec);
  assert.match(done.metadata.progress, /^进度 3·/);
  await assert.rejects(card(core), /不处于产品定义阶段/);
});

test('盈利模式必须有当前有效的人工作出选择，待审、退回和旧决定不能放行', async (t) => {
  const { repo, workItemPath, card, submit, put, advance, core, monetization, prototype, productRef } = await fixture(t, 'ads');
  const first = await card(monetization);
  await assert.rejects(submit(first, { decision: 'APPROVED', selectionDetails: landscapeGame }), /选择有效的盈利模式/);
  const previous = await submit(first, { decision: 'APPROVED', selectedId: 'ads', selectionDetails: landscapeGame });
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
    decision: 'APPROVED', selectedId: 'none', selectionDetails: landscapeGame,
  });
  await assert.rejects(advance(2, { ...spec, monetizationReview: approved.approval }), /盈利模式.*GDD/);
  await assert.rejects(approveGdd(repo, workItemPath, productRef.path), /本版模式|盈利模式/u);
  spec.productRef = await put(productRef.path, gddText());
  const nextGdd = await approveGdd(repo, workItemPath, productRef.path);
  const nextLoop = await card(core);
  assert.equal(nextLoop.decision, 'APPROVED');
  assert.deepEqual(nextLoop.inheritedFrom, loop.decisionRef);
  assert.equal(nextLoop.userMessageRef, loop.userMessageRef);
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
  const { repo, workItemPath, card, submit, put, advance, core, monetization, prototype, productRef } = await fixture(t, 'ads');
  const modeCard = await card(monetization);
  const selectionDetails = { languages: ['en', 'es'], defaultLanguage: 'es', allowLanguageSwitch: true, orientation: 'portrait' };
  const mode = await submit(modeCard, { decision: 'APPROVED', selectedId: 'ads', selectionDetails });
  const gddReviews = await approveGdd(repo, workItemPath, productRef.path);
  const loop = await submit(await card(core), { decision: 'APPROVED' });
  const work = loadWork(repo, workItemPath);
  const results = listProjectWorkshopReviewResults(repo, workItemPath, work);
  assert.deepEqual(results.filter(({ kind }) => ['monetization', 'core-loop'].includes(kind))
    .map(({ title, decision }) => [title, decision]), [['盈利模式、界面语言与屏幕设置', 'APPROVED'], ['核心循环试玩', 'APPROVED']]);
  const chosen = results.find(({ kind }) => kind === 'monetization');
  assert.deepEqual(chosen.selectionDetails, selectionDetails);
  assert.equal(chosen.resettable, true);
  await withWorkLock(repo, workItemPath, () => resetProjectWorkshopReview(repo, workItemPath, work, chosen));
  const pending = await card(monetization, 'read_stage2_review');
  assert.equal(pending.decision, 'PENDING');
  assert.deepEqual(pending.languageDefaults, selectionDetails);
  assert.throws(() => card(core, 'read_stage2_review'), /先确认 GDD 三组方案/);
  await assert.rejects(submit(modeCard, { decision: 'APPROVED', selectedId: 'ads', selectionDetails: landscapeGame }), /轮次已变化/);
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
  const freshMode = await submit(await card(monetization), { decision: 'APPROVED', selectedId: 'none', selectionDetails: landscapeGame });
  await assert.rejects(advance(2, { ...spec, monetizationReview: freshMode.approval }), /盈利模式.*GDD/);
  spec.productRef = await put(productRef.path, gddText());
  const nextGdd = await approveGdd(repo, workItemPath, productRef.path);
  const nextLoop = await card(core);
  assert.equal(nextLoop.decision, 'APPROVED');
  assert.deepEqual(nextLoop.inheritedFrom, loop.decisionRef);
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
  for (const invalid of [gddText().replace('## 体验表达', '## 新标题'), gddText().replace(/视角豁免：[^\n]+\n体验表达的具体方案。/, ''),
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
    approvals[kind] = (await submit(selected, { decision: 'APPROVED', ...(kind === 'gdd-positioning' && miningChoice) })).approval;
    if (kind === 'gdd-positioning') {
      // 视角豁免只省略视角卡，仍须先由用户决定创意范围。
      await assert.rejects(card(target('gdd-game-loop')), /创意拓展/);
      await confirmExpansion(repo, workItemPath);
    }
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

  // 原地修订保留已通过的两组，显式退回的末组需重新提交。
  productRef = await put(productRef.path, gddText('增加装备组合及其解锁规则。'));
  const unchanged = await card(target('gdd-positioning'), 'read_stage2_review');
  assert.deepEqual(unchanged.approval, approvals['gdd-positioning']);
  const revised = await card(target('gdd-game-loop'));
  assert.equal(revised.token, undefined);
  assert.deepEqual(revised.approval, approvals['gdd-game-loop']);
  assert.match(revised.reviewText, /增加装备组合/);
  const finalCard = await card(target('gdd-release-scope'));
  assert.notEqual(finalCard.reviewVersion, lastCard.reviewVersion);
  await assert.rejects(submit(lastCard, { decision: 'APPROVED' }), /轮次|已变化/);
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

test('最终试玩待审时须可操作，批准后沿用原决定和签署路径，只复核正式 GDD', async (t) => {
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
  await put(prototype.path, '<html><body>没有交互</body></html>');
  await assert.rejects(submit(pending, { decision: 'APPROVED' }), /HTML/);
  await put(prototype.path, prototypeHtml);
  const approved = await submit(pending, { decision: 'APPROVED' });
  const receipt = JSON.parse(await readFile(join(repo, approved.decisionRef.path), 'utf8'));
  assert.deepEqual(receipt.basis.gddDecisionRef, gddReviews['gdd-release-scope'].cardDecisionRef);
  const spec = {
    productRef, prototypeRef: prototype, gddReviews, approval: approved.approval,
    monetizationReview: await approveMonetization(repo, workItemPath, monetization.briefPath),
    gameLoop: { start: '进场', action: '采矿', resolution: '撤离', feedback: '显示奖励', result: '保存奖励', next: '再次出发' },
  };

  // 内容相同但路径不同的文件不能复用原凭据，正式 GDD 仍须保留必备章节。
  const revised = gddText('增加装备组合及其解锁规则。');
  await put(productRef.path, revised.replace('## 核心规则与状态', '## 其他说明'));
  await assert.rejects(advance(2, spec), /核心规则与状态/);
  await assert.rejects(card(core), /GDD|确认|试玩/);
  await put(productRef.path, revised);
  const otherProduct = await put('docs/other.md', revised);
  await assert.rejects(advance(2, { ...spec, productRef: otherProduct }), /GDD/);
  const revisedRule = await card({ kind: 'gdd-game-loop', briefPath: productRef.path });
  assert.deepEqual(revisedRule.approval, gddReviews['gdd-game-loop']);
  assert.equal(revisedRule.token, undefined);
  const revisedFinal = await card({ kind: 'gdd-release-scope', briefPath: productRef.path });
  assert.deepEqual(revisedFinal.approval, gddReviews['gdd-release-scope']);
  assert.equal(revisedFinal.token, undefined);
  const current = await card(core);
  assert.deepEqual(current.decisionRef, approved.decisionRef);
  assert.equal(current.userMessageRef, approved.userMessageRef);
  assert.equal(current.token, undefined);
  await assert.rejects(submit(pending, { decision: 'REJECTED', feedback: '撤销之前的确认' }), /已有审阅决定/);
  await put(prototype.path, '<!doctype html><html><body><p>只有文字</p></body></html>');
  assert.deepEqual(card(core, 'read_stage2_review').approval, approved.approval);
  await rm(join(repo, prototype.path));
  assert.deepEqual(readStage2Submission(pending.token).approval, approved.approval);
  const otherPrototype = await put('prototype/other.html', prototypeHtml);
  await assert.rejects(advance(2, { ...spec, prototypeRef: otherPrototype }), /试玩|目标/);
  await assert.rejects(advance(2, { ...spec, prototypeRef: undefined }), /原型/);
  await assert.rejects(advance(2, { ...spec, prototypeRef: otherPrototype, approval: { ...approved.approval, targetRef: otherPrototype } }), /不匹配/);
  // 即使同时换掉决定与规格中的路径，仍不能凭旧卡签署身份虚构对另一份原型的确认。
  await put(approved.decisionRef.path, { ...receipt, targetRef: otherPrototype });
  await assert.rejects(advance(2, { ...spec, prototypeRef: otherPrototype, approval: { ...approved.approval, targetRef: otherPrototype } }), /当前卡片登记/);
  await put(approved.decisionRef.path, receipt);
  const newLoop = await card(core);
  assert.equal(newLoop.prototypeHtml, undefined);
  assert.deepEqual(newLoop.approval, approved.approval);
  assert.match((await advance(2, spec)).metadata.progress, /^进度 3·/);
});
