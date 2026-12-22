import assert from 'node:assert/strict';
import test from 'node:test';
import { panel, open } from './project-review-view-harness.mjs';

const uri = 'ui://app-workshop/v4/stage2-review.html';
const decisionRef = { path: 'reviews/camera.json', sha256: 'd'.repeat(64) };

/** 模拟同场景下两个参数键不同的视角，评分顺序特意与候选相反。 */
function review() {
  const candidates = [
    { id: 'side', label: '横向追踪', view: '侧视', benefit: '清楚判断落点', controls: '左右移动', risk: '远景受限',
      cost: '低', settings: { 运动: '横向', 遮挡: '无' }, images: [{ label: '主图', src: 'data:image/png;base64,AAAA' }] },
    { id: 'follow', label: '背后跟随', view: '第三人称', benefit: '观察纵深', controls: '摇杆转向', risk: '树木可能遮挡',
      cost: '需处理遮挡', settings: { 距离: '5 米', 遮挡: '半透明' }, images: [
        { label: '主图', src: 'data:image/jpeg;base64,BBBB' }, { label: '遮挡', src: 'data:image/webp;base64,CCCC' },
      ] },
  ];
  return {
    title: '选择游戏视角', reviewKind: 'game-camera', reviewLabel: '游戏视角', reviewText: '对比相同场景的视角。',
    reviewRef: { path: 'docs/camera.json', sha256: 'a'.repeat(64) }, reviewVersion: 'round-1',
    token: 'b'.repeat(32), decision: 'PENDING', options: candidates.map(({ id, label }) => ({ id, label })),
    camera: { dimension: 'hybrid', scene: '林间跳跃', recommendedId: 'side', reason: '便于观察落点', candidates },
    quality: { items: [{ id: 'follow', score: 8.3 }, { id: 'side', score: 9 }] },
  };
}

/** 通过真实组件的元素类型查找控件，允许文案和非交互布局独立调整。 */
function findAll(node, tag) {
  return [node, ...node.children.flatMap(child => findAll(child, tag))].filter(item => item.tagName === tag);
}

/** 汇总测试宿主中分散在各个文本节点的可见内容。 */
function textOf(node) {
  return [node.textContent, ...node.children.map(textOf)].join(' ');
}

test('视角和实图独立展示，按候选身份关联评分，查看和收起原图不会替用户选择', async () => {
  const ui = await panel(uri);
  const state = review();
  const literal = '<img src=x onerror=alert(1)>';
  state.camera.candidates[0].risk = literal;
  await open(ui, state);
  const root = ui.getNode('game-camera');
  assert.equal(root.hidden, false);
  assert.match(ui.getNode('review-path').textContent, /阶段 2 › 游戏视角/u);
  assert.equal(ui.getNode('options').hidden, true);
  assert.equal(ui.getNode('option-list').children.length, 0);
  assert.equal(ui.getNode('languages').hidden, true);
  assert.equal(ui.getNode('plan-visual').hidden, true);
  assert.match(textOf(root), /林间跳跃.*便于观察落点/u);
  const [side, follow] = findAll(root, 'article');
  assert.match(textOf(side), /横向追踪.*推荐.*9\.0 分/u);
  assert.match(textOf(follow), /背后跟随.*8\.3 分.*摇杆转向.*树木可能遮挡.*需处理遮挡/u);
  const risk = findAll(side, 'dd').find(node => node.textContent === literal);
  assert.equal(risk.innerHTML, undefined);
  const dialog = findAll(root, 'dialog')[0];
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.dispatch('close'); };
  const zoomed = findAll(dialog, 'img')[0];
  findAll(follow, 'button')[1].dispatch('click');
  assert.equal(dialog.open, true);
  assert.equal(zoomed.src, state.camera.candidates[1].images[1].src);
  findAll(dialog, 'button')[0].dispatch('click');
  assert.equal(dialog.open, false);
  assert.equal(zoomed.src, undefined);
  assert.ok(findAll(root, 'input').every(input => !input.checked));
  assert.equal(ui.getNode('approve').disabled, true);
  ui.getNode('approve').dispatch('click');
  assert.match(ui.getNode('notice').textContent, /请选择游戏视角/u);
  assert.ok(!ui.requests.some(request => request.method === 'tools/call'));
});

test('切换视角保留各自草稿，只提交所选的全量参数，拒绝错误回执并可重试、回看', async () => {
  const ui = await panel(uri);
  const state = review();
  await open(ui, state);
  const root = ui.getNode('game-camera');
  const [side, follow] = findAll(root, 'input');
  const [first, second] = findAll(root, 'details');
  const field = findAll(second, 'textarea')[0];
  follow.dispatch('change');
  assert.equal(second.hidden, false);
  assert.equal(first.hidden, true);
  assert.equal(field.disabled, false);
  field.value = '   ';
  field.dispatch('input');
  assert.equal(ui.getNode('approve').disabled, true);
  side.dispatch('change');
  assert.equal(ui.getNode('approve').disabled, false);
  assert.equal(field.disabled, true);
  follow.dispatch('change');
  assert.equal(side.checked, false);
  assert.equal(follow.checked, true);
  assert.equal(ui.getNode('approve').disabled, true);
  field.value = '  8 米  ';
  field.dispatch('input');
  const approve = ui.getNode('approve');
  assert.equal(approve.disabled, false);
  approve.dispatch('click');
  const submission = ui.current();
  assert.equal(submission.params.name, 'submit_stage2_review');
  const choice = { selectedId: 'follow', selectionDetails: { settings: { 距离: '8 米', 遮挡: '半透明' } } };
  assert.deepEqual(structuredClone(submission.params.arguments), { token: state.token, decision: 'APPROVED', ...choice });
  assert.equal(field.disabled, true);
  const saved = { ...state, ...choice, decision: 'APPROVED', decisionRef };
  const changed = structuredClone(saved);
  changed.camera.candidates[1].images[0].src = 'data:image/png;base64,DDDD';
  for (const invalid of [changed, { ...saved, selectionDetails: { settings: { 距离: '9 米', 遮挡: '半透明' } } }]) {
    await ui.deliver({ id: ui.current().id, result: { structuredContent: invalid } });
    assert.match(ui.getNode('notice').textContent, /无法读取/u);
    assert.equal(field.disabled, false);
    assert.equal(field.value.trim(), '8 米');
    approve.dispatch('click');
  }
  await ui.deliver({ id: ui.current().id, result: { structuredContent: saved } });
  assert.equal(ui.current().method, 'ui/message');
  const reopened = await panel(uri);
  await open(reopened, saved);
  for (const instance of [ui, reopened]) {
    const archived = instance.getNode('game-camera');
    assert.ok(findAll(archived, 'input').every(input => input.disabled));
    assert.equal(findAll(archived, 'input')[1].checked, true);
    const selected = findAll(archived, 'details')[1];
    assert.equal(selected.open, true);
    assert.equal(findAll(selected, 'textarea')[0].value, '8 米');
    assert.ok(findAll(selected, 'textarea').every(input => input.disabled));
    assert.equal(instance.getNode('camera-actions').hidden, true);
    assert.equal(instance.getNode('feedback-editor').hidden, true);
    assert.match(instance.getNode('status').textContent, /游戏视角已确认/u);
  }
});

test('重新生成预填意见但不自动发送，退回只交用户反馈，隐藏未确认草稿', async () => {
  const ui = await panel(uri);
  const state = review();
  state.camera.dimension = '3d';
  await open(ui, state);
  const root = ui.getNode('game-camera');
  findAll(root, 'input')[1].dispatch('change');
  const feedback = ui.getNode('feedback');
  feedback.value = '请展示转弯时的遮挡。';
  feedback.dispatch('input');
  const regenerate = ui.getNode('camera-regenerate');
  regenerate.dispatch('click');
  regenerate.dispatch('click');
  assert.equal(feedback.value, '请重新生成游戏视角候选并送审。\n请展示转弯时的遮挡。');
  assert.ok(!ui.requests.some(request => request.method === 'tools/call'));
  assert.equal(ui.getNode('approve').textContent, '提交修改意见');
  ui.getNode('approve').dispatch('click');
  const submission = ui.current();
  const expected = { token: state.token, decision: 'REJECTED', feedback: feedback.value };
  assert.deepEqual(structuredClone(submission.params.arguments), expected);
  await ui.deliver({ id: submission.id, result: { structuredContent: { ...state, ...expected, decisionRef } } });
  assert.equal(ui.current().method, 'ui/message');
  assert.match(ui.current().params.content[0].text, /重新生成游戏视角候选/u);
  assert.equal(ui.getNode('submitted-feedback').textContent, expected.feedback);
  assert.ok(findAll(root, 'input').every(input => input.disabled && !input.checked));
  assert.ok(findAll(root, 'details').every(details => details.hidden));
});

test('已有明确指定的单个 2D 视角可以无图，依然需要手动确认或直接提交意见', async () => {
  const ui = await panel(uri);
  const state = review();
  state.camera.dimension = '2d';
  state.camera.specified = '用户指定横向追踪';
  state.camera.candidates.pop();
  state.camera.candidates[0].images = [];
  state.options.pop();
  await open(ui, state);
  const root = ui.getNode('game-camera');
  assert.match(textOf(root), /用户指定横向追踪/u);
  assert.equal(ui.getNode('approve').disabled, true);
  ui.getNode('camera-regenerate').dispatch('click');
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('feedback').value = '';
  ui.getNode('feedback').dispatch('input');
  assert.equal(ui.getNode('approve').disabled, true);
  findAll(root, 'input')[0].dispatch('change');
  assert.equal(ui.getNode('approve').disabled, false);
});

test('拒绝外部图片、伪造预选、没有完整参数的历史决定', async () => {
  const unsafe = review();
  unsafe.camera.candidates[0].images[0].src = 'https://example.invalid/scene.png';
  for (const state of [unsafe, { ...review(), selectedId: 'side' },
    { ...review(), decision: 'APPROVED', selectedId: 'side', decisionRef, selectionDetails: { settings: { 运动: '横向' } } }]) {
    const ui = await panel(uri);
    await open(ui, state);
    assert.equal(ui.getNode('review').hidden, true);
    assert.match(ui.getNode('connection').textContent, /无法读取完整审阅记录/u);
  }
});
