import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { loadReviewForWorkshop } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { workshopDeliverySummary } from '../../skills/app-workflow-control/scripts/runtime/workshop-delivery-summary.mjs';
import { createFixture, putJson, readWork } from './controller-fixture.mjs';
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

/** 与服务端约定一致，灰盒声明总是整稿最后一组，且只有一个勾选框。 */
function graybox(mode, id = 'q1') {
  return { id, graybox: mode, title: mode === 'play' ? '灰盒试玩确认' : '跳过灰盒申请', multiple: true,
    options: [{ id: 'o1', label: mode === 'play' ? '我已试玩并确认本批灰盒体验' : '我明确同意本批跳过灰盒验证' }] };
}

/** 模拟用户主动勾选或取消，触发提交状态刷新。 */
function check(input, checked = true) {
  input.checked = checked;
  input.dispatch('change');
}

test('V1 普通题不能代答灰盒声明，试玩与跳过均须手动勾选并核对回执语义', async () => {
  const question = { id: 'q1', title: '操作', multiple: false, options: [{ id: 'o1', label: '点击' }, { id: 'o2', label: '拖动' }] };
  for (const mode of ['play', 'skip']) {
    const declaration = graybox(mode, 'q2');
    const state = group({ choiceGroups: [question, declaration] });
    delete state.delivery;
    const ui = await card(state);
    const root = ui.getNode('choice-groups');
    const approve = ui.getNode('approve');
    const [ordinary, field] = root.children;
    const input = field.children[1].children[0];
    assert.equal(input.type, 'checkbox');
    assert.equal(input.checked, false);
    assert.equal(field.children[1].children[1].textContent, declaration.options[0].label);
    check(ordinary.children[1].children[0]);
    assert.equal(approve.disabled, true);
    approve.dispatch('click');
    assert.equal(calls(ui, 'submit_stage5_review').length, 0);
    check(input);
    assert.equal(approve.disabled, false);
    check(input, false);
    assert.equal(approve.disabled, true);
    check(input);
    approve.dispatch('click');
    const choiceAnswers = ['q1', 'q2'].map(groupId => ({ groupId, optionIds: ['o1'] }));
    assert.deepEqual(structuredClone(ui.current().params.arguments.choiceAnswers), choiceAnswers);
    const saved = { ...state, decision: 'APPROVED', choiceAnswers, decisionRef: { path: 'approval.json' } };
    await ui.deliver({ id: ui.current().id, result: { structuredContent: { ...saved,
      choiceGroups: [question, { ...declaration, graybox: mode === 'play' ? 'skip' : 'play' }] } } });
    assert.match(ui.getNode('notice').textContent, /无法核实/u);
    assert.equal(input.disabled, false);
    approve.dispatch('click');
    await ui.deliver({ id: ui.current().id, result: { structuredContent: saved } });
    const locked = root.children[1].children[1].children[0];
    assert.equal(locked.checked, true);
    assert.equal(locked.disabled, true);
  }
});

test('单稿允许退回制作灰盒或填写试玩修改意见，均不附带勾选答案', async () => {
  for (const mode of ['skip', 'play']) {
    const state = group({ choiceGroups: [graybox(mode)] });
    delete state.delivery;
    const ui = await card(state);
    const request = nodes(ui.getNode('choice-groups')).find(node => node.textContent === '先制作灰盒');
    const feedback = mode === 'skip' ? '请先制作可玩灰盒，供我试玩确认。' : '调低第二次跳跃高度';
    if (mode === 'skip') request.dispatch('click');
    else {
      assert.equal(request, undefined);
      ui.getNode('feedback').value = feedback;
      ui.getNode('feedback').dispatch('input');
      ui.getNode('approve').dispatch('click');
    }
    assert.deepEqual(structuredClone(ui.current().params.arguments), { token: state.token, decision: 'REJECTED', feedback });
  }
});

test('单项选择仅限模块方案的灰盒末组，集中审阅不能接受其他题或预填答案', async () => {
  const declaration = graybox('play');
  const ordinary = { ...declaration, graybox: undefined, options: [...declaration.options, { id: 'o2', label: '其他' }] };
  for (const state of [
    { ...group(), delivery: undefined, choiceGroups: [{ ...declaration, graybox: undefined }] },
    { ...group(), delivery: undefined, choiceGroups: [declaration, { ...ordinary, id: 'q2' }] },
    group({ kind: 'display-requirements', choiceGroups: [declaration] }),
    group({ choiceGroups: [ordinary] }),
    group({ choiceGroups: [{ ...declaration, multiple: false }] }),
    group({ choiceGroups: [declaration], choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] }),
  ]) assert.equal((await card(state)).getNode('review').hidden, true);
  const state = group();
  state.delivery.peers[0].choiceGroups = [ordinary];
  assert.equal((await card(state)).getNode('review').hidden, true);
});

test('集中审阅的灰盒逐批勾选，退修仅作用于本批，附项回执缺答案不交接', async () => {
  const state = group({ choiceGroups: [graybox('skip')] });
  const peer = state.delivery.peers[0];
  const ui = await card(state);
  const primary = nodes(ui.getNode('choice-groups'));
  const entries = nodes(ui.getNode('delivery-peers'));
  const approve = ui.getNode('approve');
  const input = entries.find(node => node.type === 'checkbox');
  const feedback = '请先制作可玩灰盒，供我试玩确认。';
  assert.equal(input.checked, false);
  assert.ok(entries.some(node => node.textContent === peer.choiceGroups[0].options[0].label));
  primary.find(node => node.textContent === '先制作灰盒').dispatch('click');
  assert.equal(ui.getNode('feedback').value, feedback);
  assert.equal(approve.disabled, true);
  approve.dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 0);
  check(input);
  assert.equal(approve.disabled, false);
  approve.dispatch('click');
  const choice = { key: peer.key, decision: 'APPROVED', choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] };
  assert.deepEqual(structuredClone(ui.current().params.arguments), {
    token: state.token, decision: 'REJECTED', feedback, deliveryDecisions: [choice],
  });
  const result = { ...state, decision: 'REJECTED', feedback, decisionRef: { path: 'a.json' },
    deliveryResults: [{ ...choice, batchId: 'B', decisionRef: { path: 'b.json' } }] };
  delete result.delivery;
  await ui.deliver({ id: ui.current().id, result: { structuredContent: { ...result,
    deliveryResults: [{ ...result.deliveryResults[0], choiceAnswers: undefined }] } } });
  assert.match(ui.getNode('notice').textContent, /无法核实/u);
  assert.equal(input.checked, true);
  approve.dispatch('click');
  await ui.deliver({ id: ui.current().id, result: { structuredContent: result } });
  assert.equal(ui.current().method, 'ui/message');
  const locked = nodes(ui.getNode('delivery-peers')).find(node => node.type === 'checkbox');
  assert.equal(locked.checked, true);
  assert.equal(locked.disabled, true);
});

test('主项试玩确认不能替附项同名题作答，附项要求先制作灰盒时仅提交其退修意见', async () => {
  const state = group({ choiceGroups: [graybox('play')] });
  const peer = state.delivery.peers[0];
  peer.choiceGroups = [graybox('skip')];
  const ui = await card(state);
  check(nodes(ui.getNode('choice-groups')).find(node => node.type === 'checkbox'));
  assert.equal(ui.getNode('approve').disabled, true);
  nodes(ui.getNode('delivery-peers')).find(node => node.textContent === '先制作灰盒').dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 0);
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('approve').dispatch('click');
  assert.deepEqual(structuredClone(ui.current().params.arguments), {
    token: state.token, decision: 'APPROVED', choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }],
    deliveryDecisions: [{ key: peer.key, decision: 'REJECTED', feedback: '请先制作可玩灰盒，供我试玩确认。' }],
  });
});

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

test('V4 工程有未登记改动时阻止通过和退修，同稿解除警示后保留草稿', async () => {
  const deliveryWarning = '当前工程有未登记的改动。';
  const state = group({ stage: 'V4', kind: 'runtime-acceptance' });
  const ui = await card({ ...state, deliveryWarning });
  const button = ui.getNode('approve'), feedback = ui.getNode('feedback'), status = ui.getNode('status');
  const banner = ui.getNode('connection');
  const method = 'ui/notifications/workshop-reconnected';
  const params = { reviewVersion: state.reviewVersion, editorSession: 'renewed', token: 'new' };
  assert.equal(banner.hidden, false);
  assert.equal(banner.textContent, deliveryWarning);
  assert.match(status.textContent, /暂不能通过或退回/);
  assert.match(status.previousElementSibling.textContent, /编辑草稿/);
  assert.equal(button.disabled, true);
  button.dispatch('click');
  assert.equal(feedback.disabled, false);
  feedback.value = '调整第二关';
  feedback.dispatch('input');
  await ui.deliver({ method, params: { ...params, reviewVersion: 'other' } });
  assert.equal(banner.hidden, false);
  assert.equal(button.disabled, true);
  button.dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 0);
  await ui.deliver({ method, params });
  assert.equal(banner.hidden, true);
  assert.equal(button.disabled, false);
  assert.equal(feedback.value, '调整第二关');
  await ui.deliver({ method, params: { ...params, deliveryWarning } });
  assert.equal(banner.hidden, false);
  assert.equal(banner.textContent, deliveryWarning);
  assert.equal(button.disabled, true);
  assert.equal(feedback.value, '调整第二关');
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

test('工程审阅缺证据时不采信清单自填的通过结论，保留目标、待验证状态与退修入口', async t => {
  const { repo, workPath } = await createFixture();
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.globalState = 'VALIDATING';
  const manifestPath = await putJson(repo, 'review.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, mode: 'all', reviewId: 'foundation',
    title: '基础工程', stage: '4', kind: 'foundation-review',
    items: [{ id: 'startup', title: '启动', deliverySummary: { results: ['自报通过'] } }],
  });
  const { manifest, items } = loadReviewForWorkshop(repo, work, manifestPath, 'foundation-review');
  const ui = await card(sample({ ...manifest, items }));
  const text = nodes(ui.getNode('delivery-summary')).map(node => node.textContent);
  assert.ok(text.includes(work.objective));
  assert.match(text.join(' '), /待验证.*待人工审阅/u);
  assert.doesNotMatch(text.join(' '), /通过/u);
  ui.getNode('feedback').value = '请补充启动验证';
  ui.getNode('feedback').dispatch('input');
  ui.getNode('approve').dispatch('click');
  assert.equal(ui.current().params.arguments.decision, 'REJECTED');
});

test('V4 主附项独立展示实测、风险和人工项，命令与差异只在折叠详情中出现', async t => {
  const { repo, workPath } = await createFixture({ type: 'MODULE', stack: 'nodejs' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.gateStatus.F3 = 'PASS';
  work.implementationPackageRef = { path: 'plan.json' };
  work.evidenceRef = { path: await putJson(repo, 'evidence.json', { items: [{ category: 'tests', path: 'run.log', status: 'PASS' }] }) };
  // 这里模拟开卡前已校验的展示输入，仅验证摘要内容和交互，不据此认定模块实际通过。
  const resultPath = await putJson(repo, 'result.json', {
    commandOutputs: [{ command: 'node --test', exitCode: 0, outputFile: 'run.log' }],
  });
  const delivery = { files: ['src/load.ts', 'src/shared.ts'], deletedFiles: ['src/old.ts'], unattributedFiles: ['src/shared.ts'] };
  await putJson(repo, work.evidenceRoot + '/execution-state.json', {
    units: [{ unitId: 'load', delivery }], executionPlan: { units: [{ resultPath }] },
  });
  const data = workshopDeliverySummary(repo, work, {
    entryPoint: '从关卡页进入', entryRef: { path: 'src/load.ts' }, sessionId: 'run-1',
    coverage: [{ consumer: '第二关', action: '失败后重试', result: '只创建一次角色', durationMs: 10, budgetMs: 16 }],
    unverified: ['manual-visual', 'physical-device'],
  });
  const state = group({ stage: 'V4', kind: 'runtime-acceptance' });
  state.items = [{ id: 'load', title: '加载', deliverySummary: data }];
  state.delivery.peers[0].items = [{ id: 'exit', title: '退出', deliverySummary: { ...data, objective: '核对退出流程' } }];
  const ui = await card(state);
  const root = ui.getNode('delivery-summary');
  const details = root.children.find(node => node.className === 'delivery-details');
  assert.ok(details && !details.open);
  const visible = root.children.filter(node => node !== details).flatMap(nodes).map(node => node.textContent).join(' ');
  assert.match(visible, /从关卡页进入.*本轮未验证 · 真机.*1 个文件归属不明.*第二关.*失败后重试.*只创建一次角色.*人工体验、人工视觉/u);
  assert.doesNotMatch(visible, /src\/|run\.log|node --test|核对退出流程/u);
  const hidden = nodes(details).map(node => node.textContent).join(' ');
  assert.match(hidden, /run-1[\s\S]*node --test.*run\.log[\s\S]*归属不明 · src\/shared.ts[\s\S]*删除 · src\/old.ts/u);
  assert.ok(nodes(ui.getNode('delivery-peers')).some(node => node.textContent === '核对退出流程'));
});
