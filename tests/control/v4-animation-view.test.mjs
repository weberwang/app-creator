import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 在隔离的宿主及最小 DOM 中执行卡片实际脚本。 */
async function panel() {
  const nodes = new Map();
  const requests = [];
  const timers = new Map();
  let nextTimer = 0;
  let listener;
  /** 模拟卡片所需的 DOM 元素及真实事件目标。 */
  function element() {
    const handlers = new Map();
    const attributes = new Map();
    return {
      children: [], style: {}, hidden: false, value: '', disabled: false, checked: false,
      before(node) { this.previousElementSibling = node; },
      classList: { toggle() {} },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      dispatch(name, extra = {}) { handlers.get(name)?.({ preventDefault() {}, ...extra }); },
      getBoundingClientRect() { return { width: 200, height: 100 }; },
      setPointerCapture() {},
    };
  }
  /** 稳定复用每个页面元素。 */
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: node, createElement: element },
    /** 模拟浏览器图片解码，测试继续控制 MCP 读取完成时机。 */
    Image: class {
      async decode() {}
    },
    window: {
      parent,
      setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
      clearTimeout(id) { timers.delete(id); },
      addEventListener(_type, handler) { listener = handler; },
    },
  });
  // 让卡片运行共享图解代码，核对送审内容与当前选中项的实际绑定。
  runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-visual.js', import.meta.url), 'utf8'), context);
  runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-guide.js', import.meta.url), 'utf8'), context);
  const html = await readFile(new URL('../../skills/app-workflow-control/assets/v4-frame-animation.html', import.meta.url), 'utf8');
  const markdown = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-markdown.html', import.meta.url), 'utf8');
  for (const [, script] of markdown.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  /** 消息统一经过实际宿主入口。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await deliver({ id: requests.at(-1).id, result: {} });
  return { html, node, requests, deliver, current: () => requests.at(-1), timers };
}

/** 生成具有不同图帧和可旋转目标的送审快照。 */
function sample(overrides = {}) {
  return {
    token: 'a'.repeat(32), title: '角色跑步', stage: 'V2', kind: 'frame-animation', decision: 'PENDING',
    animation: {
      name: '跑步', fps: 12, loop: true, canvas: { width: 200, height: 100 }, anchor: { x: 100, y: 80 },
      target: 'cocos', rotationSupported: true, frames: [
        { id: 'one', name: '第一帧', width: 200, height: 100, durationMs: 80, offset: { x: 0, y: 0 } },
        { id: 'two', name: '第二帧', width: 200, height: 100, durationMs: 80, offset: { x: 0, y: 0 } },
        { id: 'three', name: '第三帧', width: 200, height: 100, durationMs: 80, offset: { x: 0, y: 0 } },
      ],
    },
    ...overrides,
  };
}

/** 挂载工具结果，返回卡片。 */
async function open(instance, value = sample()) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: value } });
}

/** 返回导出结果，供后续确认。 */
function output() {
  return {
    exportRef: { path: 'evidence/atlas/export.json', sha256: 'b'.repeat(64) },
    files: [{ path: 'evidence/atlas/atlas-0.png', sha256: 'c'.repeat(64) },
      { path: 'evidence/atlas/adapter/cocos/frame-atlas.ts', sha256: 'd'.repeat(64) }],
    target: 'cocos', frameCount: 2, rotatedCount: 1,
  };
}

test('帧可选取、键盘调整顺序并按实际参数导出和确认', async () => {
  const ui = await panel();
  await open(ui);
  const image = ui.current();
  assert.equal(image.params.name, 'read_production_animation_frame');
  await ui.deliver({ id: image.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(ui.node('image').src, 'data:image/png;base64,AQID');
  assert.match(ui.node('meta').textContent, /200 × 100/);
  ui.node('offset-x').value = '15';
  ui.node('offset-x').dispatch('change');
  assert.match(ui.node('status').previousElementSibling.textContent, /点击「导出图集」/u);
  const rows = () => ui.node('frames').children;
  rows()[1].children[0].checked = false;
  rows()[1].children[0].dispatch('change');
  rows()[2].children[2].dispatch('click');
  rows()[1].children[2].dispatch('click');
  ui.node('rotation').checked = true;
  ui.node('rotation').dispatch('change');
  ui.node('export').dispatch('click');
  const exporting = ui.current();
  assert.equal(exporting.params.name, 'export_production_animation_atlas');
  assert.deepEqual(JSON.parse(JSON.stringify(exporting.params.arguments.edits)), {
    frames: [{ id: 'three', x: 0, y: 0 }, { id: 'one', x: 15, y: 0 }], allowRotation: true,
  });
  await ui.deliver({ id: exporting.id, result: { structuredContent: output() } });
  assert.equal(ui.node('approve').disabled, false);
  assert.match(ui.node('export-status').textContent, /适配器/);
  assert.doesNotMatch(ui.node('export-status').textContent, /\.json|adapter\//u);
  ui.node('approve').dispatch('click');
  const approve = ui.current();
  assert.equal(approve.params.name, 'submit_stage5_review');
  assert.deepEqual(JSON.parse(JSON.stringify(approve.params.arguments)), {
    token: 'a'.repeat(32), decision: 'APPROVED', exportRef: output().exportRef,
  });
  await ui.deliver({ id: approve.id, result: { structuredContent: {
    token: 'a'.repeat(32), decision: 'APPROVED', decisionRef: { path: 'review.json' },
  } } });
  assert.equal(ui.node('approve').disabled, true);
  const handoff = ui.current();
  assert.equal(handoff.method, 'ui/message');
  assert.match(handoff.params.content[0].text, /审阅《角色跑步》已确认/);
  assert.doesNotMatch(handoff.params.content[0].text, /review\.json/);
  await ui.deliver({ id: handoff.id, result: {} });
  assert.equal(ui.node('approve').disabled, true);
});

test('帧动画卡片展示方案及附件正文，省略只有路径的工件', async () => {
  const ui = await panel();
  await open(ui, sample({ items: [{ id: 'animation', title: '动作说明', description: '**跑步**',
    descriptionHtml: '<p><strong>跑步</strong></p>', artifacts: [
      { path: 'plan.md', html: '<h1>动作方案</h1>' }, { path: 'source.json' },
    ], children: [{ id: 'child', title: '关键帧', description: '*落地*',
      descriptionHtml: '<p><em>落地</em></p>', artifacts: [{ path: 'child.md', html: '<p>细节</p>' }] }] }] }));
  const materials = ui.node('review-materials');
  assert.equal(ui.node('material-notes').hidden, false);
  assert.match(ui.html, /id="preview"[\s\S]*id="frames"[\s\S]*<details id="material-notes" hidden>[\s\S]*id="review-materials"[\s\S]*<\/details>[\s\S]*id="feedback"/u);
  assert.equal(materials.hidden, false);
  const [parent, child] = materials.children[0].children;
  assert.equal(parent.children[1].innerHTML, '<p><strong>跑步</strong></p>');
  assert.equal(parent.children[2].innerHTML, '<h1>动作方案</h1>');
  assert.equal(parent.children[2].textContent ?? '', '');
  assert.equal(parent.children.length, 3);
  assert.equal(child.children[1].innerHTML, '<p><em>落地</em></p>');
  assert.equal(child.children[2].innerHTML, '<p>细节</p>');
});

test('逐帧网格删除和撤销保留时间顺序，统一确认绑定导出结果', async () => {
  const ui = await panel();
  await open(ui);
  assert.equal(ui.node('approve').textContent, '确认审阅');
  const rows = () => ui.node('frames').children;
  rows()[1].children[4].dispatch('click');
  assert.equal(rows()[1].children[0].checked, false);
  assert.equal(rows()[1].children[4].textContent, '撤销删除');
  rows()[1].children[4].dispatch('click');
  assert.equal(rows()[1].children[0].checked, true);
  assert.equal(rows()[1].children[4].textContent, '删除');
  assert.deepEqual(rows().map((row) => row.children[1].textContent), ['第一帧', '第二帧', '第三帧']);
});

test('导出后调整偏移会使旧导出失效，失败时保留编辑', async () => {
  const ui = await panel();
  await open(ui);
  ui.node('export').dispatch('click');
  const first = ui.current();
  await ui.deliver({ id: first.id, result: { structuredContent: output() } });
  assert.equal(ui.node('approve').disabled, false);
  ui.node('offset-y').value = '-8';
  ui.node('offset-y').dispatch('change');
  assert.equal(ui.node('approve').disabled, true);
  ui.node('approve').dispatch('click');
  assert.match(ui.node('notice').textContent, /先导出/);
  ui.node('export').dispatch('click');
  const retry = ui.current();
  await ui.deliver({ id: retry.id, error: { message: '图集容量不足' } });
  assert.match(ui.node('notice').textContent, /图集容量不足/);
  assert.equal(ui.node('offset-y').value, '-8');
  assert.equal(ui.node('approve').disabled, true);
});

test('重新打开后恢复导出帧及顺序，并可确认已导出结果', async () => {
  const ui = await panel();
  const exported = { ...output(), edits: { frames: [{ id: 'three', x: 4, y: 5 }, { id: 'one', x: 6, y: 7 }], allowRotation: true } };
  await open(ui, sample({ exported }));
  const rows = ui.node('frames').children;
  assert.deepEqual(rows.map((row) => [row.children[1].textContent, row.children[0].checked]),
    [['第三帧', true], ['第一帧', true], ['第二帧', false]]);
  assert.equal(ui.node('offset-x').value, '4');
  assert.equal(ui.node('rotation').checked, true);
  assert.equal(ui.node('approve').disabled, false);
  ui.node('approve').dispatch('click');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.current().params.arguments.exportRef)), output().exportRef);
});

test('拖动图片更新当前帧像素偏移并阻止过时图片响应', async () => {
  const ui = await panel();
  await open(ui);
  const first = ui.current();
  ui.node('frames').children[1].children[1].dispatch('click');
  const second = ui.current();
  await ui.deliver({ id: second.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'BAUG' }] } });
  await ui.deliver({ id: first.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(ui.node('image').src, 'data:image/png;base64,BAUG');
  ui.node('preview').dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 20, clientY: 20 });
  ui.node('preview').dispatch('pointermove', { pointerId: 1, clientX: 32, clientY: 13 });
  ui.node('preview').dispatch('pointerup', { pointerId: 1 });
  assert.equal(ui.node('offset-x').value, '12');
  assert.equal(ui.node('offset-y').value, '-7');
  assert.equal(ui.node('offset-warning').hidden, false);
  ui.node('export').dispatch('click');
  const draft = JSON.parse(JSON.stringify(ui.current().params.arguments.edits));
  assert.deepEqual(draft.frames[1], { id: 'two', x: 12, y: -7 });
});

test('播放按已选帧及各帧时长循环，编辑时暂停', async () => {
  const ui = await panel();
  await open(ui);
  const first = ui.current();
  const row = ui.node('frames').children[1];
  row.children[0].checked = false;
  row.children[0].dispatch('change');
  ui.node('play').dispatch('click');
  assert.equal(ui.node('play').textContent, '暂停');
  assert.equal([...ui.timers.values()].some((value) => value.delay === 80), false);
  // 首帧尚在读取时继续显示当前内容，不提前开始播放计时。
  await ui.deliver({ id: first.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(ui.node('image').src, 'data:image/png;base64,AQID');
  const [timerId, timer] = [...ui.timers].find(([, value]) => value.delay === 80);
  ui.timers.delete(timerId);
  timer.callback();
  const third = ui.current();
  assert.equal(third.params.arguments.frameId, 'three');
  assert.equal(ui.node('image').src, 'data:image/png;base64,AQID');
  assert.equal(ui.node('frame-title').textContent, '第一帧');
  assert.equal([...ui.timers.values()].some((value) => value.delay === 80), false);
  // 后端较慢时等待第三帧到达，不能提前跳过该帧。
  await ui.deliver({ id: third.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'BAUG' }] } });
  assert.equal(ui.node('frame-title').textContent, '第三帧');
  assert.equal(ui.node('image').src, 'data:image/png;base64,BAUG');
  assert.equal([...ui.timers.values()].some((value) => value.delay === 80), true);
  ui.node('offset-x').value = '3';
  ui.node('offset-x').dispatch('change');
  assert.equal(ui.node('play').textContent, '播放已选帧');
  assert.equal([...ui.timers.values()].some((value) => value.delay === 80), false);
});

test('暂停和切帧会使未完成的播放读取失效', async () => {
  const ui = await panel();
  await open(ui);
  const first = ui.current();
  await ui.deliver({ id: first.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  ui.node('play').dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  const [timerId, timer] = [...ui.timers].find(([, value]) => value.delay === 80);
  ui.timers.delete(timerId);
  timer.callback();
  const second = ui.current();
  ui.node('play').dispatch('click');
  ui.node('frames').children[2].children[1].dispatch('click');
  const third = ui.current();
  await ui.deliver({ id: third.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'Bw==' }] } });
  await ui.deliver({ id: second.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'BAUG' }] } });
  assert.equal(ui.node('frame-title').textContent, '第三帧');
  assert.equal(ui.node('image').src, 'data:image/png;base64,Bw==');
  assert.equal([...ui.timers.values()].some((value) => value.delay === 80), false);
});

test('提交整卡修改意见无需图集导出', async () => {
  const ui = await panel();
  await open(ui);
  ui.node('feedback').value = '请修正第三帧姿态';
  ui.node('approve').dispatch('click');
  assert.deepEqual(JSON.parse(JSON.stringify(ui.current().params.arguments)), {
    token: 'a'.repeat(32), decision: 'REJECTED', feedback: '请修正第三帧姿态',
  });
});

test('选择完全部帧会阻止空导出，非旋转引擎不显示旋转选项', async () => {
  const ui = await panel();
  const value = sample();
  value.animation.target = 'unity';
  value.animation.rotationSupported = false;
  await open(ui, value);
  assert.equal(ui.node('rotation-label').hidden, true);
  for (const row of ui.node('frames').children) {
    row.children[0].checked = false;
    row.children[0].dispatch('change');
  }
  assert.equal(ui.node('export').disabled, true);
  ui.node('play').dispatch('click');
  assert.match(ui.node('notice').textContent, /至少选择一帧/);
});

test('没有说明的动画只保留播放和帧编辑，隐藏空白材料入口', async () => {
  const ui = await panel();
  await open(ui);
  assert.equal(ui.node('material-notes').hidden, true);
  assert.equal(ui.node('frames').children.length, 3);
});

test('帧图片读取失败显示实际参数，重试后恢复原图和可编辑画布', async () => {
  const ui = await panel();
  await open(ui);
  await ui.deliver({ id: ui.current().id, result: { isError: true, content: [{ type: 'text', text: '图片不可用' }] } });
  assert.equal(ui.node('preview').hidden, true);
  assert.equal(ui.node('image-retry').hidden, false);
  const map = ui.node('frame-map');
  assert.equal(map.hidden, false);
  const nodes = map.children[0].children[1].children;
  assert.equal(nodes[0].children[0].children[1].textContent, '200 × 100');
  assert.equal(nodes[1].children[0].children[1].textContent, '80 ms');
  ui.node('image-retry').dispatch('click');
  await ui.deliver({ id: ui.current().id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(map.hidden, true);
  assert.equal(ui.node('preview').hidden, false);
  assert.equal(ui.node('image').src, 'data:image/png;base64,AQID');
});
