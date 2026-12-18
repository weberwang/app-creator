import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 提供独立的最小 DOM，记录按钮及对应事件。 */
function makeElement(tag) {
  const handlers = new Map();
  return {
    tag, children: [], style: {}, textContent: '', value: '', disabled: false,
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute() {}, addEventListener(name, handler) { handlers.set(name, handler); },
    click() { if (!this.disabled) handlers.get('click')?.(); }, select() {},
  };
}

/** 按可见文本查找任意嵌套元素。 */
function find(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children) {
    const found = find(child, predicate);
    if (found) return found;
  }
  return undefined;
}

/** 等待图片请求及 DOM 更新完成。 */
async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('图片生成保留旧候选，回填新候选并支持失败后重试和切换停止', async () => {
  const source = (await Promise.all(['workshop-card-actions.js', 'workshop-image-generation.js'].map((name) =>
    readFile(new URL(`../../skills/app-workflow-control/assets/${name}`, import.meta.url), 'utf8')))).join('\n');
  const clipboard = [];
  const window = Object.assign(new EventTarget(), {
    navigator: { clipboard: { async writeText(value) { clipboard.push(value); } } } });
  const document = Object.assign(new EventTarget(), { createElement: makeElement });
  const context = createContext({ document, window });
  runInContext(source, context);
  const container = makeElement('div');
  const base = { workItemPath: 'work.json', stageId: 'foundation-engineering', revision: 1,
    targets: [{ id: 'hero', label: '封面', output: { path: 'old.png', preview: 'data:image/png;base64,AAAA' } }] };
  let current = base;
  let requestCount = 0;
  const calls = [];
  /** 模拟服务端的待处理、成功和失败状态。 */
  async function callTool(name, args) {
    calls.push({ name, args });
    if (name === 'request_workshop_image') {
      requestCount++;
      current = { ...current, revision: current.revision + 1, targets: [{ ...current.targets[0],
        request: { id: `request-${requestCount}`, status: 'pending', message: '请生成封面' } }] };
      return { imageGeneration: current, message: '请生成封面' };
    }
    return { imageGeneration: current };
  }
  const dispose = context.mountWorkshopImageGeneration({ container, data: base, callTool, projectPath: 'project' });
  window.dispatchEvent(new Event('focus'));
  await settle();
  assert.deepEqual(calls, []);
  /** 定位生成和重新生成按钮，复制入口使用独立控件。 */
  const generate = () => find(container, (node) => node.tag === 'button' && ['生成图片', '重新生成'].includes(node.textContent));
  generate().click();
  await settle();
  assert.equal(find(container, (node) => node.tag === 'img').src, 'data:image/png;base64,AAAA');
  assert.equal(find(container, (node) => node.textContent === 'old.png'), undefined);
  find(container, (node) => node.textContent === '复制生成请求').click();
  await settle();
  assert.deepEqual(clipboard, ['请生成封面']);
  assert.equal(generate().disabled, true);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  assert.equal(calls.length, 1);
  current = { ...current, revision: 3, targets: [{ ...current.targets[0],
    output: { path: 'new.png', preview: 'data:image/png;base64,BBBB' }, request: { id: 'request-1', status: 'completed' } }] };
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  await settle();
  assert.equal(find(container, (node) => node.tag === 'img').src, 'data:image/png;base64,BBBB');
  assert.ok(find(container, (node) => node.textContent === '待审阅'));
  assert.equal(find(container, (node) => node.textContent === 'new.png'), undefined);
  generate().click();
  await settle();
  assert.equal(find(container, (node) => node.tag === 'img').src, 'data:image/png;base64,BBBB');
  current = { ...current, revision: 5, targets: [{ ...current.targets[0], request: { id: 'request-2', status: 'failed', detail: '渲染中断' } }] };
  window.dispatchEvent(new Event('blur'));
  window.dispatchEvent(new Event('focus'));
  await settle();
  assert.ok(find(container, (node) => node.textContent === '渲染中断'));
  assert.equal(generate().disabled, false);
  generate().click();
  await settle();
  assert.equal(requestCount, 3);
  dispose();
  window.dispatchEvent(new Event('blur'));
  window.dispatchEvent(new Event('focus'));
  await settle();
  assert.equal(calls.filter((call) => call.name === 'read_workshop_images').length, 2);
  assert.equal(calls[0].args.workItemPath, 'work.json');
});

test('正式 V2 主稿和素材生成只提供查看，不提示额外人工审阅', async () => {
  const source = (await Promise.all(['workshop-card-actions.js', 'workshop-image-generation.js'].map((name) =>
    readFile(new URL(`../../skills/app-workflow-control/assets/${name}`, import.meta.url), 'utf8')))).join('\n');
  const context = createContext({ document: { createElement: makeElement }, window: {} });
  runInContext(source, context);
  const container = makeElement('div');
  for (const productionStep of ['master', 'assets']) {
    const data = { workItemPath: 'work.json', stageId: 'scene-production', visualStage: 'V2', revision: 1,
      targets: [{ id: productionStep, label: '生成结果', productionStep, request: { id: 'job', status: 'completed' } }] };
    const dispose = context.mountWorkshopImageGeneration({ container, data, projectPath: 'project' });
    const expected = productionStep === 'master' ? '已生成，正式交稿后待确认' : '已生成';
    assert.ok(find(container, (node) => node.textContent === expected));
    assert.equal(find(container, (node) => node.textContent === '待审阅'), undefined);
    dispose();
  }
});
