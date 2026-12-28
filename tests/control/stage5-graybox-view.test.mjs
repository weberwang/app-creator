import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 模拟服务端的独立结论。流程长于通用图解上限，入口含有不能作为 HTML 执行的文本。 */
function review(mode = 'play') {
  const graybox = {
    mode, scope: '航道第一批', reason: '复核转向窗口', risks: '触控延迟', gameplay: ['连续转向'],
    statuses: ['已自动检查', '待人工试玩'], version: '样本 34',
    scores: ['玩法方案质量', '灰盒功能实现完整度', '游戏循环完整度', '工程运行验证结果', '用户实际体验评价'].map((label, index) =>
      ({ label, value: index ? '待验证' : '8.3/10' })),
  };
  if (mode === 'skip') Object.assign(graybox, { version: undefined, statuses: ['尚未制作', '等待跳过授权'],
    basis: '既有回归记录', unverified: '第二段弯道', followUp: '正式版本补验' });
  else Object.assign(graybox, {
    entry: '<img onerror=alert(1)>', controls: '按住转向', focus: ['松手反馈', '碰撞恢复'],
    flow: [Array.from({ length: 18 }, (_, i) => '第 ' + (i + 1) + ' 步' + '不断行的航段'.repeat(12)).join(' → '),
      '正常入口 → 离港 → 碰撞 → 重启'],
    total: 8, coreCount: 5, implementedCount: 6, playableCount: 4,
    metrics: [{ label: '路径覆盖率', passed: 2, total: 3 }, { label: '组合覆盖率', passed: 0, total: 0, reason: '无组合机制' }],
    links: ['碰撞 → 重启'], gaps: ['无法暂停'], placeholders: '浮标占位', automation: '样本运行日志',
    checklist: [{ id: 'steer', name: '转向', system: '舵机', implementation: '可执行', playability: '可操作',
      verification: '待人工体验', missing: '缺少横风' }],
  });
  const title = { play: '试玩', partial: '局部验证授权', skip: '同意跳过' }[mode];
  const label = mode === 'partial' ? '我只授权本次局部验证，完整灰盒仍须补齐' : title;
  return sample({ stage: 'V1', kind: 'module-plan', mode: 'all', items: [{ id: 'a', title: '设计' }, { id: 'b', title: '规则' }],
    graybox, choiceGroups: [{ id: 'q1', graybox: mode, title, multiple: true, options: [{ id: 'o1', label }] }] });
}

/** 返回模拟 DOM 的全量后代，保留文本顺序。 */
function nodes(root) {
  return [root, ...root.children.flatMap(nodes)];
}

/** 只读取纯文本文案，避免把未经解析的标签误当成真实节点。 */
function text(root) {
  return nodes(root).map(node => node.textContent).filter(Boolean).join(' ');
}

/** 显式勾选给定成员的声明，模拟浏览器触发 change。 */
function consent(root) {
  const field = nodes(root).find(node => node.type === 'checkbox');
  field.checked = true;
  field.dispatch('change');
}

test('独立卡和内嵌卡完整展示玩法、计数、指标与证据，勾选和切页不改变后端结论', async () => {
  for (const host of [true, 'inline']) {
    const ui = await panel(undefined, host);
    const state = review();
    await open(ui, state);
    const get = ui.getNode, root = get('graybox-review');
    assert.equal(root.hidden, false);
    const body = text(root);
    for (const value of ['完整玩法灰盒', '样本 34', '航道第一批', '连续转向', '复核转向窗口', '按住转向', '松手反馈', '碰撞恢复',
      '完整玩法流程图', '共 8 项 · 核心 5 项 · 已实现 6 项 · 可试玩 4 项', '路径覆盖率 2/3 · 66.7%', '组合覆盖率 不适用 · 无组合机制',
      '碰撞 → 重启', '无法暂停', '浮标占位', '样本运行日志', '触控延迟', 'steer · 转向 · 舵机', '可执行', '可操作', '待人工体验',
      '缺少横风', ...state.graybox.statuses, ...state.graybox.scores.map(item => item.label + ' ' + item.value)]) {
      assert.ok(body.includes(value), value);
    }
    assert.ok(nodes(root).some(node => node.textContent === state.graybox.entry && node.children.length === 0));
    assert.equal(nodes(root).some(node => node.innerHTML || node.href || node.src), false);
    const paths = nodes(root).filter(node => node.className === 'workshop-visual-list');
    assert.deepEqual(paths.map(path => nodes(path).filter(node => node.className === 'workshop-visual-content')
      .map(node => node.textContent).join(' → ')), state.graybox.flow);
    assert.equal(get('approve').disabled, true);
    consent(get('choice-groups'));
    get('item-nav').children[1].dispatch('click');
    assert.equal(get('approve').disabled, false);
    assert.equal(text(root), body);
    const feedback = get('feedback');
    let focused = false;
    feedback.focus = () => { focused = true; };
    feedback.scrollIntoView = () => {};
    feedback.value = '保持原意见';
    nodes(root).find(node => node.textContent === '填写灰盒修改意见').dispatch('click');
    assert.ok(focused);
    feedback.dispatch('input');
    get('approve').dispatch('click');
    assert.deepEqual(structuredClone(ui.current().params.arguments), { token: state.token, decision: 'REJECTED', feedback: '保持原意见' });
  }
});

test('局部确认须明确勾选，不得复用完整审批或通过回执替换本版范围', async () => {
  const ui = await panel(undefined, 'inline');
  const state = review('partial');
  await open(ui, state);
  const get = ui.getNode, button = get('approve');
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, '仅授权局部验证');
  assert.match(text(get('choice-groups')), /局部验证授权.*我只授权本次局部验证，完整灰盒仍须补齐/u);
  consent(get('choice-groups'));
  assert.match(text(get('graybox-review')), /本次仅申请局部验证.*待人工试玩/u);
  assert.doesNotMatch(text(get('graybox-review')), /已授权|用户试玩通过/u);
  assert.match(get('status').previousElementSibling.textContent, /补齐完整玩法后重新送审/u);
  button.dispatch('click');
  const { choiceAnswers } = ui.current().params.arguments;
  assert.deepEqual(structuredClone(choiceAnswers), [{ groupId: 'q1', optionIds: ['o1'] }]);
  const saved = { ...state, choiceAnswers, decision: 'APPROVED', decisionRef: { path: 'local.json' } };
  await ui.deliver({ id: ui.current().id, result: { structuredContent: {
    ...saved, graybox: { ...state.graybox, version: '另一版' },
  } } });
  assert.match(get('notice').textContent, /无法核实/u);
  button.dispatch('click');
  const graybox = { ...state.graybox, statuses: ['仅确认局部试玩'] };
  await ui.deliver({ id: ui.current().id, result: { structuredContent: { ...saved, graybox } } });
  assert.match(text(get('graybox-review')), /仅确认局部试玩/u);
  assert.doesNotMatch(text(get('graybox-review')), /待人工试玩|填写灰盒修改意见/u);
  assert.match(ui.current().params.content[0].text, /仅确认局部验证.*补齐完整玩法/u);
});

/** 主批申请跳过，附批申请局部验证，故意沿用相同的题号和选项编号。 */
function delivery() {
  const state = review('skip');
  const peer = { ...review('partial'), key: 'b'.repeat(64), batchId: 'B', levelIds: ['L2'] };
  state.delivery = { deliveryId: 'd', batchId: 'A', batchIds: ['A', 'B'], levelIds: ['L1'], representativeLevels: [], peers: [peer] };
  return { state, peer };
}

test('集中审阅分开展示跳过依据与局部体验，附项跳转和退修不会覆盖主项声明', async () => {
  const { state, peer } = delivery();
  const ui = await panel(undefined, 'inline');
  await open(ui, state);
  const get = ui.getNode, other = get('delivery-peers');
  assert.match(text(get('graybox-review')), /跳过灰盒申请.*既有回归记录.*第二段弯道.*正式版本补验/u);
  assert.match(text(get('graybox-review')), /版本 待验证.*等待跳过授权.*试玩入口\s+待验证.*操作说明\s+待验证.*自动验证结果\s+待验证/u);
  assert.doesNotMatch(text(get('graybox-review')), /undefined|NaN|已授权/u);
  assert.match(text(other), /局部验证灰盒.*补齐完整玩法/u);
  const feedback = nodes(other).find(node => node.id === 'delivery-feedback-0');
  let focused = false;
  feedback.focus = () => { focused = true; };
  feedback.scrollIntoView = () => {};
  nodes(other).find(node => node.textContent === '填写灰盒修改意见').dispatch('click');
  assert.ok(focused);
  consent(get('choice-groups'));
  assert.equal(get('approve').disabled, true);
  feedback.value = '补齐玩法';
  feedback.dispatch('input');
  assert.equal(get('approve').disabled, false);
  get('approve').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments), { token: state.token, decision: 'APPROVED',
    choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }],
    deliveryDecisions: [{ key: peer.key, decision: 'REJECTED', feedback: feedback.value }] });
});

test('集中卡拒绝缺少附项灰盒结果的回执，补齐后只回显相应批次的局部授权', async () => {
  const { state, peer } = delivery();
  const ui = await panel(undefined, 'inline');
  await open(ui, state);
  const get = ui.getNode;
  consent(get('choice-groups'));
  consent(get('delivery-peers'));
  get('approve').dispatch('click');
  const { choiceAnswers, deliveryDecisions } = ui.current().params.arguments;
  const result = { ...deliveryDecisions[0], batchId: 'B', decisionRef: { path: 'b.json' } };
  const saved = { ...state, delivery: undefined, deliveryResults: [result], choiceAnswers, decision: 'APPROVED',
    decisionRef: { path: 'a.json' }, graybox: { ...state.graybox, statuses: ['用户已授权跳过'] } };
  await ui.deliver({ id: ui.current().id, result: { structuredContent: saved } });
  assert.match(get('notice').textContent, /无法核实/u);
  get('approve').dispatch('click');
  result.graybox = { ...peer.graybox, statuses: ['仅局部验证已授权'] };
  await ui.deliver({ id: ui.current().id, result: { structuredContent: saved } });
  assert.match(text(get('graybox-review')), /用户已授权跳过/u);
  assert.match(text(get('delivery-peers')), /仅局部验证已授权/u);
  assert.doesNotMatch(text(get('delivery-peers')), /用户已授权跳过|用户试玩通过|待人工试玩/u);
  assert.match(ui.current().params.content[0].text, /B 仅确认局部验证，须补齐完整玩法再送审/u);
});

test('范围与声明不一致、缺少声明、非法步骤或未知类型均不能作为完整试玩提交', async () => {
  for (const patch of [{ choiceGroups: review().choiceGroups }, { choiceGroups: undefined },
    { graybox: { mode: 'partial', flow: '步骤' } }, { graybox: { mode: 'unknown' } }]) {
    const ui = await panel(undefined, 'inline');
    await open(ui, { ...review('partial'), ...patch });
    assert.equal(ui.getNode('review').hidden, true);
  }
});

test('直接评分和工坊复评只刷新同卡玩法方案分，缺分时保留待验证', async () => {
  const [graybox, actions] = await Promise.all(['stage5-graybox.js', 'workshop-quality-actions.js'].map(name =>
    readFile(new URL('../../skills/app-workflow-control/assets/' + name, import.meta.url), 'utf8')));
  let render, receive;
  const window = { parent: {}, addEventListener: (_, action) => { receive = action; } };
  const context = { window, document: { getElementById: () => ({}) },
    WorkshopQuality: { render: (_, __, options) => { render = options; } } };
  runInNewContext(graybox + '\n' + actions, context);
  /** 只模拟计分节点与正文结构，不加载宿主页面。 */
  function make(tag, className, textContent) {
    return { tag, className, textContent, children: [], setAttribute() {}, replaceChildren() {}, addEventListener() {},
      append(...items) { this.children.push(...items); } };
  }
  const root = make(), peer = make();
  const quality = { items: [{ rubric: 'gameplay', score: 8.5 }, { rubric: 'gameplay', score: 9.7 }, { rubric: 'other', score: 0 }] };
  const state = { ...review(), historyId: 'one', qualityKey: 'first', quality };
  window.renderStage5Graybox(root, state, {}, make);
  window.renderStage5Graybox(peer, review(), {}, make);
  context.workshopQualityActions(state, async () => ({ structuredContent: { qualityKey: 'second', quality } }));
  await render.onRate({});
  assert.match(text(root), /玩法方案质量 9\.1\/10/u);
  assert.match(text(peer), /玩法方案质量 8\.3\/10/u);
  receive({ source: window.parent, data: { jsonrpc: '2.0', method: 'ui/notifications/workshop-score', params: {
    qualityKey: 'third', historyId: 'one', quality: { items: [...quality.items, { rubric: 'gameplay', score: null }] },
  } } });
  assert.match(text(root), /玩法方案质量 待验证/u);
  assert.match(text(root), /待人工试玩/u);
});
