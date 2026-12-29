import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stage4ArtFixture } from './stage4-art-fixture.mjs';
import { panel, open, sample } from './stage5-review-harness.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { frozenReview, put } from './controller-fixture.mjs';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { visualStandardsFor, visualPrompt } from '../../skills/app-workflow-control/scripts/runtime/visual-standards.mjs';
import { loadWork, inspect } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';

/** 合成编码样本只验证文件、权限、尺寸及回放，不比较截图或判断画面效果。 */
async function fixture(t) {
  const helper = await stage4ArtFixture(t, 'flutter');
  const { decisionRef: artDecisionRef } = await helper.withoutUI();
  const { save, repo, workPath, call } = helper;
  const image = await frozenReview(repo, await put(repo, 'approval/source.png', syntheticDesignPng('primary', 16, 10)));
  const item = { id: 'cover', title: '合成定稿', image, description: '保留重点',
    tuningRecommendations: [{ title: '降低亮度', reason: '控制高光', params: { highlights: -20 } }] };
  /** 更换同一槽的清单来检验旧令牌与版本是否失效。 */
  async function review(row) {
    const manifestPath = await save({ stage: '4', kind: 'global-visual-baseline', reviewId: 'final', artDecisionRef, items: [row] }, row.tuningRef ? 'approval/global-revised.json' : 'approval/global.json');
    return call('show_art_review', { workItemPath: workPath, manifestPath });
  }
  return { ...helper, review, item };
}

test('视觉精调保存原尺寸新稿与可回放记录，原图不变、无自动批准、旧令牌失效', async t => {
  const { repo, review, call, item } = await fixture(t);
  const original = await readFile(join(repo, item.image.path));
  const card = await review(item);
  assert.deepEqual(card.items[0].tuningRecommendations, item.tuningRecommendations);
  const recipe = globalThis.WorkshopVisualTunerCore.normalize({ params: { highlights: -20 } });
  const request = { token: card.token, itemId: item.id, scope: 'module', recipe };
  const name = 'save_stage5_visual_tuning';
  await assert.rejects(async () => call(name, { ...request, itemId: 'foreign' }), /没有这张/);
  await assert.rejects(async () => call(name, { ...request, scope: ['module'] }), /作用范围|参数|类型/);
  await assert.rejects(async () => call(name, { ...request, recipe: { ...recipe, path: '../draft' } }), /参数/);
  const saved = await call(name, request);
  const adjusted = await readFile(join(repo, saved.imageRef.path));
  assert.equal(adjusted.readUInt32BE(16), 16);
  assert.equal(adjusted.readUInt32BE(20), 10);
  assert.deepEqual(await readFile(join(repo, item.image.path)), original);
  const opened = await review(item);
  assert.equal(opened.decision, 'PENDING');
  assert.equal(opened.tuningDrafts[0].id, saved.id);
  const read = await call(name, { token: opened.token, itemId: item.id, revision: saved.id });
  assert.deepEqual(read, { recipe, scope: 'module' });
  const next = await review({ ...item, image: saved.imageRef, tuningRef: saved.ref });
  assert.equal(next.items[0].tuned, true);
  assert.equal(next.decision, 'PENDING');
  await assert.rejects(async () => call(name, request), /已变化/);
  await assert.rejects(review({ ...item, tuningRef: saved.ref }), /精调记录/);
});

test('只有确认后的精调稿产生两份规范和参数清单，按原图回放且重复提交不生成新版本', async t => {
  const { repo, review, call, item, workPath } = await fixture(t);
  const work = loadWork(repo, workPath);
  const card = await review(item);
  const recipe = globalThis.WorkshopVisualTunerCore.normalize({ params: { saturation: -15 } });
  const saved = await call('save_stage5_visual_tuning', { token: card.token, itemId: item.id, scope: 'project', recipe });
  await call('submit_stage5_review', { token: card.token, decision: 'REJECTED', feedback: '采用精调稿 ' + saved.ref.path });
  assert.equal(visualStandardsFor(repo, work), undefined);
  const tuned = { ...item, image: saved.imageRef, tuningRef: saved.ref };
  await assert.rejects(review({ ...tuned, id: 'other' }), /精调记录/);
  await assert.rejects(review({ ...tuned, stateId: 'another-state' }), /上游设计版本已变化/);
  await assert.rejects(review({ ...tuned, visualSettings: [{ kind: 'controls', scope: 'object', values: { corners: 50 } }] }), /范围/);
  const next = await review({ ...tuned, visualSettings: [{ kind: 'effect', scope: 'object', values: { time: 250 } }] });
  assert.match(next.items[0].visualNotes[0], /整个项目.*饱和.*-15/);
  const args = { token: next.token, decision: 'APPROVED' };
  const approved = await call('submit_stage5_review', args);
  const { artRef, technicalRef, settingsRef } = approved.visualStandard;
  assert.deepEqual((await call('submit_stage5_review', args)).visualStandard, approved.visualStandard);
  assert.match(await readFile(join(repo, artRef.path), 'utf8'), /整个项目.*-15/);
  assert.match(await readFile(join(repo, technicalRef.path), 'utf8'), /不要重复调色[\s\S]*250ms/);
  const data = JSON.parse(await readFile(join(repo, settingsRef.path), 'utf8'));
  assert.deepEqual(data.rows[0].tuningRef, saved.ref);
  assert.deepEqual(data.rows[0].imageRef, saved.imageRef);
  const refs = visualStandardsFor(repo, work);
  assert.deepEqual(refs.map(row => row.kind), ['pixels']);
  assert.match(visualPrompt(refs), /不重复调色/);
  assert.equal(visualStandardsFor(repo, work, { kind: next.kind, reviewId: next.reviewId, itemId: item.id }).length, 2);
  assert.equal(inspect({ repo, workItem: workPath }).metadata.visualStandards.length, 2);
  await put(repo, technicalRef.path, '');
  assert.throws(() => visualStandardsFor(repo, work), /技术方案.*空/);
});

/** 专项题目的答案由固定候选编号及图页标题决定。 */
function uiBoards() {
  const items = ['a', 'b', 'c'].map(id => ({ id: 'ui-' + id, title: '方案' + id, hasImage: true }));
  const options = items.map(({ title }, i) => ({ label: title, id: 'o' + (i + 1) }));
  return sample({ stage: '4', kind: 'global-art-boards', mode: 'all', items, uiContext: '同一关卡',
    choiceGroups: [{ id: 'q1', title: '选择 UI 方案', multiple: false, options }] });
}

test('专项设定卡在真实资源中挂载精调器，整批确认时要求选择一张 UI 稿', async () => {
  const { contents } = await readAppWorkshopResource(STAGE5_REVIEW_UI.resourceUri, { sharedCardClient: true });
  assert.match(contents[0].text, /window.WorkshopVisualTuner =/);
  const ui = await panel(undefined, 'inline');
  await open(ui, uiBoards());
  assert.equal(ui.getNode('approve').disabled, true);
  assert.equal(ui.getNode('visual-finish').hidden, false);
  assert.equal(ui.getNode('visual-finish').children.some(row => row.children[0]?.textContent?.includes('控件造型试调')), false);
  assert.match(ui.getNode('visual-checks').textContent, /同一关卡/);
  const input = ui.getNode('choice-groups').children[0].children[2].children[0];
  input.checked = true;
  input.dispatch('change');
  ui.getNode('approve').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments.choiceAnswers), [{ groupId: 'q1', optionIds: ['o2'] }]);
});

test('UI 混搭将不同组件的来源一起提交返修，不能直接批准未展示的组合', async () => {
  const ui = await panel(undefined, 'inline');
  await open(ui, uiBoards());
  const mix = ui.getNode('visual-finish').children.find(row => row.children[0]?.textContent === '组合不同方案的优点');
  for (const [index, choice] of [[2, 'ui-b'], [3, 'ui-a']]) {
    const select = mix.children[index].children[1];
    select.value = choice;
    select.dispatch('change');
  }
  assert.equal(ui.getNode('feedback').value, '');
  mix.children.at(-1).dispatch('click');
  ui.getNode('approve').dispatch('click');
  const { decision, feedback } = ui.current().params.arguments;
  assert.equal(decision, 'REJECTED');
  assert.match(feedback, /布局采用方案b（ui-b）.*按钮采用方案a（ui-a）/);
});

test('控件、动效和模型试调只追加返修意见，保留可直接用于送审的数值和范围', async () => {
  for (const [kind, id, field, value, scope, values] of [
    ['controls', 'buttons', '圆角大小', 0, 'object', { corners: 0, line: 2, depth: 3, size: 16 }],
    ['effect', 'effects', '动作时长', 510, 'similar', { time: 510, spring: 12, particles: 8, glow: 10 }],
    ['model', 'chair', '主光偏转', -30, 'project',
      { fill: 100, key: 100, angle: -30, roughness: 0, metalness: 0, fov: 40, speed: 100 }],
  ]) {
    const ui = await panel(undefined, 'inline');
    const model = kind === 'model';
    const controls = kind === 'controls';
    await open(ui, sample({ stage: model ? 'V4' : '4', kind: model ? 'asset-review' : controls ? 'global-ui-standards' : 'global-art-boards',
      ...(controls && { uiReference: { id: 'ui-b', title: '方案 b', features: { colors: '蓝' }, impact: '用于所有模块',
        image: { path: 'approved/ui-b.png' } } }),
      mode: 'all', items: [{ id, title: '待审对象', hasImage: !model, hasModel: model,
        ...(controls && { category: '按钮', controlIds: ['buy'] }) }] }));
    const details = ui.getNode('visual-finish').children.find(row => row.className === 'finish-controls');
    const selector = details.children.find(row => row.children[0]?.textContent === '作用范围').children[1];
    assert.equal(selector.value, 'object');
    assert.deepEqual(selector.children.map(option => option.value), ['object', 'module', 'similar', 'project']);
    selector.value = 'module';
    selector.dispatch('change');
    assert.ok(details.children.some(row => /仅影响后续.*回写工程后需复验/.test(row.textContent)));
    details.children.find(row => row.textContent === '恢复默认').dispatch('click');
    assert.equal(selector.value, 'object');
    selector.value = scope;
    selector.dispatch('change');
    const input = details.children.find(row => row.children[0]?.textContent === field).children[1];
    input.value = String(value);
    input.dispatch('input');
    assert.equal(ui.getNode('feedback').value, '');
    const prior = ui.current();
    details.children.find(row => row.textContent === '加入修改意见').dispatch('click');
    assert.equal(ui.current(), prior);
    ui.getNode('approve').dispatch('click');
    const { decision, feedback } = ui.current().params.arguments;
    assert.equal(decision, 'REJECTED');
    assert.ok(feedback.includes('待审对象 · ' + id));
    assert.deepEqual(JSON.parse(feedback.split('items[].visualSettings\n')[1].split('\n')[0]), [{ kind, scope, values }]);
  }
});

test('无图或已审卡仍逐页展示纯文字规范，候选只提示选中稿生效', async () => {
  const notes = ['当前模块 · 圆角 8px · 需重绘', '<b>保留原色</b>'];
  for (const decision of ['PENDING', 'APPROVED']) {
    const ui = await panel(undefined, 'inline');
    await open(ui, sample({ decision, items: [
      { id: 'one', title: '方案一', visualNotes: notes },
      { id: 'two', title: '方案二', visualNotes: ['仅此对象 · 无需重绘'] },
    ] }));
    const host = ui.getNode('visual-finish');
    assert.equal(host.hidden, false);
    assert.ok(host.children.some(row => row.textContent.includes('仅选中稿')));
    assert.deepEqual(host.children.slice(-2).map(row => row.textContent), notes);
    ui.getNode('item-nav').children[1].dispatch('click');
    assert.equal(host.children.at(-1).textContent, '仅此对象 · 无需重绘');
    assert.ok(!host.children.some(row => notes.includes(row.textContent)));
  }
});
