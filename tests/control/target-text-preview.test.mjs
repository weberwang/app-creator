import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePngRgba } from '../../skills/app-asset-workflow/scripts/png-raster.mjs';
import { bindTargetFonts } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { measureTargetLayer } from '../../skills/app-workflow-control/scripts/runtime/target-layer-metrics.mjs';
import { renderTargetPreview } from '../../skills/app-workflow-control/scripts/runtime/target-preview.mjs';
import { saveTargetBytes } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';

/** 两个非空单元及一个空白单元，只检查文件和已知单层投影，不读取屏幕或预览截图。 */
async function fixture(t, mode) {
  const repo = await mkdtemp(join(tmpdir(), 'text-preview-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const pixels = Buffer.alloc(4 * 3 * 4);
  pixels[4 * 4 + 3] = 255;
  pixels[6 * 4 + 3] = 128;
  const atlasRef = await saveTargetBytes(repo, 'font.png', encodePngRgba(4, 3, pixels));
  const desc = [
    'info face="Test Font" size=10',
    'common lineHeight=8 base=5 scaleW=4 scaleH=3 pages=1 packed=0',
    'page id=0 file="font.png"', 'chars count=3',
    'char id=65 x=0 y=1 width=1 height=1 xoffset=1 yoffset=3 xadvance=5 page=0 chnl=15',
    'char id=66 x=2 y=1 width=1 height=1 xoffset=0 yoffset=4 xadvance=4 page=0 chnl=15',
    'char id=32 x=0 y=0 width=0 height=0 xoffset=0 yoffset=0 xadvance=3 page=0 chnl=15',
    'kernings count=1', 'kerning first=65 second=66 amount=-1',
  ].join('\n');
  const descriptorRef = await saveTargetBytes(repo, 'font.fnt', Buffer.from(desc));
  const viewport = { width: 128, height: 90 };
  const bounds = { x: 0, y: 0, ...viewport };
  const text = { renderMode: mode, fontFamily: 'sans-serif', fontSize: 10, color: '#ffffff', value: 'AB', align: 'left' };
  const component = { id: 'title', role: 'text', text, bounds, stateIds: ['idle'], groupId: 'ui' };
  const layout = { components: [component], nodes: [{ id: component.id, bounds, parentId: null,
    zOrder: 0, axisAlignment: { horizontal: 'left', vertical: 'top' } }] };
  const row = { componentId: 'title', ...(mode === 'image' ? { imageRef: atlasRef, value: text.value } : { atlasRef, descriptorRef }) };
  /** 重走资产登记，确保测试不依赖预览器内部的缓存。 */
  const bind = (fonts = [row], stack = 'phaser') => bindTargetFonts(repo, { stack }, layout, fonts);
  /** 仅取装配前独立图层的透明度投影。 */
  async function measure(bound = bind()) {
    let sample;
    await renderTargetPreview({ repo, viewport, stateId: 'idle', safeArea: bounds, groups: [{ id: 'ui' }], ...bound },
      async (sharp, item, layer) => { sample = await measureTargetLayer(sharp, item, layer); });
    return { columns: Buffer.from(sample.columns, 'base64'), rows: Buffer.from(sample.rows, 'base64') };
  }
  return { repo, text, row, bind, measure, desc };
}

test('BMFont 按实际字形、偏移、步进、字偶、空格、基线及行高合成', async t => {
  const { text, bind, measure } = await fixture(t, 'bitmap');
  Object.assign(text, { value: 'AB\nA B', baseline: 7, lineHeight: 10, letterSpacing: 2 });
  const bound = bind();
  assert.equal(text.atlasRef, undefined);
  assert.equal(bound.components[0].text.descriptorRef.path, 'font.fnt');
  const { columns, rows } = await measure(bound);
  assert.deepEqual([...columns.keys()].filter(i => columns[i]), [1, 6, 12]);
  assert.deepEqual([...rows.keys()].filter(i => rows[i]), [5, 6, 15, 16]);
  assert.equal(columns[6], 128);
});

test('位图字体拒绝变体缺字、空帧、越界、文件替换及描述与图集不匹配', async t => {
  const { bind, text, repo, row, measure, desc } = await fixture(t, 'bitmap');
  text.cases = [{ id: 'long', value: 'AC' }];
  assert.throws(() => bind(), /缺字/);
  delete text.cases;
  for (const [index, [before, after, reason]] of [
    ['x=2', 'x=1', /字形为空/], ['x=2', 'x=4', /越界/], ['scaleW=4', 'scaleW=3', /尺寸/],
    ['file="font.png"', 'file="other.png"', /单页图集/], ['pages=1', 'pages=2', /单页图集/],
    ['xadvance=5', 'xadvance=a', /度量无效/], ['id=66', 'id=65', /重复/], ['size=10', 'size=0', /BMFont/],
  ].entries()) {
    const descriptorRef = await saveTargetBytes(repo, 'bad-' + index + '.fnt', Buffer.from(desc.replace(before, after)));
    assert.throws(() => bind([{ ...row, descriptorRef }]), reason);
  }
  const bound = bind();
  await writeFile(join(repo, row.atlasRef.path), 'replaced');
  await assert.rejects(measure(bound), /内容已变化/);
});

test('字图按实际 PNG 与基线落位，拒绝错误文案、动态内容和漏绑语言变体', async t => {
  const { text, row, bind, measure } = await fixture(t, 'image');
  text.baseline = 16;
  assert.throws(() => bind(), /图内基线/);
  row.imageBaseline = 2;
  text.align = 'right';
  const { rows, columns } = await measure();
  assert.equal(rows.findIndex(Boolean), 15);
  assert.equal(columns.findIndex(Boolean), 124);
  assert.throws(() => bind([{ ...row, value: 'AA' }]), /文案/);
  assert.throws(() => bind([{ ...row, fontSize: 12 }]), /文字资源/);
  text.dynamic = true;
  assert.throws(() => bind(), /动态文案/);
  delete text.dynamic;
  text.cases = [{ id: 'en', value: 'ABC' }];
  assert.throws(() => bind(), /逐一对应/);
  row.variants = [{ caseId: 'en', value: 'ABC', imageRef: row.imageRef, imageBaseline: 2 }];
  assert.throws(() => bind(), /文案不一致/);
  text.cases[0].value = row.variants[0].value = 'AB';
  bind();
});

test('三栈静态文字强制绑定正式位图，原生文字及声明为动态的数值按排版器预览', async t => {
  const { text, row, bind, measure } = await fixture(t, 'native');
  for (const stack of ['cocos', 'phaser', 'threejs']) assert.throws(() => bind([], stack), /静态文字/);
  for (const stack of ['flutter', 'expo', 'unity']) bind([], stack);
  text.dynamic = true;
  assert.throws(() => bind([row]), /正式文字资源/);
  Object.assign(text, { value: '99\n99', fontWeight: 700, letterSpacing: 2, lineHeight: 18, baseline: 12 });
  const first = await measure(bind([]));
  Object.assign(text, { lineHeight: 28, letterSpacing: 8, baseline: 16 });
  const second = await measure(bind([]));
  assert.equal(second.rows.findIndex(Boolean) - first.rows.findIndex(Boolean), 4);
  assert.equal(second.rows.findLastIndex(Boolean) - first.rows.findLastIndex(Boolean), 14);
  assert.ok(second.columns.findLastIndex(Boolean) > first.columns.findLastIndex(Boolean));
  for (const invalid of [{ fontWeight: 0 }, { letterSpacing: '2' }, { baseline: 200 }, { lineHeight: -1 },
    { shadow: { color: '#123456', x: 1, y: 2, blur: -1 } }, { stroke: { width: 2, color: '#ffffff00' } }]) {
    const before = { ...text };
    Object.assign(text, invalid);
    assert.throws(() => bind([]), /无效|纯色/);
    for (const key of Object.keys(invalid)) delete text[key];
    Object.assign(text, before);
  }
});

test('原生描边和阴影按字形向外扩张，越出容器时拒绝静默裁切', async t => {
  const { text, bind, measure } = await fixture(t, 'native');
  Object.assign(text, { dynamic: true, align: 'center', baseline: 36 });
  const plain = await measure(bind([]));
  text.stroke = { width: 2, color: '#006699' };
  text.shadow = { x: 8, y: 4, color: '#AB1122AE', blur: 1 };
  const painted = await measure(bind([]));
  assert.ok(painted.columns.findIndex(Boolean) < plain.columns.findIndex(Boolean));
  assert.ok(painted.columns.findLastIndex(Boolean) > plain.columns.findLastIndex(Boolean) + 6);
  assert.ok(painted.rows.findLastIndex(Boolean) > plain.rows.findLastIndex(Boolean));
  text.shadow.x = 140;
  await assert.rejects(measure(bind([])), /文字效果/);
});

test('文字资源不能从拆解绕过清单，来源、许可和字图摘要在装配时复查', async t => {
  const { text, row, bind, measure, repo } = await fixture(t, 'image');
  assert.throws(() => bind([]), /缺失/);
  assert.throws(() => bind([row, row]), /重复/);
  text.imageRef = row.imageRef;
  assert.throws(() => bind(), /V2.3/);
  delete text.imageRef;
  row.sourceRef = await saveTargetBytes(repo, 'source.txt', Buffer.from('source'));
  row.licenseRef = await saveTargetBytes(repo, 'license.txt', Buffer.from('license'));
  const bound = bind();
  await writeFile(join(repo, row.licenseRef.path), 'changed');
  await assert.rejects(measure(bound), /许可.*变化/);
});
