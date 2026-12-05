import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

/** 以可控宿主消息和计时器运行实际预览脚本。 */
async function createPreview() {
  const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-editor-preview.js', import.meta.url), 'utf8');
  const requests = [];
  const events = new Map();
  const domEvents = new Map();
  const elements = [];
  let interval;
  /** 提供预览入口用到的 DOM 节点。 */
  function element(tag) {
    const listeners = new Map();
    const node = { tag, children: [], addEventListener(name, callback) { listeners.set(name, callback); },
      setAttribute() {}, append(...items) { this.children.push(...items); },
      dispatch(name) { listeners.get(name)?.(); } };
    elements.push(node);
    return node;
  }
  const parent = { postMessage(value) { requests.push(value); } };
  const window = {
    parent, setTimeout() { return 1; }, clearTimeout() {}, clearInterval() {},
    setInterval(callback) { interval = callback; return 1; },
    addEventListener(name, callback) { events.set(name, callback); },
    dispatchEvent() {},
  };
  const document = { head: { append() {} }, body: { prepend() {} }, readyState: 'complete',
    createElement: element, addEventListener(name, callback) { domEvents.set(name, callback); } };
  runInContext(script, createContext({ window, document, URL, CustomEvent: class {} }));
  /** 投递工具结果并等待微任务处理完成。 */
  async function deliver(message) {
    events.get('message')({ source: parent, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { requests, events, domEvents, elements, window, deliver, tick: () => interval() };
}

test('编辑器保留选中审阅并在确认消息送达后才回执', async () => {
  const panel = await createPreview();
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { editorSession: 'session-one' } } });
  panel.window.workshopEditorPreview.setSelection({ stageId: 'scene-production', workItemPath: 'work/a.json', visualStage: 'V3', reviewId: 'layout' });
  panel.elements.find(({ tag, textContent }) => tag === 'button' && textContent === '打开工坊编辑器').dispatch('click');
  const open = panel.requests.at(-1);
  assert.deepEqual(JSON.parse(JSON.stringify(open.params.arguments)), {
    editorId: 'session-one', selection: { stageId: 'scene-production', workItemPath: 'work/a.json', visualStage: 'V3', reviewId: 'layout' },
  });
  await panel.deliver({ id: open.id, result: { structuredContent: { url: 'http://127.0.0.1:1234/editor' } } });
  const poll = panel.requests.at(-1);
  assert.equal(poll.params.name, 'read_workshop_editor_handoff');
  await panel.deliver({ id: poll.id, result: { structuredContent: { revision: 1, handoff: { id: 'handoff-one', text: '继续处理审阅' } } } });
  const message = panel.requests.at(-1);
  assert.equal(message.method, 'ui/message');
  assert.equal(panel.requests.filter(({ params }) => params?.arguments?.ackId).length, 0);
  await panel.deliver({ id: message.id, result: {} });
  const ack = panel.requests.at(-1);
  assert.equal(ack.params.arguments.ackId, 'handoff-one');
  await panel.deliver({ id: ack.id, error: { message: '网络中断' } });
  panel.tick();
  const retry = panel.requests.at(-1);
  await panel.deliver({ id: retry.id, result: { structuredContent: { revision: 1, handoff: { id: 'handoff-one', text: '继续处理审阅' } } } });
  assert.equal(panel.requests.filter(({ method }) => method === 'ui/message').length, 1);
  assert.equal(panel.requests.at(-1).params.arguments.ackId, 'handoff-one');
});

test('只读卡保留标签切换并拦截表单及编辑按钮', async () => {
  const panel = await createPreview();
  let prevented = false;
  /** 还原按钮与表单控件的最小选择器行为。 */
  function target(kind) {
    const button = kind === 'tab' || kind === 'edit' ? { matches: () => kind === 'tab' } : null;
    return { closest(selector) { return selector === 'button' ? button : kind === 'input' ? this : null; } };
  }
  const click = panel.domEvents.get('click');
  click({ type: 'click', target: target('tab'), preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
  assert.equal(prevented, false);
  for (const kind of ['edit', 'input']) {
    prevented = false;
    click({ type: 'click', target: target(kind), preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
    assert.equal(prevented, true);
  }
});
