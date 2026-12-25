import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import '../../skills/app-workflow-control/assets/visual-tuner-core.js';

const core = globalThis.WorkshopVisualTunerCore;

/** 用合成的字节序列覆盖单通道数学，不读取用户素材或屏幕。 */
function gray(...levels) {
  return new Uint8ClampedArray(levels.flatMap(value => [value, value, value, 255]));
}

test('配方只接受可回放的参数、尺寸、颜色和归一化笔划', () => {
  const recipe = core.normalize({ params: { hue: -180, saturation: 100, outlineColor: '#Ff0033' } });
  assert.equal(core.validate(recipe), recipe);
  assert.equal(recipe.params.intensity, 100);
  assert.throws(() => core.validate({ ...recipe, approved: true }), /未知字段/);
  assert.throws(() => core.validateParams({ hue: 181 }), /超出范围/);
  assert.throws(() => core.validateParams({ sharpness: 1.5 }), /超出范围/);
  assert.throws(() => core.validateParams({ exposure: 1 }), /未知字段/);
  assert.throws(() => core.validateParams({ outlineColor: 'red' }), /色值/);
  assert.throws(() => core.validateSize(4096, 4097), /总像素/);
  assert.throws(() => core.validateSize(16385, 1), /单边/);
  assert.throws(() => core.render(gray(20), 2, 1, recipe), /RGBA/);
  assert.throws(() => core.normalize({ selection: { mode: 'connected' } }), /字段/);
  assert.throws(() => core.normalize({ selection: { mode: 'connected', seed: [10001, 0] } }), /超出范围/);
  const stroke = { erase: false, size: 40, points: [[0, 0]] };
  assert.throws(() => core.normalize({ selection: { strokes: Array(4000).fill(stroke) } }), /过于复杂/);
  assert.throws(() => core.normalize({ selection: { strokes: [{ ...stroke, points: Array(6001).fill([1, 1]) }] } }), /6000/);
});

test('原图只读，强度零不改变字节，色彩与明暗按原像素计算', () => {
  const rgb = new Uint8ClampedArray([250, 50, 120, 120, 15, 25, 36, 0]);
  const original = rgb.slice();
  const neutral = core.render(rgb, 2, 1, core.normalize());
  assert.notEqual(neutral, rgb);
  assert.deepEqual(neutral, original);
  const flat = core.render(rgb, 2, 1, core.normalize({ params: { saturation: -100 } }));
  assert.equal(flat[0], flat[1]);
  assert.equal(flat[1], flat[2]);
  assert.equal(flat[3], 120);
  assert.deepEqual(flat.slice(4), rgb.slice(4));
  assert.deepEqual(core.render(rgb, 2, 1, core.normalize({ params: { intensity: 0, hue: 135, outline: 4 } })), original);
  assert.deepEqual(original, rgb);
  assert.deepEqual(core.render(gray(0, 255), 2, 1, core.normalize({ params: { shadows: 25, highlights: -35 } })), gray(25, 220));
  assert.deepEqual(core.render(gray(64, 192), 2, 1, core.normalize({ params: { contrast: -100 } })), gray(128, 128));
  const warm = core.render(gray(100), 1, 1, core.normalize({ params: { temperature: 50 } }));
  assert.ok(warm[0] > warm[1] && warm[1] > warm[2]);
  const hue = core.render(rgb, 2, 1, core.normalize({ params: { hue: 90 } }));
  assert.notDeepEqual(hue, original);
});

test('锐化和柔化遵守透明度边界，透明区域点选允许局部描边', () => {
  const input = gray(40, 160, 40);
  const sharp = core.render(input, 3, 1, core.normalize({ params: { sharpness: 80 } }));
  const soft = core.render(input, 3, 1, core.normalize({ params: { softness: 100 } }));
  assert.ok(sharp[4] > input[4]);
  assert.deepEqual(soft, gray(80, 80, 80));
  const edge = new Uint8ClampedArray([255, 0, 0, 0, 60, 90, 130, 255, 0, 255, 0, 0]);
  assert.deepEqual(core.render(edge, 3, 1, core.normalize({ params: { softness: 100 } })), edge);
  const outlined = core.render(edge, 3, 1, core.normalize({
    params: { outline: 1, outlineColor: '#030507' },
    selection: { mode: 'connected', seed: [0, 0] },
  }));
  assert.deepEqual(Array.from(outlined), [3, 5, 7, 255, 60, 90, 130, 255, 0, 255, 0, 0]);
});

test('泛光与颗粒默认关闭，邻域泛光不改变透明度，颗粒可重复回放', () => {
  const source = gray(0, 255, 255, 255, 128, 128, 128, 128);
  source[7] = 0;
  const { params } = core.normalize();
  assert.equal(params.glow, 0);
  assert.equal(params.grain, 0);
  assert.throws(() => core.validateParams({ grain: -1 }), /超出范围/);
  assert.throws(() => core.validateParams({ glow: 101 }), /超出范围/);
  const bloom = core.render(source, 8, 1, core.normalize({ params: { glow: 80 } }));
  assert.ok(bloom[0] > source[0]);
  assert.deepEqual(bloom.slice(4, 8), source.slice(4, 8));
  const recipe = core.normalize({ params: { grain: 70 }, selection: { mode: 'color', color: '#808080', tolerance: 0 } });
  const grain = core.render(source, 8, 1, recipe);
  assert.deepEqual(grain, core.render(source, 8, 1, JSON.parse(JSON.stringify(recipe))));
  assert.deepEqual(grain.slice(0, 16), source.slice(0, 16));
  assert.notDeepEqual(grain.slice(16), source.slice(16));
  assert.equal(grain[16], grain[17]);
  assert.equal(grain[17], grain[18]);
  assert.match(core.describe(recipe), /颗粒/);
});

test('选色替换仅作用于指定颜色，强度可混合，不能将替换色带入整图', () => {
  const source = new Uint8ClampedArray([10, 20, 30, 128, 80, 90, 100, 255]);
  const selection = { mode: 'color', color: '#0a141e', replacement: '#32465a', tolerance: 0 };
  const recipe = core.normalize({ selection });
  assert.deepEqual(Array.from(core.render(source, 2, 1, recipe)), [50, 70, 90, 128, 80, 90, 100, 255]);
  assert.deepEqual(Array.from(core.render(source, 2, 1, core.normalize({ selection, params: { intensity: 50 } }))),
    [30, 45, 60, 128, 80, 90, 100, 255]);
  assert.match(core.describe(recipe), /替换为 #32465a/);
  assert.throws(() => core.normalize({ selection: { ...selection, mode: 'all' } }), /未知字段/);
  assert.throws(() => core.normalize({ selection: { ...selection, replacement: 'pink' } }), /色值/);
});

test('选色作用于同色像素，连通选区不跨越阻隔，可通过画笔追加和擦除', () => {
  const input = gray(0, 0, 255, 0, 0);
  /** 读取五个采样点的权重。 */
  function weights(selection) {
    return Array.from(core.selectionMask(input, 5, 1, core.normalize({ selection }).selection));
  }
  assert.deepEqual(weights({ mode: 'color', color: '#000000', tolerance: 0 }), [255, 255, 0, 255, 255]);
  assert.deepEqual(weights({ mode: 'connected', seed: [10000, 0] }), [0, 0, 0, 255, 255]);
  const strokes = [
    { size: 50, erase: false, points: [[0, 0], [5000, 0]] },
    { size: 50, erase: true, points: [[2500, 0]] },
  ];
  assert.deepEqual(weights({ mode: 'connected', seed: [10000, 0], strokes }), [255, 0, 255, 255, 255]);
  assert.deepEqual(weights({ mode: 'brush', strokes }), [255, 0, 255, 0, 0]);
  const adjusted = core.render(input, 5, 1, core.normalize({ selection: { mode: 'brush', strokes }, params: { brightness: 100 } }));
  assert.deepEqual(adjusted, gray(127, 0, 255, 0, 0));
});

test('主体和背景限于边缘一致的输入，复杂场景禁止自动选择', () => {
  const input = gray(0, 0, 0, 0, 255, 0, 0, 0, 0);
  const recipe = core.normalize({ selection: { mode: 'subject' } });
  assert.equal(core.backgroundKind(input, 3, 3), 'solid');
  const mask = core.selectionMask(input, 3, 3, recipe.selection);
  assert.deepEqual(Array.from(mask), [0, 0, 0, 0, 255, 0, 0, 0, 0]);
  input[0] = 210;
  assert.equal(core.backgroundKind(input, 3, 3), '');
  assert.throws(() => core.render(input, 3, 3, recipe), /边缘不统一/);
  for (let i = 3; i < input.length; i += 4) if (i !== 19) input[i] = 0;
  assert.equal(core.backgroundKind(input, 3, 3), 'transparent');
  assert.equal(core.selectionMask(input, 3, 3, { ...recipe.selection, mode: 'background' })[4], 0);
});

/** 只模拟编辑器使用的最小 DOM 和内存画布，不打开浏览器或生成实际文件。 */
async function editor(pixels = gray(...Array(15).fill(42))) {
  const frames = new Map();
  const listeners = new Map();
  const downloads = [];
  let sequence = 0;
  /** 记录控件关系和事件，支持编辑器内的点击、拖动、键盘和关闭。 */
  function element(tag) {
    const events = new Map(), attrs = new Map();
    return {
      localName: tag, children: [], style: { setProperty() {} }, dataset: {}, value: '',
      /** 保留父节点供隐藏和移除操作使用。 */
      append(child) { child.parentElement = this; this.children.push(child); },
      /** 关闭后从文档树移除。 */
      remove() { this.parentElement.children = this.parentElement.children.filter(n => n !== this); },
      /** 保留可访问性属性供断言。 */
      setAttribute(key, val) { attrs.set(key, val); },
      /** 按属性定位控件。 */
      getAttribute(key) { return attrs.get(key); },
      /** 支持同一事件的多个监听器。 */
      addEventListener(type, fn) { events.set(type, [...(events.get(type) || []), fn]); },
      /** 按绑定次序派发事件。 */
      fire(type, event = {}) { return Promise.all((events.get(type) || []).map(fn => fn(event))); },
      /** 本地下载仅记录请求的文件名和地址。 */
      click() {
        if (tag === 'a') downloads.push({ filename: this.download, url: this.href });
        return this.fire('click');
      },
      /** 打开原生模态框的替身。 */
      showModal() { this.open = true; },
      /** 触发释放画布和监听器的逻辑。 */
      close() { this.open = false; return this.fire('close'); },
      /** 记录实际请求的 PNG 尺寸，不执行编码。 */
      toDataURL() { return 'data:image/png;base64,' + this.width + 'x' + this.height; },
      /** 使用纯内存数组提供假像素。 */
      getContext() {
        return {
          drawImage() {}, putImageData() {},
          getImageData: () => ({ data: pixels.slice() }),
        };
      },
      /** 让事件点归一化与画布像素数无关。 */
      getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
      setPointerCapture() {},
    };
  }
  const body = element('body');
  const window = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
  };
  const context = createContext({
    document: { body, createElement: element }, window, WorkshopVisualTunerCore: core,
    requestAnimationFrame(fn) { frames.set(++sequence, fn); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); },
    /** 内存预览只保存传入的数组，不模拟真实的屏幕输出。 */
    ImageData: class { constructor(data) { this.data = data; } },
  });
  runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/visual-tuner.js', import.meta.url), 'utf8'), context);
  /** 收集当前挂载的控件，不保留已关闭对话框。 */
  function nodes(root = body) { return [root, ...root.children.flatMap(nodes)]; }
  /** 消费一轮合并过的预览刷新。 */
  function flush() { for (const [id, fn] of frames) { frames.delete(id); fn(); } }
  const source = { localName: 'img', complete: true, naturalWidth: 5, naturalHeight: 3 };
  return {
    body, source, listeners, frames, downloads, flush, api: window.WorkshopVisualTuner,
    text: label => nodes().find(n => n.textContent === label),
    attr: label => nodes().find(n => n.getAttribute('aria-label') === label),
    tag: tag => nodes().find(n => n.localName === tag),
    check: () => nodes().find(n => n.type === 'checkbox'),
  };
}

test('预设、建议、连续拖动、撤销重做、手绘、下载和保存均独立于审阅动作', async () => {
  const ui = await editor();
  const saved = [];
  const options = {
    source: ui.source, title: '素材 A', onApply: async draft => saved.push(draft),
    recommendations: [{ title: '柔化高光', reason: '缓和亮部反差', params: { highlights: -20 } }],
  };
  await ui.api.open(options);
  ui.flush();
  assert.equal(ui.body.children.length, 1);
  assert.ok(ui.text('缓和亮部反差'));
  await ui.text('自然通透').click();
  assert.equal(ui.attr('明度').value, 6);
  const check = ui.check();
  check.checked = true;
  await check.fire('change');
  assert.equal(ui.attr('高光').value, -20);
  check.checked = false;
  await check.fire('change');
  assert.equal(ui.attr('高光').value, 0);
  for (const n of [10, 20, 30]) {
    ui.attr('明度').value = n;
    await ui.attr('明度').fire('input');
  }
  assert.equal(ui.frames.size, 1);
  await ui.text('撤销').click();
  assert.equal(ui.attr('明度').value, 6);
  await ui.text('重做').click();
  assert.equal(ui.attr('明度').value, 30);
  await ui.text('重置').click();
  assert.equal(ui.attr('明度').value, 0);
  await ui.text('撤销').click();
  const canvas = ui.tag('canvas');
  const event = { clientX: 10, clientY: 20, button: 0, pointerId: 1 };
  await ui.text('滑动对比').click();
  await canvas.fire('pointerdown', event);
  await canvas.fire('pointerup', { ...event, clientX: 80 });
  ui.flush();
  assert.equal(ui.attr('原图占比').value, 80);
  await ui.text('手绘蒙版').click();
  await canvas.fire('pointerdown', event);
  await canvas.fire('pointerup', { ...event, clientX: 70 });
  ui.flush();
  await ui.text('导出 PNG').click();
  await ui.text('导出参数').click();
  assert.equal(ui.downloads[0].url, 'data:image/png;base64,5x3');
  const recipe = JSON.parse(decodeURIComponent(ui.downloads[1].url.split(',')[1]));
  assert.deepEqual(recipe.selection.strokes[0].points, [[1000, 2000], [7000, 2000]]);
  assert.equal(saved.length, 0);
  ui.attr('应用范围').value = 'module';
  await ui.attr('应用范围').fire('change');
  assert.ok(ui.text('只提交复用申请，确认后仅影响后续制作，不会自动覆盖其他图片。回写工程后需复验。'));
  await ui.text('保存调整稿').click();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].scope, 'module');
  assert.equal(saved[0].png, ui.downloads[0].url);
  assert.deepEqual(JSON.parse(JSON.stringify(saved[0].recipe)), recipe);
  assert.equal(canvas.width, 0);
  assert.equal(ui.listeners.size, 0);
  assert.equal(ui.frames.size, 0);
  assert.equal(ui.body.children.length, 0);
  await ui.api.open({ ...options, initialScope: 'similar', includePng: false });
  assert.equal(ui.attr('应用范围').value, 'similar');
  await ui.text('复用上次参数').click();
  await ui.text('保存调整稿').click();
  assert.equal(saved[1].scope, 'similar');
  assert.equal(saved[1].png, undefined);
  assert.equal(saved[1].recipe.params.brightness, 30);
  assert.equal(saved[1].recipe.selection.strokes.length, 1);
});

test('保存失败保留调整参数，拒绝请求外部 URL，关闭不回调', async () => {
  const ui = await editor();
  let calls = 0;
  await ui.api.open({ source: ui.source, includePng: false, onApply: async () => { calls++; throw new Error('草稿写入失败'); } });
  await ui.text('黑白').click();
  await ui.text('保存调整稿').click();
  assert.ok(ui.text('草稿写入失败'));
  assert.equal(ui.attr('饱和度').value, -100);
  await ui.text('关闭').click();
  assert.equal(calls, 1);
  assert.equal(ui.body.children.length, 0);
  await assert.rejects(ui.api.render('https://example.invalid/picture.png', core.normalize()), /内嵌位图/);
});

test('口语预览按本地词条整句套用，保留复用范围，未知要求不改变参数', async () => {
  const pixels = gray(...Array(15).fill(42));
  pixels[7 * 4] = 230;
  const ui = await editor(pixels);
  let saved;
  await ui.api.open({ source: ui.source, includePng: false, onApply: async draft => { saved = draft; } });
  await ui.text('更梦幻').click();
  assert.equal(ui.attr('轻微泛光').value, 65);
  await ui.text('更复古').click();
  assert.equal(ui.attr('颗粒').value, 38);
  ui.attr('应用范围').value = 'similar';
  const input = ui.attr('本地短语调节');
  input.value = '背景更柔和一点，不要太艳';
  await ui.text('预览短语').click();
  ui.flush();
  assert.equal(ui.text('背景').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.attr('柔化').value, 24);
  assert.equal(ui.attr('饱和度').value, -16);
  assert.equal(ui.attr('颗粒').value, 38);
  assert.equal(ui.attr('应用范围').value, 'similar');
  await ui.text('撤销').click();
  assert.equal(ui.attr('柔化').value, 0);
  assert.equal(ui.text('整张图').getAttribute('aria-pressed'), 'true');
  await ui.text('重做').click();
  input.value = '主体更亮，改变发型';
  await ui.text('预览短语').click();
  assert.ok(ui.text('未识别「改变发型」，请换用支持的短语，或写入修改意见。'));
  assert.equal(ui.attr('明度').value, 0);
  assert.equal(ui.text('背景').getAttribute('aria-pressed'), 'true');
  assert.equal(saved, undefined);
  await ui.text('保存调整稿').click();
  assert.equal(saved.recipe.selection.mode, 'background');
  assert.equal(saved.scope, 'similar');
});

test('无法区分背景时不改整图，选色替换支持撤销和恢复', async () => {
  const ui = await editor();
  let saved;
  await ui.api.open({ source: ui.source, includePng: false, onApply: async draft => { saved = draft; } });
  ui.attr('本地短语调节').value = '背景更柔和一点，不要太艳';
  await ui.text('预览短语').click();
  assert.equal(ui.attr('柔化').value, 0);
  assert.equal(ui.attr('饱和度').value, 0);
  await ui.text('指定颜色').click();
  const enabled = ui.attr('替换选色');
  enabled.checked = true;
  await enabled.fire('change');
  const target = ui.attr('目标颜色');
  target.value = '#2555aa';
  await target.fire('input');
  await ui.text('整张图').click();
  assert.equal(enabled.checked, false);
  await ui.text('撤销').click();
  assert.equal(enabled.checked, true);
  assert.equal(target.value, '#2555aa');
  await ui.text('保存调整稿').click();
  assert.equal(saved.recipe.selection.replacement, '#2555aa');
});
