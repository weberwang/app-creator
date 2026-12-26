import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { expansionProposal } from './product-expansion-fixture.mjs';
import { expansionGraphs } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-graphs.mjs';
import { selectedSystems } from '../../skills/app-workflow-control/scripts/runtime/product-system-flow.mjs';

// 与工坊装配顺序一致，实际执行画布、投影和交互，避免用图的模拟实现掩盖接口偏差。
const [plan, ...assets] = await Promise.all(['-plan.mjs', '-canvas.js', '-selection.js', '.js'].map(suffix =>
  readFile(new URL('../../skills/app-workflow-control/assets/workshop-expansion' + suffix, import.meta.url), 'utf8')));
const script = ['(() => {\n' + plan.replaceAll('export function ', 'function ') + '\nwindow.expansionPlan = expansionPlan;})();',
  ...assets].join('\n;\n');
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
  return { sourceId: missing.sourceId, status: 'review', game, proposal, audit: { verdict: 'pass' },
    version: 'v2', instruction: '请重新评估项目', draftVersion: 'd0', draft: { edits: [] } };
}

/** 服务端仅投影用户可见的设计和图，不能依赖规划过程或完整分支字段。 */
function project(board) {
  if (!board.proposal || board.graphs) return board;
  const { flow, systems, recommended, plans, items } = board.proposal;
  return { ...board, graphs: expansionGraphs(board.proposal), proposal: {
    flow, systems, recommended, plans: plans.map(({ id, title, summary }) => ({ id, title, summary })),
    items: items.map(({ assessment, cost, risk, moduleIds, verification, parameters, assets, branch, ...item }) =>
      ({ ...item, branch: { parentId: branch.parentId } })),
  } };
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
    if (name === 'read_product_expansion') return project(await service.board);
    if (name === 'save_product_expansion_draft') {
      if (service.beforeSave) await service.beforeSave();
      const { version, draftVersion } = service.board;
      if (version !== args.version || draftVersion !== args.draftVersion) throw new Error('草稿已更新');
      if (service.draftFailure) throw new Error(service.draftFailure);
      const result = { draft: structuredClone(args.draft), draftVersion: 'd' + (Number(draftVersion.slice(1)) + 1) };
      result.instruction = result.draft.request ? '请读取分支请求并独立复审' : '请重新评估项目';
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
    return project(service.board);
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
  /** 只触发唯一的同名按钮，画布节点也支持无障碍标签。 */
  function click(text) {
    const buttons = all('button').filter(control => control.textContent === text || control['aria-label'] === text);
    assert.equal(buttons.length, 1, text + ' · ' + content().slice(0, 350));
    return buttons[0].emit();
  }
  /** 通过可读文案操作下拉菜单。 */
  function pick(title, label) {
    const menu = all('select').find(entry => entry['aria-label'] === title);
    const option = menu?.children.find(entry => entry.textContent.includes(label));
    assert.ok(option, title + ' · ' + label);
    menu.value = option.value;
    return menu.emit('change');
  }
  /** 直接核对稳定字段引用，避免依赖具体排版。 */
  function field(label) { return all('textarea').find(item => item['aria-label'] === label); }
  /** 提取卡中所有文案，包含隐藏区域，防止源码或内部编号混入。 */
  function content() { return nodes().map(entry => entry.textContent).join(' '); }
  /** 读取真实画布挂载的节点标记。 */
  function card(label) {
    return all('div').find(entry => entry.className === 'expansion-canvas-card' && entry.children[0].textContent === label);
  }
  /** 从总览进入设计全文编辑。 */
  async function editor() {
    await click('查看结果回顾详情');
    await click('修改设计');
    return field('设计全文 · 结果回顾');
  }
  return { service, calls, root, mount, all, click, field, rawRequest, window, nodes, card, pick, content, editor };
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
  assert.equal(all('h3', '产品拓展总览').length, 1);
  assert.deepEqual(calls, [{ name: 'read_product_expansion', ...scope },
    { name: 'read_product_expansion', ...scope, workItemPath: 'other.json' }]);
  await mount(null);
  assert.equal(root.children.length, 0);
});

test('未就绪只展示简短状态和继续入口，阶段内部材料及过期指令均不渲染', async () => {
  const sent = [];
  const { mount, service, click, all, content } = view(missing, {
    /** 接收实际请求，确保隐藏文字仍能交给宿主。 */
    async sendFeedback(raw, field, text) { sent.push(text); },
  });
  for (const status of ['missing', 'exploring', 'blind', 'auditing', 'ready']) {
    service.board = { ...missing, status, reworkReason: '内部诊断', progress: { label: '步骤材料' },
      audit: { verdict: 'revise', reviewer: '审查人', summary: '内部反例' } };
    await mount();
    assert.doesNotMatch(content(), /内部|步骤材料|审查|评估|请分析项目|JSON|方向详情/);
    assert.equal(all('button').length, 2);
    await click('继续拓展');
    assert.equal(sent.at(-1), missing.instruction);
  }
  assert.equal(sent.length, 5);
  service.board = { ...review(), audit: { verdict: 'revise' } };
  await mount();
  assert.equal(all('nav').length, 0);
  assert.equal(all('button', '确认首版范围').length, 0);
});

test('默认只挂总览，方向逐层下钻与返回，联动和愿景分别切图，不产生草稿', async () => {
  const { mount, click, pick, content, all, card, calls } = view(review());
  await mount();
  assert.equal(all('h2', '阶段 2.5 产品全景拓展与首版规划').length, 1);
  assert.equal(all('h3', '产品拓展总览').length, 1);
  assert.equal(all('div').filter(entry => entry.className === 'expansion-canvas').length, 1);
  assert.equal(card('结果回顾')['data-scope'], 'optional');
  assert.equal(card('结果回顾')['data-selected'], undefined);
  assert.equal(card('增加分支'), undefined);
  assert.doesNotMatch(content(), /从结果页打开|内部|审查|推演|评分|history|branch|report|请重新评估项目|JSON|flowchart/);
  await click('打开结果回顾');
  assert.equal(all('h3', '结果回顾').length, 1);
  assert.ok(card('增加分支'));
  await click('打开增加分支');
  assert.equal(all('h3', '增加分支').length, 1);
  await click('方向详情');
  assert.match(content(), /提供两条路线/);
  await click('返回上一级');
  assert.equal(all('h3', '结果回顾').length, 1);
  await click('返回上一级');
  assert.equal(all('h3', '产品拓展总览').length, 1);
  await click('系统联动');
  assert.ok(card('回顾系统'));
  await pick('切换图', '路线系统');
  assert.ok(card('路线系统'));
  await click('产品愿景');
  await pick('切换图', '自由编排');
  assert.equal(all('h3', '自由编排').length, 1);
  assert.ok(card('提出自定义挑战'));
  assert.equal(calls.length, 1);
});

test('三档仅预览，相对我的选择显示增减与子项差异，应用与撤销更改真实首版', async () => {
  const { mount, click, pick, content, calls, card, service } = view(review());
  await mount();
  await click('精简验证版');
  assert.equal(card('结果回顾')['data-delta'], 'remove');
  assert.match(content(), /减少 1 项/);
  await click('标准首发版');
  assert.match(content(), /新增 0 项，减少 0 项，调整 0 项/);
  await click('丰富内容版');
  assert.match(content(), /新增 1 项，减少 0 项，调整 1 项/);
  assert.equal(card('结果回顾')['data-delta'], 'change');
  await pick('查看差异', '增加分支');
  assert.equal(card('增加分支')['data-delta'], 'add');
  await click('返回上一级');
  assert.equal(calls.length, 1);
  await click('应用为基础版');
  assert.match(content(), /丰富内容版 · 首版 2 项/);
  assert.match(content(), /重新试玩/);
  await click('撤销上一步');
  assert.match(content(), /标准首发版 · 首版 1 项/);
  assert.doesNotMatch(content(), /重新试玩/);
  await click('精简验证版');
  await click('应用为基础版');
  assert.equal(card('结果回顾'), undefined);
  await mount();
  assert.deepEqual(service.board.draft, { plan: 'lean', edits: [] });
});

test('改写和明确排除在换档与提案改序后保留，旧路径失效，确认失败可重试且签署后只读', async () => {
  const { mount, click, service, editor, content, card, all, calls } = view(review());
  await mount();
  const text = await editor();
  text.value = '<img src=custom>';
  await text.emit('input');
  await click('完成修改');
  assert.equal(all('img').length, 0);
  assert.equal(card('结果回顾')['data-invalid'], 'true');
  await click('系统联动');
  assert.equal(card('回顾系统')['data-invalid'], 'true');
  assert.equal(all('span', '传递结果').length + all('span', '再次尝试').length, 0);
  await click('拓展方向');
  await click('查看增加分支详情');
  await click('不采用');
  await click('丰富内容版');
  await click('应用为基础版');
  await mount();
  assert.deepEqual(service.board.draft, { plan: 'rich', edits: [
    { id: 'history', adjustment: text.value, scope: 'optional' }, { id: 'branch', scope: 'reject' },
  ] });
  const next = review();
  next.proposal.items.reverse();
  service.board = { ...service.board, version: 'v3', proposal: next.proposal };
  await mount();
  assert.equal(card('结果回顾')['data-scope'], 'optional');
  await click('查看结果回顾详情');
  assert.match(content(), /<img src=custom>/);
  await click('我的选择');
  service.failure = '内部报错 history';
  await click('确认首版范围');
  assert.doesNotMatch(content(), /内部报错|history/);
  assert.equal(all('button', '确认首版范围').length, 1);
  service.failure = '';
  await Promise.all([click('确认首版范围'), click('确认首版范围')]);
  assert.equal(calls.filter(row => row.name === 'confirm_product_expansion').length, 2);
  assert.deepEqual(calls.at(-1).choices, [{ id: 'branch', scope: 'reject' }, { id: 'history', scope: 'optional', adjustment: text.value }]);
  await click('查看结果回顾详情');
  assert.match(content(), /<img src=custom>/);
  assert.doesNotMatch(content(), /继续深入拓展|修改设计|重新设计该方向/);
  await click('精简验证版');
  assert.equal(all('button', '应用为基础版').length, 0);
  await click('我的选择');
  assert.equal(all('button', '确认首版范围').length, 0);
});

test('批量覆盖整棵深树，单个后代可以独立改回首版，后代不会随父项消失', async () => {
  const board = review(false);
  const { items } = board.proposal;
  for (let i = 2; i <= 201; i++) items.push({ ...items[0], id: 'child' + i, title: '衍生设计' + i,
    branch: { ...items[0].branch, parentId: items.at(-1).id } });
  const { mount, click, pick, all, service, calls, content, card } = view(board);
  await mount();
  assert.equal(all('div').filter(entry => entry.className === 'expansion-canvas-card').length, 2);
  await click('查看结果回顾详情');
  const [include] = all('input');
  include.checked = true;
  await include.emit('change');
  await click('仅预留');
  await mount();
  assert.equal(service.board.draft.edits.length, 202);
  assert.ok(service.board.draft.edits.every(edit => edit.scope === 'reserve'));
  await click('我的选择');
  await pick('查看全部取舍', '增加分支');
  await click('首版可选');
  await click('我的选择');
  assert.ok(card('增加分支'));
  assert.equal(card('结果回顾'), undefined);
  assert.match(content(), /重新验证原型/);
  await click('确认首版范围');
  assert.equal(calls.at(-1).choices.length, 202);
  assert.equal(calls.at(-1).choices[1].scope, 'optional');
  assert.equal(calls.at(-1).choices.at(-1).scope, 'reserve');
  assert.equal(service.board.status, 'replay');
  assert.equal(all('button', '重新设计该方向').length, 0);
});

test('依赖和单向互斥阻止确认，可定位两端且不会自动补项，可选允许依赖可选', async () => {
  const board = review();
  board.proposal.items[1].requires = ['history'];
  const { mount, click, card, all, calls, content } = view(board);
  await mount();
  await click('拓展方向');
  await click('查看增加分支详情');
  await click('纳入首版');
  assert.equal(card('结果回顾')['data-scope'], 'optional');
  await click('我的选择');
  assert.ok(all('button', '确认首版范围')[0].disabled);
  assert.match(content(), /「增加分支」依赖「结果回顾」/);
  await click('确认首版范围');
  assert.ok(calls.every(entry => entry.name !== 'confirm_product_expansion'));
  await click('定位 · 结果回顾');
  await click('不采用');
  assert.equal(card('增加分支')['data-scope'], 'required');
  await click('定位 · 增加分支');
  await click('首版可选');
  await click('定位 · 结果回顾');
  await click('首版可选');
  await click('我的选择');
  assert.equal(all('button', '确认首版范围')[0].disabled, false);
  await click('确认首版范围');
  assert.deepEqual(calls.at(-1).choices, [{ id: 'history', scope: 'optional' }, { id: 'branch', scope: 'optional' }]);
  const conflict = review();
  conflict.proposal.items[1].relations = [{ type: 'exclusive', to: 'history', reason: '互斥' }];
  conflict.proposal.items[1].plans.standard = 'required';
  const second = view(conflict);
  await second.mount();
  await second.click('我的选择');
  assert.ok(second.all('button', '确认首版范围')[0].disabled);
  assert.match(second.content(), /互斥/);
  await second.click('定位 · 增加分支');
  await second.click('后续版本');
  assert.doesNotMatch(second.content(), /互斥，请仅保留/);
  await second.click('我的选择');
  assert.equal(second.all('button', '确认首版范围')[0].disabled, false);
});

test('签署保持原范围不会交付已排除的改写，宿主交接失败仅重试消息', async () => {
  const sent = [];
  const { mount, click, calls, editor, field, all } = view(review(), {
    /** 首次未收到回执，第二次成功。 */
    async sendFeedback(raw, field, text) {
      sent.push({ field, text });
      if (sent.length === 1) return { isError: true };
    },
  });
  await mount();
  const text = await editor();
  text.value = '取消的改写';
  await text.emit('input');
  await click('我的选择');
  await click('保持原范围，不新增');
  await click('确认首版范围');
  assert.deepEqual(calls.at(-1).choices, [{ id: 'history', scope: 'reject' }, { id: 'branch', scope: 'reject' }]);
  assert.equal(sent.length, 0);
  await click('交给 Codex 继续');
  await click('交给 Codex 继续');
  assert.equal(calls.filter(row => row.name === 'confirm_product_expansion').length, 1);
  assert.equal(sent[1].field, field('拓展决定交接'));
  assert.equal(sent[1].field['data-workshop-attachments'], 'isolated');
  assert.equal(sent[1].text, '请继续');
  assert.equal(all('button', '交给 Codex 继续').length, 0);
});

test('未新增方向也可以确认空选择', async () => {
  const board = review(false);
  board.proposal.items = [];
  board.proposal.systems = [{ ...board.proposal.systems[0], links: [] }];
  const { mount, click, all, calls } = view(board);
  await mount();
  assert.equal(all('button', '拓展方向').length, 0);
  await click('我的选择');
  await click('确认首版范围');
  assert.deepEqual(calls.at(-1).choices, []);
});

test('宿主分支请求保留独立附件和草稿，过期拒绝发送，换源清空旧材料', async () => {
  const sent = [];
  const { mount, click, content, field, editor, service, calls, rawRequest } = view(review(), {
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
  const text = await editor();
  text.value = '私有草稿'.repeat(1000);
  await text.emit('input');
  await click('完成修改');
  await click('继续深入拓展');
  const extra = field('拓展补充说明');
  assert.equal(extra['data-workshop-attachments'], 'isolated');
  extra.file = '附件.png';
  const note = '想法"\n另起一行';
  extra.value = note;
  await click('我的选择');
  await click('确认首版范围');
  assert.equal(calls.at(-1).name, 'save_product_expansion_draft');
  assert.equal(service.board.draft.edits[0].adjustment, text.value);
  await Promise.all([click('发送分支请求'), click('发送分支请求')]);
  assert.equal(sent.length, 1);
  assert.equal(extra.file, '附件.png');
  assert.doesNotMatch(content(), /history|branch|JSON|请重新评估项目/);
  await click('发送分支请求');
  assert.equal(sent[1].raw, rawRequest);
  assert.equal(sent[1].field, extra);
  assert.deepEqual(service.board.draft.request, { targetType: 'item', targetId: 'history', action: '继续拓展', note });
  assert.doesNotMatch(sent[1].text, /history|targetId|JSON|draftVersion|私有草稿/);
  assert.doesNotMatch(sent[1].text, /私有草稿/);
  assert.doesNotMatch(JSON.stringify(calls), /附件.png/);
  await click('系统联动');
  await click('查看回顾系统详情');
  await click('重新设计该方向');
  await click('发送分支请求');
  assert.deepEqual(service.board.draft.request, { targetType: 'system', targetId: 'report', action: '重新设计' });
  assert.doesNotMatch(sent[2].text, /report|targetId|JSON|draftVersion/);
  await click('再次补充');
  extra.value = '旧稿资料';
  service.board = { ...service.board, draftVersion: 'd2' };
  await click('请求重新评估');
  assert.equal(sent.length, 3);
  assert.match(content(), /拓展内容已更新/);
  service.board = { ...review(), sourceId: 'another-version' };
  await mount();
  assert.equal(field('拓展补充说明').value, '');
  assert.notEqual(field('拓展补充说明'), extra);
});

test('本机只复制最新分支指令，不预览机器数据，连续输入合并且空稿禁止确认', async () => {
  const local = { localHost: true, sendFeedback: assert.fail };
  const { mount, service, click, field, calls, window, content, editor } = view(review(), local);
  const copied = [];
  window.navigator = { clipboard: { writeText: text => copied.push(text) } };
  await mount();
  const text = await editor();
  for (let i = 0; i < 100; i++) {
    text.value = '自定义回顾方式' + i;
    await text.emit('input');
  }
  await click('完成修改');
  await click('重新设计该方向');
  assert.equal(field('拓展补充说明')['data-workshop-attachments'], undefined);
  await click('复制分支请求');
  assert.equal(calls.filter(row => row.name === 'save_product_expansion_draft').length, 2);
  assert.equal(service.board.draft.edits[0].adjustment, '自定义回顾方式99');
  assert.ok(copied[0].startsWith(service.board.instruction));
  assert.doesNotMatch(copied[0], /自定义回顾方式/);
  assert.doesNotMatch(content(), /history|branch|targetId|请重新评估项目|JSON/);
  assert.doesNotMatch(copied[0], /history|targetId|JSON|draftVersion/);
  assert.deepEqual(service.board.draft.request, { targetType: 'item', targetId: 'history', action: '重新设计' });
  const restored = view({ ...service.board, version: 'v3' }, local);
  service.board = { ...service.board, version: 'v4' };
  await click('复制分支请求');
  assert.equal(copied.length, 1);
  await restored.mount();
  await restored.click('取消分支请求');
  const reopened = await restored.editor();
  assert.equal(reopened.value, text.value);
  reopened.value = '';
  await reopened.emit('input');
  await restored.click('我的选择');
  await restored.mount();
  assert.equal(restored.service.board.draft.edits[0].adjustment, '');
  assert.ok(restored.all('button', '确认首版范围')[0].disabled);
  await restored.click('定位 · 结果回顾');
  await restored.click('修改设计');
  await restored.click('还原原文');
  await restored.click('我的选择');
  await restored.click('确认首版范围');
  assert.deepEqual(restored.calls.at(-2).draft, { edits: [] });
  assert.equal(restored.calls.at(-1).draftVersion, 'd5');
  assert.equal(restored.service.board.status, 'confirmed');
});

test('草稿串行写入，确认等待最后一版，过期回执不覆盖编辑', async () => {
  const { mount, service, click, field, calls, editor, content } = view(review());
  await mount();
  const { promise, resolve } = Promise.withResolvers();
  const started = Promise.withResolvers();
  service.beforeSave = () => { started.resolve(); return promise; };
  await click('查看结果回顾详情');
  await click('后续版本');
  await started.promise;
  await click('修改设计');
  const text = field('设计全文 · 结果回顾');
  text.value = '保存过程中继续改写';
  await text.emit('input');
  await click('我的选择');
  const confirming = click('确认首版范围');
  assert.equal(calls.length, 2);
  resolve();
  await confirming;
  assert.deepEqual(calls.slice(1).map(({ name, draftVersion }) => [name, draftVersion]), [
    ['save_product_expansion_draft', 'd0'], ['save_product_expansion_draft', 'd1'], ['confirm_product_expansion', 'd2'],
  ]);
  assert.equal(calls.at(-1).choices[0].adjustment, text.value);
  service.board = review();
  await mount();
  const current = await editor();
  current.value = '不可丢弃';
  await current.emit('input');
  service.board = { ...review(), draftVersion: 'd3', draft: { edits: [{ id: 'branch', scope: 'reject' }] } };
  await click('刷新拓展');
  assert.equal(calls.at(-1).name, 'save_product_expansion_draft');
  assert.equal(field('设计全文 · 结果回顾').value, '不可丢弃');
  await click('放弃本地编辑并重新读取');
  await click('我的选择');
  assert.match(content(), /不采用 · 增加分支/);
  assert.doesNotMatch(content(), /不可丢弃/);
});
