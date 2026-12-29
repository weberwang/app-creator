import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { validateGlobalBaseline } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { assertFoundationVisual, collectFoundationArtPaths } from '../../skills/app-workflow-control/scripts/runtime/foundation-visual.mjs';
import { requireArtDecision } from '../../skills/app-workflow-control/scripts/runtime/stage4-art-review.mjs';
import { readWorkshopImages, readWorkshopImageRequest, requestWorkshopImage, recordWorkshopImage } from '../../skills/app-workflow-control/scripts/runtime/workshop-image-generation.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset, listWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { frozenReview, prepareGlobalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { answers, stage4ArtFixture } from './stage4-art-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 生成目标只按用户提交的选择派发。每次重新从磁盘读取，模拟关闭窗口后的续作。 */
for (const [id, stack] of [['ui-a', 'phaser'], ['ui-b', 'flutter'], ['ui-c', 'esp32']]) {
  test(stack + ' 选中 ' + id + ' 后传入两张真实参考，恢复同卡时仍可查看原图', async t => {
    const f = await stage4ArtFixture(t, stack);
    const { repo, workPath, show, submit, call } = f;
    const scope = { workItemPath: workPath, stageId: 'foundation-engineering' };
    const chosen = f.boards.items.find(item => item.id === id);
    const sketch = await submit(await show(f.sketch), { selectedId: 'sketch-1' });
    const board = await show({ ...f.boards, sketchDecisionRef: sketch.decisionRef });
    assert.equal(readWorkshopImages(repo, scope).targets.some(row => row.id.includes('control')), false);
    await assert.rejects(show(await f.uiManifest(id, sketch.decisionRef)), /global-art-boards/);
    const approved = await submit(board, { choiceAnswers: answers(id) });
    const spec = await f.uiManifest(id, approved.decisionRef);
    const state = readWorkshopImages(repo, scope);
    assert.equal(state.targets.length, 2);
    const { requestId } = await requestWorkshopImage(repo, { ...scope, revision: state.revision, targetId: state.targets[0].id });
    const request = readWorkshopImageRequest(repo, { ...scope, requestId });
    assert.deepEqual(request.referenced_image_paths, [chosen.image.path, chosen.styleImageRef.path]);
    for (const value of Object.values(chosen.features)) assert.ok(request.promptInstructions.includes(value));
    const item = spec.items[0];
    const path = await put(repo, 'approval/' + requestId + '.png', syntheticDesignPng(id));
    const args = { ...scope, requestId, path, status: 'completed' };
    await assert.rejects(recordWorkshopImage(repo, args), /generationTaskPath/);
    const task = { ...await readWork(repo, item.generationRef.path), imageRef: await frozenReview(repo, path), prompt: request.promptInstructions };
    const generationTaskPath = await putJson(repo, 'approval/task.json', task);
    const output = await recordWorkshopImage(repo, { ...args, generationTaskPath });
    item.image = output.imageRef;
    item.generationRef = output.generationRef;
    assert.deepEqual(item.image, task.imageRef);
    const card = await show(spec);
    assert.equal(card.choiceGroups, undefined);
    const source = await call('read_stage5_review_image', { token: card.token, itemId: item.id, source: 'selected-ui' });
    assert.deepEqual(Buffer.from(source.data, 'base64'), await readFile(join(repo, chosen.image.path)));
    const reopened = await show(spec);
    assert.deepEqual(reopened.uiReference, spec.uiReference);
    assert.equal(reopened.decision, 'PENDING');
    const signed = await submit(reopened);
    const saved = requireArtDecision(repo, workPath, loadWork(repo, workPath), signed.decisionRef, spec.kind);
    assert.deepEqual(saved.manifest.items[0].generationRef, item.generationRef);
  });
}

/** 同一画面比较和逐张生成证据在正式送审处也要复核，不能通过直接提交清单绕开。 */
test('专项卡拒绝混入公共控件或变更对比条件，规范卡拒绝错误原图、提示词、状态及缺项', async t => {
  const f = await stage4ArtFixture(t);
  const sketch = await f.submit(await f.show(f.sketch), { selectedId: 'sketch-1' });
  const boards = { ...f.boards, sketchDecisionRef: sketch.decisionRef };
  const [env, c, b, a] = boards.items;
  await assert.rejects(f.show({ ...boards, items: [...boards.items, await f.page('controls-icons', '控件')] }), /公共控件/);
  await assert.rejects(f.show({ ...boards, items: [env, c, b, { ...a, features: b.features }] }), /视觉特征/);
  for (const field of ['task','scene','state','viewport','requirements','data']) {
    const changed = { ...a, comparison: { ...a.comparison, [field]: '另一条件' } };
    await assert.rejects(f.show({ ...boards, items: [env, c, b, changed] }), /同一场景/);
  }
  const approved = await f.submit(await f.show(boards), { choiceAnswers: answers('ui-c') });
  const spec = await f.uiManifest('ui-c', approved.decisionRef);
  const [first, other] = spec.items;
  const task = await readWork(f.repo, first.generationRef.path);
  await assert.rejects(f.show({ ...spec, items: [first] }), /未覆盖/);
  await assert.rejects(f.show({ ...spec, uiReference: { ...spec.uiReference, image: b.image } }), /选稿原图/);
  for (const [patch, error] of [
    [{ referenceImages: [a.image, c.styleImageRef] }, /已选 UI 原图/],
    [{ referenceImages: [c.styleImageRef] }, /生成记录/],
    [{ prompt: '重新自由设计' }, /视觉继承/],
    [{ controls: [{ ...task.controls[0], states: ['其他状态'] }] }, /身份和交互状态/],
    [{ checks: { ...task.checks, interaction: 'PASS' } }, /生成记录/],
  ]) {
    const generationRef = await frozenReview(f.repo, await putJson(f.repo, 'approval/invalid.json', { ...task, ...patch }));
    await assert.rejects(f.show({ ...spec, items: [{ ...first, generationRef }, other] }), error);
  }
});

/** 与真实基础工程冻结入口配合，同项目另一张单独获批的图片也不能冒充最终合成。 */
test('发布基线必须绑定已签合成图，不能换成其他候选或公共控件原图', async t => {
  const f = await stage4ArtFixture(t);
  const { repo, workPath } = f;
  const { baseline, final, standards } = await f.approveUI('ui-a');
  const work = loadWork(repo, workPath);
  const ref = await prepareGlobalVisualFixture(repo, { ...work, visual: {} });
  const direction = await readWork(repo, ref.path);
  /** 仅切换受测来源，保持候选记录、路径有效。 */
  async function bind(decision, image) {
    if (image) {
      const selection = await readWork(repo, direction.selectionReviewRef.path);
      direction.candidates[0].path = image.path;
      direction.selectionReviewRef = await frozenReview(repo, await putJson(repo, direction.selectionReviewRef.path,
        { ...selection, targetRef: image.path }));
    }
    const current = await frozenReview(repo, await putJson(repo, ref.path, direction));
    work.foundationVisualRef = await frozenReview(repo, await putJson(repo, 'approval/frozen-visual.json', {
      schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, foundationWorkItemPath: workPath,
      baselineDecisionRef: decision.decisionRef, baselines: [{ route: 'image', ref: current }],
    }));
  }
  /** 核对基础工程和正式路线各自的门禁。 */
  const check = () => assertFoundationVisual(repo, work, { validateGlobalBaseline });
  await bind(baseline);
  assert.throws(check, /未采用已确认/);
  await bind(standards, final.items[0].image);
  assert.throws(check, /global-visual-baseline/);
  await bind(baseline);
  assert.doesNotThrow(check);
});

/** 即使原图未变，单项规范的生成来源发生变化也只需复核实际使用该项的画面。 */
test('按控件使用关系更新待办和生成依据，未改动页面的旧任务仍有效', async t => {
  const f = await stage4ArtFixture(t);
  const { repo, workPath, boards, submit, show } = f;
  boards.items[1].comparison.screens = [
    { id: 'screen-start', title: '出发', controlIds: ['start'] },
    { id: 'screen-ticket', title: '票根', controlIds: ['ticket'] },
  ];
  const sketch = await submit(await show(f.sketch), { selectedId: 'sketch-1' });
  const approved = await submit(await show({ ...boards, sketchDecisionRef: sketch.decisionRef }), { choiceAnswers: answers('ui-a') });
  const spec = await f.uiManifest('ui-a', approved.decisionRef);
  const first = await submit(await show(spec));
  const old = await f.uiManifest('ui-a', approved.decisionRef, spec, first.decisionRef);
  const scope = { workItemPath: workPath, stageId: 'foundation-engineering' };
  const state = readWorkshopImages(repo, scope);
  const requests = [];
  for (const row of state.targets) requests.push(await requestWorkshopImage(repo,
    { ...scope, targetId: row.id, revision: state.revision + requests.length }));
  const revised = structuredClone(spec);
  // 只为第一个控件登记新的生成来源，第二个控件继续复用之前的任务。
  const original = await readWork(repo, spec.items[0].generationRef.path);
  revised.items[0].generationRef = await frozenReview(repo, await putJson(repo, 'approval/revised-control.json', original));
  const second = await submit(await show(revised));
  assert.throws(() => readWorkshopImageRequest(repo, { ...scope, requestId: requests[0].requestId }), /原依据已变化/);
  assert.equal(readWorkshopImageRequest(repo, { ...scope, requestId: requests[1].requestId }).target.artBoard, 'screen-ticket');
  await assert.rejects(show({ ...old, uiStandardsDecisionRef: second.decisionRef }), /规范项已变化/);
  const next = await f.uiManifest('ui-a', approved.decisionRef, revised, second.decisionRef, '-repair');
  next.items[1] = old.items[1];
  assert.equal((await submit(await show(next))).decision, 'APPROVED');
});

/** 更换选稿只撤销其下游，整体风格仍然有效；重开后不能重新使用旧合成或旧规范。 */
test('UI 换选使公共规范与合成失效，保留整体风格并按新原图继续', async t => {
  const f = await stage4ArtFixture(t);
  const { repo, workPath } = f;
  const { board, spec, baseline, final } = await f.approveUI('ui-b');
  const protectedPaths = collectFoundationArtPaths(repo, baseline.decisionRef);
  for (const ref of [spec.uiReference.image, spec.items[0].image, spec.items[0].generationRef, final.items[1].generationRef]) {
    assert.ok(protectedPaths.includes(ref.path));
  }
  const work = loadWork(repo, workPath);
  const rows = listWorkshopReviewResults(repo, workPath, work, 'foundation-engineering');
  const reset = await previewWorkshopReviewReset(repo, { workItemPath: workPath,
    reviewId: rows.find(row => row.kind === 'global-art-boards').id, reason: '更换 UI' });
  await applyWorkshopReviewReset(repo, reset.token);
  assert.throws(() => requireArtDecision(repo, workPath, work, baseline.decisionRef, final.kind), /失效|变化/);
  const original = await readWork(repo, (await readWork(repo, board.decisionRef.path)).manifestRef.path);
  const changed = await f.submit(await f.show(original), { choiceAnswers: answers('ui-c') });
  await assert.rejects(f.show({ ...spec, artDecisionRef: changed.decisionRef }), /选稿原图|失效/);
  const replacement = await f.uiManifest('ui-c', changed.decisionRef, undefined, undefined, '-new');
  assert.equal((await f.show(replacement)).uiReference.id, 'ui-c');
});
