import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { panel, open, sample } from './stage5-review-harness.mjs';

test('V1 方案和显示需求共享整稿选择，跨标签保留，回执一致才锁定，退回不夹带选项', async () => {
  for (const kind of ['module-plan', 'display-requirements']) {
    const ui = await panel(undefined, true);
    const state = sample({ stage: 'V1', mode: 'all', kind, items: [{ id: 'a', title: '入口' }, { id: 'b', title: '内容' }],
      choiceGroups: [{ id: 'q1', title: '展示方式', multiple: false, options: [
        { id: 'o1', label: '卡片', recommended: true }, { id: 'o2', label: '列表' },
      ] }] });
    await open(ui, state);
    const approve = ui.getNode('approve');
    const root = ui.getNode('choice-groups');
    assert.equal(approve.disabled, true);
    assert.equal(ui.getNode('selection-label').hidden, true);
    const input = root.children[0].children[2].children[0];
    assert.equal(input.type, 'radio');
    input.checked = true;
    input.dispatch('change');
    ui.getNode('item-nav').children[1].dispatch('click');
    assert.equal(approve.disabled, false);
    approve.dispatch('click');
    const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }];
    assert.deepEqual(structuredClone(ui.current().params.arguments.choiceAnswers), choiceAnswers);
    const saved = { ...state, decision: 'APPROVED', choiceAnswers, decisionRef: { path: 'approval.json' } };
    await ui.deliver({ id: ui.current().id, result: { structuredContent: { ...saved,
      choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] } } });
    assert.match(ui.getNode('notice').textContent, /无法核实/u);
    assert.equal(input.disabled, false);
    approve.dispatch('click');
    await ui.deliver({ id: ui.current().id, result: { structuredContent: saved } });
    assert.equal(root.children[0].children[2].children[0].disabled, true);
    assert.equal(root.children[0].children[2].children[0].checked, true);
    const revise = await panel(undefined, true);
    await open(revise, state);
    revise.getNode('feedback').value = '请增加紧凑模式';
    revise.getNode('feedback').dispatch('input');
    assert.equal(revise.getNode('approve').disabled, false);
    revise.getNode('approve').dispatch('click');
    assert.equal(revise.current().params.arguments.decision, 'REJECTED');
    assert.equal(Object.hasOwn(revise.current().params.arguments, 'choiceAnswers'), false);
  }
});

test('加载审阅按当前视图展示本稿动作、项目来源、取舍与备选，其他审阅不显示创意区', async () => {
  const ui = await panel();
  await open(ui, sample({ stage: '4', kind: 'loading-design', mode: 'all',
    items: [{ id: 'scene-wait', title: '等待层', hasImage: true }, { id: 'navigation-progress', title: '进度页', hasImage: true }],
    loadingIdeas: [
      { name: '出航', source: '送信航线', 'scene-wait': '罗盘轻摆', 'navigation-progress': '按进度航行' },
      { name: '折船', source: '折信操作', 'scene-wait': '信纸掀角', 'navigation-progress': '逐步折船' },
    ], recommendationReason: '航线可展示连续下载进度' }));
  const card = ui.getNode('loading-ideas');
  assert.equal(card.hidden, false);
  assert.equal(card.children[0].textContent, '本稿 · 出航');
  assert.equal(card.children[1].textContent, '罗盘轻摆');
  assert.doesNotMatch(ui.getNode('visual-checks').textContent, /透明无背景/u);
  const comparison = card.children[2].children;
  assert.equal(comparison[1].textContent, '送信航线');
  assert.equal(comparison[2].textContent, '航线可展示连续下载进度');
  assert.equal(comparison[4].textContent, '信纸掀角');
  ui.getNode('item-nav').children[1].dispatch('click');
  assert.equal(card.children[1].textContent, '按进度航行');
  assert.match(ui.getNode('visual-checks').textContent, /透明无背景.*Logo/u);
  assert.equal(card.children[2].children[4].textContent, '逐步折船');
  const other = await panel();
  await open(other);
  assert.equal(other.getNode('loading-ideas').hidden, true);
});

test('草图重连只接收父卡同代凭据并保留选稿和意见', async () => {
  const ui = await panel();
  await open(ui, sample({ stage: '4', kind: 'global-style-sketches', reviewVersion: 'same' }));
  ui.getNode('item-nav').children[1].dispatch('click');
  ui.getNode('selection').dispatch('change');
  ui.getNode('feedback').value = '保留当前修改';
  ui.getNode('feedback').dispatch('input');
  for (const reviewVersion of ['same', 'other']) {
    await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
      params: { reviewVersion, editorSession: 'new', token: reviewVersion } });
  }
  assert.equal(ui.getNode('feedback').value, '保留当前修改');
  ui.getNode('approve').dispatch('click');
  assert.equal(ui.current().params.arguments.token, 'same');
  assert.equal(ui.current().params.arguments.selectedId, 'two');
  assert.match(ui.current().params.arguments.feedback, /保留当前修改/);
});

/** 模拟重置后通过工坊父卡重新打开的角色设计。 */
function characterReview() {
  return sample({ stage: '4', kind: 'global-character-design', mode: 'all', reviewVersion: 'round-2',
    reviewId: 'player', workItemPath: 'work.json', projectPath: 'project', editorSession: 'old', reconnectKey: 'binding',
    items: [{ id: 'player', title: '球员', hasImage: false }] });
}

test('角色设计提交途中重连，同轮新凭据可直接交接返修，旧轮和其他窗口不能换证', async () => {
  const ui = await panel();
  const state = characterReview();
  await open(ui, state);
  ui.getNode('feedback').value = '简化人物';
  ui.getNode('feedback').dispatch('input');
  ui.getNode('approve').dispatch('click');
  const submit = ui.current();
  const method = 'ui/notifications/workshop-reconnected';
  const params = { reviewVersion: state.reviewVersion, editorSession: 'new', token: 'new' };
  await ui.deliver({ method, params });
  await ui.deliver({ method, params: { ...params, token: 'old', reviewVersion: 'round-1' } });
  await ui.deliver({ method, params: { ...params, token: 'foreign' } }, {});
  await ui.deliver({ id: submit.id, result: { structuredContent: {
    ...state, ...submit.params.arguments, token: 'new', decisionRef: { path: 'decision.json' },
    workshopContinuation: { requestId: 'original', projectPath: state.projectPath, workItemPath: state.workItemPath },
  } } });
  assert.equal(ui.current().method, 'ui/message');
  assert.match(ui.current().params.content[0].text, /简化人物/);
  assert.equal(ui.requests.filter((request) => request.params?.name === 'submit_stage5_review').length, 1);
});

test('响应丢失只回读一次，仅同轮同意见的原续作可以自动交接', async () => {
  for (const mismatch of [null, { feedback: '其他意见' }, { reviewVersion: 'round-1' }, { selectedId: 'other' },
    { workItemPath: 'other.json' }, { decision: 'APPROVED' }, { workshopContinuation: undefined }]) {
    const ui = await panel();
    const state = characterReview();
    await open(ui, state);
    ui.getNode('feedback').value = '简化人物';
    ui.getNode('feedback').dispatch('input');
    ui.getNode('approve').dispatch('click');
    const submit = ui.current();
    await ui.deliver({ id: submit.id, ...(mismatch ? { result: {} } : { error: { message: '连接中断' } }) });
    const read = ui.current();
    assert.equal(read.params.name, 'read_stage5_submission');
    assert.equal(read.params.arguments.token, state.token);
    await ui.deliver({ id: read.id, result: { structuredContent: {
      ...state, ...submit.params.arguments, decisionRef: { path: 'decision.json' },
      workshopContinuation: { requestId: 'original', message: '继续原返修',
        projectPath: state.projectPath, workItemPath: state.workItemPath }, ...mismatch,
    } } });
    assert.equal(ui.requests.filter((request) => request.params?.name === 'submit_stage5_review').length, 1);
    assert.equal(ui.requests.filter((request) => request.params?.name === 'read_stage5_submission').length, 1);
    assert.equal(ui.requests.filter((request) => request.method === 'ui/message').length, mismatch ? 0 : 1);
    if (mismatch) {
      assert.equal(ui.getNode('feedback').value, '简化人物');
      assert.match(ui.getNode('notice').textContent, /无法核实/);
    } else assert.equal(ui.current().params.content[0].text, '继续原返修');
  }
});

test('确认结果缺少续作时回读已保存的确认，迟到的原响应不能再次交接', async () => {
  const ui = await panel();
  const state = characterReview();
  await open(ui, state);
  ui.getNode('approve').dispatch('click');
  const submit = ui.current();
  const panelState = { ...state, decision: 'APPROVED', decisionRef: { path: 'decision.json' } };
  await ui.deliver({ id: submit.id, result: { structuredContent: panelState } });
  const read = ui.current();
  assert.equal(read.params.name, 'read_stage5_submission');
  const result = { structuredContent: { ...panelState, workshopContinuation: {
    requestId: 'original', message: '继续本次确认', projectPath: state.projectPath, workItemPath: state.workItemPath,
  } } };
  await ui.deliver({ id: read.id, result });
  await ui.deliver({ id: submit.id, result });
  assert.equal(ui.requests.filter((request) => request.method === 'ui/message').length, 1);
  assert.equal(ui.current().params.content[0].text, '继续本次确认');
});

test('明确拒绝提交时保留服务错误，不发起恢复或自动通过', async () => {
  const ui = await panel();
  await open(ui, characterReview());
  ui.getNode('approve').dispatch('click');
  const submit = ui.current();
  await ui.deliver({ id: submit.id, result: { isError: true, content: [{ type: 'text', text: '稿件已失效' }] } });
  assert.equal(ui.current(), submit);
  assert.match(ui.getNode('notice').textContent, /稿件已失效/);
});

test('视觉方案图片提供人工检查提示，其他审阅与无图条目不显示', async () => {
  const visual = await panel();
  await open(visual);
  assert.equal(visual.getNode('visual-checks').hidden, false);

  const foundation = await panel();
  await open(foundation, sample({ stage: '4', kind: 'global-visual-baseline' }));
  assert.equal(foundation.getNode('visual-checks').hidden, false);

  const other = await panel();
  await open(other, sample({ stage: 'V2', kind: 'decomposition' }));
  assert.equal(other.getNode('visual-checks').hidden, true);
  assert.equal(other.getNode('stage4-art-progress').hidden, true);

  const noImage = await panel();
  await open(noImage, sample({ items: [{ id: 'one', title: '文本条目', hasImage: false }] }));
  assert.equal(noImage.getNode('visual-checks').hidden, true);
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/stage5-review.html', import.meta.url), 'utf8');
  assert.match(source, /图标是否易懂.*重复或多余文字及伪文字.*数值是否准确.*操作条件和后果是否清楚/u);
});

test('应用的选稿与角色卡沿用三步进度，并按产品需求提示核对内容', async () => {
  for (const kind of ['global-style-sketches', 'global-character-design']) {
    const instance = await panel();
    await open(instance, sample({ stage: '4', kind, appArt: true, hasCharacters: true }));
    const steps = instance.getNode('stage4-art-progress').children[1].children;
    assert.deepEqual(steps.map((item) => item.children[0].textContent), ['确认视觉方向', '比较三张代表页草图', '确认角色设定']);
    const hint = instance.getNode('visual-checks').textContent;
    assert.match(hint, kind === 'global-style-sketches' ? /核心任务.*信息层级.*主操作.*角色/ : /产品需求.*成长阶段/);
    assert.doesNotMatch(hint, /游戏|镜头/);
  }
});

test('阶段 4 草图卡显示完整步骤并在无角色时标明不适用', async () => {
  const instance = await panel();
  await open(instance, sample({ stage: '4', kind: 'global-style-sketches', hasCharacters: false }));
  const progress = instance.getNode('stage4-art-progress');
  assert.equal(progress.hidden, false);
  const steps = progress.children[1].children;
  assert.deepEqual(steps.map((item) => item.children[0].textContent),
    ['确认画法', '探索三种配色与光影', '塑造游戏角色']);
  assert.deepEqual(steps.map((item) => item.children[1].textContent),
    ['已完成', '进行中', '不适用']);
  assert.equal(instance.getNode('visual-checks').hidden, false);
  assert.match(instance.getNode('visual-checks').textContent, /比较配色、光影和氛围/u);
  assert.doesNotMatch(instance.getNode('visual-checks').textContent, /角色|图标|数值/u);
  instance.getNode('selection').dispatch('change');
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'APPROVED');
  assert.equal(instance.current().params.arguments.selectedId, 'one');

  const revision = await panel();
  await open(revision, sample({ stage: '4', kind: 'global-style-sketches', hasCharacters: true }));
  assert.match(revision.getNode('visual-checks').textContent, /比较配色、光影、氛围.*角色.*第一印象.*直接填写修改意见/u);
  revision.getNode('item-nav').children[1].dispatch('click');
  revision.getNode('selection').dispatch('change');
  revision.getNode('feedback').value = '调整画面的色彩';
  revision.getNode('feedback').dispatch('input');
  assert.equal(revision.getNode('approve').textContent, '确认审阅');
  revision.getNode('approve').dispatch('click');
  assert.equal(revision.current().params.arguments.decision, 'REJECTED');
  assert.equal(revision.current().params.arguments.selectedId, 'two');
  assert.equal(revision.current().params.arguments.feedback, '调整画面的色彩');

  const retry = await panel();
  await open(retry, sample({ stage: '4', kind: 'global-style-sketches', hasCharacters: true }));
  retry.getNode('feedback').value = '重新制作三张草图';
  retry.getNode('feedback').dispatch('input');
  assert.equal(retry.getNode('approve').textContent, '确认审阅');
  retry.getNode('approve').dispatch('click');
  assert.equal(retry.current().params.arguments.decision, 'REJECTED');
  assert.equal(retry.current().params.arguments.selectedId, undefined);
});

test('阶段 4 合并基线的原卡明确提示确认范围，修改意见不代表批准', async () => {
  for (const hasCharacters of [false, true]) {
    const instance = await panel();
    await open(instance, sample({ stage: '4', kind: hasCharacters ? 'global-character-design' : 'global-style-sketches',
      mode: hasCharacters ? 'all' : 'select-one', hasCharacters, confirmVisualBaseline: true }));
    assert.match(instance.getNode('visual-checks').textContent, /同时确认.*全局视觉基线/u);
    assert.equal(instance.getNode('approve').textContent, '确认图稿与全局视觉基线');
    instance.getNode('feedback').value = '需要调整';
    instance.getNode('feedback').dispatch('input');
    assert.equal(instance.getNode('approve').textContent, '提交修改意见');
    instance.getNode('approve').dispatch('click');
    assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  }
});

test('阶段 4 角色卡可整组确认或在原卡修改', async () => {
  const instance = await panel();
  const state = sample({ stage: '4', kind: 'global-character-design', mode: 'all', hasCharacters: true });
  await open(instance, state);
  const steps = instance.getNode('stage4-art-progress').children[1].children;
  assert.deepEqual(steps.map((item) => item.children[1].textContent),
    ['已完成', '已完成', '进行中']);
  assert.equal(instance.getNode('visual-checks').hidden, false);
  assert.equal(instance.getNode('selection-label').hidden, true);
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  assert.match(instance.getNode('visual-checks').textContent, /游戏文档.*角色是否齐全.*全身.*画风.*草图一致.*修改意见/u);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'APPROVED');
  assert.equal(instance.current().params.arguments.selectedId, undefined);

  const revision = await panel();
  await open(revision, state);
  revision.getNode('feedback').value = '提高主角辨识度';
  revision.getNode('feedback').dispatch('input');
  assert.equal(revision.getNode('approve').textContent, '确认审阅');
  revision.getNode('approve').dispatch('click');
  assert.equal(revision.current().params.arguments.decision, 'REJECTED');
  assert.equal(revision.current().params.arguments.feedback, '提高主角辨识度');
  assert.equal(revision.current().params.arguments.selectedId, undefined);
});

test('Codex 回放恢复原卡，损坏内容只显示提示，错误响应不能打开审阅', async () => {
  const instance = await panel(undefined, true);
  const state = sample({ items: [{ id: 'one', title: '已记录方案' }] });
  const wrapped = { type: 'text', text: JSON.stringify({ content: [], structuredContent: state }) };
  const method = 'ui/notifications/tool-result';
  await instance.deliver({ method, params: { content: [wrapped] } }, {});
  assert.equal(instance.getNode('review').hidden, true);
  for (const params of [{ isError: true, content: [wrapped] }, { content: [{ type: 'text', text: '{"content":' }] }]) {
    await instance.deliver({ method, params });
    assert.equal(instance.getNode('review').hidden, true);
    assert.match(instance.getNode('connection').textContent, /重新打开当前审阅卡/u);
  }
  await instance.deliver({ method, params: { content: [wrapped] } });
  assert.equal(instance.getNode('review').hidden, false);
  assert.equal(instance.getNode('title').textContent, state.title);
  assert.equal(instance.requests.some((message) => message.method === 'tools/call'), false);
});

test('Codex 独立卡与内嵌卡对照三图，组件定位和偏差标记沿用原反馈，不自动提交', async () => {
  for (const host of [true, 'inline']) {
    const ui = await panel(undefined, host);
    const views = ['master', 'assembled', 'runtime'].map((id) => ({ id, label: id }));
    const comparison = { stateId: '首关', viewport: { width: 400, height: 800 }, views,
      components: [{ id: 'pet', name: '猫咪', groupId: '棋盘', bounds: { x: 40, y: 80, width: 80, height: 80 } }] };
    const state = sample({ stage: 'V4', kind: 'runtime-acceptance', mode: 'all', comparison, reviewVersion: 'current',
      items: [{ id: 'start', title: '入场' }, { id: 'play', title: '操作' }] });
    await open(ui, state);
    const get = ui.getNode;
    const images = ui.requests.filter((req) => req.params?.name === 'read_stage5_review_image');
    assert.equal(images.length, 3);
    assert.equal(get('approve').disabled, true);
    const panes = get('comparison-panes').children;
    const sheets = panes.map((figure) => figure.children[1].children[0]);
    const result = { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] };
    for (const [i, request] of images.entries()) {
      assert.deepEqual({ ...request.params.arguments }, { token: state.token, source: 'comparison', itemId: views[i].id });
      await ui.deliver({ id: request.id, result });
      sheets[i].children[0].dispatch(i === 2 ? 'error' : 'load');
    }
    assert.equal(get('comparison-retry').hidden, false);
    assert.equal(get('approve').disabled, true);
    await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
      params: { reviewVersion: 'current', editorSession: 'renewed', token: 'renewed' } });
    get('comparison-retry').dispatch('click');
    assert.equal(ui.current().params.arguments.token, 'renewed');
    await ui.deliver({ id: ui.current().id, result });
    sheets[2].children[0].dispatch('load');
    assert.equal(get('approve').disabled, false);
    get('comparison-component').value = 'pet';
    get('comparison-component').dispatch('change');
    assert.ok(sheets.every((sheet) => sheet.style.width === '400%' && sheet.children[1].style.left === '10%'));
    get('comparison-modes').children[3].dispatch('click');
    assert.deepEqual(panes.map((node) => node.hidden), [true, true, false]);
    get('comparison-plus').dispatch('click');
    assert.equal(get('comparison-scale').textContent, '800%');
    get('item-nav').children[1].dispatch('click');
    get('comparison-repairs').children[2].dispatch('click');
    assert.match(get('feedback').value, /工程还原 · V3 · 首关 · 猫咪 · pet/);
    get('comparison-reset').dispatch('click');
    assert.equal(get('comparison-scale').textContent, '100%');
    assert.ok(panes.every((node) => !node.hidden));
    assert.equal(ui.requests.filter((req) => req.method === 'tools/call').length, 4);
    get('approve').dispatch('click');
    assert.equal(ui.current().params.arguments.decision, 'REJECTED');
    assert.match(ui.current().params.arguments.feedback, /猫咪/);
  }
});

test('V1、V2 和无视觉目标的 V4 继续使用普通审阅，不要求加载对照图', async () => {
  for (const [stage, kind] of [['V1', 'module-plan'], ['V2', 'asset-review'], ['V4', 'runtime-acceptance']]) {
    const ui = await panel(undefined, true);
    await open(ui, sample({ stage, kind, mode: 'all', items: [{ id: 'main', title: '功能检查' }] }));
    assert.equal(ui.getNode('comparison').hidden, true);
    assert.equal(ui.requests.some((req) => req.params?.name === 'read_stage5_review_image'), false);
    assert.equal(ui.getNode('approve').disabled, false);
  }
});

test('按需加载图片，较早图片响应不会覆盖新条目', async () => {
  const instance = await panel();
  await open(instance);
  const first = instance.current();
  assert.equal(first.params.name, 'read_stage5_review_image');
  assert.equal(first.params.arguments.itemId, 'one');
  assert.equal(instance.getNode('item-title').textContent, '方案一');
  assert.equal(instance.getNode('artifacts').hidden, true);
  assert.equal(instance.getNode('artifacts').children.length, 0);
  assert.equal(instance.getNode('approve').disabled, true);
  instance.getNode('item-nav').children[1].dispatch('click');
  const second = instance.current();
  assert.equal(second.params.arguments.itemId, 'two');
  await instance.deliver({ id: second.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(instance.getNode('image').src, 'data:image/png;base64,AQID');
  await instance.deliver({ id: first.id, result: { content: [{ type: 'image', mimeType: 'image/jpeg', data: 'BAUG' }] } });
  assert.equal(instance.getNode('item-title').textContent, '方案二');
  assert.equal(instance.getNode('image').src, 'data:image/png;base64,AQID');
  instance.getNode('image-size').dispatch('click');
  assert.equal(instance.getNode('image-frame').classList.contains('original'), true);
});

test('通用卡片渲染后端生成的 Markdown 方案和附件', async () => {
  const instance = await panel();
  await open(instance, sample({ mode: 'all', items: [{ id: 'one', title: '方案', description: '**说明**',
    descriptionHtml: '<p><strong>说明</strong></p>', hasImage: false,
    artifacts: [{ path: 'design/plan.md', html: '<h1>方案正文</h1>' }] }] }));
  assert.equal(instance.getNode('item-description').innerHTML, '<p><strong>说明</strong></p>');
  assert.equal(instance.getNode('artifacts').children[0].innerHTML, '<h1>方案正文</h1>');
  assert.equal(instance.getNode('artifacts').children[0].textContent ?? '', '');
});

test('V1 模块方案默认展示完整设计图，原始尺寸可用于检查细节', async () => {
  const instance = await panel();
  await open(instance, sample({ stage: 'V1', kind: 'module-plan', mode: 'all', items: [
    { id: 'module-design-diagram', title: '模块设计图', hasImage: true },
    { id: 'branch-decision', title: '失败后的返回路径' },
  ] }));
  const image = instance.current();
  assert.equal(image.params.name, 'read_stage5_review_image');
  assert.equal(image.params.arguments.itemId, 'module-design-diagram');
  await instance.deliver({ id: image.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(instance.getNode('item-title').textContent, '模块设计图');
  assert.equal(instance.getNode('image-frame').hidden, false);
  assert.equal(instance.getNode('image-frame').classList.contains('original'), false);
  instance.getNode('image-size').dispatch('click');
  assert.equal(instance.getNode('image-frame').classList.contains('original'), true);
  instance.getNode('item-nav').children[1].dispatch('click');
  assert.equal(instance.getNode('item-title').textContent, '失败后的返回路径');
});

test('分组子项展示 Markdown 正文并隐藏没有预览的文件引用', async () => {
  const instance = await panel();
  await open(instance, sample({ mode: 'all', tabReview: { token: 't'.repeat(32), edits: [] },
    items: [{ id: 'group', title: '流程', children: [
      { id: 'mixed', title: '混合工件', description: '**说明**', descriptionHtml: '<p><strong>说明</strong></p>',
        artifacts: [{ path: 'report.md', html: '<p>报告正文</p>' }, { path: 'screen.png' }] },
      { id: 'binary', title: '视频证据', artifacts: [{ path: 'recording.mp4' }, { path: 'metadata.json' }] },
    ] }] }));
  const [mixed, binary] = instance.getNode('tab-actions').children.map((entry) =>
    entry.children.find(({ className }) => className === 'review-grid-description'));
  assert.equal(mixed.children[0].innerHTML, '<p><strong>说明</strong></p>');
  assert.equal(mixed.children[1].innerHTML, '<p>报告正文</p>');
  assert.equal(mixed.children[1].textContent ?? '', '');
  assert.equal(mixed.children.length, 2);
  assert.equal(binary.hidden, true);
  assert.equal(binary.children.length, 0);
});

test('并列审阅项独立保存修改与删除后统一提交', async () => {
  const instance = await panel();
  const state = sample({ mode: 'all', tabReview: { token: 't'.repeat(32), edits: [] }, items: [
    { id: 'one', title: '状态一' }, { id: 'two', title: '状态二' },
  ] });
  await open(instance, state);
  const actions = instance.getNode('tab-actions');
  actions.children[0].children[0].dispatch('click');
  const input = actions.children[1].children[0];
  input.value = '调整等待状态文案';
  input.dispatch('input');
  assert.equal(instance.getNode('approve').disabled, true);
  actions.children[1].children[1].children[0].dispatch('click');
  const firstCall = instance.current();
  assert.equal(firstCall.params.name, 'save_workshop_review_tab');
  assert.equal(firstCall.params.arguments.id, 'one');
  const edit = { id: 'one', label: '状态一', operation: 'edit', description: '调整等待状态文案' };
  await instance.deliver({ id: firstCall.id, result: { structuredContent: { token: state.tabReview.token, edits: [edit] } } });
  instance.getNode('item-nav').children[1].dispatch('click');
  actions.children[0].children[1].dispatch('click');
  const secondCall = instance.current();
  assert.equal(secondCall.params.arguments.id, 'two');
  assert.equal(secondCall.params.arguments.operation, 'delete');
  const deleted = { id: 'two', label: '状态二', operation: 'delete' };
  await instance.deliver({ id: secondCall.id, result: { structuredContent: { token: state.tabReview.token, edits: [edit, deleted] } } });
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  const submit = instance.current();
  assert.equal(submit.params.name, 'submit_stage5_review');
  assert.equal(submit.params.arguments.decision, 'REJECTED');
  assert.match(submit.params.arguments.feedback, /调整等待状态文案/);
  assert.match(submit.params.arguments.feedback, /删除.*状态二/);
});

test('V2 资产的逐项文字仅保留在当前页面，切换后随整卡提交', async () => {
  const instance = await panel();
  const state = sample({ kind: 'asset-review', mode: 'all', tabReview: { token: 't'.repeat(32), edits: [], transient: true }, items: [
    { id: 'one', title: '纹理一' }, { id: 'two', title: '纹理二' },
  ] });
  await open(instance, state);
  const actions = instance.getNode('tab-actions');
  const before = instance.current();
  actions.children[0].children[0].dispatch('click');
  const input = actions.children[1].children[0];
  input.value = '对比三视图修改纹理';
  input.dispatch('input');
  actions.children[1].children[1].children[0].dispatch('click');
  instance.getNode('item-nav').children[1].dispatch('click');
  actions.children[0].children[1].dispatch('click');
  assert.equal(instance.current(), before);
  instance.getNode('approve').dispatch('click');
  const submit = instance.current();
  assert.equal(submit.params.name, 'submit_stage5_review');
  assert.equal(submit.params.arguments.decision, 'REJECTED');
  assert.match(submit.params.arguments.feedback, /修改.*纹理一.*对比三视图修改纹理/u);
  assert.match(submit.params.arguments.feedback, /删除.*纹理二/u);
});

test('父标签下的网格独立操作，切换标签后统一确认整卡', async () => {
  const instance = await panel();
  const state = sample({ mode: 'all', tabReview: { token: 't'.repeat(32), edits: [] }, items: [
    { id: 'one', title: '启动流程', children: [
      { id: 'first', title: '登录' }, { id: 'second', title: '权限检查' },
    ] },
    { id: 'two', title: '退出流程', children: [{ id: 'third', title: '登出' }] },
  ] });
  await open(instance, state);
  const grid = instance.getNode('tab-actions');
  const tabs = instance.getNode('item-nav');
  assert.equal(grid.className, 'review-grid');
  assert.equal(grid.children.length, 2);
  const buttons = grid.children[1].children[0].children;
  assert.deepEqual(buttons.map(({ textContent }) => textContent), ['编辑', '删除', '撤销']);
  buttons[1].dispatch('click');
  const deleted = instance.current();
  assert.equal(deleted.params.arguments.id, 'second');
  assert.equal(deleted.params.arguments.operation, 'delete');
  await instance.deliver({ id: deleted.id, result: { structuredContent: {
    token: state.tabReview.token, edits: [{ id: 'second', label: '权限检查', operation: 'delete' }],
  } } });
  assert.equal(tabs.children[0].children[1].textContent, '待删除');
  buttons[2].dispatch('click');
  const cleared = instance.current();
  await instance.deliver({ id: cleared.id, result: { structuredContent: { token: state.tabReview.token, edits: [] } } });
  tabs.children[1].dispatch('click');
  assert.equal(instance.getNode('item-title').textContent, '退出流程');
  assert.equal(grid.className, 'workshop-review-tab-actions');
  assert.equal(instance.current().id, cleared.id);

  const approve = instance.getNode('approve');
  assert.equal(approve.textContent, '确认审阅');
  assert.equal(approve.disabled, false);
  approve.dispatch('click');
  const finalCall = instance.current();
  assert.equal(finalCall.params.name, 'submit_stage5_review');
  assert.equal(finalCall.params.arguments.decision, 'APPROVED');
  assert.equal(finalCall.params.arguments.feedback, undefined);
});

test('图片解码后显示实际像素尺寸并保留原尺寸切换', async () => {
  const instance = await panel();
  await open(instance, sample({ items: [{ id: 'one', title: '图片', hasImage: true }] }));
  const request = instance.current();
  await instance.deliver({ id: request.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  const image = instance.getNode('image');
  image.naturalWidth = 1024;
  image.naturalHeight = 768;
  image.dispatch('load');
  assert.equal(instance.getNode('image-dimensions').textContent, '尺寸 1024 × 768 px');
  assert.equal(instance.getNode('image-dimensions').hidden, false);
  instance.getNode('image-size').dispatch('click');
  assert.equal(instance.getNode('image-frame').classList.contains('original'), true);
});

test('缩略预览单独标注正式图片的真实尺寸和预览尺寸', async () => {
  const instance = await panel();
  await open(instance, sample({ items: [{
    id: 'one', title: '正式图片', hasImage: true, imageDimensions: { width: 4096, height: 2048 },
  }] }));
  const request = instance.current();
  await instance.deliver({ id: request.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  const image = instance.getNode('image');
  image.naturalWidth = 1024;
  image.naturalHeight = 512;
  image.dispatch('load');
  assert.equal(instance.getNode('image-dimensions').textContent, '尺寸 4096 × 2048 px，预览 1024 × 512 px');
  assert.equal(instance.getNode('image-size').textContent, '查看预览原始尺寸');
  instance.getNode('image-size').dispatch('click');
  instance.getNode('image-size').dispatch('click');
  assert.equal(instance.getNode('image-size').textContent, '查看预览原始尺寸');
});

test('V2 音视频仅加载当前项，切换暂停播放并将时间点加入整批意见', async () => {
  const instance = await panel();
  const { getNode, deliver, current } = instance;
  await open(instance, sample({ stage: 'V2', kind: 'asset-review', mode: 'all', items: [
    { id: 'spark', title: '星光', hasMedia: true }, { id: 'music', title: '音乐', hasMedia: true },
  ] }));
  const first = current();
  assert.equal(first.params.name, 'read_stage5_review_media');
  getNode('item-nav').children[1].dispatch('click');
  const second = current();
  assert.equal(second.params.arguments.itemId, 'music');
  await deliver({ id: first.id, result: { structuredContent: { mimeType: 'video/mp4', data: 'AQID' } } });
  assert.equal(getNode('media-frame').children.length, 0);
  await deliver({ id: second.id, result: { structuredContent: { mimeType: 'audio/mpeg', data: 'BAUG' } } });
  const [audio] = getNode('media-frame').children;
  assert.equal(audio.src, 'data:audio/mpeg;base64,BAUG');
  let paused = 0;
  audio.pause = () => { paused++; };
  audio.readyState = 1;
  audio.currentTime = 1.25;
  audio.dispatch('loadedmetadata');
  getNode('media-loop').checked = true;
  getNode('media-loop').dispatch('change');
  assert.equal(audio.loop, true);
  getNode('media-mark').dispatch('click');
  assert.equal(paused, 1);
  getNode('feedback').value += '降低音量';
  getNode('item-nav').children[0].dispatch('click');
  assert.equal(paused, 2);
  assert.equal(audio.src, undefined);
  getNode('approve').dispatch('click');
  assert.equal(current().params.arguments.feedback, '[音乐 · music · 1.250 秒] 降低音量');
  assert.equal(current().params.arguments.decision, 'REJECTED');
});

test('模型从宿主按需读取，重置视角并在切换条目时释放资源', async () => {
  const states = [];
  const instance = await panel(() => {
    const state = { loaded: '', disposed: false, resets: 0 };
    states.push(state);
    return {
      async load(data) { state.loaded = data; },
      reset() { state.resets += 1; },
      dispose() { state.disposed = true; },
    };
  });
  await open(instance, sample({ stage: 'V2', mode: 'all', items: [
    { id: 'model', title: '模型', hasModel: true },
    { id: 'image', title: '图片', hasImage: true },
  ] }));
  const model = instance.current();
  assert.equal(model.params.name, 'read_stage5_review_model');
  assert.equal(model.params.arguments.itemId, 'model');
  await instance.deliver({ id: model.id, result: { structuredContent: { mimeType: 'model/gltf-binary', data: 'AQID' } } });
  assert.equal(states[0].loaded, 'AQID');
  assert.equal(instance.getNode('model-frame').hidden, false);
  instance.getNode('model-reset').dispatch('click');
  assert.equal(states[0].resets, 1);
  instance.getNode('item-nav').children[1].dispatch('click');
  assert.equal(states[0].disposed, true);
  assert.equal(instance.getNode('model-frame').hidden, true);
});

test('切换条目后忽略旧模型响应，错误可重试', async () => {
  let created = 0;
  const instance = await panel(() => {
    created += 1;
    return { async load() {}, reset() {}, dispose() {} };
  });
  await open(instance, sample({ items: [
    { id: 'first', title: '第一项', hasModel: true },
    { id: 'second', title: '第二项', hasModel: true },
  ] }));
  const first = instance.current();
  instance.getNode('item-nav').children[1].dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: first.id, result: { structuredContent: { mimeType: 'model/gltf-binary', data: 'AQID' } } });
  assert.equal(created, 0);
  await instance.deliver({ id: second.id, result: { isError: true, content: [{ type: 'text', text: '文件已变化' }] } });
  assert.match(instance.getNode('model-status').textContent, /文件已变化/);
  assert.equal(instance.getNode('model-retry').hidden, false);
  instance.getNode('model-retry').dispatch('click');
  const retry = instance.current();
  await instance.deliver({ id: retry.id, result: { structuredContent: { mimeType: 'model/gltf-binary', data: 'BAUG' } } });
  assert.equal(created, 1);
  assert.equal(instance.getNode('model-retry').hidden, true);
});

test('GLB 内嵌缓冲与贴图直接解码，复用纹理来源并释放图片', async () => {
  const savedWindow = globalThis.window;
  const savedBitmap = globalThis.createImageBitmap;
  let closeCount = 0;
  const image = { close() { closeCount += 1; } };
  const decoded = [];
  globalThis.window = {};
  globalThis.createImageBitmap = async (blob, options) => {
    decoded.push({ type: blob.type, bytes: [...new Uint8Array(await blob.arrayBuffer())], options });
    return image;
  };
  try {
    const { configureEmbeddedResources } = await import('../../skills/app-workflow-control/assets/v4-model-viewer.js');
    let factory;
    const session = configureEmbeddedResources({ register(fn) { factory = fn; } });
    const parser = {
      json: { buffers: [{ uri: 'data:application/octet-stream;base64,AQID' }], images: [
        { bufferView: 0, mimeType: 'image/png' },
        { uri: 'data:image/jpeg;base64,BAUG' },
      ] },
      loadBuffer() { throw new Error('不应调用默认网络加载器'); },
      async getDependency(type, index) {
        assert.equal(type, 'bufferView');
        assert.equal(index, 0);
        return new Uint8Array([7, 8, 9]).buffer;
      },
    };
    const plugin = factory(parser);
    assert.deepEqual([...new Uint8Array(await parser.loadBuffer(0))], [1, 2, 3]);
    await plugin.beforeRoot();
    assert.equal(decoded.length, 2);
    assert.deepEqual(decoded.map((entry) => [entry.type, entry.bytes]), [
      ['image/png', [7, 8, 9]], ['image/jpeg', [4, 5, 6]],
    ]);
    assert.equal(decoded[0].options.colorSpaceConversion, 'none');
    assert.equal((await parser.loadImageSource(0)).image, image);
    assert.equal((await parser.loadImageSource(0)).image, image);
    assert.equal(decoded.length, 2);
    session.dispose();
    assert.equal(closeCount, 1);
  } finally {
    globalThis.window = savedWindow;
    globalThis.createImageBitmap = savedBitmap;
  }
});

test('GLB 元数据拒绝外部文件和缺失解码器的压缩格式', async () => {
  const savedWindow = globalThis.window;
  globalThis.window = {};
  try {
    const { validateGlb } = await import('../../skills/app-workflow-control/assets/v4-model-viewer.js');
    /** 按 GLB 头和 JSON 块构造需检查的最小模型。 */
    function glb(document) {
      const json = Buffer.from(JSON.stringify(document));
      const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
      json.copy(padded);
      const bytes = Buffer.alloc(20 + padded.length);
      bytes.writeUInt32LE(0x46546c67, 0);
      bytes.writeUInt32LE(2, 4);
      bytes.writeUInt32LE(bytes.length, 8);
      bytes.writeUInt32LE(padded.length, 12);
      bytes.writeUInt32LE(0x4e4f534a, 16);
      padded.copy(bytes, 20);
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
    }
    assert.doesNotThrow(() => validateGlb(glb({ asset: { version: '2.0' }, images: [{ uri: 'data:image/png;base64,AA==' }] })));
    assert.throws(() => validateGlb(glb({ images: [{ uri: '../texture.png' }] })), /外部资源/);
    assert.throws(() => validateGlb(glb({ extensionsRequired: ['KHR_draco_mesh_compression'] })), /不支持/);
  } finally {
    globalThis.window = savedWindow;
  }
});

test('贴图解码失败时阻断模型预览，避免静默显示无贴图模型', async () => {
  const savedWindow = globalThis.window;
  const savedBitmap = globalThis.createImageBitmap;
  globalThis.window = {};
  globalThis.createImageBitmap = async () => { throw new Error('无效图片'); };
  try {
    const { configureEmbeddedResources } = await import('../../skills/app-workflow-control/assets/v4-model-viewer.js');
    let factory;
    const session = configureEmbeddedResources({ register(fn) { factory = fn; } });
    const parser = {
      json: { buffers: [], images: [{ uri: 'data:image/png;base64,AQID' }] },
      loadBuffer() {}, getDependency() {},
    };
    await assert.rejects(factory(parser).beforeRoot(), /无效图片/);
    session.dispose();
  } finally {
    globalThis.window = savedWindow;
    globalThis.createImageBitmap = savedBitmap;
  }
});

test('实际 GLTFLoader 解析带内嵌贴图的 GLB 时无需网络', async () => {
  const savedWindow = globalThis.window;
  const savedBitmap = globalThis.createImageBitmap;
  const savedFetch = globalThis.fetch;
  globalThis.window = {};
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  globalThis.fetch = () => { throw new Error('禁止联网'); };
  try {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const { configureEmbeddedResources } = await import('../../skills/app-workflow-control/assets/v4-model-viewer.js');
    const loader = new GLTFLoader();
    const resources = configureEmbeddedResources(loader);
    const positions = Buffer.alloc(36);
    [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => positions.writeFloatLE(value, index * 4));
    const pixels = Buffer.from('89504e470d0a1a0a', 'hex');
    const binary = Buffer.concat([positions, pixels]);
    const gltf = {
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      buffers: [{ byteLength: binary.length }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length },
        { buffer: 0, byteOffset: positions.length, byteLength: pixels.length }],
      images: [{ bufferView: 1, mimeType: 'image/png' }], textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    };
    const document = Buffer.from(JSON.stringify(gltf));
    const paddedDocument = Buffer.alloc(Math.ceil(document.length / 4) * 4, 0x20);
    document.copy(paddedDocument);
    const binaryPadded = Buffer.alloc(Math.ceil(binary.length / 4) * 4);
    binary.copy(binaryPadded);
    const glb = Buffer.alloc(12 + 8 + paddedDocument.length + 8 + binaryPadded.length);
    glb.writeUInt32LE(0x46546c67, 0);
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(paddedDocument.length, 12);
    glb.writeUInt32LE(0x4e4f534a, 16);
    paddedDocument.copy(glb, 20);
    const offset = 20 + paddedDocument.length;
    glb.writeUInt32LE(binaryPadded.length, offset);
    glb.writeUInt32LE(0x004e4942, offset + 4);
    binaryPadded.copy(glb, offset + 8);
    const result = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length), '');
    assert.ok(result.scene.children[0].material.map);
    resources.dispose();
  } finally {
    globalThis.window = savedWindow;
    globalThis.createImageBitmap = savedBitmap;
    globalThis.fetch = savedFetch;
  }
});

test('显式选择候选后提交确认，完成后不重复提交', async () => {
  const instance = await panel();
  await open(instance, sample({ items: [{ id: 'one', title: '方案一', hasImage: false }] }));
  assert.equal(instance.getNode('approve').disabled, true);
  instance.getNode('selection').dispatch('change');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage5_review');
  assert.equal(submitted.params.arguments.selectedId, 'one');
  const approved = sample({ items: [{ id: 'one', title: '方案一', hasImage: false }], decision: 'APPROVED', selectedId: 'one', decisionRef: { path: 'evidence/review.json' } });
  await instance.deliver({ id: submitted.id, result: { structuredContent: approved } });
  const handoff = instance.current();
  assert.equal(handoff.method, 'ui/message');
  assert.equal(handoff.params._workshopFeedbackOnly, undefined);
  assert.match(handoff.params.content[0].text, /审阅《首页设计审阅》已确认/);
  assert.doesNotMatch(handoff.params.content[0].text, /evidence\/review\.json/);
  await instance.deliver({ id: handoff.id, result: {} });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(instance.getNode('approve').disabled, true);
  const count = instance.requests.length;
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count);
});

test('切换浏览标签不改变选稿，另一个候选仍能看到原选择', async () => {
  const instance = await panel();
  await open(instance, sample({ items: [{ id: 'one', title: '方案一' }, { id: 'two', title: '方案二' }] }));
  instance.getNode('selection').dispatch('change');
  assert.equal(instance.getNode('selection-text').textContent, '已选此项');
  instance.getNode('item-nav').children[1].dispatch('click');
  assert.equal(instance.getNode('selection-text').textContent, '选择此项');
  assert.equal(instance.getNode('selection').checked, false);
  assert.equal(instance.getNode('selection-summary').hidden, false);
  assert.equal(instance.getNode('selection-summary').textContent, '已选 方案一');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.selectedId, 'one');
});

test('确认已保存但自动通知失败时保留确认并允许手动重试', async () => {
  const instance = await panel();
  const state = sample({ mode: 'all', items: [{ id: 'one', title: '布局', hasImage: false }] });
  await open(instance, state);
  instance.getNode('approve').dispatch('click');
  const submit = instance.current();
  await instance.deliver({ id: submit.id, result: { structuredContent: {
    ...state, decision: 'APPROVED', decisionRef: { path: 'evidence/approved.json' },
  } } });
  const first = instance.current();
  assert.equal(first.method, 'ui/message');
  assert.equal(instance.getNode('approve').textContent, '发送中…');
  await instance.deliver({ id: first.id, error: { message: '对话未连接' } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.match(instance.getNode('notice').textContent, /对话未连接/);
  assert.equal(instance.getNode('approve').textContent, '重试发送');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const retry = instance.current();
  assert.equal(retry.method, 'ui/message');
  assert.match(retry.params.content[0].text, /审阅《首页设计审阅》已确认/);
  await instance.deliver({ id: retry.id, result: {} });
  assert.equal(instance.getNode('approve').disabled, true);
});

test('重新打开已确认卡片时不自动通知，仍可由用户手动交接', async () => {
  const instance = await panel();
  const before = instance.requests.length;
  await open(instance, sample({ mode: 'all', decision: 'APPROVED', decisionRef: { path: 'evidence/reopened.json' },
    items: [{ id: 'one', title: '布局', hasImage: false }] }));
  assert.equal(instance.requests.length, before);
  assert.equal(instance.getNode('approve').disabled, false);
  assert.equal(instance.getNode('approve').textContent, '发送给 Codex');
  instance.getNode('approve').dispatch('click');
  const handoff = instance.current();
  assert.equal(handoff.method, 'ui/message');
  assert.match(handoff.params.content[0].text, /审阅《首页设计审阅》已确认/);
});

test('整卡按钮随修改意见切换，提交失败后保留意见并允许重试', async () => {
  const instance = await panel();
  await open(instance, sample({ mode: 'all', items: [{ id: 'one', title: '布局', hasImage: false }] }));
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('feedback').value = '请调整标题位置';
  instance.getNode('feedback').dispatch('input');
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  const first = instance.current();
  assert.equal(first.params.arguments.feedback, '请调整标题位置');
  await instance.deliver({ id: first.id, error: { message: '请重试' } });
  assert.equal(instance.getNode('feedback').value, '请调整标题位置');
  instance.getNode('approve').dispatch('click');
  const retried = instance.current();
  await instance.deliver({ id: retried.id, result: { structuredContent: sample({
    mode: 'all', items: [{ id: 'one', title: '布局', hasImage: false }], decision: 'REJECTED', feedback: '请调整标题位置',
    decisionRef: { path: 'evidence/rejected.json' },
  }) } });
  assert.match(instance.getNode('status').textContent, /正在发送/);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /用户意见「请调整标题位置」/);
});

test('用户修改意见直接发送原文，并优先使用已登记的续作消息', async () => {
  const instance = await panel();
  const state = sample({ title: '首关球员可换装', mode: 'all', items: [{ id: 'one', title: '球员材质', hasImage: false }] });
  await open(instance, state);
  instance.getNode('feedback').value = '对比三视图修改prb纹理';
  instance.getNode('feedback').dispatch('input');
  instance.getNode('approve').dispatch('click');
  const submit = instance.current();
  const message = '审阅《首关球员可换装》需要修改。\n用户意见「对比三视图修改prb纹理」\n请完成修改并重新送审。\n续作标识 123';
  await instance.deliver({ id: submit.id, result: { structuredContent: {
    ...state, decision: 'REJECTED', feedback: '对比三视图修改prb纹理', decisionRef: { path: 'evidence/private.json' },
    workshopContinuation: { message },
  } } });
  assert.equal(instance.current().params.content[0].text, message);
  assert.doesNotMatch(instance.current().params.content[0].text, /evidence|\.json/u);
});

test('资产纯文字返修发送原始意见并在失败后重试，消息不包含文件路径', async () => {
  const instance = await panel();
  const state = sample({ title: '首关球员可换装', stage: 'V2', kind: 'asset-review', mode: 'all',
    items: [{ id: 'one', title: '球员材质', hasImage: false }] });
  await open(instance, state);
  instance.getNode('feedback').value = '对比三视图修改prb纹理';
  instance.getNode('feedback').dispatch('input');
  instance.getNode('approve').dispatch('click');
  const submit = instance.current();
  await instance.deliver({ id: submit.id, result: { structuredContent: {
    ...state, feedbackOnly: true, decision: 'REJECTED', feedback: '对比三视图修改prb纹理',
  } } });
  const handoff = instance.current();
  assert.equal(handoff.method, 'ui/message');
  assert.equal(handoff.params._workshopFeedbackOnly, true);
  assert.match(handoff.params.content[0].text, /对比三视图修改prb纹理/u);
  assert.match(handoff.params.content[0].text, /重新送审/u);
  assert.doesNotMatch(handoff.params.content[0].text, /\.json|\.workflow-control/u);
  await instance.deliver({ id: handoff.id, error: { message: '连接失败' } });
  assert.match(instance.getNode('notice').textContent, /修改意见未送达/);
  assert.equal(instance.getNode('feedback').value, '对比三视图修改prb纹理');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
  await instance.deliver({ id: instance.current().id, result: {} });
  assert.match(instance.getNode('status').textContent, /已发送/);
  assert.equal(instance.getNode('approve').hidden, true);
});

test('拒绝伪造来源及不受支持的图片格式，图片可以重试', async () => {
  const instance = await panel();
  await open(instance, sample(), {});
  assert.notEqual(instance.getNode('review').hidden, false);
  await open(instance);
  const initial = instance.current();
  await instance.deliver({ id: initial.id, result: { content: [{ type: 'image', mimeType: 'image/svg+xml', data: 'AQID' }] } });
  assert.match(instance.getNode('image-status').textContent, /无法读取/);
  assert.equal(instance.getNode('image-retry').hidden, false);
  instance.getNode('image-retry').dispatch('click');
  const retry = instance.current();
  await instance.deliver({ id: retry.id, result: { content: [{ type: 'image', mimeType: 'image/gif', data: 'BAUG' }] } });
  assert.equal(instance.getNode('image').src, 'data:image/gif;base64,BAUG');
  await open(instance, sample({ title: '其他审阅' }));
  assert.equal(instance.getNode('title').textContent, '首页设计审阅');
});

test('追加批次必须主动选择，已选暂缓不会误报成同意制作', async () => {
  const instance = await panel();
  await open(instance, sample({ stage: 'V1', kind: 'content-plan', items: [
    { id: 'approve', title: '确认本批制作' }, { id: 'defer', title: '暂缓本批' }, { id: 'cancel', title: '取消本批' },
  ] }));
  assert.equal(instance.getNode('approve').disabled, true);
  instance.getNode('item-nav').children[1].dispatch('click');
  instance.getNode('selection').dispatch('change');
  assert.equal(instance.getNode('approve').textContent, '暂缓本批');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.selectedId, 'defer');
});

test('V4 普通验收、合并收尾与事后收尾展示不同的提交含义', async () => {
  for (const [fields, label] of [[{}, '确认完成'], [{ closeVersion: true }, '验收并确认本版范围'], [{ kind: 'version-scope' }, '确认本版交付范围']]) {
    const instance = await panel();
    await open(instance, sample({ stage: 'V4', kind: 'runtime-acceptance', mode: 'all', items: [{ id: 'delivery', title: '交付清单' }], ...fields }));
    assert.equal(instance.getNode('approve').textContent, label);
    instance.getNode('feedback').value = '调整第二关';
    instance.getNode('feedback').dispatch('input');
    assert.equal(instance.getNode('approve').textContent, '提交修改意见');
  }
});
