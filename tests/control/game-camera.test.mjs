import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { assertCameraRefs, cameraSelection, readGameCamera } from '../../skills/app-workflow-control/scripts/runtime/game-camera.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 用不同的可解码合成样本验证路径、格式和绑定，无需读取真实截图。 */
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'game-camera-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  /** 写入独立项目，只以相对路径记录图片。 */
  function put(path, bytes = syntheticDesignPng(path, 5, 4)) {
    writeFileSync(join(root, path), bytes);
    return { path };
  }
  /** 模拟卡片每次从原始清单重新恢复展示和可选参数。 */
  const read = value => readGameCamera(root, JSON.stringify(value));
  const refs = ['side.png', 'top.png'].map(path => put(path));
  return { root, put, read, refs };
}

/** 平面和立体分别声明自身参数，混合方案在此基础上补齐切换规则。 */
const planar = { 运动: '横向跑跳', 朝向与镜像: '朝移动方向，左行翻转', 镜头移动: '水平跟随' };
const spatial = { 投影: '透视', 镜头行为: '跟随角色', 角度与距离: '俯角 20°，距离 3 米', 操作权限: '右摇杆旋转' };
const transitions = { 切换: '进入地道时切换', 恢复: '离开地道时恢复之前的镜头方向' };

/** 两个方案共用场景，推荐顺序与原候选次序相反。 */
function manifest() {
  const settings = { ...planar, 显示范围: '角色前方 8 格', 遮挡: '无' };
  const shared = { benefit: '能预判路线', risk: '分叉处易错过奖励', controls: '方向键移动，空格跳跃', cost: '增加镜头边界碰撞' };
  return {
    dimension: '2d', scene: '玩家经过桥头，前方出现移动平台', recommendedIds: ['top', 'side'], reason: '分别便于判断分叉方向和起跳位置',
    candidates: [
      { ...shared, id: 'side', label: '横向跟随', view: '侧视', settings, images: { 主图: 'side.png' } },
      { ...shared, id: 'top', label: '上方观察', view: '正俯视', settings: { ...settings, 运动: '四向移动' }, images: { 主图: 'top.png' } },
    ],
  };
}

/** 即使已有指定说明，也按当前维度提供另一套可独立选择的镜头和主图。 */
function specifiedView(dimension, view, settings) {
  const data = manifest();
  const [first, second] = data.candidates;
  Object.assign(first, { label: '全场观察', view, settings: { 显示范围: '整张棋盘', 遮挡: '无遮挡', ...settings } });
  if (dimension === '3d') {
    second.view = '俯视';
    second.settings = { ...spatial, 显示范围: '角色周围 10 米', 遮挡: '无' };
  } else if (dimension === 'hybrid') {
    second.view = '正俯视+越肩';
    Object.assign(second.settings, spatial, transitions);
    second.images.切换 = 'top-switch.png';
  }
  return { ...data, dimension, specified: '用户明确要求使用' + view };
}

test('批准后可清理视角对比图，正式参数和历史身份仍须匹配，首次送审仍读原图', t => {
  const { root, read, refs } = setup(t);
  const data = manifest();
  const { cameraRefs } = read(data);
  rmSync(join(root, refs[0].path));
  assert.throws(() => read(data), /文件不存在/);
  const options = { preview: false, approvedRefs: cameraRefs };
  assert.deepEqual(readGameCamera(root, JSON.stringify(data), options).cameraRefs, refs);
  assert.throws(() => readGameCamera(root, JSON.stringify(data), { approvedRefs: cameraRefs }), /只能用于/);
  assert.throws(() => readGameCamera(root, JSON.stringify(data), { ...options, approvedRefs: [...refs].reverse() }), /签署/);
  delete data.candidates[0].settings;
  assert.throws(() => readGameCamera(root, JSON.stringify(data), options), { name: 'WorkflowError' });
});

test('读取候选与预览，沿原路径读取新图，保持候选身份', t => {
  const { root, put, read, refs } = setup(t);
  const data = manifest();
  const card = read(data);
  assert.deepEqual(card.options, [{ id: 'side', label: '横向跟随' }, { id: 'top', label: '上方观察' }]);
  assert.equal(card.camera.dimension, '2d');
  assert.deepEqual(card.camera.recommendedIds, ['top', 'side']);
  assert.match(card.reviewText, /推荐「上方观察」（正俯视）、「横向跟随」（侧视）/);
  assert.ok(card.reviewText.includes(data.scene) && card.reviewText.includes(data.reason));
  assert.deepEqual(card.cameraRefs, refs);
  const frozen = readGameCamera(root, JSON.stringify(data), { preview: false });
  assert.deepEqual(frozen.cameraRefs, refs);
  assert.deepEqual(frozen.camera.candidates[0].images, [{ label: '主图' }]);
  assert.equal(JSON.stringify(frozen).includes('base64'), false);
  assert.equal(assertCameraRefs(root, card.cameraRefs), undefined);
  for (const [index, item] of card.camera.candidates.entries()) {
    const bytes = syntheticDesignPng(refs[index].path, 5, 4);
    assert.deepEqual(item.images, [{ label: '主图', src: 'data:image/png;base64,' + bytes.toString('base64') }]);
  }
  put('top.png', syntheticDesignPng('修改副本', 5, 4));
  assert.doesNotThrow(() => assertCameraRefs(root, card.cameraRefs));
  assert.deepEqual(read(data).cameraRefs, card.cameraRefs);
  assert.notEqual(read(data).camera.candidates[1].images[0].src, card.camera.candidates[1].images[0].src);
});

test('2D 朝向小样与主图分别展示和冻结', t => {
  const { read, put, refs } = setup(t);
  const data = manifest();
  const sample = put('directions.png');
  data.candidates[0].images.朝向 = sample.path;
  const { camera, cameraRefs } = read(data);
  assert.deepEqual(camera.candidates[0].images.map(image => image.label), ['主图', '朝向']);
  assert.deepEqual(cameraRefs, [refs[0], sample, refs[1]]);
});

test('清单拒绝多余评分、场景覆盖、空泛描述、重复方案与数量或推荐错误', t => {
  const { root, read } = setup(t);
  const data = manifest();
  const [first, second] = data.candidates;
  assert.throws(() => readGameCamera(root, '{'), /JSON/);
  assert.throws(() => readGameCamera(root, ' '.repeat(65537)), /64 KiB/);
  for (const [change, pattern] of [
    [{ quality: {} }, /字段/], [{ dimension: '2.5d' }, /维度/], [{ reason: 'TBD' }, /推荐理由/],
    [{ scene: '   ' }, /场景/], [{ candidates: [first] }, /候选/], [{ specified: '待确认' }, /依据/],
    [{ specified: '用户指定侧视', candidates: [first] }, /候选/], [{ candidates: Array(5).fill(first) }, /候选/],
    [{ recommendedId: 'top' }, /字段/], [{ recommendedIds: undefined }, /至少推荐/],
    [{ recommendedIds: 'top' }, /至少推荐/], [{ recommendedIds: [] }, /至少推荐/], [{ recommendedIds: ['top'] }, /第二项/],
    [{ recommendedIds: ['top', 'top'] }, /重复/], [{ recommendedIds: ['side', 'none'] }, /推荐视角/],
    [{ recommendedIds: ['top', 1] }, /推荐视角/],
  ]) assert.throws(() => read({ ...data, ...change }), pattern);
  for (const [change, pattern] of [
    [{ id: 'side' }, /重复/], [{ id: 'a b' }, /ID/], [{ id: 1 }, /ID/], [{ label: first.label }, /重复/],
    [{ label: 7 }, /方案名/], [{ label: '字'.repeat(121) }, /120/],
    [{ label: '换\n行' }, /单行/], [{ label: ' data:image/png;base64,abc' }, /单行/],
    [{ settings: first.settings, view: first.view }, /重复/], [{ scene: '另一关' }, /字段/],
    [{ risk: '待确认' }, /风险/], [{ controls: '' }, /操作方式/], [{ benefit: null }, /收益/],
    [{ cost: '无' }, /成本/], [{ view: '越肩' }, /维度/], [{ view: '自定义' }, /维度/],
    [{ settings: {} }, /缺少/], [{ images: {} }, /缺少主图/], [{ images: { 插画: 'a.png' } }, /字段/],
  ]) assert.throws(() => read({ ...data, candidates: [first, { ...second, ...change }] }), pattern);
});

test('用户指定仍需多个候选和主图，固定平面可简写，其他视角各自需要对应参数', t => {
  const { root, read, refs } = setup(t);
  for (const [dimension, settings, modes] of [
    ['2d', planar, ['侧视', '正俯视', '四分之三', '等距', '自定义（纸面斜视）']],
    ['3d', spatial, ['第一人称', '第三人称', '越肩', '俯视', '斜俯视', '等距', '固定', '自由', '自定义（战术轨道）']],
  ]) {
    for (const view of modes) {
      const data = specifiedView(dimension, view, settings);
      const card = read(data);
      assert.equal(card.camera.specified, data.specified);
      assert.ok(card.reviewText.includes(data.specified));
      assert.deepEqual(card.cameraRefs, refs);
      assertCameraRefs(root, card.cameraRefs);
      delete data.candidates[0].images;
      assert.throws(() => read(data), /缺少主图/);
    }
    for (const key of Object.keys(settings)) {
      const data = specifiedView(dimension, modes[0], settings);
      delete data.candidates[0].settings[key];
      assert.throws(() => read(data), new RegExp(key));
    }
  }
  const simple = specifiedView('2d', '固定正面', { 镜头移动: '固定' });
  assert.equal(read(simple).camera.candidates[0].view, '固定正面');
  simple.candidates[0].view = '侧视';
  assert.throws(() => read(simple), /运动/);
});

test('跨维度与同维度组合都需要明确切换、恢复规则与专图', t => {
  const { read, put } = setup(t);
  put('top-switch.png');
  put('side-switch.png');
  for (const [dimension, settings, view] of [
    ['hybrid', { ...planar, ...spatial }, '侧视+第三人称'], ['2d', planar, '侧视+正俯视'], ['3d', spatial, '越肩+自由'],
  ]) {
    const data = specifiedView(dimension, view, settings);
    const item = data.candidates[0];
    assert.throws(() => read(data), /切换/);
    item.settings.切换 = transitions.切换;
    assert.throws(() => read(data), /恢复/);
    Object.assign(item.settings, transitions);
    assert.throws(() => read(data), /缺少切换图/);
    item.images.切换 = 'side-switch.png';
    assert.deepEqual(read(data).camera.candidates[0].images.map(image => image.label), ['主图', '切换']);
    item.settings.恢复 = '无';
    assert.throws(() => read(data), /恢复/);
    Object.assign(item.settings, { 切换: '关闭', 恢复: '无' });
    assert.throws(() => read(data), /切换/);
  }
  for (const view of ['侧视', '侧视+正俯视', '越肩+自由', '等距+等距']) {
    assert.throws(() => read(specifiedView('hybrid', view, {})), /维度/);
  }
});

test('按实际行为补充遮挡、缩放对照图，预览和路径按用途排列', async t => {
  const { root, read, put, refs } = setup(t);
  const data = manifest();
  const item = data.candidates[0];
  item.settings.遮挡 = '前景草丛不影响操作';
  read(data);
  item.settings.遮挡 = '桥柱挡住角色时淡出';
  assert.throws(() => read(data), /缺少遮挡图/);
  const png = syntheticDesignPng('桥柱', 12, 10);
  const occlusion = put('bridge.jpg', await sharp(png).jpeg({ progressive: true }).toBuffer());
  item.images.遮挡 = occlusion.path;
  item.settings.缩放 = '拉远到 1.5 倍';
  assert.throws(() => read(data), /缺少缩放图/);
  for (const lossless of [false, true]) {
    const zoom = put('scene.webp', await sharp(png).webp({ lossless }).toBuffer());
    item.images = { 缩放: zoom.path, 遮挡: occlusion.path, 主图: 'side.png' };
    const card = read(data);
    const images = card.camera.candidates[0].images;
    assert.deepEqual(images.map(image => image.label), ['主图', '遮挡', '缩放']);
    assert.match(images[1].src, /^data:image\/jpeg;base64,/);
    assert.match(images[2].src, /^data:image\/webp;base64,/);
    assert.deepEqual(card.cameraRefs, [refs[0], occlusion, zoom, refs[1]]);
    assertCameraRefs(root, card.cameraRefs);
  }
});

test('拒绝项目外引用、伪图、相同内容、非法引用字段与超大文件', t => {
  const { root, read, put, refs } = setup(t);
  const other = setup(t);
  symlinkSync(other.root, join(root, 'outside'), 'junction');
  const data = manifest();
  const images = data.candidates[0].images;
  put('copy.png', syntheticDesignPng('top.png', 5, 4));
  put('fake.png', Buffer.from('<svg/>'));
  put('short.png', syntheticDesignPng('截断', 5, 4).subarray(0, 33));
  put('wrong.jpg', syntheticDesignPng('伪图', 5, 4));
  put('short.jpeg', Buffer.from([255, 216, 255, 217]));
  put('short.webp', Buffer.from('RIFFaaaaWEBP'));
  put('large.png', Buffer.alloc(2 * 1024 * 1024 + 1));
  for (const path of [
    '../top.png', 'outside/side.png', join(root, 'side.png'), 'https://host/a.png', 'missing.png', 'top.png',
    'copy.png', 'fake.png', 'short.png', 'wrong.jpg', 'short.jpeg', 'short.webp', 'large.png', 'fake.svg',
  ]) {
    images.主图 = path;
    assert.throws(() => read(data), { name: 'WorkflowError' }, path);
    assert.throws(() => assertCameraRefs(root, [{ ...refs[0], path }, refs[1]]), { name: 'WorkflowError' }, path);
  }
  for (const ref of [{}, { ...refs[0], src: 'fake' }, { path: null }]) {
    assert.throws(() => assertCameraRefs(root, [ref, refs[1]]), /字段无效|文件路径/);
  }
  assert.throws(() => assertCameraRefs(root, [refs[0], refs[0]]), /重复/);
  for (const invalid of [null, [], [refs[0]]]) assert.throws(() => assertCameraRefs(root, invalid), /引用列表/);
});

test('每张图未超限也必须符合整张卡的传输预算', async t => {
  const { root, put, read } = setup(t);
  const refs = [];
  for (let index = 0; index < 5; index++) {
    // 禁用压缩，确保合成图稳定落在 1.6 至 2 MiB 之间。
    const bytes = await sharp({ create: { width: 720, height: 640, channels: 4, background: { r: index, g: 33, b: 44 } } })
      .png({ compressionLevel: 0 }).toBuffer();
    refs.push(put(index + '.png', bytes));
  }
  const data = manifest();
  data.candidates[0].images = { 主图: '0.png', 遮挡: '1.png', 缩放: '2.png' };
  data.candidates[1].images = { 主图: '3.png', 遮挡: '4.png' };
  assert.throws(() => read(data), /总量超过 8 MiB/);
  assert.throws(() => assertCameraRefs(root, refs), /总量超过 8 MiB/);
});

test('只确认显式选择的原键参数，支持全量编辑并拒绝退回夹带选择', t => {
  const { read } = setup(t);
  const data = manifest();
  const settings = data.candidates[0].settings;
  Object.assign(settings, { 缩放: '关闭', 切换: '无', 恢复: '无', 防晕动: '禁用抖动' });
  const variant = read(data);
  const ctx = { decision: 'APPROVED', variant, selectedId: 'side' };
  const { normalize, describe } = cameraSelection;
  assert.deepEqual(normalize({ settings }, ctx), { settings });
  const edited = { ...settings, 显示范围: '角色前方 12 格' };
  const changed = normalize({ settings: Object.fromEntries(Object.entries(edited).reverse()) }, ctx);
  assert.deepEqual(changed, { settings: edited });
  assert.equal(describe(changed, variant.camera), Object.entries(edited).map(([key, value]) => key + '：' + value).join('，'));
  assert.deepEqual(variant.camera.candidates[0].settings, settings);
  for (const selectedId of ['missing', undefined]) assert.throws(() => normalize(undefined, { ...ctx, selectedId }), /请选择/);
  for (const invalid of [
    undefined, null, {}, { settings, view: '正俯视' }, { settings: { ...edited, 视角: '正俯视' } }, { settings: { 运动: '跑跳' } },
    ...[null, 0, '  ', '待定', 'x'.repeat(501)].map(value => ({ settings: { ...settings, 防晕动: value } })),
  ]) assert.throws(() => normalize(invalid, ctx), { name: 'WorkflowError' });
  for (const [change, pattern] of [
    [{ 遮挡: '遮挡时隐藏屋顶' }, /缺少遮挡图/], [{ 缩放: '按住右键拉近' }, /缺少缩放图/], [transitions, /缺少切换图/],
  ]) assert.throws(() => normalize({ settings: { ...settings, ...change } }, ctx), pattern);
  const reject = { decision: 'REJECTED', variant };
  assert.equal(normalize(undefined, reject), undefined);
  assert.throws(() => normalize({ settings }, reject), /不接受/);
  assert.throws(() => normalize(undefined, { ...reject, selectedId: 'side' }), /不接受/);
});

test('多选可用非推荐项作主视角，附加视角按候选顺序记录各自确认的参数', t => {
  const { read, put } = setup(t);
  const data = manifest();
  const [side, top] = data.candidates;
  const fixed = { ...side, id: 'fixed', label: '全场观察', view: '固定正面', images: { 主图: put('fixed.png').path },
    settings: { 镜头移动: '固定', 显示范围: '整张棋盘', 遮挡: '无' } };
  const iso = { ...top, id: 'iso', label: '斜向跟随', view: '等距', images: { 主图: put('iso.png').path } };
  data.candidates.push(fixed, iso);
  const variant = read(data);
  assert.doesNotMatch(variant.reviewText, /全场观察|斜向跟随/);
  const ctx = { decision: 'APPROVED', variant, selectedId: fixed.id };
  const settings = { ...fixed.settings, 显示范围: '整座桥' };
  const sideView = { id: side.id, settings: { ...side.settings, 显示范围: '前方 9 格' } };
  const topView = { id: top.id, settings: { ...top.settings, 显示范围: '周围 5 格' } };
  const isoView = { id: iso.id, settings: { ...iso.settings, 显示范围: '全图一半' } };
  const { normalize, describe } = cameraSelection;
  const details = normalize({ settings, additionalViews: [isoView, topView, sideView] }, ctx);
  assert.deepEqual(details, { settings, additionalViews: [sideView, topView, isoView] });
  assert.deepEqual(normalize(details, ctx), details);
  assert.equal(describe(details, variant.camera), [
    describe({ settings }, variant.camera),
    '附加视角：横向跟随（侧视）', describe(sideView, variant.camera),
    '附加视角：上方观察（正俯视）', describe(topView, variant.camera),
    '附加视角：斜向跟随（等距）', describe(isoView, variant.camera),
  ].join('\n'));
  const subset = normalize({ settings, additionalViews: [isoView] }, ctx);
  assert.deepEqual(subset, { settings, additionalViews: [isoView] });
  assert.doesNotMatch(describe(subset, variant.camera), /横向跟随|上方观察/);
});

test('附加视角拒绝伪造、重复、漏填、跨项借用专图与退回夹带', t => {
  const { read, put } = setup(t);
  const data = manifest();
  const [side, top] = data.candidates;
  side.images.遮挡 = put('side-cover.png').path;
  side.settings.遮挡 = '桥柱挡住角色时淡出';
  top.settings.防晕动 = '禁用抖动';
  const variant = read(data);
  const ctx = { decision: 'APPROVED', variant, selectedId: side.id };
  const settings = side.settings;
  const extra = { id: top.id, settings: top.settings };
  const { normalize } = cameraSelection;
  for (const additionalViews of [
    null, {}, [], [null], [extra, { ...extra, settings: { ...top.settings, 防晕动: '关闭摇晃' } }],
    [{ id: side.id, settings }], [{ ...extra, id: 'missing' }], [{ settings }], [{ id: top.id }],
    [{ ...extra, view: '侧视' }], [{ ...extra, settings }], [{ ...extra, settings: { ...top.settings, 防晕动: '待定' } }],
  ]) assert.throws(() => normalize({ settings, additionalViews }, ctx), { name: 'WorkflowError' });
  const edited = { ...extra, settings: { ...top.settings, 遮挡: side.settings.遮挡 } };
  assert.throws(() => normalize({ settings, additionalViews: [edited] }, ctx), /上方观察.*缺少遮挡图/);
  assert.throws(() => normalize({ additionalViews: [extra] }, ctx), /视角参数/);
  assert.throws(() => normalize({ settings, additionalViews: [extra] }, { ...ctx, decision: 'REJECTED' }), /不接受/);
});
