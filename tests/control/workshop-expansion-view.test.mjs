import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { expansionProposal } from './product-expansion-fixture.mjs';
import { expansionState } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';

const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-expansion.js', import.meta.url), 'utf8');
const current = { projectId: 'game', path: 'project.json', type: 'PROJECT', stageId: 'global-baseline', state: 'ACTIVE' };
const scope = { projectPath: 'D:/game', projectId: current.projectId, workItemPath: current.path };
const missing = { version: 'v1', status: 'missing', instruction: '请分析项目' };

/** 在回顾闭环上加一条任务分支，检验多出口、回路和重玩提示。 */
function review(game = true) {
  const proposal = expansionProposal(game);
  proposal.systems[0].links.push({ to: 'route', label: '分配路线' });
  proposal.systems.push({ id: 'route', title: '路线系统', existing: false, flow: ['选择方向', '确认路线'], links: [] });
  proposal.items.push({ ...proposal.items[0], id: 'branch', title: '增加分支', core: true, design: '提供两条路线',
    systemId: 'route', moduleIds: ['orders'], rules: '每次选择一条路线', scale: '两条路径', parameters: '每日切换一次',
    verification: '两条路线都能完成任务', assets: '设计两种箭头',
    plans: { lean: 'reserve', standard: 'later', rich: 'optional' } });
  return { version: 'v2', status: 'review', instruction: '请重新评估项目', proposal, game };
}

/** 仅模拟本卡依赖的表单与事件，不启动宿主或外部进程。 */
function element(tag) {
  const handlers = new Map();
  return {
    tag, children: [], value: '',
    /** 保留标签和附件标识。 */
    setAttribute(name, value) { this[name] = value; },
    /** 追加子节点。 */
    append(...items) { this.children.push(...items); },
    /** 替换后不再查询旧节点。 */
    replaceChildren(...items) { this.children = items; },
    /** 记录对应类型的事件。 */
    addEventListener(type, handler) { handlers.set(type, handler); },
    /** 返回异步处理结果，避免定时猜测请求完成时机。 */
    emit(type = 'click') { return handlers.get(type)(); },
  };
}

/** 工具与宿主分别记录调用，支持注入过期响应及失败。 */
function view(board, client = {}) {
  const window = { workshopCardClient: client };
  const root = element('root');
  const calls = [];
  const service = { board };
  runInNewContext(script, { window, document: { createElement: element } });
  /** 使用服务端真实投影，验证舍弃项与失效联动不会重新出现在确认后的系统图中。 */
  async function callTool(name, args) {
    calls.push({ name, ...structuredClone(args) });
    if (name === 'read_product_expansion') return service.board;
    assert.equal(name, 'confirm_product_expansion');
    if (service.failure) throw new Error(service.failure);
    const { proposal, game } = service.board;
    const source = { identity: 'test', game, labels: proposal.dimensions.map(({ label }) => label) };
    const result = expansionState(source, { identity: source.identity, proposal,
      decision: { plan: args.plan, choices: args.choices, userMessageRef: '工坊测试' } });
    service.board = { ...result, instruction: result.status === 'replay' ? '请复核核心流程' : '请继续' };
    return service.board;
  }
  /** 独立发送必须经过客户端。 */
  function rawRequest() { throw new Error('不能直接发送'); }
  /** 复用同一根节点切换工坊快照。 */
  function mount(item = current) {
    return window.mountWorkshopExpansion({ root, callTool, rawRequest, projectPath: scope.projectPath, snapshot: { current: item } });
  }
  /** 隐藏的独立交接字段也需要核对附件归属。 */
  function nodes(item = root) { return [item, ...item.children.flatMap(nodes)]; }
  /** 按标签和文本查询。 */
  function all(tag, text) { return nodes().filter((item) => item.tag === tag && (!text || item.textContent === text)); }
  /** 只触发唯一的同名按钮。 */
  function click(text) {
    const buttons = all('button', text);
    assert.equal(buttons.length, 1, text);
    return buttons[0].emit();
  }
  /** 直接核对稳定字段引用，避免依赖具体排版。 */
  function field(label) { return all('textarea').find((item) => item['aria-label'] === label); }
  return { service, calls, root, mount, all, click, field, rawRequest, window };
}

test('阶段 2.5 仅加载在途项目，退出阶段或切换工作项后丢弃旧响应', async () => {
  const { mount, root, calls, service, all } = view(missing);
  for (const item of [null, { ...current, stageId: 'requirements-scope' }, { ...current, state: 'COMPLETE' }, { ...current, state: 'BLOCKED' },
    { ...current, type: 'MODULE' }, { ...current, type: undefined, workItemType: 'MODULE' }]) {
    await mount(item);
    assert.equal(root.hidden, true);
    assert.equal(root.children.length, 0);
  }
  assert.equal(calls.length, 0);
  let finish;
  service.board = new Promise((resolve) => { finish = resolve; });
  const first = mount({ ...current, type: undefined });
  service.board = review(false);
  await mount({ ...current, type: undefined, workItemType: 'PROJECT', path: 'other.json' });
  finish(missing);
  await first;
  assert.equal(root.hidden, false);
  assert.equal(all('dt', '核心任务').length, 1);
  assert.deepEqual(calls, [{ name: 'read_product_expansion', ...scope },
    { name: 'read_product_expansion', ...scope, workItemPath: 'other.json' }]);
  await mount(null);
  assert.equal(root.children.length, 0);
});

test('展示流程与十维，切换三档保留改写，首版可选触发核心复核，保存失败保留草稿', async () => {
  const board = review();
  const { mount, all, click, calls, field, service } = view(board, { sendFeedback: assert.fail });
  await mount();
  const product = all('ol').find((entry) => entry['aria-label'] === '产品核心流程');
  assert.deepEqual(product.children.map((item) => item.textContent), board.proposal.flow);
  assert.equal(all('dl').find((entry) => entry.children[0].textContent === '核心玩法').children.length, 20);
  assert.equal(all('strong', '标准版 · 推荐').length, 1);
  const radios = all('input');
  assert.deepEqual(radios.map((radio) => radio.checked), [false, true, false]);
  const [first, second] = all('select');
  assert.deepEqual(first.children.map((item) => item.value), ['required', 'optional', 'later', 'reserve', 'reject']);
  assert.deepEqual([first.value, second.value], ['optional', 'later']);
  const text = field('设计全文 · 结果回顾');
  text.value = '<img src=custom>';
  await radios[0].emit();
  assert.deepEqual([first.value, second.value], ['reject', 'reserve']);
  await radios[2].emit('change');
  assert.deepEqual([first.value, second.value], ['required', 'optional']);
  const warning = all('p').find((node) => node.textContent.includes('重新试玩'));
  assert.equal(warning.hidden, false);
  second.value = 'later';
  await second.emit('change');
  assert.equal(warning.hidden, true);
  second.value = 'required';
  service.failure = '保存失败';
  await click('确认拓展范围');
  await mount();
  assert.equal(field('设计全文 · 结果回顾'), text);
  assert.equal(second.value, 'required');
  service.failure = '';
  await Promise.all([click('确认拓展范围'), click('确认拓展范围')]);
  assert.equal(calls.filter(({ name }) => name === 'confirm_product_expansion').length, 2);
  assert.deepEqual(calls.at(-1), { name: 'confirm_product_expansion', ...scope, version: 'v2', plan: 'rich',
    choices: [{ id: 'history', scope: 'required', adjustment: text.value }, { id: 'branch', scope: 'required' }] });
  assert.equal(all('select').length, 0);
  assert.equal(all('img').length, 0);
  assert.equal(all('p', text.value).length, 1);
  assert.equal(all('strong', '系统联动 · 待复核范围').length, 1);
  assert.equal(all('dd', board.proposal.items[0].rules).length, 0);
  assert.equal(all('span', '传递结果').length, 0);
  assert.equal(all('span', '再次尝试').length, 0);
  assert.equal(all('button', '交给 Codex 复核阶段 2').length, 1);
});

test('一条主路径对应多系统的分支与回路，单选和逐项调整更新图中各个节点及独立流程', async () => {
  const board = review();
  const { mount, all, click } = view(board);
  await mount();
  assert.equal(all('h2', '阶段 2.5 系统设计与拓展').length, 1);
  const branches = all('div').filter((entry) => entry.className === 'expansion-branches');
  assert.equal(branches.length, 2);
  assert.equal(branches[0].children[1].children.length, 2);
  const edges = all('div').filter((entry) => entry.className === 'expansion-edge');
  assert.deepEqual(edges.map((edge) => edge['aria-label']), ['任务系统 → 回顾系统 · 传递结果',
    '任务系统 → 路线系统 · 分配路线', '回顾系统 → 任务系统 · 再次尝试']);
  for (const system of board.proposal.systems) {
    const steps = all('ol').find((entry) => entry['aria-label'] === system.title + '流程');
    assert.deepEqual(steps.children.map((item) => item.textContent), system.flow);
  }
  const [candidate] = board.proposal.items;
  assert.equal(all('strong', '回顾系统 · 设计 history').length, 1);
  for (const key of ['rules', 'scale', 'parameters', 'verification', 'assets']) assert.equal(all('dd', candidate[key]).length, 1);
  assert.equal(all('dd', candidate.moduleIds.join('、')).length, 1);
  assert.equal(all('span', '待选 · 首版可选').length, 2);
  await all('input')[2].emit();
  assert.equal(all('span', '待选 · 首版必做').length, 2);
  const route = all('select')[1];
  route.value = 'later';
  await route.emit('change');
  assert.equal(all('span', '待选 · 后续版本').length, 1);
  await click('确认拓展范围');
  assert.equal(all('span', '已采纳 · 首版必做').length, 2);
  assert.equal(all('span', '后续版本').length, 1);
  assert.equal(all('div').find((node) => node['data-system'] === 'route')['data-domain'], 'planned');
});

test('改写使系统路径、双向联动和原参数失效，还原后按原图恢复', async () => {
  const board = review(false);
  const { mount, all, field } = view(board);
  await mount();
  const [candidate] = board.proposal.items;
  const text = field('设计全文 · 结果回顾');
  text.value = '自动筛选重要结果';
  await text.emit('input');
  for (const key of ['rules', 'scale', 'parameters', 'verification', 'assets']) assert.equal(all('dd', candidate[key]).length, 0);
  assert.equal(all('li', '读取记录').length, 0);
  assert.equal(all('span', '传递结果').length, 0);
  assert.equal(all('span', '再次尝试').length, 0);
  assert.equal(all('span', '分配路线').length, 1);
  text.value = candidate.design;
  await text.emit('input');
  assert.equal(all('li', '读取记录').length, 1);
  assert.equal(all('span', '传递结果').length, 1);
  assert.equal(all('dd', candidate.parameters).length, 1);
});

test('保持原范围明确拒绝全部建议，已确认项目交接失败仅重发指令', async () => {
  const sent = [];
  const { mount, all, click, calls, field } = view(review(), {
    /** 首次未收到回执，第二次成功。 */
    async sendFeedback(raw, field, text) {
      sent.push({ field, text });
      if (sent.length === 1) return { isError: true };
    },
  });
  await mount();
  field('设计全文 · 结果回顾').value = '放弃此改写';
  await click('保持原范围，不新增');
  assert.deepEqual(all('select').map((item) => item.value), ['reject', 'reject']);
  await click('确认拓展范围');
  assert.deepEqual(calls.at(-1).choices, [{ id: 'history', scope: 'reject' }, { id: 'branch', scope: 'reject' }]);
  assert.deepEqual(all('div').filter((entry) => entry['data-system']).map((entry) => entry['data-system']), ['task']);
  assert.equal(all('span', '传递结果').length, 0);
  assert.equal(sent.length, 0);
  await click('交给 Codex 继续');
  await click('交给 Codex 继续');
  assert.equal(calls.filter(({ name }) => name === 'confirm_product_expansion').length, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].field, field('拓展决定交接'));
  assert.equal(sent[1].field['data-workshop-attachments'], 'isolated');
  assert.equal(sent[1].text, '请继续');
  assert.equal(all('button', '交给 Codex 继续').length, 0);
});

test('分析和重评核实最新版本，只发送补充文字及本字段附件，失败保留原节点', async () => {
  const sent = [];
  const { mount, all, click, calls, field, service, rawRequest } = view(missing, {
    /** 模拟独立字段的附件队列。 */
    hasAttachments(field) { return Boolean(field.file); },
    /** 失败时不消费附件。 */
    async sendFeedback(raw, field, text) {
      sent.push({ raw, field, text });
      if (sent.length === 1) throw new Error('离线');
      field.file = null;
    },
  });
  await mount();
  const extra = field('拓展补充说明');
  assert.equal(extra['data-workshop-attachments'], 'isolated');
  extra.file = '附件.png';
  extra.value = '想法"\n另起一行';
  await Promise.all([click('请求拓展分析'), click('请求拓展分析')]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].raw, rawRequest);
  assert.equal(sent[0].field, extra);
  assert.ok(sent[0].text.startsWith(missing.instruction));
  assert.ok(sent[0].text.endsWith(JSON.stringify(extra.value)));
  service.board = review();
  await click('请求拓展分析');
  assert.equal(sent.length, 1);
  await click('刷新拓展');
  assert.equal(extra, field('拓展补充说明'));
  assert.equal(extra.file, '附件.png');
  field('设计全文 · 结果回顾').value = '尚未确认的改写';
  await click('确认拓展范围');
  await click('请求重新评估');
  assert.equal(sent.length, 2);
  assert.ok(sent[1].text.startsWith(service.board.instruction));
  assert.doesNotMatch(sent[1].text, /尚未确认的改写/);
  assert.equal(extra.value, '');
  assert.equal(all('button', '请求重新评估').length, 0);
  assert.ok(calls.every((call) => call.name === 'read_product_expansion'));
  assert.doesNotMatch(JSON.stringify(calls), /附件.png|尚未确认的改写/);
});

test('本地宿主允许复制文字，禁用自由消息及附件，过期指令不可复制', async () => {
  const { mount, all, click, field, service, window } = view(missing, { localHost: true, sendFeedback: assert.fail });
  const copied = [];
  window.navigator = { clipboard: { writeText: (text) => copied.push(text) } };
  await mount();
  const extra = field('拓展补充说明');
  assert.equal(extra['data-workshop-attachments'], undefined);
  extra.value = '补充';
  extra.oninput();
  await click('复制交接指令');
  assert.deepEqual(copied, [all('code')[0].textContent]);
  assert.match(copied[0], /补充/);
  service.board = review();
  await click('复制交接指令');
  assert.equal(copied.length, 1);
});

test('没有拓展建议时仍可明确确认原范围，不产生空白编辑项', async () => {
  const board = review(false);
  board.proposal.items = [];
  board.proposal.systems = [{ ...board.proposal.systems[0], links: [] }];
  const { mount, all, click, calls } = view(board);
  await mount();
  assert.equal(all('select').length, 0);
  assert.equal(all('div').filter((entry) => entry['data-domain'] === 'existing').length, 1);
  await click('确认拓展范围');
  assert.deepEqual(calls.at(-1).choices, []);
  assert.equal(all('button', '确认拓展范围').length, 0);
  assert.equal(all('p', '基础方案 · 标准版 · 保持原范围，不新增').length, 1);
});
