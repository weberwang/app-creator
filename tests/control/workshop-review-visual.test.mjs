import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const asset = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
const source = await readFile(new URL('workshop-review-visual.js', asset), 'utf8');

/** 模拟真实节点的文本与子节点替换规则，禁止测试夹具接受不安全的 HTML 写入。 */
function element(tagName, text = '') {
  return {
    tagName, childNodes: [], className: '', hidden: false,
    /** 读取标签内所有可见的纯文本。 */
    get textContent() { return text + this.childNodes.map((child) => child.textContent).join(''); },
    /** 覆盖文本时应丢弃此前的折叠容器。 */
    set textContent(value) { text = value; this.childNodes = []; },
    /** 防止正文作为 HTML 注入图示。 */
    set innerHTML(_) { assert.fail('禁止拼接 HTML'); },
    /** 本夹具中节点均为元素。 */
    get firstElementChild() { return this.childNodes[0]; },
    /** 记录语义标签，供无障碍行为断言。 */
    setAttribute(key, value) { this[key] = value; },
    /** 追加节点时保留对象身份。 */
    append(...nodes) { this.childNodes.push(...nodes); },
    /** 重新绘制一个独占区域。 */
    replaceChildren(...nodes) { text = ''; this.childNodes = nodes; },
    /** 按文档顺序返回匹配节点本身，不能将包含编号的父标签当成编号。 */
    querySelector(selectors) {
      const tags = selectors.split(', ');
      for (const child of this.childNodes) {
        const match = tags.includes(child.tagName) ? child : child.querySelector(selectors);
        if (match) return match;
      }
      return null;
    },
  };
}

/** 从实际资源创建隔离的卡片实例。 */
function panel(workshopViewer) {
  const window = { workshopViewer };
  runInNewContext(source, { window, document: { createElement: element } });
  return { ...window.workshopReviewVisual, root: element('div') };
}

test('模块标签保留完整编号并以纯文本显示，无归属时不留空标签', () => {
  const { root, moduleId } = panel();
  for (const value of [undefined, null, '  ']) moduleId(root, value);
  assert.equal(root.childNodes.length, 0);
  const id = 'cart-<item>-' + 'a'.repeat(100);
  moduleId(root, id);
  assert.equal(root.textContent, '模块 ID ' + id);
  assert.equal(root.querySelector('code').textContent, id);
});

test('流程图与结构图的全屏入口始终绑定当前图，清空时随图移除', () => {
  const { root, render } = panel({
    /** 只记录查看对象，打开与退出由查看器用例验证。 */
    trigger(figure) { return Object.assign(element('button'), { figure }); },
  });
  for (const content of [{ text: '开始 → 结束' }, { items: ['角色', '装备'] }]) {
    render(root, { title: '冒险', ...content });
    const figure = root.firstElementChild;
    const controls = figure.firstElementChild.childNodes.filter(node => node.tagName === 'button');
    assert.equal(controls.length, 1);
    assert.equal(controls[0].figure, figure);
  }
  render(root, {});
  assert.equal(root.childNodes.length, 0);
});

test('流程只按原始顺序连接，保留回环，切换到实体分组后不再出现流程箭头', () => {
  const { root, render } = panel();
  render(root, { title: '探索', kind: 'gdd-game-loop', text: '探索 → 收集 -> 合成 → 探索' });
  const figure = root.firstElementChild;
  assert.equal(figure.tagName, 'figure');
  assert.equal(figure['aria-label'], '探索 · 流程图');
  assert.equal(figure.childNodes[1].tagName, 'ol');
  assert.deepEqual(figure.childNodes[1].childNodes.map((part) => part.textContent), ['01探索', '02收集', '03合成', '04探索']);
  render(root, {
    title: '角色', kind: '实体',
    items: [{ title: '外观', description: '跟随装备', children: ['发型', { title: '服装' }] }, '技能'],
  });
  assert.equal(root.childNodes.length, 1);
  assert.equal(root.firstElementChild.childNodes[1].tagName, 'ul');
  assert.match(root.textContent, /实体 · 功能结构图角色外观跟随装备发型服装技能/u);
  assert.doesNotMatch(root.textContent, /探索|合成|gdd-game-loop/u);
  render(root, {});
  assert.equal(root.hidden, true);
  assert.equal(root.childNodes.length, 0);
  render(root, { title: '目标', kind: '任务', text: '目标', items: ['目标'] });
  assert.equal(root.hidden, true);
  assert.equal(root.childNodes.length, 0);
  render(root, { title: '目标', text: '收集三枚金币' });
  assert.equal(root.hidden, false);
  assert.match(root.textContent, /目标收集三枚金币/u);
});

test('结构图从 Markdown 的真实章节、属性表和短句提取内容，不把编号或双向关系变为步骤', () => {
  const { root, render } = panel();
  render(root, { title: '装扮', text: '# 装扮\n## 发型\n短发\n## 服装\n长裙' });
  assert.equal(root.textContent, '功能结构图装扮发型短发服装长裙');
  render(root, { text: '| 字段 | 类型 | 说明 |\n| :--- | --- | ---: |\n| 剩余步数 | 整数 | 每轮递减 |' });
  assert.equal(root.textContent, '功能结构图剩余步数类型：整数 · 说明：每轮递减');
  render(root, { text: '1. 左侧背包\n2. 右侧角色\n3. 背包 ↔ 角色' });
  assert.match(root.firstElementChild.className, /workshop-visual-tree/u);
  assert.equal(root.firstElementChild.childNodes[1].childNodes.length, 3);
  render(root, { title: '目标', text: '每日挑战：随机任务。可兑换奖励。' });
  assert.equal(root.textContent, '功能结构图目标每日挑战随机任务可兑换奖励');
});

test('明确的编号流程可绘制，截取长流程时不虚构跨步连接', () => {
  const { root, render } = panel();
  render(root, { title: '操作流程', text: '1. 选择关卡\n2. 确认' });
  assert.equal(root.textContent, '流程图操作流程01选择关卡02确认');
  render(root, { text: '第一步：选择关卡\n第二步：开始' });
  assert.equal(root.textContent, '流程图01选择关卡02开始');
  render(root, { text: '甲→乙→丙→丁→戊→己→庚→辛' });
  assert.equal(root.firstElementChild.childNodes[1].childNodes.length, 6);
  assert.match(root.textContent, /06己仅展示前 6 步/u);
  assert.doesNotMatch(root.textContent, /庚|辛/u);
});

test('不注入原始标签、摘要、图源或代码，长段文字有明确上限', () => {
  const { root, render, compact } = panel();
  render(root, {
    title: '<img src=x onerror=alert(1)>试用',
    text: '~~~js\nrun() => alert(1)\n~~~\n审阅图预览：[图](./a.png)\n[跳转](https://invalid.invalid)\n'
      + '反馈 ' + 'f'.repeat(64) + '\n' + '长段'.repeat(8000),
  });
  assert.doesNotMatch(root.textContent, /[<>]|onerror|alert|https|png|ffff|流程图/u);
  assert.match(root.textContent, /试用跳转反馈长段/u);
  assert.ok(root.textContent.length < 90);
  assert.doesNotThrow(() => { render(null); compact(null); compact({}); });
});

test('原文折叠保持节点身份和手动展开状态，整体换文后独立折叠，控件与媒体永远保留', () => {
  const { root, compact } = panel();
  const body = element('p', '这是原始内容。'.repeat(30));
  const link = element('a', '详情');
  root.append(body, link);
  compact(root, '完整说明');
  const wrapper = root.firstElementChild;
  assert.equal(wrapper.tagName, 'details');
  assert.equal(wrapper.firstElementChild.tagName, 'summary');
  assert.equal(wrapper.firstElementChild.textContent, '完整说明');
  assert.equal(wrapper.childNodes[1].childNodes[0], body);
  assert.equal(wrapper.childNodes[1].childNodes[1], link);
  wrapper.open = true;
  compact(root, '完整说明');
  assert.equal(root.firstElementChild, wrapper);
  assert.equal(wrapper.open, true);
  root.replaceChildren(element('p', '短文'));
  compact(root);
  assert.equal(root.firstElementChild.tagName, 'p');
  compact(root, '更多', { force: true });
  assert.equal(root.firstElementChild.tagName, 'details');
  assert.ok(!root.firstElementChild.open);
  assert.equal(root.textContent, '更多短文');
  const table = element('table', '字段');
  root.replaceChildren(table);
  compact(root);
  assert.equal(root.firstElementChild.childNodes[1].firstElementChild, table);
  for (const tag of ['textarea', 'input', 'button', 'audio', 'img', 'iframe', 'canvas']) {
    const action = element(tag);
    root.replaceChildren(body, action);
    compact(root, '更多', { force: true });
    assert.equal(root.childNodes[1], action);
  }
});

test('图示以侧栏实际宽度切换方向，原文可用键盘聚焦且保留触摸高度', async () => {
  const css = await readFile(new URL('workshop-review-visual.css', asset), 'utf8');
  assert.match(css, /container-type:\s*inline-size/u);
  assert.match(css, /@container\s+\(min-width:[^)]+\)[\s\S]*grid-auto-flow:\s*column/u);
  assert.match(css, /\.workshop-detail-summary\s*\{[^}]*min-height:\s*44px/u);
  assert.match(css, /\.workshop-detail-summary:focus-visible/u);
  assert.doesNotMatch(css, /url\(|@import/u);
});

test('多步分支按原文各画一条路径，不把取消接到付款成功之后', () => {
  const { root, render } = panel();
  render(root, { title: '订单状态', text: '待支付 → 确认付款 → 已支付\n待支付 → 取消订单\n已支付 → 申请退款 → 已退款' });
  const [, paid, cancelled, refunded] = root.firstElementChild.childNodes;
  assert.equal(paid.textContent, '01待支付02确认付款03已支付');
  assert.equal(cancelled.textContent, '01待支付02取消订单');
  assert.equal(refunded.textContent, '01已支付02申请退款03已退款');
  assert.equal(cancelled['aria-label'], '路径 2');
  render(root, { title: '关联', text: '用户 ↔ 账号\n账号 ↔ 店铺' });
  assert.match(root.firstElementChild.className, /workshop-visual-tree/u);
});

test('附件的段落和表头保留语义，图中省略文档内部图源链接', () => {
  const { root, render, sourceText } = panel();
  const table = element('TABLE');
  table.rows = [['名称', '说明'], ['存档', '完成后写入']].map((row, index) => ({
    cells: row.map((value) => element(index ? 'td' : 'th', value)), querySelector: () => index === 0,
  }));
  const input = { querySelectorAll: () => [element('H2', '保存点'), table] };
  render(root, { title: '数据来源', text: sourceText(input) });
  assert.match(root.textContent, /存档说明：完成后写入/u);
  const paragraphs = { querySelectorAll: () => [element('P', '打开 → 完成'), element('P', '打开 → 取消')] };
  assert.equal(sourceText(paragraphs), '打开 → 完成\n打开 → 取消');
  render(root, { title: '正文', text: '[审阅图源文件](../a.drawio)\n[审阅图预览](../a.png)\n实际目标' });
  assert.equal(root.textContent, '功能结构图正文实际目标');
});

test('一句内的互斥路径各自绘图，短原文折叠后仍可查看，卡片和图中不重复标题', () => {
  const { root, render, compact } = panel();
  const text = '读档 → 恢复进度；新建 → 选择角色。退出 → 主菜单';
  render(root, { title: '存档', text, showTitle: false });
  const [caption, resume, create, exit] = root.firstElementChild.childNodes;
  assert.equal(caption.textContent, '流程图');
  assert.equal(root.firstElementChild['aria-label'], '存档 · 流程图');
  assert.equal(resume.textContent, '01读档02恢复进度');
  assert.equal(create.textContent, '01新建02选择角色');
  assert.equal(exit.textContent, '01退出02主菜单');
  const body = element('div');
  body.append(element('p', text));
  compact(body, '完整路径', { diagram: root });
  assert.equal(body.firstElementChild.tagName, 'details');
  assert.equal(body.firstElementChild.childNodes[1].textContent, text);
  const note = element('div');
  note.append(element('p', '新建 → 选择角色\n只有首次进入需要设置。'));
  compact(note, '查看说明', { diagram: root });
  assert.equal(note.firstElementChild.tagName, 'p');
  root.hidden = true;
  const plain = element('div');
  plain.append(element('p', text));
  compact(plain, '查看说明', { diagram: root });
  assert.equal(plain.firstElementChild.tagName, 'p');
});
