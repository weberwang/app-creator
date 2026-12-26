import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-designs.js', import.meta.url), 'utf8');
const current = { projectId: 'game', path: 'battle.json' };
const source = { workItemPath: current.path, workItemId: 'battle', stageId: 'V2', title: '战斗' };
const draft = { id: 'idea', status: 'draft', title: '本局回顾', description: '', source, instruction: '评估 idea' };
const review = { ...draft, status: 'review', assessment: {
  route: 'extend', moduleId: 'battle', reason: '复用结算', related: '历史记录', retain: '退出操作',
  assets: '事件图标', data: '读取记录', economy: '不补发奖励', architecture: '只读接口',
  flow: ['结束', '回顾'], options: [
    { id: 'events', title: '事件', design: '按回合展示', reason: '方便查找' },
    { id: 'highlights', title: '精彩瞬间', design: '收藏片段', reason: '方便回看' },
  ],
} };

/** 仅模拟设计面板使用的表单与事件，不挂载真实编辑器或发送宿主消息。 */
function element(tag) {
  const handlers = new Map();
  return {
    tag, children: [], value: '', textContent: '', checked: false,
    /** 保留可访问标签、展开状态和附件隔离标记。 */
    setAttribute(name, value) { this[name] = value; },
    /** 添加交互控件。 */
    append(...children) { this.children.push(...children); },
    /** 替换表单时丢弃所有旧子节点。 */
    replaceChildren(...children) { this.children = children; },
    /** 每种操作绑定一个事件处理器。 */
    addEventListener(type, action) { handlers.set(type, action); },
    /** 等待事件异步结果，避免依靠延时判断请求完成。 */
    emit(type = 'click') { return handlers.get(type)(); },
  };
}

/** 使用可替换的工具结果，分别验证读取、保存和对话交接的边界。 */
function mount(ideas = [], client = {}) {
  const window = { workshopCardClient: client };
  const root = element('root');
  const calls = [];
  let board = { version: 'v1', ideas, modules: [{ id: 'battle', title: '战斗', complete: false }] };
  runInNewContext(script, { window, document: { createElement: element } });
  /** 只回显工具实际接到的决定，不替视图补齐缺失的字段。 */
  async function callTool(name, args) {
    calls.push({ name, ...structuredClone(args) });
    if (name === 'read_workshop_designs') return board;
    assert.equal(name, 'save_workshop_design');
    assert.equal(args.version, board.version);
    const idea = args.action === 'create' ? { ...draft, title: args.title, description: args.description }
      : { ...board.ideas.find(({ id }) => id === args.id), status: args.destination || 'draft', choices: args.choices };
    board = { ...board, version: 'v' + calls.length, ideas: [idea], id: idea.id, instruction: idea.instruction };
    return board;
  }
  /** 发送必须经客户端，原始入口不允许直接调用。 */
  function rawRequest() { throw new Error('不可绕过客户端'); }
  /** 模拟切换工作项和更新工坊快照。 */
  function refresh(item = current) {
    window.mountWorkshopDesigns({ root, projectPath: 'D:/game', snapshot: { current: item }, callTool, rawRequest });
  }
  /** 深度优先查询，隐藏的编辑器仍在树上以便核对附件归属。 */
  function nodes(item = root) { return [item, ...item.children.flatMap(nodes)]; }
  /** 按类型或正文定位控件。 */
  function all(tag, text) { return nodes().filter((item) => item.tag === tag && (!text || item.textContent === text)); }
  /** 查找单个必备操作并触发。 */
  function click(text) {
    const buttons = all('button', text);
    assert.equal(buttons.length, 1, text);
    return buttons[0].emit();
  }
  refresh();
  return { calls, click, all, refresh, window, rawRequest };
}

test('展开才读取，同项目换工作项保留输入，切换项目不复用原草稿', async () => {
  const { calls, all, click, refresh } = mount();
  assert.equal(calls.length, 0);
  await click('＋ 新增设计');
  assert.deepEqual(calls[0], { name: 'read_workshop_designs', projectPath: 'D:/game', projectId: 'game', workItemPath: 'battle.json' });
  const [title] = all('input');
  title.value = '<img src=invalid>';
  refresh({ ...current, path: 'another.json' });
  assert.equal(all('input')[0], title);
  await click('保存为草稿');
  assert.deepEqual(calls[1], { name: 'save_workshop_design', projectPath: 'D:/game', projectId: 'game',
    workItemPath: 'another.json', version: 'v1', action: 'create', title: title.value, description: '' });
  assert.equal(all('summary')[0].textContent, title.value + ' · 草稿');
  assert.equal(all('img').length, 0);
  all('input')[0].value = '仅限本项目';
  refresh({ projectId: 'other', path: 'other.json' });
  assert.equal(all('input')[0].value, '');
  assert.equal(all('summary').length, 0);
  refresh(null);
  assert.equal(all('fieldset')[0].hidden, true);
});

test('附件仅随明确分析请求发送，发送失败保留原字段，刷新后重试不重复创建', async () => {
  const sent = [];
  const { all, calls, click, refresh, rawRequest } = mount([], {
    /** 文件只挂在原输入框，不得序列化到工具输入。 */
    hasAttachments(field) { return Boolean(field.file); },
    /** 第一次失败，第二次允许投递。 */
    async sendFeedback(raw, field, text) {
      sent.push({ raw, field, text });
      if (sent.length === 1) throw new Error('离线');
    },
  });
  await click('＋ 新增设计');
  const [title] = all('input');
  const [field] = all('textarea');
  assert.equal(field['data-workshop-attachments'], 'isolated');
  title.value = draft.title;
  field.value = '加入复盘入口';
  field.file = '不能写入清单.png';
  await Promise.all([click('保存并请求分析'), click('保存并请求分析')]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].raw, rawRequest);
  assert.equal(sent[0].field, field);
  assert.equal(sent[0].text, draft.instruction);
  assert.equal(all('button', '保存并请求分析').length, 0);
  assert.doesNotMatch(JSON.stringify(calls), /不能写入清单/);
  refresh();
  await click('刷新清单');
  await click('重试发送');
  assert.equal(sent[1].field, field);
  assert.equal(calls.filter(({ action }) => action === 'create').length, 1);
  assert.equal(all('button', '重试发送').length, 0);
  await click('补充或重新请求分析');
  const extra = all('textarea').find((item) => item !== all('textarea')[0] && !item.hidden);
  extra.value = '增加高光片段';
  await click('请求分析');
  assert.equal(sent[2].field, extra);
  assert.match(sent[2].text, /增加高光片段/);
});

test('独立编辑器只保存文字，交接可手动复制，草稿可先放入想法库', async () => {
  const { all, calls, click, window } = mount([], { localHost: true, sendFeedback: assert.fail, forward: assert.fail });
  const copied = [];
  window.navigator = { clipboard: { writeText: (text) => copied.push(text) } };
  await click('＋ 新增设计');
  assert.equal(all('button', '保存并请求分析').length, 0);
  assert.equal(all('textarea')[0]['data-workshop-attachments'], undefined);
  await click('保存为草稿');
  assert.equal(calls.length, 1);
  all('input')[0].value = draft.title;
  await click('保存为草稿');
  await click('复制交接指令');
  assert.deepEqual(copied, [draft.instruction]);
  const [destination] = all('select');
  assert.deepEqual(destination.children.map((item) => item.value), ['', 'backlog', 'discarded']);
  destination.value = 'backlog';
  await click('保存决定');
  assert.deepEqual(calls.at(-1).choices, []);
  assert.equal(calls.at(-1).version, 'v2');
  await click('恢复设计');
  assert.equal(calls.at(-1).action, 'resume');
});

test('评估按原序提交勾选和改写，排期必须选模块且不自动发送指令', async () => {
  const { all, calls, click } = mount([review], { sendFeedback: assert.fail });
  await click('设计清单');
  assert.equal(all('dd').length, 9);
  assert.deepEqual(all('li').map((item) => item.textContent), review.assessment.flow);
  const [destination, module] = all('select');
  destination.value = 'after';
  await destination.emit('change');
  assert.equal(module.hidden, false);
  await click('保存决定');
  module.value = 'battle';
  await click('保存决定');
  assert.equal(calls.length, 1);
  all('input').filter((item) => item.type === 'checkbox')[1].checked = true;
  all('textarea').find((item) => item.value === '收藏片段').value = '自动保存最后一回合';
  await click('保存决定');
  assert.equal(calls[1].afterModuleId, 'battle');
  assert.deepEqual(calls[1].choices, [
    { id: 'events', decision: 'deferred' }, { id: 'highlights', decision: 'accepted', adjustment: '自动保存最后一回合' },
  ]);
});

test('保存现在制作与发送分离，转发只带服务端指令，失败只重发通知', async () => {
  const sent = [];
  const { all, calls, click } = mount([review], {
    /** 没有附件能力的宿主只走纯文字转发。 */
    async forward(raw, params) {
      sent.push(structuredClone(params));
      if (sent.length === 1) return { isError: true };
    },
  });
  await click('设计清单');
  all('input').find((item) => item.type === 'checkbox').checked = true;
  all('select')[0].value = 'now';
  await click('保存决定');
  assert.equal(sent.length, 0);
  assert.equal('afterModuleId' in calls[1], false);
  await click('继续制作');
  await click('继续制作');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], { role: 'user', content: [{ type: 'text', text: review.instruction }], _workshopFeedbackOnly: true });
  assert.equal(calls.length, 2);
  assert.equal(all('button', '继续制作').length, 0);
});

test('过期评估不能制作，等待中的模块不能提前恢复，已交接和已放弃只读', async () => {
  for (const state of ['started', 'discarded', 'after', 'now', 'review', 'design']) {
    const { all, calls, click } = mount([{ ...review, status: state, stale: true, ready: false, afterModuleId: 'battle' }]);
    await click('设计清单');
    assert.equal(all('button', '保存决定').length, 0);
    assert.equal(all('button', '恢复设计').length, 0);
    assert.equal(all('button', '复制交接指令').length, 0);
    if (['now', 'review', 'design'].includes(state)) {
      await click('清除过期评估并回到草稿');
      assert.equal(calls[1].action, 'reopen');
    } else assert.equal(all('button', '清除过期评估并回到草稿').length, 0);
  }
});

test('显示建议时机，排期模块删除后可清除失效评估', async () => {
  const timing = '版本稳定后';
  const { all, calls, click } = mount([{ ...review, assessment: { ...review.assessment, timing },
    status: 'after', stale: true, ready: false, afterModuleId: 'deleted' }]);
  await click('设计清单');
  assert.equal(all('dd', timing).length, 1);
  await click('清除过期评估并回到草稿');
  assert.equal(calls.at(-1).action, 'reopen');
});
