/** 验证离线工作台的数据边界和交互，不将示意画布视作视觉验收。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../skills/app-feedback/assets/feedback-tuner.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, '找不到工作台脚本');

/** 构造最小浏览器桩，保留真实事件与存储语义供交互测试。 */
function createWorkbench() {
  const elements = new Map(), storage = new Map(), frames = new Map(), downloads = [], blobs = [];
  let sequence = 0, audioCount = 0;
  const drawing = { clearRect() {}, fillRect() {}, save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, arc() {}, fill() {}, fillText() {} };
  /** 模拟页面节点和显式注册的事件。 */
  class Element {
    constructor() { this.listeners = {}; this.children = []; this.classList = { toggle() {} }; this.width = 480; this.height = 360; this.value = ''; this.checked = false; }
    set id(value) { this._id = value; elements.set(value, this); }
    get id() { return this._id; }
    addEventListener(type, callback) { this.listeners[type] = callback; }
    append(...children) { this.children.push(...children); }
    setAttribute() {}
    getContext() { return drawing; }
    click() { if (this.download) downloads.push(this.download); return this.dispatch('click'); }
    dispatch(type, event = { target: this }) { return this.listeners[type]?.(event); }
  }
  const ids = ['edit-a', 'edit-b', 'name', 'event', 'level', 'channels', 'parameters', 'a-label', 'b-label', 'canvas-a', 'canvas-b', 'status', 'hits', 'reset', 'save', 'restore', 'import', 'export', 'play'];
  for (const id of [...ids, 'copy-a']) { const el = new Element(); el.id = id; }
  elements.get('hits').value = '1';
  /** 模拟音频节点，检查只有播放按钮能触发音频。 */
  class AudioContext {
    constructor() { audioCount += 1; this.currentTime = 0; this.destination = {}; }
    createOscillator() { return { frequency: {}, connect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    close() {}
  }
  const context = createContext({
    document: { getElementById: id => elements.get(id), createElement: () => new Element(), createTextNode: text => ({ text }) },
    window: { AudioContext }, localStorage: { setItem: (key, value) => storage.set(key, value), getItem: key => storage.get(key) ?? null },
    performance: { now: () => 100 }, requestAnimationFrame: fn => { frames.set(++sequence, fn); return sequence; }, cancelAnimationFrame: id => frames.delete(id),
    Blob, URL: { createObjectURL: blob => { blobs.push(blob); return 'blob:test'; }, revokeObjectURL() {} }, setTimeout: fn => fn(), console,
  });
  runInContext(script, context);
  return { context, elements, storage, frames, downloads, blobs, get audioCount() { return audioCount; }, evaluate: expression => runInContext(expression, context) };
}

test('配置校验接受边界值并拒绝无效、未知与缺失字段', () => {
  const { evaluate } = createWorkbench();
  const template = JSON.parse(readFileSync(new URL('../skills/app-feedback/templates/feedback-profile.json', import.meta.url), 'utf8'));
  assert.deepEqual(JSON.parse(evaluate('JSON.stringify(DEFAULT_PROFILE)')), template, '工作台默认配置与交付模板不同');
  const result = evaluate(`(() => {
    const profile = copyProfile(DEFAULT_PROFILE);
    profile.level = 5; profile.params.particles = 500; profile.params.hitStopMs = 500; profile.params.easing = 'linear';
    return validateProfile(profile);
  })()`);
  assert.equal(result.level, 5);
  assert.equal(result.params.particles, 500);
  for (const mutation of [
    'profile.params.hitStopMs = 501', 'profile.params.particles = 2.5', 'profile.level = -1',
    'profile.params.pitch = 0', "profile.params.easing = 'unknown'", 'delete profile.enabled.audio',
    'profile.extra = true', 'profile.name = " "', 'profile.params.scale = NaN',
  ]) assert.throws(() => evaluate(`(() => { const profile = copyProfile(DEFAULT_PROFILE); ${mutation}; return validateProfile(profile); })()`));
});

test('调参、切换、重置和持久化保持 A/B 独立，修改不会播放音频', () => {
  const app = createWorkbench(), get = id => app.elements.get(id);
  get('param-shakePx').value = '18'; get('param-shakePx').dispatch('input');
  assert.equal(app.evaluate('profiles[0].params.shakePx'), 18);
  assert.equal(app.evaluate('profiles[1].params.shakePx'), 4);
  assert.equal(app.frames.size, 1);
  get('enabled-audio').checked = true; get('enabled-audio').dispatch('change');
  assert.equal(app.frames.size, 1, '连续调节应取消过期帧回调');
  assert.equal(app.audioCount, 0);
  get('save').click();
  get('edit-b').click(); get('param-shakePx').value = '24'; get('param-shakePx').dispatch('input');
  get('restore').click();
  assert.equal(app.evaluate('profiles[0].params.shakePx'), 18);
  assert.equal(app.evaluate('profiles[1].params.shakePx'), 4);
  get('edit-a').click(); get('play').click();
  assert.equal(app.audioCount, 1);
  const [lastId, lastFrame] = [...app.frames.entries()][0];
  app.frames.delete(lastId); lastFrame(10000);
  assert.equal(app.frames.size, 0, '播放结束不应继续提交动画帧');
  get('reset').click();
  assert.equal(app.evaluate('profiles[0].params.shakePx'), 4);
  assert.equal(app.evaluate('profiles[0].enabled.audio'), false);
});

test('文件导入与恢复采用整体校验并保留原配置', async () => {
  const app = createWorkbench(), get = id => app.elements.get(id);
  const before = app.evaluate('JSON.stringify(profiles)');
  await get('import').dispatch('change', { target: { files: [{ text: async () => '{"name":"broken"}' }], value: 'x' } });
  assert.equal(app.evaluate('JSON.stringify(profiles)'), before);
  assert.match(get('status').textContent, /导入失败/);
  app.storage.set('app-feedback-tuner-v1', JSON.stringify([JSON.parse(before)[0], { bad: true }]));
  get('restore').click();
  assert.equal(app.evaluate('JSON.stringify(profiles)'), before);
  assert.match(get('status').textContent, /恢复失败/);
  const profile = JSON.parse(before)[0]; profile.name = '导入结果';
  let finish;
  const pending = get('import').dispatch('change', { target: { files: [{ text: () => new Promise(resolve => { finish = resolve; }) }], value: 'x' } });
  get('edit-b').click(); finish(JSON.stringify(profile)); await pending;
  assert.equal(app.evaluate('profiles[0].name'), '导入结果');
  assert.equal(app.evaluate('profiles[1].name'), '普通命中');
  get('export').click();
  assert.deepEqual(app.downloads, ['feedback-b.json']);
  assert.deepEqual(JSON.parse(await app.blobs[0].text()), JSON.parse(app.evaluate('JSON.stringify(profiles[1])')));
});

test('连击逐次触发，跨帧只保留最新命中，异事件不混播', () => {
  const app = createWorkbench();
  assert.equal(app.evaluate('replayAt(179, 3).hits'), 1);
  assert.equal(app.evaluate('replayAt(181, 3).localMs'), 1);
  assert.equal(app.evaluate('replayAt(610, 3).hits'), 3);
  app.evaluate("profiles[1].event = 'jump'");
  app.elements.get('play').click();
  assert.equal(app.frames.size, 0);
  app.elements.get('copy-a').click();
  assert.equal(app.evaluate('profiles[1].event'), 'hit');
  assert.equal(app.evaluate('profiles[0].params === profiles[1].params'), false);
  app.evaluate('window.matchMedia = () => ({ matches: true }); startPreview()');
  assert.equal(app.frames.size, 0);
  app.elements.get('play').click();
  assert.equal(app.frames.size, 1);
});

test('示意时间轴处理顿帧、通道关闭、连击及零时长', () => {
  const { evaluate } = createWorkbench();
  assert.equal(evaluate('sampleProfile(DEFAULT_PROFILE, 20, 1).elapsed'), 0);
  assert.equal(evaluate('sampleProfile(DEFAULT_PROFILE, 80, 1).elapsed'), 40);
  assert.equal(evaluate('sampleProfile(DEFAULT_PROFILE, 80, 10).strength') > 1, true);
  assert.equal(evaluate('sampleProfile(DEFAULT_PROFILE, 80, 10).scale > sampleProfile(DEFAULT_PROFILE, 80, 1).scale'), true);
  assert.equal(evaluate(`(() => { const p = copyProfile(DEFAULT_PROFILE); p.enabled.hitStop = false; p.enabled.shake = false; p.params.decayMs = 0; return sampleProfile(p, 20, 1).offset; })()`), 0);
  assert.equal(evaluate('envelope(0, 0, "linear")'), 0);
});
