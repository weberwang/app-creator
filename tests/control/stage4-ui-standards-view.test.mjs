import assert from 'node:assert/strict';
import test from 'node:test';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** UI 图页与专项交错，选择题仍按固定的 A、B、C 顺序展示。 */
function boards() {
  const options = ['简洁', '木刻', '明亮'].map((label, i) => ({ id: 'o' + (i + 1), label }));
  const pages = options.map(({ label }, i) => ({ id: 'ui-' + 'abc'[i], title: label, hasImage: true }));
  return sample({ stage: '4', kind: 'global-art-boards', mode: 'all', uiContext: '山谷商店',
    choiceGroups: [{ id: 'q1', title: '选择 UI 方案', multiple: false, options }],
    items: [pages[2], { id: 'environment', title: '山谷', hasImage: true }, pages[0], pages[1]] });
}

/** 插入带标签的文本，确认标题、特征和修改影响均不被解释成 HTML。 */
function standards() {
  return sample({ stage: '4', kind: 'global-ui-standards', mode: 'all', reviewVersion: 'current',
    uiReference: { id: 'ui-b', title: '<img onerror=bad>', image: { path: 'art/selected.png', sha256: 'd'.repeat(64) },
      features: { colors: '<b>松绿</b>', shape: '弧线', material: '木刻', edges: '圆角', lighting: '侧光',
        icons: '剪影', typography: '粗标题', decoration: '山纹', depth: '薄浮雕' }, impact: '<em>影响商店和背包</em>' },
    items: [
      { id: 'actions', title: '购买', category: '按钮', controlIds: ['buy', 'cancel'], hasImage: true },
      { id: 'goods', title: '宝石', category: '物品图标', controlIds: ['gem'], hasImage: true },
    ] });
}

/** 区分当前图与参考图。仅模拟工具返回的字节，不分析图片内容。 */
function reply(request, data, mimeType = 'image/png') {
  return { id: request.id, result: { content: [{ type: 'image', mimeType, data }] } };
}

test('专项与 UI 标签分类明确，浏览页不预选，整卡只提交固定的 q1 单选', async () => {
  const ui = await panel(undefined, 'inline');
  await open(ui, boards());
  const get = ui.getNode;
  const tabs = get('item-nav').children;
  assert.deepEqual(tabs.map(tab => tab.children[0].textContent), ['UI 方案 C · 明亮', '专项 · 环境原画 · 山谷', 'UI 方案 A · 简洁', 'UI 方案 B · 木刻']);
  assert.equal(get('approve').textContent, '确认专项设定与所选 UI');
  assert.equal(get('selection-label').hidden, true);
  assert.equal(get('ui-reference').hidden, true);
  const options = get('choice-groups').children[0].children.slice(1).map(label => label.children[0]);
  assert.equal(options.length, 3);
  for (const tab of tabs) tab.dispatch('click');
  assert.ok(options.every(input => input.type === 'radio' && input.autocomplete === 'off' && !input.checked));
  assert.equal(get('approve').disabled, true);
  options[1].checked = true;
  options[1].dispatch('change');
  tabs[1].dispatch('click');
  assert.equal(get('approve').disabled, false);
  get('approve').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments), {
    token: boards().token, decision: 'APPROVED', choiceAnswers: [{ groupId: 'q1', optionIds: ['o2'] }],
  });
});

test('缺图、错误映射、旧控件页、预填答案和规范卡附加选择题均不能开卡', async () => {
  const source = boards();
  const original = source.choiceGroups[0];
  const obsolete = { id: 'controls-icons', title: '旧控件页', hasImage: true };
  for (const state of [
    { ...source, items: source.items.slice(1) },
    { ...source, items: [...source.items, obsolete] },
    { ...source, choiceGroups: undefined },
    { ...source, choiceGroups: [{ ...original, multiple: true }] },
    { ...source, choiceGroups: [{ ...original, options: [...original.options, { id: 'o4', label: '山谷' }] }] },
    { ...source, choiceGroups: [{ ...original, options: original.options.map(row => ({ ...row, label: '山谷' })) }] },
    { ...source, choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] },
    { ...standards(), uiReference: undefined },
    { ...standards(), choiceGroups: source.choiceGroups },
    { ...standards(), mode: 'select-one' },
  ]) {
    const ui = await panel(undefined, true);
    await open(ui, state);
    assert.equal(ui.getNode('review').hidden, true);
    assert.equal(ui.requests.some(row => row.method === 'tools/call'), false);
  }
});

test('公共规范和最终合成在当前图旁只读展示已选原图，两侧独立缩放，整卡确认不再选稿', async () => {
  for (const [kind, host] of [['global-ui-standards', 'inline'], ['global-visual-baseline', true]]) {
    const state = { ...standards(), kind };
    const ui = await panel(undefined, host);
    const get = ui.getNode;
    await open(ui, state);
    const steps = get('stage4-art-progress').children[1].children;
    assert.deepEqual(steps.slice(2).map(row => row.children[0].textContent), ['专项设定与 UI 三选一', '公共 UI 规范', '合成画面定稿']);
    const isStandards = kind === 'global-ui-standards';
    assert.equal(steps[isStandards ? 3 : 4].getAttribute('aria-current'), 'step');
    assert.equal(get('approve').textContent, isStandards ? '整批确认公共 UI 规范' : '确认合成稿与全局视觉规范');
    assert.equal(get('item-nav').children.length, 2);
    assert.equal(get('choice-groups').hidden, true);
    assert.equal(get('selection-label').hidden, true);
    assert.equal(get('ui-reference').hidden, false);
    assert.equal(get('art-comparison').classList.contains('with-reference'), true);
    assert.match(get('art-current').textContent, isStandards ? /本组规范.*buy、cancel/ : /合成稿/);
    assert.match(get('ui-origin-title').textContent, /已选 UI.*<img onerror=bad>.*ui-b/);
    assert.match(get('ui-impact').textContent, /<em>影响商店和背包<\/em>.*确认/);
    const rows = get('ui-features').children;
    assert.equal(rows.length, 9);
    assert.equal(rows[0].children[1].textContent, '<b>松绿</b>');
    for (const node of [rows[0].children[1], get('ui-origin-title'), get('ui-impact')]) assert.equal(node.innerHTML, undefined);
    assert.match(get('visual-checks').textContent, /颜色.*造型.*材质.*光影.*字体.*图标.*物品.*状态.*可读.*遮挡.*操作.*未经确认.*混搭/);
    const reads = ui.requests.filter(row => row.params?.name === 'read_stage5_review_image');
    assert.equal(reads.length, 2);
    const reference = reads.find(row => row.params.arguments.source === 'selected-ui');
    const main = reads.find(row => !row.params.arguments.source);
    assert.deepEqual({ ...reference.params.arguments }, { token: state.token, itemId: 'actions', source: 'selected-ui' });
    await ui.deliver(reply(main, 'AQID'));
    await ui.deliver(reply(reference, 'BAUG'));
    assert.equal(get('ui-reference-image').src, 'data:image/png;base64,BAUG');
    assert.equal(get('image').src, 'data:image/png;base64,AQID');
    get('ui-reference-size').dispatch('click');
    assert.equal(get('ui-reference-frame').classList.contains('original'), true);
    assert.equal(get('image-frame').classList.contains('original'), false);
    get('image-size').dispatch('click');
    assert.equal(get('image-frame').classList.contains('original'), true);
    get('item-nav').children[1].dispatch('click');
    assert.equal(get('ui-reference-frame').classList.contains('original'), true);
    assert.equal(ui.requests.filter(row => row.params?.arguments?.source === 'selected-ui').length, 1);
    assert.equal(ui.current().params.arguments.itemId, 'goods');
    await ui.deliver(reply(ui.current(), 'BwgJ'));
    if (isStandards) assert.match(get('item-title').textContent, /物品图标.*宝石/);
    get('selection').dispatch('change');
    get('approve').dispatch('click');
    assert.deepEqual({ ...ui.current().params.arguments }, { token: state.token, decision: 'APPROVED' });
  }
});

test('对照图错误可单独重试，重连使用当前组与新令牌，单组意见跨标签保存并整批退修', async () => {
  const state = standards();
  state.tabReview = { token: state.token, edits: [] };
  const ui = await panel(undefined, 'inline');
  const get = ui.getNode;
  await open(ui, state);
  const first = ui.requests.find(row => row.params?.arguments?.source === 'selected-ui');
  await ui.deliver(reply(first, 'AQID', 'image/svg+xml'));
  assert.equal(get('ui-reference-retry').hidden, false);
  assert.equal(get('approve').disabled, true);
  assert.match(get('ui-reference-status').textContent, /无法读取/);
  const tabs = get('item-nav').children;
  tabs[1].dispatch('click');
  const [actions, form] = get('tab-actions').children;
  actions.children[0].dispatch('click');
  form.children[0].value = '宝石高光太暗';
  form.children[0].dispatch('input');
  assert.equal(get('approve').disabled, true);
  await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
    params: { reviewVersion: 'current', editorSession: 'new', token: 'renewed' } });
  get('ui-reference-retry').dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, { token: 'renewed', itemId: 'goods', source: 'selected-ui' });
  await ui.deliver(reply(ui.current(), 'BAUG'));
  assert.equal(get('ui-reference-retry').hidden, true);
  assert.equal(form.children[0].value, '宝石高光太暗');
  form.children[1].children[0].dispatch('click');
  const save = ui.current();
  assert.equal(save.params.name, 'save_workshop_review_tab');
  assert.equal(save.params.arguments.id, 'goods');
  assert.equal(save.params.arguments.token, 'renewed');
  await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
    params: { reviewVersion: 'current', editorSession: 'newer', token: 'latest' } });
  await ui.deliver({ id: save.id, result: { structuredContent: { token: 'latest', edits: [
    { id: 'goods', label: '宝石', operation: 'edit', description: '宝石高光太暗' },
  ] } } });
  tabs[0].dispatch('click');
  assert.equal(tabs[1].children[1].textContent, '待修改');
  assert.equal(get('approve').textContent, '提交修改意见');
  get('approve').dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, { token: 'latest', decision: 'REJECTED', feedback: '修改「宝石」[goods]：宝石高光太暗' });
});

test('同代重连时旧凭据的标签回执不会清空草稿，重试只用本轮新凭据', async () => {
  const state = standards();
  const token = state.token;
  state.tabReview = { token, edits: [] };
  const ui = await panel(undefined, true);
  await open(ui, state);
  const [actions, form] = ui.getNode('tab-actions').children;
  actions.children[0].dispatch('click');
  form.children[0].value = '购买按钮加宽';
  form.children[0].dispatch('input');
  const save = form.children[1].children[0];
  save.dispatch('click');
  const previous = ui.current();
  await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
    params: { reviewVersion: 'current', editorSession: 'new', token: 'renewed' } });
  await ui.deliver({ id: previous.id, result: { structuredContent: { token, edits: [] } } });
  assert.equal(form.children[0].value, '购买按钮加宽');
  assert.equal(ui.getNode('approve').disabled, true);
  save.dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, {
    token: 'renewed', id: 'actions', operation: 'edit', description: '购买按钮加宽',
  });
});
