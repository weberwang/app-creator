import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { assertPlanningReviews } from '../../skills/app-workflow-control/scripts/runtime/planning-review-files.mjs';
import { requireArtDecision } from '../../skills/app-workflow-control/scripts/runtime/stage4-art-review.mjs';
import { callStage4StyleReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { visualStandardsFor, verifyVisualStandards } from '../../skills/app-workflow-control/scripts/runtime/visual-standards.mjs';
import { freezeReviewContent } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-content.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset, listWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { artBoardTargets } from '../../skills/app-workflow-control/scripts/runtime/workshop-image-targets.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { bindReviewQuality, qualityAction, reassessReviewQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { workshopScoreNotice } from '../../skills/app-workflow-control/scripts/runtime/workshop-quality-overview.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';

/** 分别经游戏画法卡与应用三轴卡确认方向，共用后续的三张测试图。 */
async function stage4ArtFixture(t, stack = 'phaser') {
  const { repo, work, workPath, save, call } = await setup(t, { type: 'FOUNDATION', stack });
  const app = stack === 'flutter';
  const tokenKey = app ? 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR' : 'STAGE4_STYLE_REVIEW_TOKENS_DIR';
  const oldTokens = process.env[tokenKey];
  process.env[tokenKey] = join(repo, 'style-tokens');
  t.after(() => {
    if (oldTokens === undefined) delete process.env[tokenKey];
    else process.env[tokenKey] = oldTokens;
  });
  const source = { fileRef: await frozenReview(repo, await put(repo, 'approval/reference.md', '世界设定与玩法依据')) };
  const visualResearchRef = await frozenReview(repo, await putJson(repo, 'approval/research.json', {
    schemaVersion: '1.0', stack: work.stack, projectId: work.projectId,
    productResearch: Object.fromEntries(['market', 'competitor', 'audience'].map((id) => [id, { finding: '目标清晰', source }])),
    artReferences: [{ source, observation: '背景低饱和', applicability: '突出交互目标' }],
  }));
  const proposalPath = await putJson(repo, 'approval/style.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, visualResearchRef,
    ...(app ? { recommendedId: 'platform-native', reason: '使用熟悉的导航',
      recommendedPresentationId: 'task-form-list', presentationReason: '突出当前任务' } : { recommendedId: 'pixel-art', reason: '像素剪影' }),
  });
  const tool = app ? 'stage4_app_style_review' : 'stage4_style_review';
  const style = await callStage4StyleReviewTool(repo, `show_${tool}`, { workItemPath: workPath, proposalPath });
  const confirmed = await callStage4StyleReviewTool(repo, `submit_${tool}`, {
    token: style.token, decision: 'APPROVED', selectedId: style.recommendedId,
  });
  if (app) assert.deepEqual([confirmed.selectedId, confirmed.recommendedPresentationId, confirmed.selectedPaletteId, confirmed.selectedPresentationId],
    ['platform-native', 'task-form-list', undefined, undefined]);
  const images = [];
  for (const index of [1, 2, 3]) {
    const path = await put(repo, `approval/sketch-${index}.png`, syntheticDesignPng(`草图${index}`, 24, 24));
    images.push({ id: `sketch-${index}`, title: `草图 ${index}`, image: await frozenReview(repo, path) });
  }
  const sketchPath = 'approval/sketches.json';
  const sketch = { stage: '4', kind: 'global-style-sketches', reviewId: 'sketches', title: '风格草图',
    mode: 'select-one', hasCharacters: true, styleDecisionRef: confirmed.decisionRef, items: images };
  const sketchArgs = { workItemPath: workPath, manifestPath: sketchPath };
  /** 使用独立的测试文件验证各图的身份和摘要，不判断显示效果。 */
  async function page(id, title) {
    const path = await put(repo, 'approval/' + id + '.png', syntheticDesignPng(id, 24, 24));
    return { id, title, description: title + '的项目依据', image: await frozenReview(repo, path) };
  }
  const boards = { stage: '4', kind: 'global-art-boards', reviewId: 'boards', title: '专项设定', mode: 'all',
    uiContext: '同一港口任务，进入航线列表', items: await Promise.all([
      page('environment', '港口原画'), page('ui-c', '航线表'), page('ui-b', '明信片'), page('ui-a', '航海图'),
    ]) };
  const baseline = { stage: '4', kind: 'global-visual-baseline', reviewId: 'baseline', title: '完整合成稿',
    items: [await page('composite', '启航')] };
  /** 每批清单沿用自己的位置，模拟原卡返修和跨卡来源校验。 */
  async function show(manifest) {
    const manifestPath = 'approval/' + manifest.reviewId + '.json';
    await save(manifest, manifestPath);
    return call('show_art_review', { workItemPath: workPath, manifestPath });
  }
  /** 按原卡返回的令牌提交，避免测试绕过真实决定的验签。 */
  function submit(card, args = {}) {
    return call('submit_stage5_review', { token: card.token, decision: 'APPROVED', ...args });
  }
  return { repo, work, workPath, save, call, images, sketch, sketchPath, sketchArgs, proposalPath, style,
    boards, baseline, show, submit, page };
}

/** 中间卡整批提交，UI 单选固定选中第二个候选。 */
const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }];

/** 通过已冻结的草图和真实令牌验证改稿事务，图像只用于核对文件身份。 */
async function draftFixture(t) {
  const { repo, workPath, sketch, show, page, save } = await stage4ArtFixture(t);
  const first = await show(sketch);
  /** 固定同一量表，提供可控的分数变化，不执行画面评价。 */
  function grade(score, human = false) {
    return { items: [{ id: 'sketch-1', label: '草图 1', rubric: 'art',
      criteria: Array.from({ length: 5 }, (_, index) => human && !index
        ? { score: null, method: 'human', reason: '待用户评价' } : { score, reason: '项目依据' }) }] };
  }
  /** 只通过当前卡片的评分入口发起操作。 */
  async function action(snapshot, action, args) {
    const token = snapshot.token;
    return (await qualityAction({ scope: { token }, snapshot }, { token, key: snapshot.qualityKey, action, ...args })).structuredContent;
  }
  /** 用独立路径交每一稿，验证换稿不会覆盖原档。 */
  async function deliver(name, input, index = 0) {
    const items = [...sketch.items];
    const original = items[index];
    const replacement = await page(name, original.title);
    items[index] = { ...original, image: replacement.image };
    const manifestPath = 'approval/' + name + '.json';
    await save({ ...sketch, items }, manifestPath);
    const card = await callStage5ReviewTool(repo, 'show_art_review', { workItemPath: workPath, manifestPath }, undefined, input);
    await bindReviewQuality(card, input);
    return card;
  }
  return { first, action, grade, deliver, workPath, repo };
}

test('阶段 4 自动改稿逐轮更换凭据、复评并限制三轮，前后对比只读本轮图件', async t => {
  const { first, grade, deliver, action, workPath, repo } = await draftFixture(t);
  await bindReviewQuality(first, grade(1));
  const selection = { ids: ['sketch-1'], target: 9 };
  const initial = await action(first, 'optimize', selection);
  assert.match(initial.message, /自动出设计新稿/);
  assert.ok(initial.message.includes(initial.draftKey));
  await assert.rejects(action(first, 'optimize', selection), /正在自动改稿/);
  await assert.rejects(reassessReviewQuality(repo, workPath, { ...grade(2), reassessKey: first.qualityKey }), /同稿/);
  let draftKey = initial.draftKey;
  let previous = first;
  for (const round of [1, 2, 3]) {
    const input = { ...grade(1 + round / 5), draftKey, draftChanges: '调整线条', target: 9 };
    await assert.rejects(deliver('wrong-' + round, input, 1), /未更新选中/);
    await assert.rejects(deliver('weight-' + round, { ...input, target: 7 }), /原目标/);
    const card = await deliver('round-' + round, input);
    const notice = workshopScoreNotice(card, workPath);
    assert.equal(notice.draft.round, round);
    assert.equal(notice.draft.status, round === 3 ? 'limit' : 'continue');
    assert.equal(card.decision, 'PENDING');
    const { pairs, previousScore, currentScore } = card.draftImprovement.comparison;
    assert.equal(previousScore, previous.quality.score);
    assert.equal(currentScore, card.quality.score);
    assert.equal(pairs.length, 1);
    for (const assetId of [pairs[0].before, pairs[0].after]) {
      assert.match((await action(card, 'compare', { assetId })).dataUrl, /^data:image\/png;base64,/);
    }
    await assert.rejects(action(card, 'compare', { assetId: '0'.repeat(64) }), /不属于/);
    await assert.rejects(deliver('stale-' + round, input), /失效/);
    assert.notEqual(notice.draft.draftKey, draftKey);
    draftKey = notice.draft.draftKey;
    previous = card;
  }
  assert.equal(draftKey, undefined);
  const next = await action(previous, 'optimize', selection);
  await assert.rejects(action(previous, 'cancel', { draftKey: initial.draftKey }), /已变化/);
  await action(previous, 'cancel', { draftKey: next.draftKey });
  await assert.rejects(deliver('late', { ...grade(2), target: 9, draftKey: next.draftKey, draftChanges: '延迟请求' }), /失效/);
});

test('阶段 4 自动改稿缺少人工分时停止，旧稿人工分不能带入新图', async t => {
  const { first, grade, action, deliver } = await draftFixture(t);
  await bindReviewQuality(first, grade(1, true));
  const selection = { ids: ['sketch-1'], target: 9 };
  await action(first, 'rate', { id: 'sketch-1', ratings: [{ index: 0, score: 1, reason: '需要改图' }] });
  const { draftKey } = await action(first, 'optimize', selection);
  const input = { ...grade(1, true), draftKey, target: 9, draftChanges: '更新设计' };
  await assert.rejects(deliver('method', { ...input, ...grade(2) }), /评分方式/);
  const card = await deliver('pending', input);
  assert.equal(card.draftImprovement.comparison.status, 'human');
  assert.equal(card.draftImprovement.pendingKey, undefined);
  assert.equal(card.quality.score, null);
  assert.equal(card.decision, 'PENDING');
  const saved = await action(card, 'rate', { id: 'sketch-1', ratings: [{ index: 0, score: 2, reason: '已检查' }] });
  assert.equal(saved.draftImprovement.comparison.currentScore, 6);
  assert.equal(saved.draftImprovement.comparison.status, 'stopped');
});

test('阶段 4 自动改稿通过真实工坊交接源图，同分时终止本轮，不自动批准', async t => {
  const { repo, workPath, save, sketch, page } = await stage4ArtFixture(t);
  const manifestPath = 'approval/first.json';
  await save(sketch, manifestPath);
  await withWorkshopMcp(repo, async raw => {
    /** 通过实际工坊入口验证参数从对话层传到换稿校验和回执。 */
    async function call(name, args) {
      const result = await raw(name, args, { 'codex/thread-id': 'drafts', 'codex/turn-id': 'improve' });
      assert.ok(!result.isError, result.content[0].text);
      return result.structuredContent;
    }
    const quality = { target: 9, items: [{ id: 'sketch-1', label: '草图 1', rubric: 'art',
      criteria: Array.from({ length: 5 }, () => ({ score: 1, reason: '出图依据' })) }] };
    const args = { projectPath: repo, workItemPath: workPath, review: 'art_review', manifestPath, quality };
    const card = await call('show_app_workshop', args);
    /** 每一稿要打开自己的新令牌，不能复用上一稿的会话。 */
    const open = async reviewId => (await call('open_workshop_inline_review', {
      editorId: card.editorSession, workItemPath: workPath, reviewId })).snapshot;
    const snapshot = await open(card.focusReviewId);
    const job = await call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'workshop_quality_action',
      arguments: { token: snapshot.token, key: snapshot.qualityKey, action: 'optimize', target: 9, ids: ['sketch-1'] } });
    assert.ok(job.message.includes(manifestPath));
    assert.ok(job.draftKey);
    const nextPath = 'approval/revised.json';
    const img = await page('revised', '草图 1');
    await save({ ...sketch, items: [{ ...sketch.items[0], image: img.image }, ...sketch.items.slice(1)] }, nextPath);
    const result = await call('refresh_app_workshop', { ...args, manifestPath: nextPath,
      quality: { ...quality, draftKey: job.draftKey, draftChanges: '重新安排按钮' } });
    assert.equal(result.qualityChange.draft.status, 'stalled');
    const revised = await open(result.focusReviewId);
    assert.equal(revised.draftImprovement.comparison.status, 'stalled');
    assert.equal(revised.draftImprovement.pendingKey, undefined);
    assert.equal(revised.decision, 'PENDING');
  });
});

test('视觉规范只从选中的草图和 UI 继承，重置后不再发布，历史简报仍能按原件复核', async t => {
  const { repo, workPath, sketch, boards, show, submit } = await stage4ArtFixture(t);
  const work = loadWork(repo, workPath);
  for (const [index, item] of sketch.items.entries()) {
    item.visualSettings = [{ kind: 'structure', scope: 'project', description: '方向 ' + index }];
  }
  const card = await show(sketch);
  assert.equal(card.workItemId, undefined);
  assert.equal(visualStandardsFor(repo, work), undefined);
  const choice = await submit(card, { selectedId: 'sketch-2' });
  assert.deepEqual(visualStandardsFor(repo, work).map(row => row.itemId), ['sketch-2']);
  for (const [index, item] of boards.items.entries()) {
    if (item.id.startsWith('ui-')) item.visualSettings = [{ kind: 'controls', scope: 'similar', values: { corners: index + 4 } }];
  }
  const ui = await show({ ...boards, sketchDecisionRef: choice.decisionRef });
  assert.match(ui.items.find(row => row.id === 'ui-b').visualNotes[0], /同类对象.*圆角 6px/);
  await submit(ui, { choiceAnswers });
  const saved = visualStandardsFor(repo, work, { category: 'ui' });
  assert.deepEqual(saved.map(row => row.itemId), ['ui-b', 'sketch-2']);
  assert.equal(saved[0].values.corners, 6);
  assert.equal(visualStandardsFor(repo, work, { category: 'scene' }).length, 1);
  const rows = listWorkshopReviewResults(repo, workPath, work, 'foundation-engineering');
  const reset = await previewWorkshopReviewReset(repo, { workItemPath: workPath,
    reviewId: rows.find(row => row.kind === 'global-style-sketches').id, reason: '重选方向' });
  await applyWorkshopReviewReset(repo, reset.token);
  assert.equal(visualStandardsFor(repo, work, { category: 'ui' }), undefined);
  verifyVisualStandards(repo, saved);
  assert.throws(() => verifyVisualStandards(repo, [{ ...saved[0], scope: 'project' }]), /确认版本/);
});

for (const stack of ['phaser', 'flutter']) for (const hasCharacters of [true, false]) {
  test(`阶段 4 ${stack} ${hasCharacters ? '含角色' : '无角色'}均须经过画风、专项和合成定稿，加载复验整条链`, async (t) => {
    const { repo, workPath, call, images, sketch, boards, baseline, show, submit, page } = await stage4ArtFixture(t, stack);
    await assert.rejects(show(baseline), /artDecisionRef/);
    await assert.rejects(show({ ...sketch, items: [images[0], images[1], { ...images[2], image: images[0].image }] }), /三张独立图片/);
    await assert.rejects(show({ ...sketch, styleDecisionRef: { ...sketch.styleDecisionRef, sha256: images[0].image.sha256 } }), /全局风格方案/);
    await assert.rejects(show({ ...sketch, hasCharacters, confirmVisualBaseline: true }), /不得.*合并确认/);
    const selection = await show({ ...sketch, hasCharacters });
    assert.equal(selection.hasCharacters, hasCharacters);
    const decision = await submit(selection, { selectedId: 'sketch-1' });
    const currentWork = loadWork(repo, workPath);
    /** 只读取生成目标和参考身份，不启动生图。 */
    const targets = () => artBoardTargets(repo, workPath, currentWork, { designImageMethod: 'host-tool' });
    assert.deepEqual(targets().filter(row => row.artBoard.startsWith('ui-')).map(row => row.artBoard), ['ui-a', 'ui-b', 'ui-c']);
    assert.equal(targets().some(row => row.artBoard === 'character-style'), hasCharacters);
    assert.throws(() => assertEngineeringReviews(repo, currentWork), /专项设定.*合成定稿/);
    assert.throws(() => assertPlanningReviews(repo, currentWork), /专项设定.*合成定稿/);
    await assert.rejects(show({ ...baseline, artDecisionRef: decision.decisionRef }), /global-art-boards/);
    const loading = { stage: '4', kind: 'loading-design', reviewId: 'loading', title: '加载与 Toast 方案',
      items: [await page('scene-wait', '等待'), await page('toast', '航线已收藏')],
      recommendationReason: '图标容易识别', omittedReason: '单场景无跳转',
      loadingIdeas: [{ name: '信标', source: '灯塔', 'scene-wait': '闪光' }, { name: '海浪', source: '海港', 'scene-wait': '波浪起伏' }] };
    await assert.rejects(show({ ...loading, baselineDecisionRef: decision.decisionRef }), /global-visual-baseline/);
    const characterStyle = await page('character-style', '角色比例示范');
    const items = hasCharacters ? [...boards.items, characterStyle] : boards.items;
    const card = await show({ ...boards, items, sketchDecisionRef: decision.decisionRef });
    assert.equal(card.mode, 'all');
    assert.equal(card.choiceGroups[0].multiple, false);
    assert.deepEqual(card.choiceGroups[0].options.map(({ label }) => label), ['航海图', '明信片', '航线表']);
    await assert.rejects(submit(card), /每一项选择/);
    await assert.rejects(submit(card, { choiceAnswers: [{ groupId: 'q1', optionIds: ['o1', 'o2'] }] }), /选择一项/);
    await assert.rejects(submit(card, { choiceAnswers: [{ groupId: 'q1', optionIds: ['o4'] }] }), /无效/);
    const approved = await submit(card, { choiceAnswers });
    const [composite] = targets();
    assert.equal(composite.artBoard, 'composite');
    assert.deepEqual(composite.basis.filter(ref => /ui-/.test(ref.path)).map(ref => ref.path), ['approval/ui-b.png']);
    assert.deepEqual(approved.choiceAnswers, choiceAnswers);
    assert.match(JSON.parse(await readFile(join(repo, approved.decisionRef.path), 'utf8')).userText, /明信片/);
    const { content, assets } = await freezeReviewContent(repo, approved, bytes => bytes.toString('base64'));
    assert.deepEqual(content.choiceGroups, card.choiceGroups);
    assert.deepEqual(content.choiceAnswers, choiceAnswers);
    assert.equal(content.uiContext, boards.uiContext);
    assert.equal(assets.length, items.length);
    assert.equal(Boolean(content.appArt), stack === 'flutter');
    assert.throws(() => assertEngineeringReviews(repo, currentWork), /专项设定.*合成定稿/);
    await assert.rejects(show({ ...loading, baselineDecisionRef: approved.decisionRef }), /global-visual-baseline/);
    await assert.rejects(show({ ...baseline, artDecisionRef: approved.decisionRef, kind: 'global-character-design' }), /阶段 5 V2.0/);
    const final = { ...baseline, artDecisionRef: approved.decisionRef };
    await assert.rejects(show({ ...final, items: [{ id: 'no-image', title: '只有说明' }] }), /实际图片/);
    await assert.rejects(show({ ...final, items: [images[0]] }), /上游原图/);
    await assert.rejects(show({ ...final, items: [items[1]] }), /上游原图/);
    const approvedBaseline = await submit(await show(final));
    assert.deepEqual(targets(), []);
    const loadingManifest = { ...loading, baselineDecisionRef: approvedBaseline.decisionRef };
    const loadingCard = await show(loadingManifest);
    // 整批确认须同时校验上游依据和本批原图，替换 Toast 也会使本次提交失效。
    for (const { image } of [images[0], ...items, ...baseline.items, ...loading.items]) {
      const original = await readFile(join(repo, image.path));
      await put(repo, image.path, syntheticDesignPng('替换原稿', 24, 24));
      await assert.rejects(submit(loadingCard), /变化/);
      await put(repo, image.path, original);
    }
    await submit(loadingCard);
    assert.doesNotThrow(() => assertEngineeringReviews(repo, currentWork));
    assert.doesNotThrow(() => assertPlanningReviews(repo, currentWork));
    const rows = listWorkshopReviewResults(repo, workPath, currentWork, 'foundation-engineering');
    assert.equal(rows.some(row => row.kind === 'global-character-design'), false);
    const reset = await previewWorkshopReviewReset(repo, {
      workItemPath: workPath, reviewId: rows.find(row => row.kind === 'global-style-sketches').id, reason: '重选代表稿',
    });
    for (const kind of ['global-art-boards', 'global-visual-baseline', 'loading-design']) {
      assert.ok(reset.affectedReviews.some(({ id }) => id === rows.find(row => row.kind === kind).id));
    }
    await applyWorkshopReviewReset(repo, reset.token);
    await assert.rejects(show(loadingManifest), /未通过|失效|变化/);
  });
}

test('专项审阅拒绝无依据省略 UI、残缺候选、复用图和越权提前角色，混搭由原卡退回', async (t) => {
  const { sketch, boards, show, submit, page } = await stage4ArtFixture(t);
  const decision = await submit(await show({ ...sketch, hasCharacters: false }), { selectedId: 'sketch-2' });
  const base = { ...boards, sketchDecisionRef: decision.decisionRef };
  const [environment, c, b, a] = base.items;
  await assert.rejects(show({ ...base, items: [c, b] }), /ui-a/);
  await assert.rejects(show({ ...base, items: [c, b, { ...a, title: b.title }] }), /标题/);
  await assert.rejects(show({ ...base, items: [c, b, { ...a, image: b.image }] }), /独立图片/);
  await assert.rejects(show({ ...base, mode: 'select-one' }), /整卡审阅/);
  await assert.rejects(show({ ...base, uiContext: undefined }), /uiContext/);
  await assert.rejects(show({ ...base, uiOmittedReason: '无界面' }), /uiContext/);
  await assert.rejects(show({ ...base, items: [environment], uiContext: undefined }), /uiOmittedReason/);
  await assert.rejects(show({ ...base, earlyCharacterReason: '加载需提前制作' }), /包含角色/);
  await assert.rejects(show({ ...base, items: [...base.items, await page('character-style', '角色示范')] }), /包含角色/);
  const card = await show(base);
  const feedback = '保留 A 的文字，采用 B 的边框';
  await assert.rejects(submit(card, { choiceAnswers, feedback }), /请先提交修改/);
  const revision = await submit(card, { decision: 'REJECTED', feedback });
  assert.equal(revision.feedback, feedback);
  assert.equal(revision.choiceAnswers, undefined);
  const revised = await show({ ...base, items: [environment, c, b, await page('ui-a', '混搭修订')] });
  assert.notEqual(revised.reviewVersion, card.reviewVersion);
  assert.equal(revised.decision, 'PENDING');
  assert.equal(revised.choiceGroups[0].options[0].label, '混搭修订');
  await submit(revised, { choiceAnswers });
});

test('无 UI 项目可单独确认专项，核心角色依赖明确的提前用途，返修和重置逐级生效', async (t) => {
  const { repo, work, workPath, save, call, images, sketch, sketchPath, sketchArgs, proposalPath, style, boards, baseline, show, submit, page } = await stage4ArtFixture(t);
  await save({ ...sketch, items: images.slice(0, 2) }, sketchPath);
  await assert.rejects(call('show_workflow_evidence_review', sketchArgs), /三张独立图片/);
  await save(sketch, sketchPath);
  const opened = await call('show_art_review', sketchArgs);
  assert.equal(opened.kind, 'global-style-sketches');
  assert.deepEqual(opened.items.map(({ id }) => id), images.map(({ id }) => id));
  assert.equal(opened.decision, 'PENDING');
  assert.equal(opened.project, undefined);
  assert.equal(opened.hasCharacters, true);
  const edit = { token: opened.token, selectedId: 'sketch-1', feedback: '调整角色轮廓' };
  await assert.rejects(call('submit_stage5_review', { ...edit, decision: 'APPROVED' }), /请先提交修改/);
  const returned = await call('submit_stage5_review', { ...edit, decision: 'REJECTED' });
  assert.equal(returned.feedback, edit.feedback);
  assert.equal(returned.selectedId, edit.selectedId);
  const early = { ...boards, uiContext: undefined, items: [boards.items[0]], uiOmittedReason: '单场景演出，无界面操作',
    earlyCharacterReason: '加载动画需要提前确定 IP 吉祥物' };
  await assert.rejects(show(early), /上游美术决定/);
  await assert.rejects(show({ ...early, sketchDecisionRef: returned.decisionRef }), /已确认/);
  // 只调整选中的草图，原卡其余两幅继续使用先前的图像。
  const updatedPath = await put(repo, 'approval/revised-sketch.png', syntheticDesignPng('修订草图', 24, 24));
  const updatedItems = [{ ...images[0], image: await frozenReview(repo, updatedPath) }, ...images.slice(1)];
  await save({ ...sketch, items: updatedItems }, sketchPath);
  const revised = await call('show_art_review', sketchArgs);
  assert.equal(revised.decision, 'PENDING');
  assert.notEqual(revised.reviewVersion, opened.reviewVersion);
  assert.deepEqual(revised.items.map(({ id }) => id), images.map(({ id }) => id));
  const selected = await call('submit_stage5_review', { token: revised.token, decision: 'APPROVED', selectedId: edit.selectedId });
  const boardCard = await show({ ...early, sketchDecisionRef: selected.decisionRef });
  assert.equal(boardCard.choiceGroups, undefined);
  const board = await submit(boardCard);
  const { content } = await freezeReviewContent(repo, board, bytes => bytes.toString('base64'));
  assert.equal(content.uiOmittedReason, early.uiOmittedReason);
  assert.equal(content.earlyCharacterReason, early.earlyCharacterReason);
  await assert.rejects(show({ ...baseline, artDecisionRef: board.decisionRef }), /绑定已确认的提前角色设定/);
  const characterPath = 'approval/characters.json';
  const characters = { stage: '4', kind: 'global-character-design', reviewId: 'characters', title: '核心角色',
    mode: 'all', items: [await page('hero', '吉祥物全身'), await page('face', '表情')], artDecisionRef: board.decisionRef };
  const characterArgs = { workItemPath: workPath, manifestPath: characterPath };
  await assert.rejects(show({ ...characters, artDecisionRef: selected.decisionRef }), /global-art-boards/);
  await assert.rejects(show({ ...characters, confirmVisualBaseline: true }), /不得.*合并确认/);
  await save(characters, characterPath);
  const reopened = await call('show_art_review', sketchArgs);
  assert.equal(reopened.selectedId, 'sketch-1');
  assert.equal(reopened.decision, 'APPROVED');
  const characterCard = await call('show_art_review', characterArgs);
  assert.equal(characterCard.kind, 'global-character-design');
  assert.equal(characterCard.hasCharacters, true);
  await call('submit_stage5_review', { token: characterCard.token, decision: 'REJECTED', feedback: '调整第二页角色' });
  const updatedCharacter = await put(repo, 'approval/character-2.png', syntheticDesignPng('新角色图', 24, 24));
  await save({ ...characters, items: [characters.items[0],
    { ...characters.items[1], image: await frozenReview(repo, updatedCharacter) }] }, characterPath);
  const revisedCharacters = await call('show_art_review', characterArgs);
  assert.equal(revisedCharacters.decision, 'PENDING');
  assert.notEqual(revisedCharacters.reviewVersion, characterCard.reviewVersion);
  const originalSketch = await readFile(join(repo, updatedPath));
  await put(repo, updatedPath, syntheticDesignPng('替换后的草图', 24, 24));
  await assert.rejects(call('submit_stage5_review', { token: revisedCharacters.token, decision: 'APPROVED' }), /变化/);
  await put(repo, updatedPath, originalSketch);
  const approved = await submit(revisedCharacters);
  const source = requireArtDecision(repo, workPath, work, approved.decisionRef, 'global-character-design');
  assert.equal(source.manifest.items[0].id, 'hero');
  assert.equal(source.decision.reviewId, 'characters');
  await submit(await show({ ...baseline, artDecisionRef: approved.decisionRef }));
  assert.equal(call('read_workflow_evidence_review', characterArgs).decision, 'APPROVED');
  // 阶段 4 完成后，下游可以复验风格链，但不能由原卡再次签发令牌或接受提交。
  await putJson(repo, workPath, { ...work, globalState: 'COMPLETE' });
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  await assert.rejects(callStage4StyleReviewTool(repo, 'show_stage4_style_review', { workItemPath: workPath, proposalPath }), /不处于/);
  await assert.rejects(callStage4StyleReviewTool(repo, 'submit_stage4_style_review', {
    token: style.token, decision: 'APPROVED', selectedId: 'pixel-art',
  }), /不处于/);
  await putJson(repo, workPath, work);
  // 角色是本次专项指定的依赖项，重置风格时一并撤销，独立的全局实体无需重复确认。
  const rows = listWorkshopReviewResults(repo, workPath, await readWork(repo, workPath), 'foundation-engineering');
  const styleReset = await previewWorkshopReviewReset(repo, {
    workItemPath: workPath, reviewId: rows.find((row) => row.kind === 'global-style').id, reason: '调整美术方向',
  });
  assert.deepEqual(new Set(styleReset.affectedReviews.map(({ id }) => id)), new Set(rows
    .filter((row) => ['global-style', 'global-style-sketches', 'global-art-boards', 'global-character-design', 'global-visual-baseline'].includes(row.kind)).map((row) => row.id)));
  assert.equal(styleReset.affectedReviews.length, 5);
  await save({ ...sketch, hasCharacters: false }, sketchPath);
  await assert.rejects(call('show_workflow_evidence_review', characterArgs), /变化|已确认|无效/);
  const noCharacters = await call('show_workflow_evidence_review', sketchArgs);
  const noCharactersDecision = await call('submit_stage5_review', { token: noCharacters.token,
    decision: 'APPROVED', selectedId: 'sketch-1' });
  assert.throws(() => assertEngineeringReviews(repo, loadWork(repo, workPath)), /变化|已确认|无效/);
  await assert.rejects(show({ ...early, sketchDecisionRef: noCharactersDecision.decisionRef }), /包含角色/);
  await assert.rejects(applyWorkshopReviewReset(repo, styleReset.token), /变化/);
  const next = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: styleReset.review.id, reason: '重新选择风格' });
  await applyWorkshopReviewReset(repo, next.token);
  await assert.rejects(call('show_art_review', sketchArgs), /全局风格方案/);
});
