import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { evaluateBalance } from '../../skills/app-game-balance/scripts/balance-model.mjs';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 模拟工坊消息和必要的 DOM 接口，直接执行卡片资源的脚本。 */
function mount(html, snapshot, { realEditor = false, workshopCardClient } = {}) {
  const handlers = new Map();
  const calls = [];
  const timers = new Map();
  let timerId = 0;
  const editor = { updates: [], disabled: false };

  /** 测试控制节流定时器，让实时预览验证不依赖系统调度。 */
  function flushTimers() {
    for (const [id, timer] of [...timers]) {
      if (timer.delay >= 1000) continue;
      timers.delete(id);
      timer.callback();
    }
  }

  /** 保存真实卡片注册的事件以驱动表单、画布和导出。 */
  function element(tag) {
    const arcs = [];
    const context = new Proxy({
      scale() { arcs.length = 0; },
      arc(x, y) { arcs.push({ x, y }); },
    }, { get: (target, key) => target[key] ?? (() => {}) });
    return {
      tag, children: [], listeners: new Map(), value: '', validity: { badInput: false }, dataset: {}, style: {},
      set id(id) { elements.set(id, this); },
      clientWidth: 540, clientHeight: 190, classList: { toggle() {} }, arcs,
      get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
      addEventListener(name, callback) { this.listeners.set(name, callback); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {},
      getRootNode() { return { activeElement: null }; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 540, height: 190, right: 540, bottom: 190 }; },
      setPointerCapture(id) { this.pointerId = id; },
      hasPointerCapture(id) { return this.pointerId === id; },
      releasePointerCapture(id) { if (this.pointerId === id) this.pointerId = undefined; },
      getContext() { return context; },
      querySelectorAll() { return []; },
    };
  }

  const elements = new Map(Array.from(html.matchAll(/\bid="([^"]+)"/gu), ([, id]) => [id, element(id)]));
  const document = { getElementById: (id) => elements.get(id), createElement: element,
    createDocumentFragment: () => element('fragment') };
  const parent = {
    postMessage(message) {
      if (message.method === 'ui/initialize') answer(message, {});
      if (message.method === 'ui/notifications/initialized') {
        handlers.get('message')({ source: parent, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result',
          params: { structuredContent: snapshot } } });
      }
      if (message.method === 'tools/call') calls.push(message);
    },
  };

  /** 允许测试乱序投递同一宿主中的两个真实工具返回。 */
  function answer({ id }, result) {
    handlers.get('message')({ source: parent, data: { jsonrpc: '2.0', id, result } });
  }

  const window = { parent, devicePixelRatio: 1, workshopCardClient,
    setTimeout(callback, delay = 0) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener: (name, callback) => handlers.set(name, callback) };
  window.createGameBalanceModelEditor = ({ container, onApply }) => {
    editor.container = container;
    editor.apply = onApply;
    return {
      setModel(model, options) { editor.updates.push({ model: structuredClone(model), options }); },
      setDisabled(disabled) { editor.disabled = disabled; },
    };
  };
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)];
  if (realEditor) runInNewContext(scripts.at(-2)[1], { document, window, structuredClone });
  runInNewContext(scripts.at(-1)[1], { document, window, structuredClone });
  return { elements, calls, answer, flushTimers, editor };
}

test('卡片点选关卡、编辑单点和变量，旧预览不会覆盖随后导出的候选', async () => {
  const { elements, calls, answer, baseline, model } = await mountBalance();
  assert.equal(elements.get('stage').children.length, 12);
  assert.equal(elements.get('charts').children.length, model.metrics.length);
  assert.match(elements.get('stage-scenarios').textContent, /有钱即买.*\n不购买/u);
  const stage = elements.get('stage');
  stage.value = '4';
  stage.listeners.get('change')();
  const hp = elements.get('metric-hp');
  hp.value = '225';
  hp.listeners.get('change')();
  const rewardStep = elements.get('parameters').children[0].children[0];
  rewardStep.value = '6';
  rewardStep.listeners.get('change')();
  assert.equal(elements.get('export').disabled, true);
  const [first, second] = calls;
  const firstModel = first.params.arguments.model;
  const secondModel = second.params.arguments.model;
  assert.equal(strategy(firstModel, 'hp').overrides['stage-05'], 225);
  assert.equal(secondModel.parameters.rewardStep, 6);
  const candidate = evaluateBalance(secondModel);
  answer(second, { structuredContent: { candidate } });
  await nextTurn();
  answer(first, { isError: true, content: [{ type: 'text', text: '旧请求失败' }] });
  await nextTurn();
  assert.equal(elements.get('export').disabled, false);
  assert.match(elements.get('stage-detail').textContent, /270 → 225/);
  assert.doesNotMatch(elements.get('status').textContent, /旧请求失败/);
  assert.equal(elements.get('parameters').children[0].children[0], rewardStep);
  assert.equal(elements.get('rows').children[0].children.length, 24);
  const exported = elements.get('export').listeners.get('click')();
  assert.equal(calls[2].params.name, 'export_game_balance');
  assert.equal(calls[2].params.arguments.exportRevision, 'missing');
  assert.equal(calls[2].params.arguments.model.parameters.rewardStep, 6);
  answer(calls[2], { structuredContent: { exportPath: 'balance.candidate.game.json', exportRevision: 'new', candidate } });
  await exported;
  assert.match(elements.get('status').textContent, /已导出/);
  elements.get('undo').listeners.get('click')();
  assert.equal(calls[3].params.arguments.model.parameters.rewardStep, 3);
  answer(calls[3], { structuredContent: { candidate: evaluateBalance(calls[3].params.arguments.model) } });
  await nextTurn();
  elements.get('restore-hp').listeners.get('click')();
  assert.equal(strategy(calls[4].params.arguments.model, 'hp').overrides, undefined);
  answer(calls[4], { structuredContent: { candidate: baseline } });
  await nextTurn();
  assert.match(elements.get('stage-detail').textContent, /270 → 270/);
});

/** 复用真实工作台配置，保证拖动对比覆盖跨关升级和首领计算。 */
async function mountBalance(example = 'arena', configure = () => {}, snapshotOptions = {}, mountOptions = {}) {
  const data = new URL(`../../skills/app-game-balance/examples/${example}/balance.json`, import.meta.url);
  const model = JSON.parse(await readFile(data, 'utf8'));
  configure(model);
  const baseline = evaluateBalance(model);
  const { contents: [{ text }] } = await readAppWorkshopResource('ui://app-workshop/v4/game-balance.html');
  const fixture = mount(text, { token: 'balance', model, baseline, candidate: baseline,
    exportPath: 'balance.candidate.game.json', exportRevision: 'missing', modelRevision: 'a'.repeat(64),
    gddOptions: [{ section: model.gdd.section, path: model.gdd.path, text: '设计章节内容' }], ...snapshotOptions }, mountOptions);
  await nextTurn();
  return { ...fixture, model, baseline };
}

/** 基线、草稿与预览统一使用配置声明的共享指标标识。 */
function strategy(model, id) {
  return model.metrics.find((metric) => metric.id === id).strategy;
}

/** 构造鼠标或触摸共用的指针事件，并按真实画布坐标进行命中。 */
function pointer(x, y, pointerId = 1) {
  return { pointerId, button: 0, buttons: 1, clientX: x, clientY: y, preventDefault() {} };
}

/** 取图中当前候选曲线的圆点，坐标来自真实绘图调用。 */
function candidatePoint(canvas, index, count = 12) {
  const point = canvas.arcs.slice(-count)[index];
  assert.ok(point, '候选曲线未绘制对应关卡');
  return point;
}

/** 推进节流和异步消息，让测试只依赖明确的调度顺序。 */
async function flushPreview(fixture) {
  fixture.flushTimers();
  await nextTurn();
}

test('拖动首领血量时实时更新两种情景，松手只覆盖该关且整次拖动可一次撤销', async () => {
  const fixture = await mountBalance();
  const { elements, calls, answer } = fixture;
  const stage = elements.get('stage');
  stage.value = '4';
  stage.listeners.get('change')();
  const canvas = elements.get('charts').children[1].children[1];
  const point = candidatePoint(canvas, 4);
  canvas.listeners.get('pointerdown')(pointer(point.x, point.y));
  canvas.listeners.get('pointermove')(pointer(point.x + 40, point.y + 20));
  await flushPreview(fixture);
  assert.equal(calls.length, 1, '拖动中应发出实时预览');
  const first = calls[0];
  assert.equal(first.params.name, 'preview_game_balance');
  const firstModel = first.params.arguments.model;
  assert.deepEqual(Object.keys(strategy(firstModel, 'hp').overrides), ['stage-05']);
  const firstValue = strategy(firstModel, 'hp').overrides['stage-05'];
  assert.ok(Number.isInteger(firstValue) && firstValue < 270);
  const firstCandidate = evaluateBalance(firstModel);
  answer(first, { structuredContent: { candidate: firstCandidate } });
  await nextTurn();

  // 首领行分别显示有钱即买和跳过升级，拖动尚未松手时即可观察差异。
  const rows = elements.get('rows').children[0].children;
  const head = elements.get('columns').children.findIndex(({ textContent }) => textContent.startsWith('首领击杀时间'));
  assert.equal(rows[8].children[head].textContent,
    firstCandidate.scenarios[0].rows[4].values.killSeconds.toLocaleString('zh-CN', { maximumFractionDigits: 10 }));
  assert.equal(rows[9].children[head].textContent,
    firstCandidate.scenarios[1].rows[4].values.killSeconds.toLocaleString('zh-CN', { maximumFractionDigits: 10 }));
  assert.match(elements.get('stage-scenarios').textContent, /有钱即买.*首领.*\n不购买.*首领/u);
  assert.equal(elements.get('export').disabled, true, '拖动中不能导出中间值');

  canvas.listeners.get('pointermove')(pointer(point.x - 70, point.y + 35));
  await flushPreview(fixture);
  assert.equal(calls.length, 2);
  const second = calls[1];
  const secondModel = second.params.arguments.model;
  assert.deepEqual(Object.keys(strategy(secondModel, 'hp').overrides), ['stage-05']);
  assert.ok(strategy(secondModel, 'hp').overrides['stage-05'] < firstValue);
  answer(second, { structuredContent: { candidate: evaluateBalance(secondModel) } });
  await nextTurn();
  canvas.listeners.get('pointerup')(pointer(point.x - 70, point.y + 35));
  await flushPreview(fixture);
  // 某些实现会在松手时重算最终值，继续使用真实求值响应。
  for (const call of calls.slice(2)) {
    answer(call, { structuredContent: { candidate: evaluateBalance(call.params.arguments.model) } });
  }
  await nextTurn();
  assert.equal(elements.get('metric-hp').value, String(strategy(secondModel, 'hp').overrides['stage-05']));
  assert.equal(elements.get('stage').value, '4');
  assert.equal(elements.get('undo').disabled, false);
  assert.equal(calls.some((call) => call.params.name === 'export_game_balance'), false);
  const beforeUndo = calls.length;
  elements.get('undo').listeners.get('click')();
  const undo = calls[beforeUndo];
  assert.ok(undo, '撤销应重新预览原模型');
  assert.equal(strategy(undo.params.arguments.model, 'hp').overrides, undefined);
  answer(undo, { structuredContent: { candidate: evaluateBalance(undo.params.arguments.model) } });
  await nextTurn();
  assert.equal(elements.get('metric-hp').value, '');
  assert.match(elements.get('stage-detail').textContent, /270 → 270/);
  assert.equal(elements.get('undo').disabled, true);
});

test('取消拖动和未移动单击均不留下覆盖，取消前的异步结果不能覆盖原值', async () => {
  const fixture = await mountBalance();
  const { elements, calls, answer } = fixture;
  const stage = elements.get('stage');
  stage.value = '4';
  stage.listeners.get('change')();
  const canvas = elements.get('charts').children[1].children[1];
  let point = candidatePoint(canvas, 4);
  canvas.listeners.get('pointerdown')(pointer(point.x, point.y));
  canvas.listeners.get('pointerup')(pointer(point.x, point.y));
  await flushPreview(fixture);
  assert.equal(calls.length, 0);
  assert.equal(elements.get('metric-hp').value, '');
  assert.equal(elements.get('undo').disabled, true);

  point = candidatePoint(canvas, 4);
  canvas.listeners.get('pointerdown')(pointer(point.x, point.y));
  canvas.listeners.get('pointermove')(pointer(point.x, point.y + 30));
  await flushPreview(fixture);
  assert.equal(calls.length, 1);
  const old = calls[0];
  canvas.listeners.get('pointercancel')(pointer(point.x, point.y + 30));
  answer(old, { structuredContent: { candidate: evaluateBalance(old.params.arguments.model) } });
  await flushPreview(fixture);
  for (const call of calls.slice(1)) {
    answer(call, { structuredContent: { candidate: evaluateBalance(call.params.arguments.model) } });
  }
  await nextTurn();
  assert.equal(elements.get('metric-hp').value, '');
  assert.match(elements.get('stage-detail').textContent, /270 → 270/);
  assert.equal(elements.get('undo').disabled, true);
  assert.equal(calls.some((call) => call.params.name === 'export_game_balance'), false);
});

test('纵向拖动奖励联动升级，松手先于预览返回也只提交最新位置', async () => {
  const fixture = await mountBalance();
  const { elements, calls, answer } = fixture;
  const canvas = elements.get('charts').children[0].children[1];
  const point = candidatePoint(canvas, 3);
  canvas.listeners.get('pointerdown')(pointer(point.x, point.y));
  canvas.listeners.get('pointermove')(pointer(point.x, point.y + 12));
  await flushPreview(fixture);
  const old = calls[0];
  assert.deepEqual(Object.keys(strategy(old.params.arguments.model, 'reward').overrides), ['stage-04']);
  canvas.listeners.get('pointermove')(pointer(point.x, point.y + 38));
  await flushPreview(fixture);
  assert.equal(calls.length, 1, '实时预览在途时只记录最新的指针坐标');
  canvas.listeners.get('pointerup')(pointer(point.x, point.y + 43));
  await flushPreview(fixture);
  assert.equal(calls.length, 2);
  const final = calls[1];
  const model = final.params.arguments.model;
  const overrides = strategy(model, 'reward').overrides;
  assert.deepEqual(Object.keys(overrides), ['stage-04']);
  assert.ok(overrides['stage-04'] < 30);
  assert.equal(strategy(model, 'hp').overrides, undefined);
  const candidate = evaluateBalance(model);
  assert.equal(candidate.scenarios[0].rows.findIndex(({ values }) => values.upgraded === 1), 5);
  answer(final, { structuredContent: { candidate } });
  await nextTurn();
  answer(old, { structuredContent: { candidate: evaluateBalance(old.params.arguments.model) } });
  await nextTurn();
  assert.equal(elements.get('metric-reward').value, String(overrides['stage-04']));
  const head = elements.get('columns').children.findIndex(({ textContent }) => textContent === '已升级');
  const rows = elements.get('rows').children[0].children;
  assert.equal(rows[8].children[head].textContent, '0');
  assert.equal(rows[10].children[head].textContent, '1');
  assert.equal(elements.get('export').disabled, false);
});

test('不同 GDD 的模型动态显示三种情景、指标单位和非等距横轴，并能拖动其独有指标', async () => {
  const fixture = await mountBalance('expedition', (model) => {
    model.axis.points[3].value = 8;
    model.axis.points[4].value = 10;
  });
  const { elements, calls, answer } = fixture;
  assert.match(elements.get('source').textContent, /GDD\.md.*远征体力与经验/u);
  assert.equal(elements.get('axis-label').textContent, '远征日');
  assert.equal(elements.get('charts').children.length, 4);
  assert.equal(elements.get('metric-hp'), undefined);
  assert.equal(elements.get('stage-scenarios').textContent.split('\n').length, 3);
  assert.match(elements.get('stage-scenarios').textContent, /体力受限.*当日剩余体力 6 体力/u);
  const canvas = elements.get('charts').children[1].children[1];
  const [first, second, , fourth, fifth] = canvas.arcs.slice(-5);
  assert.ok(fifth.x - fourth.x > second.x - first.x);
  canvas.listeners.get('pointerdown')(pointer(fourth.x, fourth.y));
  canvas.listeners.get('pointermove')(pointer(fourth.x, fourth.y + 20));
  await flushPreview(fixture);
  const preview = calls[0];
  assert.deepEqual(Object.keys(strategy(preview.params.arguments.model, 'experience').overrides), ['day-4']);
  answer(preview, { structuredContent: { candidate: evaluateBalance(preview.params.arguments.model) } });
  await nextTurn();
  canvas.listeners.get('pointerup')(pointer(fourth.x, fourth.y + 20));
  assert.match(elements.get('stage-detail').textContent, /获得经验/u);
  assert.equal(elements.get('stage-scenarios').textContent.split('\n').length, 3);
  assert.ok(Number(elements.get('metric-experience').value) < 48);
});

test('明细按节点分页，分页不会截断完整曲线', async () => {
  const { elements } = await mountBalance('expedition', (model) => {
    model.axis.points = Array.from({ length: 45 }, (_, index) =>
      ({ id: `day-${index + 1}`, label: `第 ${index + 1} 日`, value: index + 1 }));
  });
  const canvas = elements.get('charts').children[0].children[1];
  assert.equal(canvas.arcs.length, 90);
  assert.equal(elements.get('rows-range').textContent, '节点 1–30 / 45');
  assert.equal(elements.get('rows-previous').disabled, true);
  elements.get('rows-next').listeners.get('click')();
  assert.equal(elements.get('stage').value, '30');
  assert.equal(elements.get('rows-range').textContent, '节点 31–45 / 45');
  assert.equal(elements.get('rows-next').disabled, true);
  assert.equal(canvas.arcs.length, 90);
});

/** 从纯文本标签定位控件，保证测试经过真实表单字段和按钮。 */
function descendants(element) {
  return [element, ...element.children.flatMap(descendants)];
}

test('真实模型表单选 GDD 章节并修改横轴，应用失败保留输入后可再次应用', async () => {
  const options = [
    { section: '远征体力与经验', path: 'GDD.md', text: '原设计内容' },
    { section: '玩法节奏', path: 'GDD.md', text: '新设计章节正文' },
  ];
  const fixture = await mountBalance('expedition', () => {}, { gddOptions: options }, { realEditor: true });
  const { elements, calls, answer } = fixture;
  const details = elements.get('model-details');
  details.open = true;
  details.listeners.get('toggle')();
  assert.equal(elements.get('export').disabled, true);
  const form = elements.get('model-editor');
  const field = (title) => {
    const label = descendants(form).find((item) => item.tag === 'label' && item.textContent === title);
    assert.ok(label, `缺少表单字段 ${title}`);
    return label.children[0];
  };
  const chapter = field('GDD 章节');
  chapter.value = '玩法节奏';
  chapter.listeners.get('change')();
  assert.ok(descendants(form).some((item) => item.tag === 'pre' && item.textContent === '新设计章节正文'));
  const axis = field('横轴名称');
  axis.value = '探险阶段';
  axis.listeners.get('change')();
  const applyButton = () => {
    const button = descendants(form).find((item) => item.tag === 'button' && item.textContent === '应用模型配置');
    assert.ok(button, '缺少应用按钮');
    return button;
  };
  const rejected = applyButton().listeners.get('click')();
  const rejectedCall = calls.at(-1);
  assert.equal(rejectedCall.params.name, 'preview_game_balance');
  assert.equal(rejectedCall.params.arguments.includeBaseline, true);
  assert.equal(rejectedCall.params.arguments.model.gdd.section, '玩法节奏');
  assert.equal(rejectedCall.params.arguments.model.axis.label, '探险阶段');
  answer(rejectedCall, { isError: true, content: [{ type: 'text', text: '无效公式' }] });
  await rejected;
  assert.equal(field('横轴名称').value, '探险阶段');
  assert.equal(field('GDD 章节').value, '玩法节奏');
  assert.equal(elements.get('axis-label').textContent, '远征日');
  assert.ok(descendants(form).some((item) => /无效公式/u.test(item.textContent || '')));

  const applied = applyButton().listeners.get('click')();
  const request = calls.at(-1);
  const nextModel = request.params.arguments.model;
  const candidate = evaluateBalance(nextModel);
  answer(request, { structuredContent: { candidate, baseline: candidate, baselineMode: 'structure',
    gdd: { path: 'GDD.md', section: '玩法节奏' } } });
  await applied;
  assert.equal(elements.get('axis-label').textContent, '探险阶段');
  assert.match(elements.get('source').textContent, /玩法节奏/u);
  assert.equal(details.open, false);
  assert.equal(elements.get('undo').disabled, false);
  const undo = elements.get('undo').listeners.get('click')();
  const undoCall = calls.at(-1);
  assert.equal(undoCall.params.arguments.includeBaseline, true);
  const restored = evaluateBalance(undoCall.params.arguments.model);
  answer(undoCall, { structuredContent: { candidate: restored, baseline: restored, baselineMode: 'saved',
    gdd: { path: 'GDD.md', section: '远征体力与经验' } } });
  await undo;
  assert.equal(elements.get('axis-label').textContent, '远征日');
  assert.equal(elements.get('undo').disabled, true);
});

test('新建模型应用新的节点、指标和情景，保存后才可导出', async () => {
  const { elements, calls, answer, editor, model } = await mountBalance('expedition', () => {},
    { modelRevision: 'missing' });
  assert.equal(elements.get('export').disabled, true);
  const next = structuredClone(model);
  next.axis.label = '挑战轮次';
  next.axis.points.push({ id: 'day-6', label: '第 6 日', value: 6 });
  next.metrics.push({ id: 'prestige', label: '声望', unit: '点', strategy: { kind: 'constant', value: 4 } });
  next.scenarios.push({ ...structuredClone(next.scenarios[0]), id: 'additional', label: '新增情景' });
  const applying = editor.apply(next);
  const preview = calls.at(-1);
  assert.equal(preview.params.name, 'preview_game_balance');
  assert.equal(preview.params.arguments.includeBaseline, true);
  const candidate = evaluateBalance(next);
  answer(preview, { structuredContent: { candidate, baseline: candidate, baselineMode: 'structure',
    gdd: { path: 'GDD.md', section: next.gdd.section } } });
  await applying;
  assert.equal(elements.get('axis-label').textContent, '挑战轮次');
  assert.equal(elements.get('stage').children.length, 6);
  assert.equal(elements.get('charts').children.length, 5);
  assert.equal(elements.get('stage-scenarios').textContent.split('\n').length, 4);
  assert.equal(elements.get('export').disabled, true);
  const saving = elements.get('save-model').listeners.get('click')();
  const save = calls.at(-1);
  assert.equal(save.params.name, 'save_game_balance_model');
  assert.equal(save.params.arguments.modelRevision, 'missing');
  assert.equal(save.params.arguments.model.metrics.at(-1).id, 'prestige');
  answer(save, { structuredContent: { modelRevision: 'b'.repeat(64), baseline: candidate, candidate,
    gdd: { path: 'GDD.md', section: next.gdd.section }, baselineMode: 'saved',
    exportRevision: 'missing', staleExport: false } });
  await saving;
  assert.equal(elements.get('export').disabled, false);
  const exporting = elements.get('export').listeners.get('click')();
  const exportCall = calls.at(-1);
  assert.equal(exportCall.params.name, 'export_game_balance');
  assert.equal(exportCall.params.arguments.model.axis.label, '挑战轮次');
  assert.equal(exportCall.params.arguments.model.scenarios.length, 4);
  answer(exportCall, { structuredContent: { candidate, exportPath: 'balance.candidate.game.json',
    exportRevision: 'c'.repeat(64) } });
  await exporting;
  assert.match(elements.get('status').textContent, /已导出/u);
});

test('真实表单展示章节默认建议，只有明确采用才替换草稿', async () => {
  const options = [
    { section: '远征体力与经验', path: 'GDD.md', text: '五天远征。' },
    { section: '挑战节奏', path: 'GDD.md', text: '每轮完成三次挑战。' },
  ];
  const initialEvidence = [{ field: '横轴', status: 'explicit', detail: '五天', source: '五天远征' }];
  const { elements, calls, answer, model } = await mountBalance('expedition', () => {},
    { gddOptions: options, inferredDefaults: initialEvidence }, { realEditor: true });
  const details = elements.get('model-details');
  details.open = true;
  details.listeners.get('toggle')();
  const form = elements.get('model-editor');
  const field = (title) => descendants(form).find((item) => item.tag === 'label' && item.textContent === title).children[0];
  const button = (title) => descendants(form).find((item) => item.tag === 'button' && item.textContent === title);
  assert.ok(descendants(form).some((item) => /原文依据.*五天/u.test(item.textContent || '')));
  const stale = button('从该章节填充默认值').listeners.get('click')();
  const staleCall = calls.at(-1);
  const selector = field('GDD 章节');
  selector.value = '挑战节奏';
  selector.listeners.get('change')();
  answer(staleCall, { structuredContent: { model, defaults: initialEvidence } });
  await stale;
  assert.equal(button('采用建议填充草稿'), undefined);

  const suggest = button('从该章节填充默认值').listeners.get('click')();
  const suggestionCall = calls.at(-1);
  assert.equal(suggestionCall.params.name, 'suggest_game_balance_model');
  assert.equal(suggestionCall.params.arguments.section, '挑战节奏');
  const draft = structuredClone(model);
  draft.gdd.section = '挑战节奏';
  draft.axis.label = '挑战轮次';
  const evidence = [{ field: '奖励数值', status: 'placeholder', detail: '章节点未给设定' }];
  answer(suggestionCall, { structuredContent: { model: draft, defaults: evidence } });
  await suggest;
  assert.equal(field('横轴名称').value, '远征日');
  assert.ok(descendants(form).some((item) => /待确认.*奖励数值/u.test(item.textContent || '')));
  button('采用建议填充草稿').listeners.get('click')();
  assert.equal(field('横轴名称').value, '挑战轮次');
  assert.equal(elements.get('axis-label').textContent, '远征日');
  const applying = button('应用模型配置').listeners.get('click')();
  const preview = calls.at(-1);
  const candidate = evaluateBalance(preview.params.arguments.model);
  answer(preview, { structuredContent: { baseline: candidate, candidate, baselineMode: 'structure',
    gdd: { path: 'GDD.md', section: '挑战节奏' } } });
  await applying;
  assert.equal(elements.get('axis-label').textContent, '挑战轮次');
});

test('折叠自然语言表单后点保存，仍须先推断和预览才允许写模型', async () => {
  const { elements, calls, answer, model } = await mountBalance('expedition', () => {},
    { modelRevision: 'a'.repeat(64) }, { realEditor: true });
  const details = elements.get('model-details');
  details.open = true;
  details.listeners.get('toggle')();
  const form = elements.get('model-editor');
  const description = descendants(form).find((item) => item.tag === 'textarea');
  assert.ok(description, '缺少自然语言输入');
  description.value = '获得经验从20开始，每日增加4点，最多40点。';
  description.listeners.get('input')();
  details.open = false;
  details.listeners.get('toggle')();

  const save = elements.get('save-model');
  const preflight = save.listeners.get('click')();
  const suggestion = calls.at(-1);
  assert.equal(suggestion.params.name, 'suggest_game_balance_model');
  assert.equal(suggestion.params.arguments.description, description.value);
  assert.equal(details.open, true);
  const next = structuredClone(model);
  next.authoring = { description: description.value, parameterLabels: {} };
  const evidence = [{ field: '经验', status: 'explicit', detail: '首日 20，日增 4，最多 40' }];
  answer(suggestion, { structuredContent: { model: next, defaults: evidence } });
  await preflight;
  assert.equal(calls.some((item) => item.params.name === 'save_game_balance_model'), false);
  const findButton = (label) => descendants(form).find((item) => item.tag === 'button' && item.textContent === label);
  findButton('采用建议填充草稿').listeners.get('click')();
  const applying = findButton('应用模型配置').listeners.get('click')();
  const preview = calls.at(-1);
  assert.equal(preview.params.name, 'preview_game_balance');
  const candidate = evaluateBalance(preview.params.arguments.model);
  answer(preview, { structuredContent: { candidate, baseline: candidate, baselineMode: 'structure',
    gdd: { path: 'GDD.md', section: model.gdd.section } } });
  await applying;
  const saving = save.listeners.get('click')();
  const payload = calls.at(-1);
  assert.equal(payload.params.name, 'save_game_balance_model');
  assert.equal(payload.params.arguments.model.authoring.description, next.authoring.description);
  answer(payload, { structuredContent: { candidate, baseline: candidate, baselineMode: 'saved',
    modelRevision: 'b'.repeat(64), exportRevision: 'missing' } });
  await saving;
  assert.match(elements.get('status').textContent, /模型已保存/u);
});

test('推断在途时修改自然语言，立即可以请求新文本并忽略旧建议', async () => {
  const { elements, calls, answer, model } = await mountBalance('expedition', () => {}, {}, { realEditor: true });
  const details = elements.get('model-details');
  details.open = true;
  details.listeners.get('toggle')();
  const form = elements.get('model-editor');
  const text = () => descendants(form).find((item) => item.tag === 'textarea');
  const button = (label) => descendants(form).find((item) => item.tag === 'button' && item.textContent === label);
  text().value = '奖励从 40 开始，每日增加 2。';
  text().listeners.get('input')();
  const older = button('保存前推断').listeners.get('click')();
  const olderCall = calls.at(-1);
  text().value = '奖励从 20 开始，每日增加 3。';
  text().listeners.get('input')();
  assert.equal(button('保存前推断').disabled, false);
  const newer = button('保存前推断').listeners.get('click')();
  const newerCall = calls.at(-1);
  assert.match(newerCall.params.arguments.description, /20/u);
  answer(olderCall, { structuredContent: { model, defaults: [{ field: '旧值', detail: '40', status: 'explicit' }] } });
  await older;
  assert.equal(button('采用建议填充草稿'), undefined);
  answer(newerCall, { structuredContent: { model, defaults: [{ field: '新值', detail: '20', status: 'explicit' }] } });
  await newer;
  assert.ok(descendants(form).some((item) => /新值.*20/u.test(item.textContent || '')));
});

test('数值工作台也通过共享客户端握手，让内嵌宿主感知曲线与表单编辑', async () => {
  const calls = [];
  const workshopCardClient = {
    /** 只观察实际握手，不改写工具请求或模型。 */
    request(raw, method, params) {
      calls.push(method);
      return raw(method, params);
    },
  };
  const { elements } = await mountBalance('arena', undefined, {}, { workshopCardClient });
  assert.deepEqual(calls, ['ui/initialize']);
  assert.ok(elements.get('charts').children.length);
});
