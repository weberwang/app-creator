import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 只模拟卡片需要的节点能力，区分可执行的 HTML 与普通标题文本。 */
function element(tag) {
  const events = new Map();
  const attributes = new Map();
  return {
    tag, children: [], value: '', classList: { add() {}, toggle() {} },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(name, value) { attributes.set(name, value); },
    getAttribute(name) { return attributes.get(name); },
    removeAttribute(name) { attributes.delete(name); },
    addEventListener(name, handler) { events.set(name, handler); },
    fire(name) { events.get(name)(); },
    focus() { this.focused = true; },
    scrollIntoView() { this.scrolled = true; },
    querySelector(selector) {
      assert.equal(selector, '[aria-selected="true"]');
      return this.children.find((child) => child.getAttribute('aria-selected') === 'true');
    },
  };
}

/** 用卡片自身的脚本、标签编辑器和 Markdown 渲染器走真实的切换及提交逻辑。 */
async function openCard(overrides = {}) {
  const nodes = new Map();
  const calls = [];
  /** 同一标识的节点保留监听器及草稿。 */
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  }
  const context = createContext({
    document: { createElement: element, getElementById: get },
    window: { addEventListener() {}, setTimeout() {}, parent: { postMessage(message) { calls.push(message); } } },
  });
  // 与真实工坊装配顺序一致，通用审阅脚本在非加载页也会调用 Toast 组件以隐藏预览。
  for (const name of ['workshop-review-tabs.js', 'workshop-review-markdown.html', 'stage4-art-progress.html', 'stage4-toast.html', 'stage5-review.html']) {
    const content = await readFile(new URL(`../../skills/app-workflow-control/assets/${name}`, import.meta.url), 'utf8');
    runInContext(name.endsWith('.js') ? content : content.match(/<script>([\s\S]+)<\/script>/u)[1], context);
  }
  context.openResult({ structuredContent: {
    token: 'a'.repeat(32), stage: 'V1', kind: 'module-plan', mode: 'all', decision: 'PENDING',
    tabReview: { token: 'b'.repeat(32), transient: true, edits: [] },
    items: [
      { id: 'module-design-diagram', title: '模块设计图', description: '优先核对技能节奏', hasImage: true },
      { id: 'battle', title: '战斗', descriptionHtml: '<p>操作与反馈</p>', children: [
        { id: 'timer', title: '【变更】【推荐】冷却', description: '成功释放开始计时' },
        { id: 'aim', title: '【待决定】<img onerror=bad>', description: '<script>攻击范围</script>' },
      ] },
      { id: 'hud', title: '【新增】常驻信息', description: '显示剩余时间' },
    ],
    ...overrides,
  } });
  return { get, calls };
}

/** 读取节点树中的实际文本，避免对卡片的具体排版作断言。 */
function descendants(node) {
  return [node, ...node.children.flatMap(descendants)];
}

test('首项保留设计图，领域摘要按标记汇总，展开只生成一次安全正文', async () => {
  const { get, calls } = await openCard();
  const root = get('design-overview');
  assert.equal(get('item-title').textContent, '模块设计图');
  assert.equal(get('item-description').textContent, '优先核对技能节奏');
  assert.equal(calls.at(-1).params.arguments.itemId, 'module-design-diagram');
  assert.equal(root.hidden, false);
  const [, battle, hud] = root.children;
  assert.equal(battle.tag, 'details');
  assert.equal(battle.children.length, 1);
  assert.deepEqual(battle.children[0].children.map((node) => node.textContent), ['战斗', '变更 1', '推荐 1', '待决定 1']);
  assert.deepEqual(hud.children[0].children.map((node) => node.textContent), ['常驻信息', '新增']);
  battle.open = true;
  battle.fire('toggle');
  battle.fire('toggle');
  assert.equal(battle.children.length, 2);
  const nodes = descendants(battle);
  assert.ok(nodes.some((node) => node.textContent === '成功释放开始计时'));
  assert.ok(nodes.some((node) => node.textContent === '<img onerror=bad>'));
  assert.ok(nodes.some((node) => node.textContent === '<script>攻击范围</script>'));
  assert.deepEqual(nodes.filter((node) => node.innerHTML).map((node) => node.innerHTML), ['<p>操作与反馈</p>']);
});

test('从概览跳转同一审阅项，跨标签保存子项修改并随原整卡提交', async () => {
  const { get, calls } = await openCard();
  const root = get('design-overview');
  const battle = root.children[1];
  battle.open = true;
  battle.fire('toggle');
  descendants(battle).find((node) => node.tag === 'button').fire('click');
  assert.equal(root.hidden, true);
  assert.equal(get('item-title').textContent, '战斗');
  assert.equal(get('item-nav').children[1].focused, true);
  const editor = descendants(get('tab-actions').children[0]);
  editor.find((node) => node.textContent === '编辑').fire('click');
  const feedback = editor.find((node) => node.tag === 'textarea');
  feedback.value = '改为四秒';
  feedback.fire('input');
  assert.equal(get('approve').disabled, true);
  editor.find((node) => node.textContent === '保存').fire('click');
  get('item-nav').children[0].fire('click');
  assert.equal(root.hidden, false);
  assert.equal(root.children[1], battle);
  assert.equal(battle.open, true);
  get('approve').fire('click');
  assert.equal(calls.at(-1).params.name, 'submit_stage5_review');
  assert.equal(calls.at(-1).params.arguments.decision, 'REJECTED');
  assert.match(calls.at(-1).params.arguments.feedback, /冷却.*\[timer\].*改为四秒/u);
});

test('其他审阅类型及只有总图的增量送审不生成领域概览', async () => {
  for (const options of [{ kind: 'display-requirements' }, { items: [{ id: 'module-design-diagram', title: '模块设计图' }] }]) {
    const { get } = await openCard(options);
    assert.equal(get('design-overview').hidden, true);
    assert.equal(get('design-overview').children.length, 0);
  }
});
