import assert from 'node:assert/strict';
import test from 'node:test';
import { STAGE3_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { open, panel } from './project-review-view-harness.mjs';

/** 两个目标可使用相同选项标识，并拥有不同推荐和候选数量。 */
function plan(overrides = {}) {
  const technicalRoutes = ['数据更新', '列表加载'].map((title, index) => ({
    id: 'goal-' + index, title, description: '确定' + title + '的策略', recommendedId: 'option-' + index,
    recommendationReason: '便于复用已有接口', affectedSections: index ? ['模块规划'] : [],
    options: Array.from({ length: 2 + index }, (_, n) => ({
      id: 'option-' + n, title: title + '实现' + n, description: '实现方式 <script>显示为原文</script>',
      advantages: ['便于维护', '易于测试'], disadvantages: ['初次加载较慢'],
      impact: { production: '需要适配', performance: '按需加载', maintenance: '复用接口', experience: '首屏快速' },
    })),
  }));
  const reviewRef = { path: 'docs/architecture.md', sha256: '1'.repeat(64) };
  return {
    title: '技术方案', reviewKind: 'technical-plan', decision: 'PENDING', reviewText: '推荐路线预览',
    token: 'a'.repeat(32), reviewVersion: 'round-1', reviewRef, routePreviewRef: { ...reviewRef, sha256: '2'.repeat(64) },
    technicalRoutesRef: { path: 'docs/technical-routes.json', sha256: '3'.repeat(64) },
    technicalRoutes, routeDraftVersion: 0, retainedRouteIds: [], reconfirmRouteIds: [], routeSyncRequired: [],
    selectionDetails: { technicalRoutes: technicalRoutes.map((goal) => ({ targetId: goal.id, optionId: goal.recommendedId })) },
    ...overrides,
  };
}

/** 递归查找实际控件，避免测试依赖候选布局。 */
function findAll(root, tag) {
  return [ ...(root.tagName === tag ? [root] : []), ...root.children.flatMap((child) => findAll(child, tag)) ];
}

/** 获取目标下的原生单选和两个独立文本输入。 */
function fields(view, index) {
  const root = view.getNode('technical-route-goals').children[index];
  const [custom, note] = findAll(root, 'textarea');
  return { root, radios: findAll(root, 'input'), custom, note };
}

/** 模拟真实单选的 change 事件。 */
function select(view, goal, option) {
  const input = fields(view, goal).radios[option];
  assert.equal(input.disabled, false);
  input.checked = true;
  input.dispatch('change');
}

/** 跨 VM 边界核对完整的提交参数。 */
function args(view, name = 'save_stage3_route_draft') {
  const request = view.current();
  assert.equal(request.method, 'tools/call');
  assert.equal(request.params.name, name);
  return JSON.parse(JSON.stringify(request.params.arguments));
}

/** 交付当前工具的响应并等待其后续微任务。 */
async function reply(view, structuredContent) {
  await view.deliver({ id: view.current().id, result: { structuredContent } });
}

/** 原始快照可能来自宿主缓存，必须回读当前轮次后才能编辑。 */
async function start(initial, latest = initial) {
  const view = await panel(STAGE3_REVIEW_UI.resourceUri);
  await open(view, initial);
  assert.deepEqual(args(view), { token: initial.token });
  assert.equal(view.getNode('approve').disabled, true);
  await reply(view, latest);
  assert.equal(view.getNode('technical-route-panel').hidden, false);
  return view;
}

/** 保存端按版本返回更新后的正文预览，不返回卡片自己的标签草稿。 */
async function save(view, before, changes = {}) {
  const draft = args(view);
  assert.equal(draft.routeDraftVersion, before.routeDraftVersion);
  assert.equal(draft.token, before.token);
  const next = { ...before, selectionDetails: draft.selectionDetails, routeDraftVersion: draft.routeDraftVersion + 1,
    reviewText: '预览 ' + (draft.routeDraftVersion + 1), ...changes };
  delete next.tabReview;
  await reply(view, next);
  return next;
}

/** 工具响应、单选及标签切换可以异步触发下一次宿主调用。 */
async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

/** 组装本轮不可编辑的决定快照。 */
function decided(value, decision = 'APPROVED') {
  return { ...value, decision, decisionRef: { path: 'reviews/result.json', sha256: '9'.repeat(64) },
    reviewRef: decision === 'APPROVED' ? value.routePreviewRef : value.reviewRef };
}

/** 模拟进入技术方案卡时携带的上轮续作回执。 */
const continuationReceipt = { projectPath: 'D:/project', workItemPath: 'work/item.json',
  requestId: 'request-1', receiptId: 'receipt-1' };

test('开卡回执在途时换稿共享同一次确认，只有当前会话恢复草稿', async () => {
  const view = await panel(STAGE3_REVIEW_UI.resourceUri, { inline: true });
  await open(view, plan({ continuationReceipt }));
  assert.deepEqual(args(view, 'ack_workshop_continuation_opened'), continuationReceipt);
  const current = view.current();
  const latest = plan({ token: 'b'.repeat(32), continuationReceipt: { ...continuationReceipt } });
  view.updateEditor(latest);
  await settle();
  assert.equal(view.current(), current);
  assert.equal(view.getNode('approve').disabled, true);
  await reply(view, { status: 'opened' });
  assert.deepEqual(args(view), { token: latest.token });
  assert.deepEqual(view.requests.filter(({ method }) => method === 'tools/call').map(({ params }) => params.name),
    ['ack_workshop_continuation_opened', 'save_stage3_route_draft']);
  await reply(view, latest);
  assert.equal(view.getNode('approve').disabled, false);
});

test('开卡回执失败或超时仍能恢复技术路线，迟到回执不触发二次回读', async () => {
  for (const timeout of [false, true]) {
    const view = await panel(STAGE3_REVIEW_UI.resourceUri, { inline: true });
    const value = plan({ continuationReceipt });
    await open(view, value);
    assert.deepEqual(args(view, 'ack_workshop_continuation_opened'), continuationReceipt);
    const receipt = view.current();
    if (timeout) await view.expireRequest();
    else await view.deliver({ id: receipt.id, result: { isError: true } });
    assert.deepEqual(args(view), { token: value.token });
    const draft = view.current();
    await reply(view, value);
    await view.deliver({ id: receipt.id, result: { structuredContent: { status: 'opened' } } });
    assert.equal(view.current(), draft);
    assert.equal(fields(view, 0).radios[0].disabled, false);
    assert.equal(view.getNode('approve').disabled, false);
  }
});

test('无候选时隐藏路线页并沿用技术方案直接确认', async () => {
  const view = await panel(STAGE3_REVIEW_UI.resourceUri);
  await open(view, plan({ technicalRoutes: undefined, selectionDetails: undefined }));
  assert.equal(view.getNode('technical-route-navigation').hidden, true);
  assert.equal(view.getNode('plan-review-body').hidden, false);
  view.getNode('approve').dispatch('click');
  assert.deepEqual(args(view, 'submit_stage3_review'), { token: 'a'.repeat(32), decision: 'APPROVED' });
});

test('路线页在正文前，展示实现取舍和推荐，预选不会自动批准', async () => {
  const value = plan();
  const view = await start(value);
  const tabs = view.getNode('technical-route-navigation').children;
  assert.deepEqual(Array.from(tabs, (button) => button.children[0].textContent), ['技术路线', '技术方案']);
  assert.equal(view.getNode('plan-review-body').hidden, true);
  assert.equal(view.getNode('technical-route-count').textContent, '已选择 2 / 2');
  const first = fields(view, 0);
  const second = fields(view, 1);
  assert.equal(first.radios.length, 3);
  assert.equal(second.radios.length, 4);
  assert.ok(first.radios.every((radio) => radio.type === 'radio' && radio.name === first.radios[0].name));
  assert.notEqual(first.radios[0].name, second.radios[0].name);
  assert.equal(first.radios[0].checked, true);
  assert.equal(second.radios[1].checked, true);
  const text = findAll(second.root, 'span').concat(findAll(second.root, 'small'), findAll(second.root, 'p'))
    .map(({ textContent }) => textContent).join('\n');
  for (const word of ['推荐', '便于复用已有接口', '实现方式 <script>', '优点', '缺点', '制作成本', '性能', '维护', '最终体验', '模块规划']) {
    assert.ok(text.includes(word), word);
  }
  assert.equal(view.requests.some(({ params }) => params?.name === 'submit_stage3_review'), false);
  view.getNode('approve').dispatch('click');
  await settle();
  assert.deepEqual(args(view, 'submit_stage3_review'), { token: value.token, decision: 'APPROVED',
    selectionDetails: value.selectionDetails, routeDraftVersion: 0 });
  await reply(view, decided(value));
  assert.equal(view.current().method, 'ui/message');
  assert.match(view.getNode('status').textContent, /技术方案已确认/u);
  assert.ok(fields(view, 0).radios.every(({ disabled }) => disabled));
});

test('各目标独立改选，串行保存，与切到正文和全部采用推荐共用同一份草稿', async () => {
  const value = plan();
  const view = await start(value);
  select(view, 0, 1);
  const first = view.current();
  select(view, 1, 2);
  assert.equal(view.current(), first);
  assert.equal(args(view).selectionDetails.technicalRoutes[1].optionId, 'option-1');
  const tabs = view.getNode('technical-route-navigation').children;
  tabs[1].dispatch('click');
  const saved = await save(view, value);
  assert.equal(args(view).selectionDetails.technicalRoutes[1].optionId, 'option-2');
  assert.equal(view.getNode('plan-review-body').hidden, true);
  const latest = await save(view, saved, { routeSyncRequired: ['goal-1'] });
  assert.equal(view.getNode('plan-review-body').hidden, false);
  assert.equal(view.getNode('concept').textContent, latest.reviewText);
  assert.match(view.getNode('technical-route-preview').textContent, /正文尚未同步.*授权.*自动更新.*校验一致后直接继续/u);
  tabs[0].dispatch('click');
  assert.match(view.getNode('technical-route-hint').textContent, /授权.*自动同步相关章节.*新增选项.*待决问题.*超出范围/u);
  assert.equal(fields(view, 0).radios[1].checked, true);
  assert.equal(fields(view, 1).radios[2].checked, true);
  const restored = await start(value, latest);
  assert.equal(fields(restored, 0).radios[1].checked, true);
  assert.equal(fields(restored, 1).radios[2].checked, true);
  restored.getNode('technical-route-recommend').dispatch('click');
  assert.deepEqual(args(restored).selectionDetails, value.selectionDetails);
  assert.equal(args(restored).routeDraftVersion, latest.routeDraftVersion);
  await save(restored, latest, { routeSyncRequired: [] });
  assert.equal(fields(restored, 0).radios[0].checked, true);
  assert.equal(fields(restored, 1).radios[1].checked, true);
});

test('改选与路线补充意见不构成退回，确认会等待最后的草稿再核对实际预览', async () => {
  const value = plan();
  const view = await start(value);
  select(view, 0, 1);
  const note = fields(view, 0).note;
  note.value = '  复用本地缓存  ';
  note.dispatch('input');
  view.getNode('approve').dispatch('click');
  view.getNode('approve').dispatch('click');
  const one = await save(view, value);
  assert.equal(fields(view, 0).note, note);
  assert.equal(args(view).selectionDetails.technicalRoutes[0].note, '复用本地缓存');
  const two = await save(view, one);
  const submitted = args(view, 'submit_stage3_review');
  assert.equal(submitted.decision, 'APPROVED');
  assert.equal(submitted.feedback, undefined);
  assert.equal(submitted.routeDraftVersion, 2);
  assert.deepEqual(submitted.selectionDetails, two.selectionDetails);
  assert.equal(view.requests.filter(({ params }) => params?.name === 'submit_stage3_review').length, 1);
  await reply(view, { ...decided(two), reviewRef: value.reviewRef });
  assert.match(view.getNode('notice').textContent, /无法读取/u);
  view.getNode('approve').dispatch('click');
  await settle();
  await reply(view, decided(two));
  assert.equal(view.current().method, 'ui/message');
  assert.equal(fields(view, 0).note.value, '复用本地缓存');
});

test('自定义允许先暂存，填完后按已选路线交接同步且历史只读', async () => {
  const value = plan();
  const view = await start(value);
  const guide = view.getNode('status').previousElementSibling;
  assert.match(guide.textContent, /技术路线.*确认审阅/u);
  select(view, 1, 3);
  const empty = await save(view, value, { routeSyncRequired: ['goal-1'] });
  assert.equal(view.getNode('approve').disabled, true);
  assert.equal(view.getNode('technical-route-count').textContent, '已选择 1 / 2');
  assert.match(guide.textContent, /技术路线.*列表加载.*自定义方案/u);
  const feedback = view.getNode('feedback');
  feedback.value = '调整列表';
  feedback.dispatch('input');
  assert.match(guide.textContent, /列表加载.*自定义方案/u);
  feedback.value = '';
  feedback.dispatch('input');
  assert.equal(empty.selectionDetails.technicalRoutes[1].customText, '');
  const custom = fields(view, 1).custom;
  custom.value = '按连接质量调整批次';
  custom.dispatch('input');
  assert.equal(view.getNode('approve').disabled, false);
  assert.match(guide.textContent, /确认审阅.*同步.*校验/u);
  view.getNode('approve').dispatch('click');
  const ready = await save(view, empty);
  assert.equal(args(view, 'submit_stage3_review').decision, 'APPROVED');
  assert.equal(ready.selectionDetails.technicalRoutes[1].customText, custom.value);
  const saved = decided(ready, 'ROUTES_SELECTED');
  await reply(view, saved);
  assert.equal(view.current().method, 'ui/message');
  assert.match(view.current().params.content[0].text, /同步相关章节.*校验一致后直接继续.*待决问题.*原卡询问/u);
  assert.match(view.getNode('status').textContent, /技术路线已选择.*待同步.*校验一致后直接继续/u);
  const history = await panel(STAGE3_REVIEW_UI.resourceUri);
  await open(history, { ...saved, token: undefined });
  assert.equal(history.requests.some(({ method }) => method === 'tools/call'), false);
  assert.equal(fields(history, 1).custom.value, custom.value);
  assert.equal(fields(history, 1).custom.disabled, true);
  assert.equal(history.getNode('technical-route-recommend').hidden, true);
});

test('实体修改和正文反馈仍触发退回，路线草稿与标签意见互不覆盖', async () => {
  const edit = { id: 'global-field:profile:name', operation: 'edit', label: '用户 / 名称', description: '改用昵称' };
  const value = plan({ globalEntities: [{ id: 'global-entity:profile', title: '用户', children: [
    { id: edit.id, title: '名称', description: '用户名称' },
  ] }], tabReview: { token: 'a'.repeat(32), edits: [edit] } });
  const view = await start(value);
  select(view, 0, 1);
  const next = await save(view, value);
  view.getNode('technical-route-navigation').children[1].dispatch('click');
  await settle();
  assert.equal(view.getNode('global-field-review').hidden, false);
  assert.equal(view.getNode('global-entity-title').textContent, '用户');
  const feedback = view.getNode('feedback');
  feedback.value = '补充失败重试';
  feedback.dispatch('input');
  view.getNode('technical-route-navigation').children[0].dispatch('click');
  view.getNode('approve').dispatch('click');
  await settle();
  const submitted = args(view, 'submit_stage3_review');
  assert.equal(submitted.decision, 'REJECTED');
  assert.match(submitted.feedback, /改用昵称/u);
  assert.match(submitted.feedback, /补充失败重试/u);
  assert.deepEqual(submitted.selectionDetails, next.selectionDetails);
  await reply(view, { ...decided(next, 'REJECTED'), feedback: submitted.feedback });
  assert.equal(view.current().method, 'ui/message');
  assert.match(view.getNode('submitted-feedback').textContent, /改用昵称/u);
});

test('过期回放无法编辑，失败和错版回执均不交接或覆盖本地选择', async () => {
  const value = plan();
  const stale = await start(value, decided(value));
  assert.equal(stale.getNode('approve').disabled, true);
  assert.match(stale.getNode('status').previousElementSibling.textContent, /重新打开卡片/u);
  assert.match(stale.getNode('notice').textContent, /重新打开/u);
  const view = await start(value);
  select(view, 0, 1);
  view.getNode('approve').dispatch('click');
  await view.deliver({ id: view.current().id, result: { isError: true, content: [{ type: 'text', text: '版本已过期' }] } });
  assert.match(view.getNode('notice').textContent, /版本已过期/u);
  assert.equal(fields(view, 0).radios[1].checked, true);
  view.getNode('approve').dispatch('click');
  await save(view, value, { reviewVersion: 'round-2' });
  assert.match(view.getNode('notice').textContent, /草稿版本不符/u);
  assert.equal(view.requests.some(({ params }) => params?.name === 'submit_stage3_review'), false);
  assert.equal(view.requests.some(({ method }) => method === 'ui/message'), false);
});

test('复审标注沿用目标和需同步目标，编辑器换稿时忽略旧轮迟到的保存回执', async () => {
  const value = plan({ retainedRouteIds: ['goal-0'], reconfirmRouteIds: ['goal-1'] });
  const view = await start(value);
  assert.match(view.getNode('technical-route-progress').textContent, /沿用上轮选择/u);
  /** 通过标签文案定位状态，不依赖原生表单内部顺序。 */
  const marked = (goal, label) => findAll(fields(view, goal).root, 'span')
    .some((node) => !node.hidden && node.textContent.includes(label));
  assert.equal(marked(0, '沿用已选方案'), true);
  assert.equal(marked(1, '沿用已选方案'), false);
  assert.equal(marked(1, '请复核变更'), true);
  select(view, 1, 2);
  const saved = await save(view, value, { routeSyncRequired: ['goal-1'] });
  assert.equal(marked(1, '待同步正文'), true);
  select(view, 0, 1);
  assert.equal(marked(0, '沿用已选方案'), false);
  const old = view.current();
  const latest = plan({ reviewVersion: 'round-2', token: 'b'.repeat(32) });
  view.updateEditor(latest);
  assert.deepEqual(args(view), { token: latest.token });
  await reply(view, latest);
  await view.deliver({ id: old.id, result: { structuredContent: { ...saved, routeDraftVersion: 2,
    selectionDetails: old.params.arguments.selectionDetails } } });
  assert.equal(fields(view, 0).radios[0].checked, true);
  assert.equal(fields(view, 1).radios[1].checked, true);
  assert.equal(marked(1, '待同步正文'), false);
});

test('点击确认的同一时刻编辑器换稿，旧点击无法批准新一轮', async () => {
  const value = plan();
  const view = await start(value);
  view.getNode('approve').dispatch('click');
  const next = plan({ token: 'e'.repeat(32), reviewVersion: 'round-2' });
  view.updateEditor(next);
  await settle();
  assert.deepEqual(args(view), { token: next.token });
  await reply(view, next);
  assert.equal(view.requests.some(({ params }) => params?.name === 'submit_stage3_review'), false);
});

test('回放缺失选项时禁止打开，候选文件或选择版本变更时不能接受旧卡的成功回执', async () => {
  const incomplete = await panel(STAGE3_REVIEW_UI.resourceUri);
  const invalid = plan();
  invalid.technicalRoutes[1].options.pop();
  invalid.technicalRoutes[1].options.pop();
  await open(incomplete, invalid);
  assert.match(incomplete.getNode('connection').textContent, /无法读取完整审阅记录/u);
  assert.equal(incomplete.requests.some(({ method }) => method === 'tools/call'), false);
  const value = plan();
  const view = await start(value);
  for (const patch of [{ technicalRoutesRef: { ...value.technicalRoutesRef, sha256: 'e'.repeat(64) } },
    { routeDraftVersion: 1 }, { selectionDetails: { technicalRoutes: [
      { targetId: 'goal-0', optionId: 'option-1' }, value.selectionDetails.technicalRoutes[1],
    ] } }]) {
    view.getNode('approve').dispatch('click');
    await settle();
    await reply(view, { ...decided(value), ...patch });
    assert.match(view.getNode('notice').textContent, /无法读取/u);
    assert.equal(view.getNode('approve').disabled, false);
  }
  assert.equal(view.requests.some(({ method }) => method === 'ui/message'), false);
});
