import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-quality.js', import.meta.url), 'utf8');

test('快捷改进只转发服务端核准的当前项和目标，不调用审阅提交', async () => {
  const actions = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-quality-actions.js', import.meta.url), 'utf8');
  const container = element('section');
  const context = { document: { createElement: element, getElementById: id => id === 'workshop-review-quality' && container } };
  runInNewContext(source + '\n' + actions, context);
  const calls = [];
  const snapshot = { token: 'token', qualityKey: 'key', decision: 'PENDING', quality: sample() };
  context.workshopQualityActions(snapshot, async (method, params) => {
    calls.push(JSON.parse(JSON.stringify({ method, params })));
    if (method === 'tools/call') return { structuredContent: { message: '只改选中项' } };
    return {};
  });
  await control(container, '改进未达标项').dispatch();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].params.name, 'workshop_quality_action');
  assert.deepEqual(calls[0].params.arguments, { action: 'optimize', key: 'key', token: 'token', target: 9,
    ids: snapshot.quality.items.filter(item => Number.isFinite(item.score) && item.score < 9).map(item => item.id) });
  assert.deepEqual(calls[1], { method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: '只改选中项' }] } });
  assert.equal(snapshot.decision, 'PENDING');
});

/** 只模拟评分区用到的节点、文本和用户事件，禁止把证据当 HTML 执行。 */
function element(tagName) {
  const handlers = new Map();
  let text = '';
  return {
    tagName, children: [], value: '', hidden: false, checked: false,
    /** 连同折叠区读取原始文案。 */
    get textContent() { return text + this.children.map(child => child.textContent).join(''); },
    /** 替换纯文本时清空旧节点。 */
    set textContent(value) { text = value; this.children = []; },
    /** 拦截不安全的内容写入。 */
    set innerHTML(_) { assert.fail('禁止写入 HTML'); },
    /** 保留节点的无障碍标签。 */
    setAttribute(name, value) { this[name] = value; },
    /** 按真实插入次序保留引用。 */
    append(...nodes) { this.children.push(...nodes); },
    /** 模拟重绘时移除旧的卡片。 */
    replaceChildren(...nodes) { text = ''; this.children = nodes; },
    /** 登记事件供测试主动触发。 */
    addEventListener(name, action) { handlers.set(name, action); },
    /** 等待按钮请求完成再读取提示。 */
    dispatch(name = 'click') { return handlers.get(name)(); },
  };
}

/** 在同一个卡片内按标签或类名定位节点，不跨实例搜索。 */
function findAll(root, name) {
  const own = root.tagName === name || root.className === name ? [root] : [];
  return own.concat(root.children.flatMap(child => findAll(child, name)));
}

/** 按可见文案或无障碍名称触发交互。 */
function control(root, label) {
  const nodes = ['button', 'input', 'select'].flatMap(tag => findAll(root, tag));
  const result = nodes.find(node => node.textContent === label || node['aria-label'] === label);
  assert.ok(result, '缺少控件 ' + label);
  return result;
}

/** 使用与真实资源相同的全局导出约定。 */
function panel() {
  const context = { document: { createElement: element } };
  runInNewContext(source, context);
  return { ...context.WorkshopQuality, root: element('div') };
}

/** 混合已评、缺实测和待人工的对象，顺序故意与分数不同。 */
function sample() {
  return {
    score: null, minimum: 7, target: 9, met: 1, total: 4, scored: 3,
    items: [
      { id: 'a', label: '甲', score: 8, previousScore: 7.5, criteria: [
        { label: '结构', method: 'ai', score: 1, reason: '标题过长' },
        { label: '交互', method: 'measured', score: 1.5, weight: 4, reason: '响应慢', evidence: '<img src=x>' },
      ], suggestions: ['精简标题'] },
      { id: 'b', label: '乙', score: 9, criteria: [] },
      { id: 'c', label: '丙', score: null, criteria: [
        { label: '加载', method: 'measured', score: null, reason: '缺少实测' },
        { label: '布局', method: 'human', score: null, reason: '待确认' },
        { label: '风格', method: 'human', score: 2, reason: '已核对' },
      ] },
      { id: 'd', label: '丁', score: 7, criteria: [{ label: '文案', method: 'ai', score: 0.5, reason: '缺说明' }] },
    ],
  };
}

/** 核对分档边界和摘要不能将零分、未评分或无快照混为一谈。 */
test('标题按一位小数显示等级、最低分和历史变化，缺证时不展示均分', () => {
  const { root, compact, render } = panel();
  assert.equal(compact(), '');
  for (const [score, level] of [[0, '较差'], [6, '待改进'], [7, '尚可'], [8, '良好'], [9, '优秀'], [9.5, '卓越']]) {
    assert.equal(compact({ score }), score.toFixed(1) + ' 分 ' + level);
  }
  assert.equal(compact({ score: 8, previousScore: 9, minimum: 7, total: 2 }), '8.0 分 良好 · 最低 7.0 · 较上次 -1.0');
  assert.equal(compact({ score: null }), '未验证');
  assert.equal(compact(sample()), '待人工评价 · 已评 3/4');
  render(root, sample());
  assert.doesNotMatch(root.textContent, /均分/);
  assert.equal(findAll(root, 'quality-loss')[0].textContent, '主要扣分 · 丁 · 文案 0.5/2、甲 · 交互 1.5/2');
  assert.match(root.textContent, /达标 1\/4.*较上次 \+0\.5.*实测.*依据 · <img src=x>.*建议 · 精简标题.*未验证/u);
  assert.equal(findAll(root, 'quality-score')[1]['data-grade'], '良好');
  assert.equal(findAll(root, 'button').length, 0);
  render(root);
  assert.equal(root.hidden, true);
  assert.equal(root.children.length, 0);
});

/** 筛选只改变本卡可见性，历史卡不创建写操作。 */
test('只读仍可展开并按等级或达标状态筛选，保留原顺序且不影响另一卡', () => {
  const { root, render } = panel();
  const other = element('div');
  const data = sample();
  render(root, data, { readOnly: true, onOptimize: assert.fail, onRate: assert.fail });
  render(other, data);
  assert.equal(findAll(root, 'details').length, 5);
  assert.equal(findAll(root, 'input').length + findAll(root, 'button').length, 0);
  const select = control(root, '筛选评分');
  for (const [filter, visible] of [['below', '甲丁'], ['良好', '甲'], ['pending', '丙'], ['卓越', ''], ['all', '甲乙丙丁']]) {
    select.value = filter;
    select.dispatch('change');
    const rows = findAll(root, 'quality-item').filter(row => !row.hidden);
    assert.equal(rows.map(row => row.textContent.at(0)).join(''), visible);
  }
  assert.equal(findAll(other, 'quality-item').some(row => row.hidden), false);
  assert.deepEqual(data.items.map(item => item.id), ['a', 'b', 'c', 'd']);
});

/** 快捷入口与逐项按钮共用防重记录，待评分和达标对象不可被批量带入。 */
test('批量改进只传原对象，允许提高目标，切换筛选后不提交已隐藏项', async () => {
  const { root, render } = panel();
  const data = sample();
  const requests = [];
  render(root, data, { onOptimize: request => requests.push(request) });
  const quick = control(root, '改进未达标项');
  assert.equal(requests.length, 0);
  await quick.dispatch();
  await quick.dispatch();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].target, 9);
  assert.equal(requests[0].items.length, 2);
  assert.equal(requests[0].items[0], data.items[0]);
  assert.equal(requests[0].items[1], data.items[3]);
  const target = control(root, '改进目标分数');
  const filter = control(root, '筛选评分');
  filter.value = 'below';
  filter.dispatch('change');
  assert.equal(findAll(root, 'quality-item')[1].hidden, true);
  target.value = '9.5';
  target.dispatch('change');
  assert.equal(findAll(root, 'quality-item')[1].hidden, false);
  control(root, '选择改进 甲').checked = true;
  control(root, '选择改进 乙').checked = true;
  filter.value = '优秀';
  filter.dispatch('change');
  await control(root, '改进所选项').dispatch();
  assert.equal(requests[1].items.length, 1);
  assert.equal(requests[1].items[0], data.items[1]);
  assert.equal(requests[1].target, 9.5);
  await control(findAll(root, 'quality-item')[1], '改进此项').dispatch();
  assert.equal(requests.length, 2);
  target.value = '10';
  await control(findAll(root, 'quality-item')[1], '改进此项').dispatch();
  assert.equal(requests[2].items[0], data.items[1]);
  assert.equal(requests[2].target, 10);
  assert.match(root.textContent, /请求已发出/u);
  assert.equal(data.target, 9);
});

/** 目标输入不修改评分，网络失败保留重试机会。 */
test('单项默认目标 9，超过范围、精度错误或达标时不发出请求，失败后可重试', async () => {
  const { root, render } = panel();
  const item = sample().items[0];
  const requests = [];
  render(root, { score: item.score, total: 1, items: [item] }, {
    /** 首次发送失败，第二次成功。 */
    async onOptimize(request) {
      requests.push(request);
      if (requests.length === 1) throw new Error('连接中断');
    },
  });
  const target = control(root, '改进目标分数');
  const button = control(root, '按评分改进');
  assert.equal(target.value, '9.0');
  for (const value of ['', '10.1', '8.95', '8']) {
    target.value = value;
    await button.dispatch();
  }
  assert.equal(requests.length, 0);
  target.value = '9.2';
  await button.dispatch();
  assert.match(root.textContent, /连接中断/u);
  await Promise.all([button.dispatch(), button.dispatch()]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].items[0], item);
  assert.equal(requests[1].target, 9.2);
  assert.equal(item.score, 8);
});

/** 只接受待人工的原始索引，已有人评和缺实测维度均不可改写。 */
test('环境量表一次提交六个人工维度，实测项不可改写，跨量表按实际失分排序', async () => {
  const { root, render } = panel();
  const criteria = [20, 15, 15, 15, 10, 10, 15].map((weight, index) => ({
    label: '环境' + index, weight, score: index === 6 ? 1 : null, method: index === 6 ? 'measured' : 'human', reason: '测试',
  }));
  const other = { id: 'level', label: '关卡', criteria: Array.from({ length: 5 }, (_, i) =>
    ({ label: '路线' + i, score: i ? 2 : 1, method: 'ai', reason: '测试' })) };
  const requests = [];
  render(root, { total: 2, scored: 1, items: [{ id: 'world', label: '环境', criteria }, other] },
    { onRate: request => requests.push(request) });
  assert.match(findAll(root, 'quality-loss')[0].textContent, /关卡.*路线0.*环境6/);
  assert.equal(findAll(root, 'input').length, 12);
  for (let i = 0; i < 6; i++) {
    control(root, '环境' + i + '人工评分').value = '1.5';
    control(root, '环境' + i + '评分理由').value = '测试';
  }
  await control(root, '提交人工评分').dispatch();
  assert.deepEqual(structuredClone(requests[0].ratings).map(row => row.index), [0, 1, 2, 3, 4, 5]);
});

/** 人工补分保持原提交范围，待确认期间不预先显示评分。 */
test('人工评分检查范围及理由，允许零分且不在回执前后自行补分', async () => {
  const { root, render } = panel();
  const data = sample();
  const requests = [];
  render(root, data, { onRate: request => requests.push(request) });
  assert.equal(findAll(root, 'input').length, 2);
  const score = control(root, '布局人工评分');
  const reason = control(root, '布局评分理由');
  const button = control(root, '提交人工评分');
  score.value = '2.1';
  reason.value = '文字重叠';
  await button.dispatch();
  score.value = '0';
  reason.value = ' ';
  await button.dispatch();
  assert.equal(requests.length, 0);
  reason.value = ' 文字重叠 ';
  await button.dispatch();
  assert.deepEqual(structuredClone(requests), [{ id: 'c', ratings: [{ index: 1, score: 0, reason: '文字重叠' }] }]);
  assert.equal(data.items[2].criteria[1].score, null);
  assert.match(root.textContent, /待人工评价.*请求已发出/u);
});

test('复评消息只更新父窗口同一条历史，连接凭据单独更新后继续使用新评分键', async () => {
  const actions = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-quality-actions.js', import.meta.url), 'utf8');
  const container = element('section'), parent = {};
  let receive, used;
  const context = { document: { createElement: element, getElementById: () => container }, window: {
    parent, addEventListener(name, callback) { if (name === 'message') receive = callback; }, removeEventListener() {},
  } };
  runInNewContext(source + '\n' + actions, context);
  const snapshot = { historyId: 'h', token: 't', qualityKey: 'q', decision: 'PENDING', quality: sample() };
  context.workshopQualityActions(snapshot, async (method, { arguments: args }) => {
    if (args) used = args.key;
    return { structuredContent: { message: '重新改进' } };
  });
  context.workshopQualityActions({ editorSession: 'renewed' });
  /** 其他窗口、其他记录或夹带的决定均不能修改本次待审状态。 */
  function send(from, historyId) {
    const quality = sample();
    quality.items[0].score = 8.9;
    receive({ source: from, data: { jsonrpc: '2.0', method: 'ui/notifications/workshop-score',
      params: { historyId, qualityKey: 'new', quality, decision: 'APPROVED' } } });
  }
  send({}, 'h'); send(parent, 'another');
  assert.equal(snapshot.qualityKey, 'q');
  send(parent, 'h');
  assert.equal(snapshot.quality.items[0].score, 8.9);
  assert.equal(snapshot.decision, 'PENDING');
  await control(container, '改进未达标项').dispatch();
  assert.equal(used, 'new');
});
