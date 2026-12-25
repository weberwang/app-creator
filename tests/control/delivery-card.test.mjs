import assert from 'node:assert/strict';
import test from 'node:test';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 构造同组两个待审项和一个未就绪批次，附项只持有展示用键。 */
function group(overrides = {}) {
  const common = { stage: 'V1', kind: 'module-plan', mode: 'all', decision: 'PENDING',
    items: [{ id: 'level-content', title: '本轮新增关卡' }], ...overrides };
  const peer = { ...common, title: '进阶关', key: 'b'.repeat(64), batchId: 'B', levelIds: ['L3', 'L4'] };
  return sample({ ...common, title: '入门关', reviewVersion: 'round-1', delivery: {
    deliveryId: 'levels', batchIds: ['A', 'B', 'C'], batchId: 'A', levelIds: ['L1', 'L2'],
    representativeLevels: ['L1', 'L3'], peers: [peer],
  } });
}

/** 通过公开资源运行注入后的脚本，仅模拟解码信号。 */
async function card(state, decode = async () => {}) {
  const ui = await panel(undefined, 'inline', decode);
  await open(ui, state);
  return ui;
}

/** 按节点本身的标记定位，避免用固定序号耦合布局。 */
function nodes(root) {
  return [root, ...root.children.flatMap(nodes)];
}

/** 从最小宿主取出指定的工具请求，排除握手。 */
function calls(ui, name = 'read_stage5_review_image') {
  return ui.requests.filter(item => item.params?.name === name);
}

/** 只回传模拟字节，不读取或分析真实图片。 */
async function image(ui, read, data = 'YQ==') {
  await ui.deliver({ id: read.id, result: { content: [{ type: 'image', mimeType: 'image/png', data }] } });
}

test('集中审阅分开展示同名主项与附项的模块 ID，不能用批次或条目编号代替', async () => {
  const state = group({ workItemId: 'module-home' });
  Object.assign(state.delivery.peers[0], { title: state.title, workItemId: 'module-detail' });
  const ui = await card(state);
  const main = nodes(ui.getNode('title')).filter(row => row.className === 'workshop-module-id');
  const peers = nodes(ui.getNode('delivery-peers')).filter(row => row.className === 'workshop-module-id');
  assert.deepEqual(main.map(node => node.children[0].textContent), ['module-home']);
  assert.deepEqual(peers.map(node => node.children[0].textContent), ['module-detail']);
});

test('普通审阅组显示内容标记，意见只写入当前成员', async () => {
  const state = group();
  state.delivery.contentIds = ['warm'];
  state.delivery.levelIds = [];
  Object.assign(state.delivery.peers[0], { contentIds: ['cool', 'sky'], levelIds: [] });
  const ui = await card(state);
  const entries = nodes(ui.getNode('delivery-peers'));
  assert.ok(entries.some(node => node.textContent === '批次 B · 内容 cool、sky'));
  entries.find(node => node.textContent === 'sky').dispatch('click');
  assert.equal(entries.find(node => node.id === 'delivery-feedback-0').value, '[内容 sky] ');
});

test('集中审阅显示附项子项和附件，关卡意见只退修对应项，未展示批次不参与提交', async () => {
  const state = group();
  const peer = state.delivery.peers[0];
  peer.items = [{ id: 'domain', title: '玩法', description: '移动规则', children: [
    { id: 'child', title: '路径', description: '按格前进', artifacts: [{ html: '<p>可移动区域</p>' }] },
  ] }];
  const ui = await card(state);
  const entries = nodes(ui.getNode('delivery-peers'));
  for (const name of ['进阶关', '移动规则', '按格前进', '批次 B · 关卡 L3、L4']) {
    assert.ok(entries.some(node => node.textContent === name));
  }
  assert.ok(entries.some(node => node.innerHTML === '<p>可移动区域</p>'));
  const field = entries.find(node => node.id === 'delivery-feedback-0');
  entries.find(node => node.textContent === 'L4').dispatch('click');
  assert.equal(field.value, '[关卡 L4] ');
  field.value += '调整出口';
  field.dispatch('input');
  assert.equal(ui.getNode('feedback').value, '');
  assert.equal(ui.getNode('approve').textContent, '一次提交 2 项');
  ui.getNode('approve').dispatch('click');
  ui.getNode('approve').dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 1);
  const submit = ui.current();
  const choice = { key: peer.key, decision: 'REJECTED', feedback: field.value };
  assert.deepEqual(structuredClone(submit.params.arguments), {
    token: state.token, decision: 'APPROVED', deliveryDecisions: [choice],
  });
  const result = { ...state, decision: 'APPROVED', decisionRef: { path: 'a.json' },
    deliveryResults: [{ ...choice, batchId: 'B', decisionRef: { path: 'b.json' } }] };
  delete result.delivery;
  await ui.deliver({ id: submit.id, result: { structuredContent: result } });
  assert.equal(ui.current().method, 'ui/message');
  assert.match(ui.current().params.content[0].text, /A 已确认[\s\S]*B 需修改.*L4.*调整出口/);
  await ui.deliver({ id: ui.current().id, result: {} });
  assert.match(ui.getNode('status').textContent, /确认 1 项，退修 1 项/);
  assert.equal(field.disabled, true);
});

test('同组回执缺漏或意见不符时不交接，重连与重试保留双侧草稿', async () => {
  const state = group();
  const ui = await card(state);
  const field = nodes(ui.getNode('delivery-peers')).find(node => node.id === 'delivery-feedback-0');
  field.value = '改进道具提示';
  field.dispatch('input');
  nodes(ui.getNode('delivery-marks')).find(node => node.textContent === 'L1').dispatch('click');
  await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
    params: { token: 'new', reviewVersion: 'round-1', editorSession: 'new' } });
  for (const mismatch of [undefined, { feedback: '其他意见' }, { batchId: 'C' }, { decisionRef: undefined }]) {
    ui.getNode('approve').dispatch('click');
    const { id, params: { arguments: input } } = ui.current();
    assert.equal(input.token, 'new');
    assert.equal(input.feedback, '[关卡 L1]');
    assert.equal(input.deliveryDecisions[0].feedback, '改进道具提示');
    await ui.deliver({ id, result: { structuredContent: { ...state, ...input, decisionRef: { path: 'a.json' },
      deliveryResults: mismatch && [{ ...input.deliveryDecisions[0], batchId: 'B', decisionRef: { path: 'b.json' }, ...mismatch }],
    } } });
    assert.match(ui.getNode('notice').textContent, /无法核实/);
    assert.equal(field.disabled, false);
    assert.equal(ui.requests.some(item => item.method === 'ui/message'), false);
  }
});

test('V2 同名附项展开才取图，解码失败时主项退修不能绕过，重试只读取失败图', async () => {
  const state = group({ stage: 'V2', kind: 'formal-design', reviewId: 'visual-target', items: [
    { id: 'master', title: '主稿', hasImage: true }, { id: 'variant-1', title: '差异稿', hasImage: true },
  ] });
  const ui = await card(state, async data => { if (data.endsWith('Yg==')) throw new Error('模拟解码失败'); });
  const key = state.delivery.peers[0].key;
  assert.equal(calls(ui).length, 1);
  await image(ui, calls(ui)[0]);
  ui.getNode('image-next').dispatch('click');
  await image(ui, calls(ui)[1]);
  assert.equal(calls(ui).length, 2);
  assert.equal(ui.getNode('approve').disabled, true);
  const entries = nodes(ui.getNode('delivery-peers'));
  const jump = entries.find(node => node.textContent === '查看下一处未读图片');
  jump.dispatch('click');
  await image(ui, calls(ui)[2], 'Yg==');
  jump.dispatch('click');
  await image(ui, calls(ui)[3]);
  assert.equal(calls(ui).length, 4);
  assert.deepEqual(calls(ui).slice(2).map(item => ({ ...item.params.arguments })),
    state.items.map(item => ({ itemId: item.id, deliveryKey: key, token: state.token })));
  ui.getNode('feedback').value = '入门关底栏需要调整';
  ui.getNode('feedback').dispatch('input');
  assert.equal(ui.getNode('approve').disabled, true);
  ui.getNode('approve').dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 0);
  jump.dispatch('click');
  assert.equal(calls(ui).length, 5);
  await image(ui, ui.current(), 'Yg==');
  const retry = entries.find(node => node.textContent === '重试读取图片' && !node.hidden);
  retry.dispatch('click');
  retry.dispatch('click');
  assert.equal(calls(ui).length, 6);
  assert.deepEqual(ui.current().params.arguments, calls(ui)[2].params.arguments);
  await image(ui, ui.current());
  assert.equal(ui.getNode('approve').disabled, false);
  nodes(ui.getNode('delivery-peers')).find(node => node.alt === '主稿').dispatch('error');
  assert.equal(ui.getNode('approve').disabled, true);
  retry.dispatch('click');
  await image(ui, ui.current());
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('approve').dispatch('click');
  assert.equal(ui.current().params.arguments.decision, 'REJECTED');
  assert.deepEqual(structuredClone(ui.current().params.arguments.deliveryDecisions), [{ key, decision: 'APPROVED' }]);
});

test('V4 附项分别读取三张对照图和其他图片，仅允许有意见的附项带缺图退修', async () => {
  const state = group({ stage: 'V4', kind: 'runtime-acceptance' });
  const peer = state.delivery.peers[0];
  peer.comparison = { stateId: 'play', views: ['master', 'assembled', 'runtime'].map(id => ({ id, label: id })) };
  peer.items = [{ id: 'other', title: '其他状态', hasImage: true }];
  const ui = await card(state);
  assert.equal(calls(ui).length, 0);
  const entries = nodes(ui.getNode('delivery-peers'));
  entries.find(node => node.textContent === '查看三图对照').dispatch('click');
  assert.equal(calls(ui).length, 3);
  await image(ui, calls(ui)[0]);
  entries.find(node => node.textContent === '查看图片').dispatch('click');
  for (const request of calls(ui).slice(1)) await image(ui, request);
  assert.ok(entries.filter(node => peer.comparison.views.some(view => view.label === node.alt)).every(node => !node.src));
  assert.deepEqual(calls(ui).map(item => ({ ...item.params.arguments })),
    ['master', 'assembled', 'runtime', 'other'].map(itemId => ({
      itemId, deliveryKey: peer.key, token: state.token, ...(itemId !== 'other' && { source: 'comparison' }),
    })));
  assert.equal(ui.getNode('approve').disabled, true);
  const field = nodes(ui.getNode('delivery-peers')).find(node => node.id === 'delivery-feedback-0');
  field.value = '补充第 4 关的完整状态';
  field.dispatch('input');
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('approve').dispatch('click');
  assert.equal(ui.current().params.arguments.deliveryDecisions[0].decision, 'REJECTED');
});

test('单项仍可按关卡标记，调整批次范围无需选择且不产生附项决定', async () => {
  const state = group();
  state.delivery.peers = [];
  const ui = await card(state);
  assert.match(ui.getNode('delivery-scope').children[0].textContent, /批次 A.*L1、L2/);
  nodes(ui.getNode('delivery-marks')).find(node => node.textContent === 'L2').dispatch('click');
  ui.getNode('approve').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments),
    { token: state.token, decision: 'REJECTED', feedback: '[关卡 L2]' });
  const choice = await card(sample({ stage: 'V1', kind: 'content-plan', items: [{ id: 'defer', title: '暂缓本批' }] }));
  choice.getNode('feedback').value = '本批只做前两关';
  choice.getNode('feedback').dispatch('input');
  assert.equal(choice.getNode('approve').textContent, '退回调整范围');
  choice.getNode('approve').dispatch('click');
  assert.equal(choice.current().params.arguments.decision, 'REJECTED');
  assert.equal(choice.current().params.arguments.selectedId, undefined);
});
