import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { advanceExpansion, expansionState } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';

const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-expansion.js', import.meta.url), 'utf8');
const current = { projectId: 'game', path: 'project.json', type: 'PROJECT', stageId: 'requirements-scope', state: 'ACTIVE' };
const scope = { projectPath: 'D:/game', projectId: current.projectId, workItemPath: current.path };
const source = { identity: 'a'.repeat(64), product: { sha256: 'c'.repeat(64) }, game: true };
const input = '锁链锁住，倒计时\n锁定方向';

/** 在真实的版本校验和草稿规则上驱动界面，覆盖跨组依赖、乱序父子和核心冲突。 */
function review() {
  const request = advanceExpansion(source, undefined, {
    action: 'request', version: expansionState(source).version, request: { mode: 'input', text: input },
  });
  return advanceExpansion(source, request, {
    action: 'generate', version: expansionState(source, request).version,
    groups: [{ id: 'lock', title: '机关' }, { id: 'time', title: '时间' }],
    ideas: [
      { id: 'unlock', groupId: 'lock', parentId: 'chain', source: 'ai', title: '计时解锁', description: '在时限内解开机关。', requires: ['timer'] },
      { id: 'chain', groupId: 'lock', source: 'user', title: '锁链锁住', description: '限制移动。' },
      { id: 'timer', groupId: 'time', source: 'user', title: '倒计时', description: '时间耗尽时结束。', selected: false },
      { id: 'exit', groupId: 'time', source: 'ai', title: '自动过关', description: '倒计时结束即过关。', conflict: '原规则需要手动解谜。' },
    ],
  });
}

/** 模拟编辑器用到的表单与事件，不启动服务或浏览器。 */
function element(tag) {
  const handlers = new Map();
  return {
    tag, children: [], value: '',
    /** 记录层级缩进变量。 */
    style: { setProperty(name, value) { this[name] = value; } },
    /** 保留无障碍标签和附件标识。 */
    setAttribute(name, value) { this[name] = value; },
    /** 追加子节点。 */
    append(...items) { this.children.push(...items); },
    /** 替换后不再查询旧节点。 */
    replaceChildren(...items) { this.children = items; },
    /** 同一事件可有多个处理器。 */
    addEventListener(type, handler) { handlers.set(type, [...(handlers.get(type) || []), handler]); },
    /** 模拟真实禁用控件，不触发写入；返回处理结果以等待异步操作。 */
    emit(type = 'click') {
      if (this.disabled) return;
      return Promise.all([this['on' + type]?.(), ...(handlers.get(type) || []).map(handler => handler())]);
    },
  };
}

/** 宿主只负责映射工具调用和消息，版本、依赖、生成及用户修改均走真实运行时。 */
function view(record, client = {}) {
  const window = { workshopCardClient: client };
  const root = element('root');
  const calls = [];
  const service = { record, source };
  runInNewContext(script, { window, document: { createElement: element }, setTimeout, clearTimeout });

  /** 模拟工坊短指令，禁止夹带用户原文或技术编号。 */
  function board() {
    const state = expansionState(service.source, service.record);
    const instruction = state.request ? '请读取本轮创意请求' : state.status === 'confirmed' ? '请继续下一步' : '';
    return structuredClone({ ...state, instruction });
  }

  /** 按工具名调整请求外层结构，保留未经改写的输入用于核对。 */
  async function callTool(name, raw) {
    const args = structuredClone(raw);
    calls.push({ name, ...args });
    if (name === 'read_product_expansion') return service.beforeRead ? service.beforeRead(board()) : board();
    if (service.beforeWrite) await service.beforeWrite(name);
    if (service.failure) throw new Error(service.failure);
    const { version, request, draft, skip } = args;
    const action = {
      request_product_expansion: { action: 'request', request },
      reopen_product_expansion: { action: 'reopen' },
      save_product_expansion_draft: { action: 'draft', draft },
      confirm_product_expansion: { action: skip ? 'skip' : 'confirm', userMessageRef: '用户点击确认' },
    }[name];
    service.record = advanceExpansion(service.source, service.record, { version, ...action });
    return board();
  }
  /** 交接必须经过工坊客户端。 */
  function rawRequest() { throw new Error('不能直接发送'); }
  /** 复用同一根节点，模拟快照刷新与工作项切换。 */
  function mount(item = current) {
    return window.mountWorkshopExpansion({ root, callTool, rawRequest, projectPath: scope.projectPath, snapshot: { current: item } });
  }
  /** 默认只查询用户可见的控件，独立消息字段另外核对。 */
  function nodes(item = root, hidden = false) {
    if (item.hidden && !hidden) return [];
    return [item, ...item.children.flatMap(child => nodes(child, hidden))];
  }
  /** 按标签和文案查找当前控件。 */
  function all(tag, text) {
    return nodes().filter(item => item.tag === tag && (!text || item.textContent === text || item['aria-label'] === text));
  }
  /** 同名按钮应通过目标名称区分。 */
  function control(text) {
    const buttons = all('button', text);
    assert.equal(buttons.length, 1, text + ' · ' + content().slice(0, 350));
    return buttons[0];
  }
  /** 通过可见文字或无障碍名称触发操作。 */
  function click(text) { return control(text).emit(); }
  /** 读写原生输入框。 */
  function field(label) {
    const entry = nodes().find(item => item['aria-label'] === label && ['input', 'textarea', 'select'].includes(item.tag));
    assert.ok(entry, label + ' · ' + content().slice(0, 350));
    return entry;
  }
  /** 连续输入只修改当前控件。 */
  function type(label, value) {
    const entry = field(label);
    entry.value = value;
    return entry.emit('input');
  }
  /** 通过真实选择事件更新单项和筛选条件。 */
  function check(label, checked) {
    const entry = field(label);
    assert.equal(entry.type, 'checkbox');
    entry.checked = checked;
    return entry.emit('change');
  }
  /** 检查所有可见文案，不根据截图判断显示效果。 */
  function content() { return nodes().map(entry => entry.textContent).join(' '); }
  return { service, calls, board, root, mount, all, click, control, field, check, type, rawRequest, window, nodes, content };
}

test('仅在途项目加载创意拓展，切换工作项后忽略迟到的旧快照', async () => {
  const { mount, root, calls, service, all } = view();
  for (const item of [null, { ...current, stageId: 'global-baseline' }, { ...current, state: 'COMPLETE' }, { ...current, state: 'BLOCKED' },
    { ...current, type: 'MODULE' }, { ...current, type: undefined, workItemType: 'MODULE' }]) {
    await mount(item);
    assert.equal(root.hidden, true);
    assert.equal(root.children.length, 0);
  }
  assert.equal(calls.length, 0);
  const late = Promise.withResolvers();
  service.beforeRead = () => late.promise;
  const first = mount({ ...current, type: undefined });
  service.beforeRead = undefined;
  service.record = review();
  await mount({ ...current, type: undefined, workItemType: 'PROJECT', path: 'other.json' });
  late.resolve(expansionState(source));
  await first;
  assert.equal(root.hidden, false);
  assert.equal(all('h2', '阶段 2 · 创意拓展').length, 1);
  assert.equal(all('h3', '机关').length, 1);
  assert.deepEqual(calls, [{ name: 'read_product_expansion', ...scope },
    { name: 'read_product_expansion', ...scope, workItemPath: 'other.json' }]);
  await mount(null);
  assert.equal(root.children.length, 0);
});

test('定位生效才开放入口，重开保留已选创意并明确清空后果', async () => {
  const { mount, root, click, service, field, content, board } = view(review());
  service.beforeRead = () => ({ status: 'inactive' });
  await mount();
  assert.equal(root.hidden, true);
  service.beforeRead = undefined;
  await mount();
  assert.equal(root.hidden, false);
  await click('确认选择');
  await click('补充创意');
  assert.equal(field('锁链锁住').checked, true);
  assert.match(content(), /清空已选创意并继续/);
  await click('清空已选创意并继续');
  assert.equal(board().skipped, true);
});

test('先登记多行输入再独立发送短指令，失败仅重试消息，等待时禁止覆盖且可取消', async () => {
  const sent = [];
  const { mount, service, calls, board, click, control, all, field, type, content, rawRequest } = view(undefined, {
    /** 首次模拟未收到回执。 */
    async sendFeedback(raw, target, text) {
      sent.push({ raw, target, text, request: board().request });
      if (sent.length === 1) return { isError: true };
    },
  });
  await mount();
  const prompt = field('输入关键词或一段描述');
  assert.equal(prompt.maxLength, 4000);
  assert.ok(prompt.rows > 1);
  assert.ok(control('开始拓展').disabled);
  await type('输入关键词或一段描述', '  ' + input + '  ');
  await mount();
  assert.equal(field('输入关键词或一段描述'), prompt);
  const first = board().version;
  const start = control('开始拓展');
  await Promise.all([start.emit(), start.emit()]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].raw, rawRequest);
  assert.equal(sent[0].target['data-workshop-attachments'], 'isolated');
  assert.equal(sent[0].text, '请读取本轮创意请求');
  assert.deepEqual(sent[0].request, { mode: 'input', text: input });
  assert.deepEqual(calls[2], { name: 'request_product_expansion', ...scope, version: first, request: sent[0].request });
  assert.match(content(), /未确认发送成功/);
  assert.doesNotMatch(content(), /锁链|请读取本轮|JSON|targetId|草稿版本|分析|推演|全景|审查/);
  assert.deepEqual(all('button').map(row => row.textContent), ['刷新拓展', '重试发送', '取消请求']);
  await click('重试发送');
  assert.equal(sent.length, 2);
  assert.equal(calls.filter(row => row.name === 'request_product_expansion').length, 1);
  const restored = view(service.record);
  await restored.mount();
  await restored.click('取消请求');
  assert.equal(restored.calls.at(-1).request, null);
  assert.equal(restored.field('输入关键词或一段描述').value, input);
  await click('取消请求');
  await click('帮我想创意');
  assert.deepEqual(board().request, { mode: 'free' });
  assert.equal(sent.length, 3);
});

test('分组按父子展示，折叠和筛选不落盘，全选只覆盖该组，依赖和核心冲突需明确处理', async () => {
  const { mount, click, check, control, all, field, calls, board, content } = view(review());
  await mount();
  assert.equal(all('summary', '更多操作 · 锁链锁住').length, 1);
  assert.deepEqual(all('strong').slice(0, 4).map(row => row.textContent), ['锁链锁住', '计时解锁', '倒计时', '自动过关']);
  assert.equal(field('锁链锁住').checked, true);
  assert.equal(field('计时解锁').checked, false);
  assert.doesNotMatch(content(), /lock|timer|chain|targetId|JSON|全景|档位|方案|评估/);
  await click('收起 · 机关');
  assert.equal(all('input', '锁链锁住').length, 0);
  await click('展开 · 机关');
  await check('仅看已选', true);
  assert.equal(all('h3', '时间').length, 0);
  assert.equal(all('input', '计时解锁').length, 0);
  await check('仅看已选', false);
  assert.equal(calls.length, 1);
  await click('全选 · 机关');
  assert.equal(field('倒计时').checked, false);
  assert.match(content(), /「计时解锁」需要先加入「倒计时」/);
  assert.ok(control('确认选择').disabled);
  await click('确认选择');
  assert.ok(calls.every(entry => entry.name !== 'confirm_product_expansion'));
  await click('取消当前项');
  assert.equal(field('计时解锁').checked, false);
  await click('全选 · 机关');
  await click('加入前置');
  assert.equal(field('倒计时').checked, true);
  await click('取消全选 · 机关');
  assert.equal(field('倒计时').checked, true);
  await check('自动过关', true);
  assert.match(content(), /原规则需要手动解谜。.*阶段 2 重新试玩/);
  assert.ok(control('确认选择').disabled);
  await click('取消当前项');
  assert.match(content(), /已选择 1 项/);
  await click('确认选择');
  assert.equal(board().status, 'confirmed');
  assert.deepEqual(board().scope.ideas.map(row => row.title), ['倒计时']);
  assert.doesNotMatch(content(), /自动过关|计时解锁|修改|删除|继续拓展|确认选择/);
  assert.equal(field('倒计时').disabled, true);
});

test('空清单和已有清单都没有独立添加入口，生成分组后可在组内输入', async () => {
  for (const record of [undefined, review()]) {
    const { mount, all } = view(record);
    await mount();
    assert.equal(all('button', '自己添加').length, 0);
    assert.equal(all('select').length, 0);
    assert.equal(all('textarea', '补充创意 · 机关').length, record ? 1 : 0);
  }
});

test('组内新增后仍可行内修改，编辑失败保留输入，删除父项提升子项且不删前置', async () => {
  const { mount, click, control, field, type, calls, board, service, content, all } = view(review());
  await mount();
  await type('补充创意 · 机关', '风向标');
  await click('添加并选中 · 机关');
  assert.deepEqual(calls.at(-1).draft, { edits: [], additions: [{ title: '风向标', groupId: 'lock' }] });
  assert.equal(field('风向标').checked, true);
  await click('修改 · 风向标');
  assert.equal(field('创意标题').maxLength, 60);
  assert.equal(field('一句说明').maxLength, 160);
  await type('一句说明', '   ');
  assert.ok(control('保存修改').disabled);
  await type('创意标题', '<img src=custom>');
  await type('一句说明', '只允许顺风移动。');
  service.failure = '内部错误 lock';
  await click('保存修改');
  assert.doesNotMatch(content(), /内部错误|lock/);
  assert.equal(field('创意标题').value, '<img src=custom>');
  service.failure = '';
  await click('保存修改');
  assert.match(content(), /<img src=custom>.*只允许顺风移动。/);
  assert.equal(all('img').length, 0);
  await click('删除 · 锁链锁住');
  assert.equal(board().ideas.find(row => row.id === 'unlock').parentId, undefined);
  assert.equal(field('计时解锁').checked, false);
  const before = calls.length;
  await click('删除 · 倒计时');
  assert.equal(calls.length, before);
  assert.match(content(), /计时解锁.*仍依赖.*倒计时/);
});

test('每组末尾可逐行添加并选中，折叠、编辑和保存失败不丢分组草稿', async () => {
  const { mount, click, check, field, type, board, service, all, calls, nodes } = view(review());
  await mount();
  const label = '补充创意 · 机关';
  const other = '补充创意 · 时间';
  const lines = ' 磁力锁 \n\n 密码锁 ';
  assert.ok(nodes().indexOf(field(label)) > nodes().indexOf(field('计时解锁')));
  assert.ok(nodes().indexOf(field(label)) < nodes().indexOf(field('倒计时')));
  await type(label, '   ');
  assert.equal(all('button', '添加并选中 · 机关').length, 0);
  await type(label, lines);
  await type(other, '延长时限');
  await click('收起 · 机关');
  assert.equal(all('textarea', label).length, 0);
  await click('展开 · 机关');
  await click('修改 · 锁链锁住');
  await click('取消');
  assert.equal(field(label).value, lines);
  service.failure = '写入失败';
  await click('添加并选中 · 机关');
  assert.equal(field(label).value, lines);
  service.failure = '';
  await check('仅看已选', true);
  await click('添加并选中 · 机关');
  assert.deepEqual(calls.at(-1).draft, { edits: [], additions: [
    { title: '磁力锁', groupId: 'lock' }, { title: '密码锁', groupId: 'lock' },
  ] });
  assert.equal(field(label).value, '');
  assert.equal(field('磁力锁').checked, true);
  assert.equal(field('密码锁').checked, true);
  assert.equal(field('仅看已选').checked, true);
  await check('仅看已选', false);
  assert.equal(field(other).value, '延长时限');
  await click('添加并选中 · 时间');
  await click('确认选择');
  assert.deepEqual(board().scope.ideas.slice(-3).map(row => [row.title, row.groupTitle]), [
    ['磁力锁', '机关'], ['密码锁', '机关'], ['延长时限', '时间'],
  ]);
  assert.equal(all('textarea', label).length, 0);
  assert.equal(calls.some(row => row.name === 'request_product_expansion'), false);
});

test('本组拓展支持长描述，取消还原目标组，生成后仅清空已提交的输入', async () => {
  const { mount, click, check, type, field, control, calls, service, board, all } = view(review());
  const label = '补充创意 · 时间';
  const text = '加入沙漏\n' + '限制每关延时次数。'.repeat(8);
  await mount();
  assert.equal(field(label).maxLength, 4000);
  await type('输入关键词或一段描述', '清单草稿');
  await type('补充创意 · 机关', '机关草稿');
  await type(label, '  ' + text + '  ');
  assert.ok(control('添加并选中 · 时间').disabled);
  await check('倒计时', true);
  await click('按输入拓展 · 时间');
  assert.deepEqual(calls.slice(-2).map(row => row.name), ['save_product_expansion_draft', 'request_product_expansion']);
  assert.deepEqual(board().request, { mode: 'group', targetId: 'time', text });
  assert.equal(all('textarea', label).length, 0);
  const restored = view(service.record);
  await restored.mount();
  await restored.click('取消请求');
  assert.equal(restored.field(label).value, text);
  await click('取消请求');
  assert.equal(field(label).value, text);
  await click('按输入拓展 · 时间');
  service.record = advanceExpansion(source, service.record, {
    action: 'generate', version: board().version, groups: [],
    ideas: [{ id: 'glass', groupId: 'time', title: '沙漏', description: '每关限用一次。', source: 'user' }],
  });
  await click('刷新拓展');
  assert.equal(field('沙漏').checked, true);
  assert.equal(field(label).value, '');
  assert.equal(field('补充创意 · 机关').value, '机关草稿');
  assert.equal(field('输入关键词或一段描述').value, '清单草稿');
});

test('本机只复制已保存的短指令，组、单项和更多请求互不覆盖，过期拒发', async () => {
  const local = { localHost: true, sendFeedback: assert.fail };
  const { mount, service, window, click, type, check, calls, board, content, all } = view(review(), local);
  const copied = [];
  window.navigator = { clipboard: { writeText: text => copied.push(text) } };
  await mount();
  await check('倒计时', true);
  await click('更多同类 · 机关');
  assert.deepEqual(calls.slice(-2).map(row => row.name), ['save_product_expansion_draft', 'request_product_expansion']);
  assert.deepEqual(board().request, { mode: 'group', targetId: 'lock' });
  assert.ok(board().ideas.find(row => row.id === 'timer').selected);
  assert.deepEqual(all('button').map(row => row.textContent), ['刷新拓展', '复制指令', '取消请求']);
  assert.equal(copied.length, 0);
  await click('复制指令');
  assert.deepEqual(copied, ['请读取本轮创意请求']);
  await click('取消请求');
  await click('继续拓展 · 锁链锁住');
  assert.deepEqual(board().request, { mode: 'idea', targetId: 'chain' });
  await click('取消请求');
  await click('更多创意');
  assert.deepEqual(board().request, { mode: 'more' });
  await click('取消请求');
  await type('输入关键词或一段描述', '厕所，雇员，按星级解锁区域，沙滩');
  const start = all('button', '继续拓展').find(control => !control['aria-label']);
  await start.emit();
  assert.deepEqual(board().request, { mode: 'input', text: '厕所，雇员，按星级解锁区域，沙滩' });
  service.record = advanceExpansion(source, service.record, {
    action: 'generate', version: board().version, groups: [{ id: 'area', title: '区域' }],
    ideas: [{ id: 'beach', groupId: 'area', title: '沙滩', description: '星级达标后开放沙滩。', source: 'user' }],
  });
  await click('复制指令');
  assert.equal(copied.length, 1);
  assert.match(content(), /拓展内容已更新/);
  await click('刷新拓展');
  assert.match(content(), /星级达标后开放沙滩/);
  assert.doesNotMatch(content(), /chain|unlock|JSON|targetId|请读取本轮/);
});

test('跳过与本次不增加都签署空范围，宿主交接重试不覆盖签署结果', async () => {
  for (const [record, label] of [[undefined, '跳过'], [review(), '本次不增加']]) {
    const sent = [];
    const { mount, click, calls, board, content, all } = view(record, {
      /** 首次模拟离线，第二次正常回执。 */
      async sendFeedback(raw, target, text) {
        sent.push(text);
        if (sent.length === 1) throw new Error('网络错误');
      },
    });
    await mount();
    await click(label);
    assert.equal(board().status, 'confirmed');
    assert.equal(board().skipped, true);
    assert.deepEqual(board().scope.ideas, []);
    assert.doesNotMatch(content(), /锁链锁住|网络错误|确认选择|自己添加/);
    assert.match(content(), /本次不增加创意/);
    await click('重试发送');
    assert.deepEqual(sent, ['请继续下一步', '请继续下一步']);
    assert.equal(calls.filter(row => row.name === 'confirm_product_expansion').length, 1);
    assert.equal(all('button', '重试发送').length, 0);
  }
});

test('草稿写入串行，确认等待最后一版；写入期间再次切换同一项不丢选择', async () => {
  const { mount, service, check, click, calls, board } = view(review());
  await mount();
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  service.beforeWrite = () => { started.resolve(); return pending.promise; };
  await check('倒计时', true);
  await started.promise;
  await check('倒计时', false);
  const finish = click('确认选择');
  assert.equal(calls.length, 2);
  pending.resolve();
  await finish;
  assert.deepEqual(calls.slice(1).map(row => row.name), [
    'save_product_expansion_draft', 'save_product_expansion_draft', 'confirm_product_expansion',
  ]);
  assert.equal(calls[1].draft.edits[0].selected, true);
  assert.equal(calls[2].draft.edits[0].selected, false);
  assert.equal(new Set(calls.slice(1).map(row => row.version)).size, 3);
  assert.deepEqual(board().scope.ideas.map(row => row.title), ['锁链锁住']);
});

test('版本冲突保留本地勾选，显式放弃后重读；切换批准稿清理旧输入', async () => {
  const { mount, service, check, click, field, type, calls, board, content } = view(review());
  await mount();
  await check('倒计时', true);
  service.record = advanceExpansion(source, service.record, {
    action: 'draft', version: board().version, draft: { edits: [{ id: 'chain', selected: false }] },
  });
  await click('确认选择');
  assert.equal(calls.at(-1).name, 'save_product_expansion_draft');
  assert.match(content(), /草稿未保存/);
  assert.equal(field('倒计时').checked, true);
  await click('放弃本地编辑并重新读取');
  assert.equal(field('倒计时').checked, false);
  assert.equal(field('锁链锁住').checked, false);
  await type('输入关键词或一段描述', '原批准稿的想法');
  service.record = undefined;
  service.source = { identity: 'b'.repeat(64), product: { sha256: 'd'.repeat(64) }, game: false };
  await mount();
  assert.equal(field('输入关键词或一段描述').value, '');
  assert.doesNotMatch(content(), /锁链锁住|倒计时/);
});

test('切换项目期间返回的请求回执不得交接给新项目', async () => {
  const sent = [];
  const { mount, service, click, root } = view(undefined, {
    /** 记录任何晚到的错误交接。 */
    async sendFeedback(raw, target, text) { sent.push(text); },
  });
  await mount();
  const pending = Promise.withResolvers();
  service.beforeWrite = () => pending.promise;
  const started = click('帮我想创意');
  await mount(null);
  pending.resolve();
  await started;
  assert.equal(root.hidden, true);
  assert.deepEqual(sent, []);
});
