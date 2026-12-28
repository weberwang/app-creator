import assert from 'node:assert/strict';
import test from 'node:test';
import { designStandards } from '../../skills/app-workflow-control/scripts/runtime/target-design.mjs';
import { withVisualStandards } from '../../skills/app-workflow-control/scripts/runtime/target-workshop.mjs';
import { verifyBriefVisualStandards, verifyVisualStandards, visualStandardsFor } from '../../skills/app-workflow-control/scripts/runtime/visual-standards.mjs';
import { verifyTuningReference } from '../../skills/app-workflow-control/scripts/runtime/visual-tuning.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { answers, stage4ArtFixture } from './stage4-art-fixture.mjs';

/** 模拟控制器冻结后的读取边界，决定、图稿、原始生成记录及审阅槽均由真实卡片签发。 */
async function moduleConsumer({ repo, workPath }, baselineDecisionRef) {
  const foundation = await readWork(repo, workPath);
  const { projectId, stack } = foundation;
  const path = await putJson(repo, 'approval/frozen.json', {
    schemaVersion: '1.0', foundationWorkItemPath: workPath, projectId, stack, baselineDecisionRef,
  });
  const foundationVisualRef = await frozenReview(repo, path);
  await putJson(repo, workPath, { ...foundation, globalState: 'COMPLETE', foundationVisualRef });
  return { workItemId: 'port', workItemType: 'SCENE', projectId, stack, foundationVisualRef, visual: { designRoute: 'game-ui' } };
}

/** 不要求图页再附可选的工程参数，按编号单独复用已批图页，不把全局稿混入模块构图附件。 */
test('合成确认后，模块继承唯一已选 UI、公共控件原图和局部适用范围', async t => {
  const f = await stage4ArtFixture(t);
  const { repo } = f;
  const { standards, baseline, spec } = await f.approveUI('ui-b');
  const work = await moduleConsumer(f, baseline.decisionRef);
  const visualStandards = designStandards(repo, work);
  const [direction, ...controls] = visualStandards;
  assert.deepEqual(direction.uiReference, spec.uiReference);
  assert.equal(direction.itemId, 'ui-b');
  assert.deepEqual(controls.map(row => row.controlIds), spec.items.map(row => row.controlIds));
  assert.deepEqual(controls.map(row => row.imageRef), spec.items.map(row => row.image));
  assert.deepEqual(controls.map(row => row.generationRef), spec.items.map(row => row.generationRef));
  assert.ok(visualStandards.every(row => row.decisionRef.sha256 === standards.decisionRef.sha256));
  verifyBriefVisualStandards(repo, work, { visualStandards });
  assert.throws(() => verifyBriefVisualStandards(repo, work, { visualStandards: [direction] }), /公共控件/);
  assert.throws(() => verifyVisualStandards(repo, [{ ...controls[0], controlIds: ['ticket'] }]), /确认版本/);
  assert.equal(visualStandardsFor(repo, work, { category: 'character' }), undefined);
  const local = visualStandardsFor(repo, work, { category: 'ui', controlIds: ['ticket'] });
  assert.deepEqual(local, [direction, controls[1]]);
  const task = withVisualStandards({ basis: [], references: [] }, local);
  assert.deepEqual(task.references, []);
  assert.deepEqual(task.basis.filter(ref => ref.path.endsWith('.png')), [spec.items[1].image]);
  assert.match(task.promptFocus, /不照搬阶段 4 代表画面构图/);
  assert.ok(task.promptFocus.includes(spec.uiReference.features.colors));
  assert.doesNotMatch(task.promptFocus, /ui-a|ui-c|control-start/);

  // 撤回公共规范时旧简报原件仍可追溯，但不再允许继续生产或按目录中其他决定补位。
  const decision = await readWork(repo, standards.decisionRef.path);
  const slotPath = f.work.evidenceRoot + '/stage5-card-reviews/' + decision.slotKey + '.json';
  const slot = await readWork(repo, slotPath);
  delete slot.decisionRef;
  await putJson(repo, slotPath, slot);
  verifyVisualStandards(repo, visualStandards);
  assert.throws(() => verifyBriefVisualStandards(repo, work, { visualStandards }), /已失效/);
  assert.throws(() => designStandards(repo, work), /已失效/);
});

/** 局部调色只绑定当前页的实际输入，整组签发前该设置不进入模块简报。 */
test('合成前仅明确绑定的合成任务能读取公共规范，精调稿不能移给另一控件', async t => {
  const f = await stage4ArtFixture(t, 'flutter');
  const { repo, workPath, show, submit, call } = f;
  const work = loadWork(repo, workPath);
  const sketch = await submit(await show(f.sketch), { selectedId: 'sketch-1' });
  const board = await submit(await show({ ...f.boards, sketchDecisionRef: sketch.decisionRef }), { choiceAnswers: answers('ui-c') });
  const spec = await f.uiManifest('ui-c', board.decisionRef);
  const card = await show(spec);
  assert.deepEqual(card.uiReference, spec.uiReference);
  const [first, second] = spec.items;
  const saved = await call('save_stage5_visual_tuning', { token: card.token, itemId: first.id, scope: 'similar',
    recipe: globalThis.WorkshopVisualTunerCore.normalize({ params: { contrast: 8 } }) });
  const tuned = { ...first, image: saved.imageRef, tuningRef: saved.ref,
    visualSettings: [{ kind: 'controls', scope: 'similar', values: { corners: 12 } }] };
  const revised = { ...spec, items: [tuned, second] };
  assert.throws(() => verifyTuningReference(repo, work, { ...tuned, controlIds: second.controlIds }, revised), /上游设计版本/);
  await submit(card, { decision: 'REJECTED', feedback: '只修改第一项' });
  const approved = await submit(await show(revised));
  assert.equal(visualStandardsFor(repo, work, { category: 'ui' }), undefined);
  const context = { kind: 'global-visual-baseline', artDecisionRef: board.decisionRef, uiStandardsDecisionRef: approved.decisionRef };
  const rows = visualStandardsFor(repo, work, context);
  assert.deepEqual(rows.find(row => row.itemId === second.id).imageRef, second.image);
  assert.deepEqual(rows.find(row => row.kind === 'pixels').controlIds, first.controlIds);
  assert.equal(rows.find(row => row.kind === 'controls').values.corners, 12);
  assert.deepEqual(rows.find(row => row.itemId === first.id).imageRef, saved.imageRef);
  assert.throws(() => visualStandardsFor(repo, work, { ...context, artDecisionRef: sketch.decisionRef }), /专项选型/);
  const module = await moduleConsumer(f);
  assert.equal(designStandards(repo, module), undefined);
});

/** 更换一页规范时，合成页的精调仍须追溯到未变的图源，不能为变更页复写引用后继续用旧图。 */
test('局部更换公共控件时只保留未受影响的合成页精调', async t => {
  const f = await stage4ArtFixture(t);
  const { show, submit, call, uiManifest } = f;
  const selected = await submit(await show(f.sketch), { selectedId: 'sketch-1' });
  const board = await submit(await show({ ...f.boards, sketchDecisionRef: selected.decisionRef }), { choiceAnswers: answers('ui-a') });
  const spec = await uiManifest('ui-a', board.decisionRef);
  const original = await submit(await show(spec));
  const screens = await uiManifest('ui-a', board.decisionRef, spec, original.decisionRef);
  const card = await show(screens);
  const [start, ticket] = screens.items;
  const saved = await call('save_stage5_visual_tuning', { token: card.token, itemId: ticket.id, scope: 'object',
    recipe: globalThis.WorkshopVisualTunerCore.normalize({ params: { contrast: -12 } }) });
  await submit(card, { decision: 'REJECTED', feedback: '更新出发按钮，保留票根的精调' });
  const replacement = await uiManifest('ui-a', board.decisionRef, undefined, undefined, '-updated');
  replacement.items[1] = spec.items[1];
  const updated = await submit(await show(replacement));
  const next = await uiManifest('ui-a', board.decisionRef, replacement, updated.decisionRef, '-updated');
  next.items[1] = { ...ticket, image: saved.imageRef, tuningRef: saved.ref };
  await assert.rejects(show({ ...next, items: [start, next.items[1]] }), /按顺序实际引用/);
  const reviewed = await show(next);
  assert.equal(reviewed.items[1].tuned, true);
  assert.equal(reviewed.items[1].imageSha256, saved.imageRef.sha256);
  assert.equal((await submit(reviewed)).decision, 'APPROVED');
});

/** 没有 UI 的工程无须构造一个空规范决定。 */
test('无 UI 专项的合成决定不要求公共规范，也不会向模块下发假定选型', async t => {
  const f = await stage4ArtFixture(t);
  const board = await f.withoutUI();
  const baseline = await f.submit(await f.show({ ...f.baseline, artDecisionRef: board.decisionRef }));
  const work = await moduleConsumer(f, baseline.decisionRef);
  assert.equal(designStandards(f.repo, work), undefined);
  verifyBriefVisualStandards(f.repo, work, {});
});
