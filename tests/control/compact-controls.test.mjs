import assert from 'node:assert/strict';
import test from 'node:test';
import { assertCompactControls, bindCompactGroups } from '../../skills/app-workflow-control/scripts/runtime/compact-controls.mjs';
import { assertControlComponents } from '../../skills/app-workflow-control/scripts/runtime/control-design.mjs';
import { assertControlObservations, plannedControls } from '../../skills/app-workflow-control/scripts/runtime/module-placements.mjs';
import { bindMonetizationSource, getWorkLanguages } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { uiGuidance } from '../../skills/app-workflow-control/scripts/runtime/module-ui.mjs';

/** 以同组的换款和继续按钮复现图文偏心。设计框、行框和实际可见区域分别构造。 */
function fixture(multi = false) {
  const controls = [
    { id: 'swap', stateId: 'preview', compactGroup: 'options', condition: 'ordinary', semantic: { action: 'preview', object: 'skin' },
      presentation: { icons: multi ? ['下一款', '外观'] : ['下一款'], visibleText: ['换款'], stateFeedback: 'press' }, accessibleName: '预览下一款' },
    { id: 'keep', stateId: 'preview', compactGroup: 'options', condition: 'free', semantic: { action: 'continue', object: 'skin' },
      presentation: { icons: [], visibleText: ['继续捏原款'], stateFeedback: 'press' }, accessibleName: '继续捏原款' },
  ];
  const specs = plannedControls({ controls });
  const shared = { groupId: 'popup', stateIds: ['preview'], elementIds: ['swap'] };
  const frame = { ...shared, role: 'container', compactFrame: true, bounds: { x: 0, y: 0, width: 480, height: 152 } };
  const icon = { ...shared, role: 'asset', iconMeaning: '下一款', bounds: { x: 140, y: 40, width: 72, height: 72 },
    visibleBounds: { x: 144, y: 44, width: multi ? 28 : 64, height: 64 } };
  const skin = { ...shared, role: 'asset', iconMeaning: '外观', bounds: { x: 176, y: 48, width: 36, height: 56 },
    visibleBounds: { x: 180, y: 52, width: 28, height: 48 } };
  const text = { ...shared, role: 'text', text: { value: '换款', fontSize: 56 }, bounds: { x: 224, y: 42, width: 112, height: 68 } };
  const other = { ...frame, elementIds: ['keep'], bounds: { ...frame.bounds, y: 188 } };
  const caption = { ...text, elementIds: ['keep'], text: { ...text.text, value: '继续捏原款' }, bounds: { x: 100, y: 230, width: 280, height: 68 } };
  const components = [frame, icon, ...(multi ? [skin] : []), text, other, caption];
  const groups = [{ id: 'popup', kind: 'ui', stateIds: ['preview'] }];
  /** 通过正式 V2.2 入口派生，避免测试自身重复实现几何判定。 */
  const derive = () => assertControlComponents({ controlSpecs: specs }, components);
  const observations = [{ groupId: 'popup', stateId: 'preview', controls: [
    { id: 'swap', iconMeaning: multi ? ['下一款', '外观'] : '下一款', visibleText: ['换款'], accessibleName: '预览下一款', stateFeedback: 'press',
      visible: true, hitBounds: frame.bounds, layout: { bounds: { ...frame.bounds }, fontSize: 56,
        icon: { x: 144, y: 44, width: 64, height: 64 }, text: { ...text.bounds } } },
    { id: 'keep', visibleText: ['继续捏原款'], accessibleName: '继续捏原款', stateFeedback: 'press',
      visible: true, hitBounds: other.bounds, layout: { bounds: { ...other.bounds }, fontSize: 56, text: { ...caption.bounds } } },
  ] }];
  /** 不同语言共用同一控件的实测记录，不重复触发业务操作。 */
  const verify = languages => assertControlObservations({ controls }, observations, { groups }, languages);
  return { controls, components, specs, groups, observations, frame, icon, skin, text, other, derive, verify };
}

/** 单独取换款按钮，保留正式计划、拆解和回读入口，避免纯文字按钮的比例影响竖排测试。 */
function verticalFixture({ arrangement, bottom = false, multiline = false, gap = 16 } = {}) {
  const { controls, components, groups, observations, frame, icon, text, verify } = fixture();
  controls.pop();
  components.splice(3);
  observations[0].controls.pop();
  const [sample] = observations[0].controls;
  const { presentation } = controls[0];
  if (arrangement) presentation.arrangement = arrangement;
  // 调整行数和间距时维持组合中心不变，确保反例只触发被测约束。
  const height = multiline ? 80 : 48;
  const top = (240 - 120 - gap - height) / 2;
  Object.assign(frame.bounds, { width: 320, height: 240 });
  icon.bounds = { ...frame.bounds };
  icon.visibleBounds = { x: 100, y: bottom ? top + height + gap : top, width: 120, height: 120 };
  text.text.fontSize = 40;
  text.bounds = { x: 120, y: bottom ? top : top + 120 + gap, width: 80, height: 48 };
  if (multiline) {
    presentation.visibleText.push('预览外观');
    sample.visibleText.push('预览外观');
    components.push({ ...text, text: { value: '预览外观', fontSize: 24 },
      bounds: { x: 112, y: text.bounds.y + 52, width: 96, height: 28 } });
  }
  const specs = plannedControls({ controls });
  /** 从实际节点重算以便验证冻结后的复用。 */
  const derive = () => assertControlComponents({ controlSpecs: specs }, components);
  /** 独立复制实测值，避免反例改写确认稿。 */
  function freeze() {
    bindCompactGroups(groups, derive());
    bindCompactGroups(groups, derive(), true);
    assertCompactControls(specs, { groups });
    sample.layout = structuredClone(groups[0].compactControls[0]);
    verify();
    return sample.layout;
  }
  return { specs, groups, components, icon, text, sample, derive, freeze, verify };
}

/** 竖排主图可大于字号，底板留白按实际构图确定，净距包含两个端点。 */
test('上下图文支持约定方向和几何推导，V2.2、直制和 V3 共用间距边界', () => {
  for (const bottom of [true, false]) {
    for (const arrangement of [undefined, bottom ? 'icon-bottom' : 'icon-top']) {
      for (const gap of [8, 20]) {
        const f = verticalFixture({ bottom, arrangement, gap });
        if (arrangement) assert.equal(f.specs[0].presentation.arrangement, arrangement);
        const layout = f.freeze();
        assert.equal(layout.icon.y > layout.text.y, bottom);
      }
    }
  }
  for (const gap of [7, 21]) assert.throws(verticalFixture({ gap }).derive);
  for (const arrangement of ['icon-bottom', 'icon-left', 'icon-right']) {
    assert.throws(verticalFixture({ arrangement }).derive);
  }
});

/** 设计理由仅放宽比例，对齐、包含、遮挡和整体中心均不可豁免。 */
test('竖排图文在拆解和直制中都拒绝越界、偏心、水平错位和二维重叠', () => {
  const valid = verticalFixture();
  valid.text.bounds.x += 2;
  valid.freeze();
  for (const change of [
    (icon, text) => { text.y = 194; },
    (icon, text) => { icon.y += 3; text.y += 3; },
    (icon, text) => { text.x += 3; },
    (icon, text) => { icon.y += 9; text.y -= 9; },
  ]) {
    const f = verticalFixture();
    f.freeze();
    const groups = structuredClone(f.groups);
    const [design] = groups[0].compactControls;
    design.reason = '保持主图构图比例';
    f.components[0].compactReason = design.reason;
    change(f.icon.visibleBounds, f.text.bounds);
    change(design.icon, design.text);
    assert.throws(f.derive);
    assert.throws(() => assertCompactControls(f.specs, { groups }));
  }
});

/** 两种排布单独均合法，只有同状态同组才触发方向冲突。 */
test('同组不能混用上下与左右图文', () => {
  const f = verticalFixture();
  f.freeze();
  const peer = structuredClone(f.specs[0]);
  peer.id = 'alternate';
  const horizontal = { id: peer.id, stateId: peer.stateId, bounds: { x: 340, y: 0, width: 320, height: 240 },
    icon: { x: 430, y: 96, width: 48, height: 48 }, text: { x: 490, y: 96, width: 80, height: 48 },
    fontSize: 40, reason: '与相邻主图按钮保持等高' };
  f.groups[0].compactControls.push(horizontal);
  /** 使用同一份直制数据，只切换分组来定位方向冲突。 */
  const check = () => assertCompactControls([...f.specs, peer], { groups: f.groups });
  assert.throws(check);
  peer.compactGroup = 'separate';
  check();
});

/** 对调上下时净距与外边距完全不变，译文也须保留竖排方向。 */
test('V3 基准与译文均拒绝上下翻转、改为横排或净距误差超过两单位', () => {
  for (const translated of [false, true]) {
    const f = verticalFixture();
    const layout = f.freeze();
    layout.locale = 'zh-CN';
    const languages = translated ? ['zh-CN', 'ar'] : ['zh-CN'];
    if (translated) f.sample.localizedLayouts = [{ ...structuredClone(layout), locale: 'ar' }];
    const actual = translated ? f.sample.localizedLayouts[0] : layout;
    actual.icon.y--;
    actual.text.y++;
    f.verify(languages);
    actual.text.y++;
    assert.throws(() => f.verify(languages));
    actual.icon.y = 92;
    actual.text.y = 28;
    assert.throws(() => f.verify(languages));
    Object.assign(actual.icon, { x: 52, y: 60 });
    Object.assign(actual.text, { x: 188, y: 96 });
    assert.throws(() => f.verify(languages));
  }
});

/** 次行更宽且字号不同，联合框和首行字号须各自独立核对。 */
test('多行按可见文案顺序生成联合框并逐行验收，不能用总框掩盖缺行或行内偏差', () => {
  const f = verticalFixture({ multiline: true });
  const layout = f.freeze();
  assert.deepEqual(layout.text, { x: 112, y: 148, width: 96, height: 80 });
  assert.equal(layout.fontSize, 40);
  assert.deepEqual(layout.textLines, [
    { x: 120, y: 148, width: 80, height: 48, fontSize: 40 },
    { x: 112, y: 200, width: 96, height: 28, fontSize: 24 },
  ]);
  for (const change of [
    lines => { lines.pop(); },
    lines => { lines[1].y -= 5; lines[1].height += 5; },
    lines => { lines[0].x -= 2; lines[0].width += 4; },
    lines => { lines[1].fontSize += 4; },
  ]) {
    f.sample.layout = structuredClone(layout);
    change(f.sample.layout.textLines);
    assert.throws(f.verify);
  }
  const second = f.components[3];
  second.bounds.y = 195;
  assert.throws(f.derive);
  second.bounds.y = 148;
  f.text.bounds.y = 180;
  assert.throws(f.derive);
  f.components.pop();
  assert.throws(f.derive);
});

/** 用真实偏移验证修复量，试算过程不能改写实测证据。 */
test('V3 仅在平移足以还原冻结几何时提供图文位移建议', () => {
  const f = verticalFixture();
  const layout = f.freeze();
  layout.icon.x += 7;
  layout.icon.y -= 4;
  layout.text.x -= 5;
  layout.text.y += 3;
  const original = structuredClone(layout);
  assert.throws(f.verify, error => {
    assert.deepEqual(error.layoutRepair?.icon, { dx: -7, dy: 4 });
    assert.deepEqual(error.layoutRepair?.text, { dx: 5, dy: -3 });
    return true;
  });
  assert.deepEqual(f.sample.layout, original);
  layout.icon.width += 8;
  const resized = structuredClone(layout);
  assert.throws(f.verify, error => error.layoutRepair === undefined);
  assert.deepEqual(f.sample.layout, resized);
});

/** 译文换行增加组合高度，保持字号、行居中和原净距后重新居中。 */
test('单条译文可换成两行，仍需逐行核对并保留上下顺序', () => {
  const f = verticalFixture();
  const layout = f.freeze();
  layout.locale = 'zh-CN';
  const wrapped = { ...structuredClone(layout), locale: 'de',
    text: { x: 60, y: 140, width: 200, height: 96 },
    textLines: [
      { x: 60, y: 140, width: 200, height: 48, fontSize: 40 },
      { x: 80, y: 188, width: 160, height: 48, fontSize: 40 },
    ] };
  wrapped.icon.y = 4;
  f.sample.localizedLayouts = [wrapped];
  const languages = ['zh-CN', 'de'];
  f.verify(languages);
  for (const change of [
    sample => { sample.text.width += 2; sample.text.x--; },
    sample => { sample.textLines[1].fontSize--; },
    sample => { sample.textLines[1].x += 3; },
    sample => { sample.icon.y -= 3; },
    sample => {
      // 倒置时同步平移两行，维持联合框、上下留白与净距。
      sample.icon.y = 116;
      sample.text.y = 4;
      for (const line of sample.textLines) line.y -= 136;
    },
  ]) {
    f.sample.localizedLayouts = [structuredClone(wrapped)];
    change(f.sample.localizedLayouts[0]);
    assert.throws(() => f.verify(languages));
  }
});

/** 极值样本附属于已核验语言，单独调用几何入口以隔离业务文案展开。 */
test('动态数值可扩大文字宽度，数值样本须有模板、有效语言、正确排布和边界', () => {
  const f = verticalFixture();
  const layout = f.freeze();
  layout.locale = 'zh-CN';
  const expanded = { ...structuredClone(layout), value: 99999,
    text: { ...layout.text, x: 20, width: 280 } };
  f.sample.valueLayouts = [expanded];
  const observations = [{ groupId: 'popup', stateId: 'preview', controls: [f.sample] }];
  /** 每次都先核验同一个基准样本，再检查独立的极值实测。 */
  const verify = () => assertCompactControls(f.specs, { groups: f.groups }, observations, ['zh-CN']);
  assert.throws(verify);
  f.specs[0].presentation.visibleText = ['换款 {value}'];
  verify();
  for (const change of [
    sample => { delete sample.value; },
    sample => { sample.locale = 'de'; },
    sample => { sample.text.x = -1; sample.text.width = 322; },
    sample => { sample.icon.y = 92; sample.text.y = 28; },
  ]) {
    f.sample.valueLayouts = [structuredClone(expanded)];
    change(f.sample.valueLayouts[0]);
    assert.throws(verify);
  }
});

/** 两个节点的透明画布可以重叠，实际图形须独立；联合边界与同尺寸的单图标沿用相同还原标准。 */
test('多图标按控件、状态和清单顺序拆解，V3 同时核对语义与联合边界', () => {
  const { groups, observations, derive, verify } = fixture(true);
  bindCompactGroups(groups, derive());
  const swap = observations[0].controls[0];
  assert.deepEqual(groups[0].compactControls[0].icon, swap.layout.icon);
  verify();
  swap.iconMeaning.reverse();
  assert.throws(verify, /swap.*iconMeaning/);
  swap.iconMeaning.reverse();
  swap.layout.icon.width = 28;
  assert.throws(verify, /图标尺寸偏离/);
  for (const [change, expected] of [
    [f => { [f.icon.iconMeaning, f.skin.iconMeaning] = [f.skin.iconMeaning, f.icon.iconMeaning]; }, /iconMeaning/],
    [f => { delete f.skin.iconMeaning; }, /iconMeaning/],
    [f => { f.skin.stateIds = ['hidden']; }, /唯一归属/],
    [f => { f.skin.elementIds = ['swap', 'keep']; }, /唯一归属/],
    [f => { f.frame.elementIds = ['swap', 'keep']; }, /共用底板/],
    [f => { f.skin.groupId = 'other'; }, /同组/],
    [f => { f.icon.visibleBounds.width = 40; }, /图标重叠/],
    [f => { f.skin.bounds.x += 290; f.skin.visibleBounds.x += 290; }, /越界/],
  ]) {
    const f = fixture(true);
    change(f);
    assert.throws(f.derive, expected);
  }
});

/** 无图文的状态展示有实际组件和运行时反馈，无需捏造紧凑按钮几何。 */
test('纯加载状态无需 compactFrame 或 layout，仍须回读状态反馈', () => {
  const spec = { id: 'loading', stateId: 'preview', compactGroup: 'options', condition: 'ordinary', interactive: false,
    semantic: { action: 'load', object: 'skin' }, presentation: { icons: [], visibleText: [], stateFeedback: 'loading' }, accessibleName: '正在加载外观' };
  const part = { role: 'asset', groupId: 'popup', stateIds: ['preview'], elementIds: ['loading'] };
  assert.deepEqual(assertControlComponents({ controlSpecs: [spec] }, [part]), []);
  assert.throws(() => assertControlComponents({ controlSpecs: [spec] }, [{ ...part, iconMeaning: '外观' }]), /iconMeaning/);
  const groups = [{ id: 'popup', kind: 'ui', stateIds: ['preview'] }];
  const control = { id: 'loading', visible: true, visibleText: [], stateFeedback: 'loading', accessibleName: '正在加载外观' };
  const observations = [{ groupId: 'popup', stateId: 'preview', controls: [control] }];
  assertControlObservations({ controls: [spec] }, observations, { groups });
  delete control.stateFeedback;
  assert.throws(() => assertControlObservations({ controls: [spec] }, observations, { groups }), /stateFeedback/);
});

/** 核对派生、冻结和复用，不允许通过替换生产分组篡改确认稿。 */
test('V2.2 紧凑图文自动生成，直接原生分组也执行相同比例和同组尺寸检查', () => {
  const { groups, specs, derive, verify } = fixture();
  const derived = derive();
  bindCompactGroups(groups, derived);
  assertCompactControls(specs, { groups });
  verify();
  assert.throws(() => bindCompactGroups(groups, derived), /禁止手填/);
  const changed = structuredClone(groups);
  changed[0].compactControls[0].icon.x -= 10;
  assert.throws(() => bindCompactGroups(changed, derived, true), /禁止手填/);
  assert.throws(() => assertCompactControls(specs, { groups: changed }), /整体居中/);
  groups[0].compactControls.pop();
  assert.throws(verify, /缺少 compactControls.*keep/);
});

/** 可见框须在实际组件内，设计偏差理由不能放行偏心、重叠或越界。 */
test('V2 阻止空框、错组、细长底板、过大间距以及以文字槽代替内容', () => {
  for (const [change, expected] of [
    [f => { delete f.frame.compactFrame; }, /compactFrame/],
    [f => { f.text.groupId = 'other'; }, /同组/],
    [f => { f.icon.visibleBounds.x = 130; }, /越界/],
    [f => { f.icon.visibleBounds.width = 0; }, /有效可见边界/],
    [f => { f.other.bounds.width += 4; }, /同宽同高/],
    // 104 高减去 68 的行框，上下各 18，低于 20% 下限。
    [f => { f.frame.bounds.y = 24; f.frame.bounds.height = 104; }, /上下内距/],
    [f => { f.icon.visibleBounds.x -= 4; f.text.bounds.x += 4; }, /图文间距/],
    [f => { f.text.bounds.x -= 20; f.frame.compactReason = '采用原稿字号'; }, /图文重叠/],
    [f => { f.text.bounds.y += 3; }, /垂直未对齐/],
    [f => { f.text.bounds.width += 16; f.frame.compactReason = '采用原稿字号'; }, /整体居中/],
    [f => { f.text.text.fontSize = 32; }, /图标高度/],
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.derive, expected);
  }
});

/** 用等量反向移动模拟外框与整体中心都未变，只有间距变大的失败路径。 */
test('V3 间距与组合中心分别允许两单位误差，不能用运行时 reason 放宽', () => {
  const { groups, derive, observations, verify } = fixture();
  bindCompactGroups(groups, derive());
  const [swap, keep] = observations[0].controls;
  swap.layout.icon.x--;
  swap.layout.text.x++;
  verify();
  swap.layout.reason = '运行时覆盖';
  swap.layout.text.x++;
  assert.throws(verify, /间距偏离/);
  swap.layout.text.x -= 2;
  swap.layout.icon.x += 4;
  swap.layout.text.x += 3;
  assert.throws(verify, /整体居中/);
  swap.layout.icon.x -= 3;
  swap.layout.text.x -= 3;
  keep.layout.icon = { ...swap.layout.icon };
  assert.throws(verify, /空槽/);
});

/** 图标独占时不要求虚构字号或文字行，保留的空槽会被拒绝。 */
test('纯图标控件可沿用自身外框，切换后须移除隐藏文字的占位', () => {
  const spec = { id: 'gear', stateId: 'toolbar', condition: 'ordinary', semantic: { action: 'open', object: 'settings' },
    presentation: { icons: ['设置'], visibleText: [], stateFeedback: 'press' }, accessibleName: '设置' };
  const bounds = { x: 4, y: 4, width: 32, height: 32 };
  const gear = { role: 'asset', iconMeaning: '设置', compactFrame: true, groupId: 'menu', elementIds: ['gear'], stateIds: ['toolbar'], bounds };
  const groups = [{ id: 'menu', kind: 'hud', stateIds: ['toolbar'] }];
  bindCompactGroups(groups, assertControlComponents({ controlSpecs: [spec] }, [gear]));
  const control = { id: 'gear', visibleText: [], iconMeaning: '设置', accessibleName: '设置', stateFeedback: 'press',
    hitBounds: { x: 0, y: 0, width: 40, height: 40 }, layout: { bounds, icon: bounds }, visible: true };
  const observations = [{ groupId: 'menu', stateId: 'toolbar', controls: [control] }];
  assertControlObservations({ controls: [spec] }, observations, { groups });
  control.layout.text = bounds;
  assert.throws(() => assertControlObservations({ controls: [spec] }, observations, { groups }), /text 空槽/);
});

/** 即使产品不提供切换按钮，所有已签设备语言仍须各自回读布局。 */
test('已签语言逐项覆盖，译文支持反向排布，漏报、重复、错位与越界均阻断', () => {
  const { groups, derive, observations, verify } = fixture();
  bindCompactGroups(groups, derive());
  const work = { productProjectRef: {} };
  bindMonetizationSource(work.productProjectRef, 'none', new Map(), ['zh-CN', 'ar']);
  const languages = getWorkLanguages(work);
  for (const item of observations[0].controls) {
    item.layout.locale = 'zh-CN';
    item.localizedLayouts = [{ ...structuredClone(item.layout), locale: 'ar' }];
  }
  const [swap] = observations[0].controls;
  const arabic = swap.localizedLayouts[0];
  arabic.icon.x = 300;
  arabic.text.x = 116;
  arabic.text.width = 168;
  verify(languages);
  arabic.text.x = -1;
  assert.throws(() => verify(languages), /ar.*越界/);
  arabic.locale = 'zh-CN';
  assert.throws(() => verify(languages), /重复.*语言/);
  delete swap.localizedLayouts;
  assert.throws(() => verify(languages), /缺少语言采样.*ar/);
});

/** 阶段提示必须在制作之前告知数据来源和验证范围。 */
test('工作流分别提示同组登记、拆解和逐语言回读', () => {
  const work = { visual: {} };
  assert.match(uiGuidance(work, 'V1'), /compactGroup/);
  assert.match(uiGuidance(work, 'V2'), /compactFrame.*compactControls/);
  assert.match(uiGuidance(work, 'V3'), /layout.*localizedLayouts/);
});
