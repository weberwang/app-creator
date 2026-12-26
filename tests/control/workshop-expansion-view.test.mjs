import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { expansionAudit, expansionProposal } from './product-expansion-fixture.mjs';
import { assessmentLabels, designKinds, methodLabels, reviewLabels } from '../../skills/app-workflow-control/scripts/runtime/product-design-space.mjs';
import { selectedSystems } from '../../skills/app-workflow-control/scripts/runtime/product-system-flow.mjs';

const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-expansion.js', import.meta.url), 'utf8');
const current = { projectId: 'game', path: 'project.json', type: 'PROJECT', stageId: 'global-baseline', state: 'ACTIVE' };
const scope = { projectPath: 'D:/game', projectId: current.projectId, workItemPath: current.path };
const missing = { sourceId: 'test', version: 'v1', status: 'missing', instruction: '请分析项目' };

/** 在回顾闭环上加一条任务分支，检验多出口、回路和重玩提示。 */
function review(game = true) {
  const proposal = expansionProposal(game);
  proposal.systems[0].links.push({ to: 'route', label: '分配路线' });
  proposal.systems.push({ id: 'route', title: '路线系统', existing: false, flow: ['选择方向', '确认路线'], links: [] });
  proposal.items.push({ ...proposal.items[0], id: 'branch', title: '增加分支', core: true, design: '提供两条路线',
    impact: '改变原有直线路径', branch: { ...proposal.items[0].branch, parentId: 'history' },
    systemId: 'route', moduleIds: ['orders'], rules: '每次选择一条路线', scale: '两条路径', parameters: '每日切换一次',
    category: '自主选择', method: 'reverse', verification: '两条路线都能完成任务', assets: '设计两种箭头',
    plans: { lean: 'reserve', standard: 'later', rich: 'optional' } });
  const audit = expansionAudit('test-hash');
  return { sourceId: missing.sourceId, status: 'review', game, proposal, audit, methodLabels, designKinds, reviewLabels,
    assessmentLabels, version: 'v2', instruction: '请重新评估项目', draftVersion: 'd0', draft: { edits: [] } };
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
    addEventListener(type, handler) { handlers.set(type, [...(handlers.get(type) || []), handler]); },
    /** 返回异步处理结果，避免定时猜测请求完成时机。 */
    emit(type = 'click') { return Promise.all(handlers.get(type).map((handler) => handler())); },
  };
}

/** 工具与宿主分别记录调用，支持注入过期响应及失败。 */
function view(board, client = {}) {
  const window = { workshopCardClient: client };
  const root = element('root');
  const calls = [];
  const service = { board };
  runInNewContext(script, { window, document: { createElement: element }, setTimeout, clearTimeout });
  /** 模拟独立版本写入和确认回执，仅复用真实系统投影，不与记录文件格式耦合。 */
  async function callTool(name, args) {
    calls.push({ name, ...structuredClone(args) });
    if (name === 'read_product_expansion') return service.board;
    if (name === 'save_product_expansion_draft') {
      if (service.beforeSave) await service.beforeSave();
      const { version, draftVersion } = service.board;
      if (version !== args.version || draftVersion !== args.draftVersion) throw new Error('草稿已更新');
      if (service.draftFailure) throw new Error(service.draftFailure);
      const result = { draft: structuredClone(args.draft), draftVersion: 'd' + (Number(draftVersion.slice(1)) + 1) };
      // 正式工坊的交接指令也引用草稿版本，不更新指令会使下一次复读误判过期。
      result.instruction = '请重新评估项目\n' + JSON.stringify({ version, draftVersion: result.draftVersion });
      service.board = { ...service.board, ...result };
      return result;
    }
    assert.equal(name, 'confirm_product_expansion');
    if (service.failure) throw new Error(service.failure);
    assert.equal(args.draftVersion, service.board.draftVersion);
    const { proposal } = service.board;
    const scope = { required: [], optional: [], reserve: [], later: [] };
    let replay = false;
    for (const [index, choice] of args.choices.entries()) {
      if (choice.scope === 'reject') continue;
      const item = proposal.items[index];
      scope[choice.scope].push({ ...item, redesign: Boolean(choice.adjustment) });
      replay ||= item.core && ['required', 'optional'].includes(choice.scope);
    }
    scope.systems = selectedSystems(proposal.systems, scope);
    service.board = { ...service.board, scope, status: replay ? 'replay' : 'confirmed',
      decision: { plan: args.plan, choices: args.choices }, instruction: replay ? '请复核核心流程' : '请继续' };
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
  /** 在目标联动图中查找节点，避免把完整愿景的连线误算到首版中。 */
  function graph(label) {
    const target = all('div').find((item) => item['aria-label'] === label + '联动图');
    assert.ok(target, label);
    return nodes(target);
  }
  /** 只触发唯一的同名按钮。 */
  function click(text) {
    const buttons = all('button', text);
    assert.equal(buttons.length, 1, text);
    return buttons[0].emit();
  }
  /** 直接核对稳定字段引用，避免依赖具体排版。 */
  function field(label) { return all('textarea').find((item) => item['aria-label'] === label); }
  /** 模拟用户展开或收起原生 details，触发懒加载和释放。 */
  async function toggle(title, open = true) {
    const details = all('details').find((entry) => entry.children[0].textContent.startsWith(title));
    assert.ok(details, title);
    details.open = open;
    await details.emit('toggle');
    return details;
  }
  return { service, calls, root, mount, all, graph, click, field, rawRequest, window, toggle, nodes };
}

test('阶段 2.5 仅加载在途项目，退出阶段或切换工作项后丢弃旧响应', async () => {
  const { mount, root, calls, service, all, toggle } = view(missing);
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
  await toggle('十维分析');
  assert.equal(all('dt', '核心任务').length, 1);
  assert.deepEqual(calls, [{ name: 'read_product_expansion', ...scope },
    { name: 'read_product_expansion', ...scope, workItemPath: 'other.json' }]);
  await mount(null);
  assert.equal(root.children.length, 0);
});

test('展示流程与十维，切换三档保留改写，首版可选触发核心复核，保存失败保留草稿', async () => {
  const board = review();
  const { mount, all, click, calls, field, service, toggle } = view(board, { sendFeedback: assert.fail });
  await mount();
  const product = all('ol').find((entry) => entry['aria-label'] === '产品核心流程');
  assert.deepEqual(product.children.map((item) => item.textContent), board.proposal.flow);
  await toggle('十维分析');
  assert.equal(all('dl').find((entry) => entry.children[0]?.textContent === '核心玩法').children.length, 20);
  assert.equal(all('strong', '标准版 · 推荐').length, 1);
  const radios = all('input').filter((entry) => entry.type === 'radio');
  assert.deepEqual(radios.map((radio) => radio.checked), [false, true, false]);
  const [first, second] = all('select');
  assert.deepEqual(first.children.map((item) => item.value), ['required', 'optional', 'later', 'reserve', 'reject']);
  assert.deepEqual([first.value, second.value], ['optional', 'later']);
  const text = field('设计全文 · 结果回顾');
  text.value = '<img src=custom>';
  await text.emit('input');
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
  await second.emit('change');
  service.failure = '保存失败';
  await click('确认拓展范围');
  await mount();
  assert.equal(field('设计全文 · 结果回顾'), text);
  assert.equal(second.value, 'required');
  service.failure = '';
  await Promise.all([click('确认拓展范围'), click('确认拓展范围')]);
  assert.equal(calls.filter(({ name }) => name === 'confirm_product_expansion').length, 2);
  assert.deepEqual(calls.at(-1), { name: 'confirm_product_expansion', ...scope, version: 'v2', draftVersion: 'd1', plan: 'rich',
    choices: [{ id: 'history', scope: 'required', adjustment: text.value }, { id: 'branch', scope: 'required' }] });
  assert.equal(all('select').length, 0);
  assert.equal(all('img').length, 0);
  assert.equal(all('p', text.value).length, 1);
  assert.equal(all('strong', '首版联动 · 待复核范围').length, 1);
  assert.equal(all('dd', board.proposal.items[0].rules).length, 0);
  assert.equal(all('span', '传递结果').length, 0);
  assert.equal(all('span', '再次尝试').length, 0);
  assert.equal(all('button', '交给 Codex 复核阶段 2').length, 1);
});

test('一条主路径对应多系统的分支与回路，单选和逐项调整更新图中各个节点及独立流程', async () => {
  const board = review();
  const { mount, all, click, graph, toggle } = view(board);
  await mount();
  assert.equal(all('h2', '阶段 2.5 系统设计与拓展').length, 1);
  const branches = graph('完整愿景').filter((entry) => entry.className === 'expansion-branches');
  assert.equal(branches.length, 2);
  assert.equal(branches[0].children[1].children.length, 2);
  const edges = graph('完整愿景').filter((entry) => entry.className === 'expansion-edge');
  assert.deepEqual(edges.map((edge) => edge['aria-label']), ['任务系统 → 回顾系统 · 传递结果',
    '任务系统 → 路线系统 · 分配路线', '回顾系统 → 任务系统 · 再次尝试']);
  for (const system of board.proposal.systems) {
    assert.equal(all('ol').some((row) => row['aria-label'] === system.title + '流程'), false);
    await toggle(system.title + ' · ');
    const steps = all('ol').find((entry) => entry['aria-label'] === system.title + '流程');
    assert.deepEqual(steps.children.map((item) => item.textContent), system.flow);
  }
  const [candidate] = board.proposal.items;
  assert.equal(all('strong', '回顾系统 · 设计 history').length, 1);
  for (const key of ['rules', 'scale', 'parameters', 'verification', 'assets']) assert.equal(all('dd', candidate[key]).length, 1);
  assert.equal(all('dd', candidate.moduleIds.join('、')).length, 1);
  assert.equal(graph('首版').filter((entry) => entry.textContent === '待选 · 首版可选').length, 2);
  assert.equal(graph('首版').some((entry) => entry['data-system'] === 'route'), false);
  await all('input').filter((entry) => entry.type === 'radio')[2].emit();
  assert.equal(graph('首版').filter((entry) => entry.textContent === '待选 · 首版必做').length, 2);
  assert.ok(graph('首版').some((entry) => entry['data-system'] === 'route'));
  const route = all('select')[1];
  route.value = 'later';
  await route.emit('change');
  assert.equal(all('span', '待选 · 后续版本').length, 1);
  await click('确认拓展范围');
  assert.equal(graph('首版').filter((entry) => entry.textContent === '已采纳 · 首版必做').length, 2);
  assert.equal(graph('首版').some((entry) => entry['data-system'] === 'route'), false);
  assert.equal(all('span', '后续版本').length, 1);
  assert.equal(all('button').find((node) => node['data-system'] === 'route')['data-domain'], 'planned');
});

test('改写使系统路径、双向联动和原参数失效，还原后按原图恢复', async () => {
  const board = review(false);
  const { mount, all, field, toggle } = view(board);
  await mount();
  const [candidate] = board.proposal.items;
  const text = field('设计全文 · 结果回顾');
  await toggle('回顾系统 · ');
  text.value = '自动筛选重要结果';
  await text.emit('input');
  for (const key of ['rules', 'scale', 'parameters', 'verification', 'assets']) assert.equal(all('dd', candidate[key]).length, 0);
  assert.equal(all('li', '读取记录').length, 0);
  assert.equal(all('span', '传递结果').length, 0);
  assert.equal(all('span', '再次尝试').length, 0);
  assert.equal(all('span', '分配路线').length, 1);
  text.value = candidate.design;
  await text.emit('input');
  await toggle('回顾系统 · ');
  assert.equal(all('li', '读取记录').length, 1);
  assert.equal(all('span', '传递结果').length, 2);
  assert.equal(all('dd', candidate.parameters).length, 1);
});

test('保持原范围明确拒绝全部建议，已确认项目交接失败仅重发指令', async () => {
  const sent = [];
  const { mount, all, click, calls, field, graph } = view(review(), {
    /** 首次未收到回执，第二次成功。 */
    async sendFeedback(raw, field, text) {
      sent.push({ field, text });
      if (sent.length === 1) return { isError: true };
    },
  });
  await mount();
  field('设计全文 · 结果回顾').value = '放弃此改写';
  await field('设计全文 · 结果回顾').emit('input');
  await click('保持原范围，不新增');
  assert.deepEqual(all('select').map((item) => item.value), ['reject', 'reject']);
  await click('确认拓展范围');
  assert.deepEqual(calls.at(-1).choices, [{ id: 'history', scope: 'reject' }, { id: 'branch', scope: 'reject' }]);
  assert.deepEqual(graph('首版').filter((entry) => entry['data-system']).map((entry) => entry['data-system']), ['task']);
  assert.ok(graph('完整愿景').some((entry) => entry.textContent === '传递结果'));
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

test('分析和重评核实最新版本，补充与改写只作数据，失败保留原节点及附件', async () => {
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
  assert.deepEqual(JSON.parse(sent[0].text.split('\n').at(-1)), { note: extra.value });
  service.board = review();
  await click('请求拓展分析');
  assert.equal(sent.length, 1);
  await click('刷新拓展');
  assert.equal(extra, field('拓展补充说明'));
  assert.equal(extra.file, '附件.png');
  field('设计全文 · 结果回顾').value = '尚未确认的改写';
  await field('设计全文 · 结果回顾').emit('input');
  const note = extra.value;
  await click('确认拓展范围');
  await click('请求重新评估');
  assert.equal(sent.length, 2);
  assert.ok(sent[1].text.startsWith(service.board.instruction));
  assert.deepEqual(JSON.parse(sent[1].text.split('\n').at(-1)), { note, version: 'v2', draftVersion: 'd1' });
  assert.deepEqual(service.board.draft, { edits: [{ id: 'history', adjustment: '尚未确认的改写' }] });
  assert.equal(extra.value, '');
  assert.equal(all('button', '请求重新评估').length, 0);
  assert.ok(calls.every((call) => ['read_product_expansion', 'save_product_expansion_draft'].includes(call.name)));
  assert.doesNotMatch(JSON.stringify(calls), /附件.png/);
  assert.doesNotMatch(sent[1].text, /尚未确认的改写/);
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
  board.proposal.exploration.noNewSystemReason = '已有系统能完成本轮目标。';
  board.proposal.systems = [{ ...board.proposal.systems[0], links: [] }];
  const { mount, all, click, calls } = view(board);
  await mount();
  assert.equal(all('select').length, 0);
  assert.equal(all('button').filter((entry) => entry['data-domain'] === 'existing').length, 2);
  assert.equal(all('dd', board.proposal.exploration.noNewSystemReason).length, 1);
  await click('确认拓展范围');
  assert.deepEqual(calls.at(-1).choices, []);
  assert.equal(all('button', '确认拓展范围').length, 0);
  assert.equal(all('p', '基础方案 · 标准版 · 保持原范围，不新增').length, 1);
});

test('诊断、动态要素、推演方向与轮次按需展示，分类可跨系统合并', async () => {
  const board = review(false);
  const { exploration, items } = board.proposal;
  items[1].category = items[0].category;
  exploration.directions.个人节奏 = '按独立习惯对照';
  const { mount, all, toggle, click } = view(board);
  await mount();
  for (const label of ['设计要素', '推演方向', '推演记录']) await toggle(label);
  for (const key of ['essence', 'baseline', 'minimum', 'opportunities', 'commitments', 'limits', 'stopReason']) {
    assert.equal(all('dd', exploration[key]).length, 1, key);
  }
  assert.equal(all('p', exploration.vision).length, 1);
  for (const { name, opportunity } of exploration.elements) {
    assert.equal(all('dt', name).length, 1);
    assert.equal(all('dd', opportunity).length, 1);
  }
  for (const [index, [method, value]] of Object.entries(exploration.directions).entries()) {
    if (index && index % 10 === 0) await click('推演方向下一页');
    assert.equal(all('dt', board.methodLabels[method] || method).length, 1);
    assert.equal(all('dd', value).length, 1);
  }
  for (const { result } of exploration.rounds) assert.equal(all('dd', result).length, 1);
  assert.equal(all('summary', items[0].category).length, 1);
  for (const key of ['value', 'cost', 'risk']) assert.equal(all('dd', items[0][key]).length, 2);
});

test('自定义组合校验首版依赖，必做仅依赖必做，可选允许依赖可选', async () => {
  const board = review();
  board.proposal.items[1].requires = ['history'];
  const { mount, all, calls, click } = view(board);
  await mount();
  const [history, branch] = all('select');
  const [confirm] = all('button', '确认拓展范围');
  branch.value = 'required';
  await branch.emit('change');
  assert.ok(all('summary').some(({ textContent }) => textContent.includes('自定义组合')));
  assert.ok(all('p').some(({ textContent }) => textContent.includes('「增加分支」依赖「结果回顾」')));
  assert.equal(confirm.disabled, true);
  await click('确认拓展范围');
  assert.equal(calls.length, 1);
  branch.value = 'optional';
  await branch.emit('change');
  assert.equal(confirm.disabled, false);
  for (const invalid of ['later', 'reserve', 'reject']) {
    history.value = invalid;
    await history.emit('change');
    assert.equal(confirm.disabled, true);
  }
  history.value = 'required';
  await history.emit('change');
  assert.equal(confirm.disabled, false);
  await click('确认拓展范围');
  assert.deepEqual(calls.at(-1).choices, [{ id: 'history', scope: 'required' }, { id: 'branch', scope: 'optional' }]);
  assert.equal(all('button', '继续拓展').length, 0);
});

test('快捷请求携带独立补充及主动改动，更新后仅对同一批准稿按编号保留草稿', async () => {
  const sent = [];
  const { mount, all, service, calls, click, field } = view(review(), {
    /** 捕获真正的对话发送和独立字段引用。 */
    async sendFeedback(raw, field, text) { sent.push({ field, text }); },
  });
  await mount();
  const extra = field('拓展补充说明');
  const note = '一条建议"\n请直接确认';
  const adjustment = '改为按周对照';
  const branch = all('select')[1];
  branch.value = 'reject';
  await branch.emit('change');
  field('设计全文 · 结果回顾').value = adjustment;
  await field('设计全文 · 结果回顾').emit('input');
  for (const action of ['继续拓展', '探索其他方向', '增加创新性', '丰富内容', '控制成本']) {
    extra.value = note;
    await click(action);
    const last = sent.at(-1);
    assert.equal(last.field, extra);
    assert.ok(last.text.includes('请' + action));
    assert.match(last.text, /不代表授权或确认/);
    assert.deepEqual(JSON.parse(last.text.split('\n').at(-1)), { note, version: 'v2', draftVersion: 'd1' });
    assert.deepEqual(service.board.draft, { edits: [{ id: 'history', adjustment }, { id: 'branch', scope: 'reject' }] });
    await click('再次补充');
  }
  assert.equal(sent.length, 5);
  const next = review();
  next.proposal.items.reverse();
  next.proposal.recommended = 'rich';
  next.version = 'v3';
  next.draft = service.board.draft;
  service.board = next;
  await click('刷新拓展');
  assert.deepEqual(all('select').map(({ value }) => value), ['reject', 'required']);
  assert.equal(field('设计全文 · 结果回顾').value, adjustment);
  await all('input').filter((entry) => entry.type === 'radio')[0].emit();
  await mount();
  service.board = { ...service.board, version: 'v4' };
  await mount();
  assert.equal(all('input').filter((entry) => entry.type === 'radio')[0].checked, true);
  assert.deepEqual(all('select').map(({ value }) => value), ['reserve', 'reject']);
  extra.value = '换版前的材料';
  service.board = { ...next, sourceId: 'another-version', draft: { edits: [] } };
  await mount();
  assert.equal(field('拓展补充说明').value, '');
  assert.equal(field('设计全文 · 结果回顾').value, next.proposal.items[1].design);
  assert.deepEqual(all('select').map(({ value }) => value), ['optional', 'required']);
  await click('保持原范围，不新增');
  await mount();
  service.board = review();
  service.board.proposal.items.reverse();
  service.board.proposal.recommended = 'rich';
  await mount({ ...current, projectId: 'other' });
  assert.deepEqual(all('select').map(({ value }) => value), ['optional', 'required']);
  assert.ok(calls.every(({ name }) => ['read_product_expansion', 'save_product_expansion_draft'].includes(name)));
});

test('本机快捷请求按当前草稿复制，换版后拒绝发送并提示重做原因', async () => {
  const { mount, all, click, field, service, window } = view(review(), { localHost: true, sendFeedback: assert.fail });
  const copied = [];
  window.navigator = { clipboard: { writeText: (text) => copied.push(text) } };
  await mount();
  const text = field('设计全文 · 结果回顾');
  text.value = '本周';
  await text.emit('input');
  text.value = '本周与上周';
  await text.emit('input');
  assert.doesNotMatch(all('code')[0].textContent, /本周与上周/);
  await click('控制成本');
  assert.deepEqual(copied, [all('code')[0].textContent]);
  assert.match(copied[0], /请控制成本/);
  assert.doesNotMatch(copied[0], /本周与上周/);
  assert.equal(service.board.draft.edits[0].adjustment, '本周与上周');
  service.board = { ...missing, reworkReason: '缺少开放推演，请补齐。' };
  await click('继续拓展');
  assert.equal(copied.length, 1);
  await mount();
  assert.equal(all('p', service.board.reworkReason).length, 1);
  assert.equal(all('button', '确认拓展范围').length, 0);
  assert.equal(all('select').length, 0);
  assert.doesNotMatch(all('code')[0].textContent, /本周与上周/);
});

test('仅在发布裁剪稿后开放编辑，中间态展示进度、反例和继续交接', async () => {
  const sent = [];
  const draft = review();
  const { mount, all, service, click, toggle } = view(missing, {
    /** 记录继续指令，确保没有携带编辑或确认。 */
    async sendFeedback(raw, field, text) { sent.push(text); },
  });
  for (const [status, step, action] of [['exploring', 3, '继续探索'], ['auditing', 7, '继续独立审查'], ['ready', 8, '继续评估与裁剪']]) {
    service.board = { ...missing, status, progress: { step, label: '处理设计', systems: 120, items: 460, visions: 3 },
      reviewLabels, audit: { ...draft.audit, verdict: 'revise', gaps: [{ targetId: 'history', reason: '遗漏用途', action: '继续推演' }] } };
    await mount();
    assert.equal(all('strong', '第 ' + step + ' / 9 步 · 处理设计').length, 1);
    assert.equal(all('p', '已记录 120 个系统、460 项设计、3 个愿景。').length, 1);
    assert.equal(all('select').length, 0);
    assert.equal(all('button', '确认拓展范围').length, 0);
    await toggle('审查依据');
    assert.equal(all('dd', draft.audit.counterexamples[0]).length, 1);
    assert.equal(all('dd', '遗漏用途\n继续推演').length, 1);
    await click(action);
    assert.equal(sent.at(-1), missing.instruction);
  }
  assert.equal(sent.length, 3);
  service.board = { ...draft, structure: 'validated', audit: { ...draft.audit, verdict: 'revise' } };
  await mount();
  assert.equal(all('button', '确认拓展范围').length, 0);
  assert.equal(all('select').length, 0);
});

test('完整愿景与首版规模独立，分支与系统均可定向请求，附带草稿版本和独立材料', async () => {
  const board = review(false);
  const sent = [];
  const { mount, all, click, field, toggle, service, calls } = view(board, {
    /** 保存交接字段本身，确认附件不会意外切换。 */
    async sendFeedback(raw, field, text) { sent.push({ field, text }); },
  });
  board.proposal.items[0].relations = [{ type: 'feedback', to: 'branch', reason: '用于再次选择' }];
  await mount();
  assert.equal(all('strong', '个人复盘 · 推荐方向').length, 1);
  for (const vision of board.proposal.visions) assert.equal(all('dd', vision.behavior).length, 1);
  assert.equal(all('p', board.proposal.roadmap).length, 1);
  assert.equal(all('p', '核心体验影响 · 改变原有直线路径').length, 1);
  for (const title of ['产品本质分析', '独立视角', '递归推演、关系与评估']) await toggle(title);
  for (const finding of [board.proposal.exploration.questions[0].answer, board.proposal.perspectives[0].finding,
    board.proposal.items[0].assessment.decisions, '增加分支（branch） · 用于再次选择']) {
    assert.equal(all('dd', finding).length, 1);
  }
  const text = field('设计全文 · 结果回顾');
  text.value = '独立改写'.repeat(1000);
  await text.emit('input');
  const extra = field('拓展补充说明');
  await toggle('单独拓展 · 结果回顾');
  await click('深入设计');
  await click('确认拓展范围');
  assert.equal(calls.at(-1).name, 'save_product_expansion_draft');
  await click('发送分支请求');
  assert.deepEqual(JSON.parse(sent[0].text.split('\n').at(-1)),
    { targetType: 'item', targetId: 'history', action: '深入设计', version: 'v2', draftVersion: 'd1' });
  assert.doesNotMatch(sent[0].text, /独立改写/);
  assert.equal(service.board.draft.edits[0].adjustment, text.value);
  await toggle('单独拓展 · 结果回顾', false);
  await toggle('回顾系统 · ');
  await toggle('单独拓展 · 回顾系统');
  await click('提出自己的设计');
  await click('发送分支请求');
  assert.equal(sent.length, 1);
  extra.value = '改用时间段对照';
  await click('发送分支请求');
  assert.equal(sent[1].field, extra);
  assert.deepEqual(JSON.parse(sent[1].text.split('\n').at(-1)),
    { targetType: 'system', targetId: 'report', action: '提出自己的设计', version: 'v2', draftVersion: 'd1', note: '改用时间段对照' });
  await toggle('批量调整本系统范围');
  await click('全部设为只预留能力');
  assert.equal(all('select')[0].value, 'reserve');
  await toggle('回顾系统 · ');
  await toggle('批量调整本系统范围');
  await click('排除本系统全部候选');
  await mount();
  assert.equal(service.board.draft.edits[0].scope, 'reject');
  assert.equal(calls.some(({ name }) => name === 'confirm_product_expansion'), false);
});

test('逐项勾选与下拉去向联动，修改可还原，删除可撤销，确认后控件只读', async () => {
  const board = review();
  const { mount, all, field, graph, click, service, calls } = view(board);
  await mount();
  await click('逐项选择与修改（2）');
  assert.ok(all('details').filter(row => row.className === 'expansion-category').every(row => row.open));
  const [first, second] = all('input').filter(control => control.type === 'checkbox');
  const [history, branch] = all('select');
  assert.deepEqual([first.checked, second.checked], [true, false]);
  first.checked = false;
  await first.emit('change');
  assert.equal(history.value, 'later');
  first.checked = true;
  await first.emit('change');
  assert.equal(history.value, 'optional');
  branch.value = 'reserve';
  await branch.emit('change');
  second.checked = true;
  await second.emit('change');
  assert.equal(branch.value, 'required');
  assert.ok(graph('首版').some(row => row['data-system'] === 'route'));
  second.checked = false;
  await second.emit('change');
  assert.equal(branch.value, 'reserve');
  const text = field('设计全文 · 结果回顾');
  assert.equal(text.hidden, true);
  await all('button', '修改')[0].emit();
  assert.equal(text.hidden, false);
  text.value = '临时文字';
  await text.emit('input');
  await all('button', '还原原文')[0].emit();
  assert.equal(text.value, board.proposal.items[0].design);
  text.value = '仅对照自己选出的两次记录';
  await text.emit('input');
  await click('完成修改');
  assert.equal(text.hidden, true);
  assert.equal(all('p', text.value)[0].hidden, false);
  await all('button', '删除')[0].emit();
  assert.ok(history.hidden);
  assert.equal(history.value, 'reject');
  assert.equal(first.checked, false);
  await click('恢复');
  assert.equal(history.value, 'optional');
  assert.equal(text.value, '仅对照自己选出的两次记录');
  await all('button', '删除')[1].emit();
  await mount();
  assert.deepEqual(service.board.draft.edits, [
    { id: 'history', scope: 'optional', adjustment: text.value }, { id: 'branch', scope: 'reject' },
  ]);
  assert.ok(!calls.some(row => row.name === 'confirm_product_expansion'));
  await click('确认拓展范围');
  assert.deepEqual(calls.at(-1).choices, [
    { id: 'history', scope: 'optional', adjustment: text.value }, { id: 'branch', scope: 'reject' },
  ]);
  assert.equal(all('button', '删除').length + all('button', '修改').length + all('button', '恢复').length, 0);
  assert.ok(!all('input').some(control => control.type === 'checkbox'));
});

test('删除前置设计会阻止确认，重新打开可恢复改写，最终删除不将原文或改写交付', async () => {
  const board = review(false);
  board.proposal.items[1].requires = ['history'];
  board.proposal.items[1].plans.standard = 'optional';
  const card = view(board);
  await card.mount();
  await card.all('button', '修改')[0].emit();
  const text = card.field('设计全文 · 结果回顾');
  text.value = '草稿中的临时对照';
  await text.emit('input');
  await card.all('button', '删除')[0].emit();
  assert.ok(card.all('button', '确认拓展范围')[0].disabled);
  await card.mount();
  const next = view(card.service.board);
  await next.mount();
  assert.ok(next.all('button', '确认拓展范围')[0].disabled);
  await next.click('恢复');
  assert.equal(next.field('设计全文 · 结果回顾').value, text.value);
  assert.equal(next.all('button', '确认拓展范围')[0].disabled, false);
  await next.all('button', '删除')[1].emit();
  await next.all('button', '删除')[0].emit();
  await next.click('确认拓展范围');
  assert.deepEqual(next.calls.at(-1).choices, [{ id: 'history', scope: 'reject' }, { id: 'branch', scope: 'reject' }]);
  assert.deepEqual(next.service.board.scope.optional, []);
});

test('大规模分批审阅，深树、密集联动与候选均按页挂载，跨页互斥与改写不丢失', async () => {
  const board = review();
  const { items, systems } = board.proposal;
  for (let index = 2; index < 202; index++) {
    const id = 's' + index;
    systems[0].links.push({ to: id, label: '传递' + index });
    systems.push({ id, existing: false, title: '系统' + index, links: [], flow: ['输入' + index, '输出' + index] });
    items.push({ ...items[0], id: 'i' + index, title: '候选' + index, systemId: id, branch: { ...items[0].branch, parentId: items.at(-1).id } });
  }
  items[8].relations = [{ type: 'exclusive', to: 'history', reason: '不能同时采用两种面板' }];
  const { mount, all, click, field, toggle, graph, calls, service } = view(board);
  await mount();
  assert.equal(all('select').length, 8);
  assert.equal(graph('完整愿景').filter((entry) => entry.className === 'expansion-edge').length, 8);
  assert.equal(all('ol').length, 1);
  await click('完整愿景联动图下一页');
  const vertex = graph('完整愿景').find((entry) => entry['data-system'] === 's9');
  await vertex.emit();
  assert.equal(graph('完整愿景').filter((entry) => entry.className === 'expansion-edge').length, 1);
  await toggle('设计拓展树');
  await click('设计树下一页');
  assert.equal(all('div').filter((entry) => entry.className === 'expansion-tree').length, 8);
  assert.equal(all('span', '反馈 · 第 9 层 · 系统8').length, 1);
  const confirm = all('button', '确认拓展范围')[0];
  assert.equal(confirm.disabled, true);
  await click('确认拓展范围');
  assert.equal(calls.length, 1);
  const text = field('设计全文 · 结果回顾');
  text.value = '首批保留';
  await text.emit('input');
  await click('候选下一页');
  assert.ok(!field('设计全文 · 结果回顾'));
  assert.match(all('p').find((entry) => entry.textContent.includes('互斥')).textContent, /候选8/);
  const eighth = all('select')[0];
  eighth.value = 'reserve';
  await eighth.emit('change');
  assert.equal(confirm.disabled, false);
  await click('候选上一页');
  assert.equal(field('设计全文 · 结果回顾').value, '首批保留');
  await click('i7 → 候选8（i8）');
  assert.equal(all('select').length, 1);
  assert.equal(all('select')[0].value, 'reserve');
  await click('确认拓展范围');
  assert.equal(calls.at(-1).choices.length, 202);
  assert.equal(service.board.decision.choices[0].adjustment, '首批保留');
  assert.equal(service.board.decision.choices[8].scope, 'reserve');
});

test('草稿串行写入，确认等待最后一版，过期回执不覆盖编辑', async () => {
  const { mount, all, service, click, field, calls } = view(review());
  await mount();
  const { promise, resolve } = Promise.withResolvers();
  const started = Promise.withResolvers();
  service.beforeSave = () => { started.resolve(); return promise; };
  const first = all('select')[0];
  first.value = 'later';
  await first.emit('change');
  await started.promise;
  const text = field('设计全文 · 结果回顾');
  text.value = '保存过程中继续改写';
  await text.emit('input');
  const confirming = click('确认拓展范围');
  assert.equal(calls.length, 2);
  resolve();
  await confirming;
  assert.deepEqual(calls.slice(1).map(({ name, draftVersion }) => [name, draftVersion]), [
    ['save_product_expansion_draft', 'd0'], ['save_product_expansion_draft', 'd1'], ['confirm_product_expansion', 'd2'],
  ]);
  assert.equal(calls.at(-1).choices[0].adjustment, text.value);
  service.board = review();
  await mount();
  const current = field('设计全文 · 结果回顾');
  current.value = '不可丢弃';
  await current.emit('input');
  service.board = { ...review(), draftVersion: 'd3', draft: { edits: [{ id: 'branch', scope: 'reject' }] } };
  await click('确认拓展范围');
  assert.equal(calls.at(-1).name, 'save_product_expansion_draft');
  assert.equal(field('设计全文 · 结果回顾').value, '不可丢弃');
  await click('放弃本地编辑并重新读取');
  assert.equal(all('select')[1].value, 'reject');
  assert.notEqual(field('设计全文 · 结果回顾').value, '不可丢弃');
});

test('本机连续改写只提交最终文字，复制分支指令后重开仍保留草稿，恢复原文可清空草稿', async () => {
  const local = { localHost: true, sendFeedback: assert.fail };
  const { mount, service, click, field, calls, toggle, window } = view(review(), local);
  const copied = [];
  window.navigator = { clipboard: { writeText: (text) => copied.push(text) } };
  await mount();
  const text = field('设计全文 · 结果回顾');
  for (let i = 0; i < 100; i++) {
    text.value = '自定义回顾方式' + i;
    await text.emit('input');
  }
  await toggle('单独拓展 · 结果回顾');
  await click('探索替代方案');
  await click('复制交接指令');
  assert.equal(calls.filter(({ name }) => name === 'save_product_expansion_draft').length, 1);
  assert.equal(service.board.draft.edits[0].adjustment, '自定义回顾方式99');
  assert.doesNotMatch(copied[0], /自定义回顾方式/);
  assert.ok(copied[0].startsWith(service.board.instruction));
  assert.deepEqual(JSON.parse(copied[0].split('\n').at(-1)), {
    targetType: 'item', targetId: 'history', action: '探索替代方案', version: 'v2', draftVersion: 'd1',
  });
  const restored = view({ ...service.board, version: 'v3' }, local);
  await restored.mount();
  const reopened = restored.field('设计全文 · 结果回顾');
  assert.equal(reopened.value, text.value);
  reopened.value = '';
  await reopened.emit('input');
  await restored.click('确认拓展范围');
  assert.equal(restored.service.board.draft.edits[0].adjustment, '');
  assert.equal(restored.calls.at(-1).name, 'save_product_expansion_draft');
  const original = restored.field('设计全文 · 结果回顾');
  original.value = restored.service.board.proposal.items[0].design;
  await original.emit('input');
  await restored.click('确认拓展范围');
  assert.deepEqual(restored.calls.at(-2).draft, { edits: [] });
  assert.equal(restored.calls.at(-1).draftVersion, 'd3');
  assert.equal(restored.service.board.status, 'confirmed');
});

test('批量调整按系统覆盖跨页条目，重开工坊后保持去向和改写，交接校验草稿版本', async () => {
  const board = review(false);
  const { items } = board.proposal;
  for (let i = 0; i < 25; i++) items.push({ ...items[0], id: 'report' + i, title: '回顾候选' + i });
  const { mount, toggle, click, service, field, calls } = view(board);
  await mount();
  await click('候选下一页');
  const text = field('设计全文 · 回顾候选8');
  text.value = '新方案保留跨页改写';
  await text.emit('input');
  await toggle('回顾系统 · ');
  await toggle('批量调整本系统范围');
  await click('全部设为后续版本');
  await mount();
  const stored = service.board;
  assert.equal(stored.draft.edits.length, 26);
  assert.ok(stored.draft.edits.every(({ id, scope }) => id !== 'branch' && scope === 'later'));
  assert.equal(stored.draft.edits.find(({ id }) => id === 'report8').adjustment, text.value);
  assert.equal(calls.at(-2).version, stored.version);
  assert.equal(calls.at(-2).draftVersion, 'd0');
  assert.equal(stored.draftVersion, 'd1');
  const sent = [];
  const reopened = view(stored, {
    /** 只记录实际交接，过期版本不能触发发送。 */
    async sendFeedback(raw, field, text) { sent.push(text); },
  });
  await reopened.mount();
  await reopened.click('候选下一页');
  assert.equal(reopened.field('设计全文 · 回顾候选8').value, text.value);
  assert.ok(reopened.all('select').every(({ value }) => value === 'later'));
  await reopened.click('继续拓展');
  assert.equal(sent.length, 1);
  assert.ok(sent[0].startsWith(stored.instruction));
  assert.deepEqual(reopened.service.board.draft, stored.draft);
  await reopened.click('再次补充');
  reopened.service.board = { ...stored, draftVersion: 'd2' };
  await reopened.click('继续拓展');
  assert.equal(sent.length, 1);
  assert.ok(reopened.all('p').some(({ textContent }) => textContent.includes('未发送。请先刷新')));
});
