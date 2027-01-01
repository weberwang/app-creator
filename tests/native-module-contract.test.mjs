import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv2020 from '../skills/app-skill-runtime/ajv2020.mjs';
import { GAME_STACKS, STACKS } from '../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { buildChangeScope } from '../skills/app-workflow-control/scripts/runtime/change-scope.mjs';
import { assertUIPlan, assertUIProduction } from '../skills/app-workflow-control/scripts/runtime/module-ui.mjs';
import { assertGameFeedback, feedbackGuidance } from '../skills/app-workflow-control/scripts/runtime/module-feedback.mjs';
import { loadProfile } from '../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { assertNativeModule } from '../skills/app-domain-toolkit/scripts/visual/module-contract.mjs';
import { bindMonetizationSource } from '../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { observationFixture } from './control/controller-fixture.mjs';

/** 每栈使用磁盘上的独立报告和输出，验证状态覆盖与原生类别均不能由人工决定替代。 */
function fixture(t, stack) {
  const repo = mkdtempSync(join(tmpdir(), 'native-module-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 返回与文件实际内容绑定的生产记录。 */
  function store(path, data) {
    const bytes = JSON.stringify(data);
    writeFileSync(join(repo, path), bytes);
    return { path };
  }
  const profile = loadProfile(repo, stack);
  const requirements = profile.evidenceRequirements;
  const identity = { workItemId: 'checkout', stack };
  mkdirSync(join(repo, 'evidence'));
  // 所有栈从已核验的实际交付定位组件，不从计划里的预填路径推断影响。
  store('evidence/unit.json', { ...identity, schemaVersion: '1.0', status: 'PASS', exitCode: 0, sequence: 1,
    implementationPackageRef: 'package.json', unitId: 'toolbar', files: ['component'] });
  const pack = { ...identity, executionUnits: [{ unitId: 'toolbar', sequence: 1, resultPath: 'evidence/unit.json', paths: [] }] };
  const work = { ...identity, evidenceRoot: 'evidence', implementationPackageRef: store('package.json', pack),
    ...(stack !== 'nodejs' && { visual: { stage: 'V2' } }) };
  const groups = [{ id: 'toolbar', sourceRef: store('component', 'component tree'),
    ...(work.visual ? { kind: 'ui', art: [] } : { kind: 'logic' }) }];
  const states = work.visual ? ['ready', 'waiting'].map((stateId) => ({ stateId, groupIds: ['toolbar'] })) : [];
  const productionEvidence = requirements.assetImport.map((category) => ({
    category, ...store('registration.json', { ...identity, category, groupIds: ['toolbar'], outputs: [store('asset', 'texture')] }),
  }));
  const plan = { groups, states, productionEvidence, ...(GAME_STACKS.includes(stack) && { gameStyle: '剪纸冒险' }) };
  work.productionGroupsRef = store('groups.json', plan);
  const outputs = [...requirements.engineering, ...requirements.visual].map((category) => ({
    category, status: 'PASS', path: store(category, 'measured result').path,
  }));
  const outputRef = { path: 'evidence/observations.json' };
  outputs.push({ category: 'module-observations', status: 'PASS', ...outputRef });
  const editorRef = profile.sharedCapabilities.includes('editor-display-authoring')
    ? store(stack === 'roblox' ? 'sample.rbxlx' : 'sample.prefab', '合成界面源') : null;
  const observations = (states.length ? states : [{}]).map(({ stateId }) => ({
    groupId: 'toolbar', stateId, consumer: 'Submit', action: 'click', result: 'disabled',
    ...(editorRef && { editorSources: [{ sourceRef: editorRef, savedNodes: ['Toolbar/Submit', 'Toolbar/Reset'], runtimeOrigins: [{ path: 'Toolbar/Submit' }] }] }),
    outputRef,
  }));
  /** 在同一批记录内修改观察样本，保留其余真实来源。 */
  function check(rows, items = outputs, extra = {}, modulePlan, options, useExistingOutput = false) {
    const report = { ...identity, productionGroupsRef: work.productionGroupsRef, sessionId: 'synthetic-contract', observations: rows, ...extra };
    const runtime = store('evidence/module.json', report);
    const frozen = { entries: [{ kind: 'function', id: 'submit' }, ...states.map(row => ({ kind: 'state', id: row.stateId }))], ...modulePlan };
    if (!useExistingOutput) store(outputRef.path, observationFixture(repo, work, plan, frozen, report));
    return assertNativeModule(repo, work, 'V3', plan, { items: [...items, { category: 'module-runtime', status: 'PASS', path: runtime.path }] }, frozen, options);
  }
  return { repo, work, plan, observations, outputs, check, store };
}

/** 运行消费者仅从 V1 读取业务配置，实测内容不可用一份自定义清单替代。 */
test('V3 逐控件检查显隐、命中区、读屏、发放结果和异常，状态文案无虚构热区', t => {
  const { observations, check, store, plan, work } = fixture(t, 'flutter');
  // 直接原生模块没有视觉拆解，用真实分组与运行素材引用核对激励图标。
  const icon = { target: 'reward-icon', kind: 'asset', assetRef: store('reward-icon', 'reward icon') };
  const layout = { bounds: { x: 12, y: 120, width: 98, height: 44 }, fontSize: 20,
    icon: { x: 35, y: 130, width: 24, height: 24 }, text: { x: 63, y: 130, width: 24, height: 24 } };
  plan.groups[0].stateIds = ['ready', 'waiting'];
  plan.groups[0].compactControls = [{ id: 'more', stateId: 'ready', ...layout }];
  plan.groups[0].art = [icon];
  work.productionGroupsRef = store('groups.json', plan);
  observations[0].art = [icon];
  const point = { id: 'result.more', channel: '首版', stateId: 'ready', format: 'rewarded', delivery: 'simulated',
    benefit: { id: 'bonus', type: '金币', operation: 'multiply', value: 2 } };
  const name = '观看广告，领取双倍金币';
  const modulePlan = { placements: [point], controls: [
    { id: 'more', placementId: point.id, stateId: 'ready', baseVisible: true, semantic: { action: 'claim', object: 'coin' },
      presentation: { icons: ['激励广告'], visibleText: ['x{value}'], stateFeedback: 'press' }, accessibleName: '观看广告，领取{multiplier}金币' },
    { id: 'progress', stateId: 'waiting', condition: 'ordinary', semantic: { action: 'show', object: 'progress' },
      presentation: { icons: [], visibleText: ['3/10'], stateFeedback: 'none' }, accessibleName: '共十项，已完成三项', interactive: false },
  ] };
  const actual = { id: 'more', stateFeedback: 'press', visible: true, placementId: point.id, iconMeaning: '激励广告', accessibleName: name, visibleText: ['x2'],
    benefitType: '金币', iconArtTarget: icon.target, layout, hitBounds: { x: 12, y: 120, width: 98, height: 44 } };
  const progress = { id: 'progress', stateFeedback: 'none', visible: true, visibleText: ['3/10'], accessibleName: '共十项，已完成三项' };
  observations[0].controls = [actual];
  observations[1].controls = [progress];
  /** 当前清单中的独立 PASS 输出和真实文件引用由原有夹具建立。 */
  const verify = () => check(observations, undefined, {}, modulePlan);
  assert.throws(verify, /result.more.*正常路径/);
  const paid = { placementId: point.id, source: 'simulated', event: 'completed', confirmed: true,
    settlementId: 'round-1', grantedTo: 'round-1', grants: 1, base: 100, total: 200, sequence: ['confirmed', 'grant'] };
  observations[0].placementRuns = [paid, { placementId: point.id, source: 'injected', event: 'cancelled', confirmed: false, grants: 0, baseKept: true }];
  assert.doesNotThrow(verify);
  // 从已绑定的产品基线拿语言，不能由运行报告自行缩小覆盖范围。
  work.productProjectRef = {};
  bindMonetizationSource(work.productProjectRef, 'ads', new Map(), ['zh-CN', 'en']);
  layout.locale = 'zh-CN';
  assert.throws(verify, /缺少语言采样.*en/);
  actual.localizedLayouts = [{ ...layout, locale: 'en' }];
  assert.doesNotThrow(verify);
  // 即使其他状态有相同素材，也不能为当前只有文字的按钮提供图标证据。
  observations[1].art = observations[0].art;
  delete observations[0].art;
  assert.throws(verify, /more.*iconArtTarget/);
  observations[0].art = observations[1].art;
  delete observations[1].art;
  // 合计正确也须先确认再发放。迟到的重复确认不能触发第二笔奖励。
  paid.sequence = ['grant', 'confirmed'];
  assert.throws(verify, /result.more.*sequence/);
  paid.sequence = ['confirmed', 'grant', 'confirmed'];
  assert.doesNotThrow(verify);
  paid.total = 300;
  assert.throws(verify, /result.more.*total.*200.*300/);
  paid.total = 200;
  for (const [patch, error] of [[{ visible: false }, /more.*可见/], [{ hitBounds: { ...actual.hitBounds, width: 0 } }, /more.*hitBounds/],
    [{ iconArtTarget: undefined }, /more.*iconArtTarget/], [{ iconArtTarget: 'label' }, /more.*iconArtTarget/],
    [{ layout: undefined }, /more.*layout/], [{ layout: { ...layout, icon: { ...layout.icon, x: 14 } } }, /more.*整体居中/],
    [{ accessibleName: '继续' }, /more.*accessibleName/], [{ visibleText: ['双倍领取'] }, /more.*期望.*x2/]]) {
    observations[0].controls = [{ ...actual, ...patch }];
    assert.throws(verify, error);
  }
  observations[0].controls = [actual];
  progress.hitBounds = actual.hitBounds;
  assert.throws(verify, /非交互控件 progress/);
  observations[1].controls = [];
  assert.throws(verify, /progress.*waiting.*缺失/);
});

test('无界面服务同样从 V1 启用范围读取 V3 观察，不要求显示控件', t => {
  const { observations, check } = fixture(t, 'nodejs');
  const modulePlan = { placements: [{ id: 'feed', channel: '本版', format: '原生信息流', delivery: 'simulated' }] };
  observations[0].placementRuns = [
    { placementId: 'feed', event: 'shown', source: 'simulated', shows: 1, continued: true },
    { placementId: 'feed', event: 'no-fill', source: 'injected', shows: 0, continued: true },
  ];
  assert.doesNotThrow(() => check(observations, undefined, {}, modulePlan));
  assert.throws(() => check(observations), /feed.*V1 已启用点位/);
});

for (const stack of ['unity', 'cocos', 'roblox']) {
  /** 只用合成文件核对引用和逐态来源，不把合同通过当作原生编辑器实测。 */
  test(stack + ' 的界面必须逐态回读正式源，拒绝脚本、未保存节点和缺失来源', t => {
    const { repo, observations, check, store, plan } = fixture(t, stack);
    const [first, second] = observations;
    const [source] = second.editorSources;
    /** 保留第一态的合法观察，避免跨状态借用。 */
    function verify(editorSources) {
      check([first, { ...second, editorSources }]);
    }
    assert.doesNotThrow(() => check(observations));
    assert.throws(() => verify(undefined), /waiting.*editorSources/);
    assert.throws(() => verify([]), /缺少编辑器保存回读/);
    assert.throws(() => verify([{ ...source, sourceRef: store('build.ts', '造树脚本') }]), /正式场景/);
    assert.throws(() => verify([{ ...source, savedNodes: [] }]), /savedNodes/);
    assert.throws(() => verify([{ ...source, runtimeOrigins: [] }]), /runtimeOrigins/);
    plan.groups[0].kind = 'hud';
    assert.throws(() => verify([{ ...source, runtimeOrigins: [{ path: 'Toolbar/RuntimeOnly' }] }]), /未在编辑器中保存/);
    const withControl = [{ ...source, runtimeOrigins: [{ path: 'Toolbar/Submit', controlId: 'submit' }] }];
    assert.throws(() => verify(withControl), /未观察的控件/);
    second.controls = [{ id: 'submit', visible: true, visibleText: ['提交'], stateFeedback: 'press', accessibleName: '提交',
      hitBounds: { x: 10, y: 20, width: 80, height: 40 } }];
    assert.throws(() => verify([source]), /缺少控件的编辑器来源 submit/);
    // 来源已匹配时仍需通过原来的 V1 控件登记校验。
    assert.throws(() => verify(withControl), /未在 V1 controls 登记/);
    const modulePlan = { controls: [{ id: 'submit', stateId: 'waiting', semantic: { action: 'submit', object: 'form' },
      presentation: { icons: [], visibleText: ['提交'], stateFeedback: 'press' }, accessibleName: '提交' }] };
    assert.doesNotThrow(() => check([first, { ...second, editorSources: withControl }], undefined, {}, modulePlan));
    delete second.controls;
    store(source.sourceRef.path, '新的界面内容');
    assert.doesNotThrow(() => check(observations));
    writeFileSync(join(repo, source.sourceRef.path), '');
    assert.throws(() => check(observations), /空/);
    assert.doesNotThrow(() => check(observations, undefined, {}, undefined, { historical: true }));
  });
}

for (const stack of STACKS) {
  test(stack + ' 采用同一修改评估入口，显示模块核对六项，服务端独立判断消费方', t => {
    const { repo, work } = fixture(t, stack);
    const manual = readFileSync(join('skills', 'app-stack-' + stack, 'references/native-contracts.md'), 'utf8');
    assert.match(manual, /app-workflow-control\/references\/change-impact\.md/);
    const result = buildChangeScope(repo, 'work.json', work, { paths: ['component'], reason: '核实当前组件的改动影响' });
    assert.equal(result.displayRequired, stack !== 'nodejs');
    assert.deepEqual(result.displayChecks, stack === 'nodejs' ? undefined : ['layout', 'size', 'position', 'input', 'adaptation', 'appearance']);
    assert.equal(result.files[0].path, 'component');
  });

  test(stack + ' 按可见性验证数据容器与设备输入，服务端不承担交互', t => {
    const { repo, work, plan, observations, check, store } = fixture(t, stack);
    const group = plan.groups[0];
    const manual = readFileSync(join('skills', 'app-stack-' + stack, 'references/native-contracts.md'), 'utf8');
    if (!work.visual) {
      assert.doesNotThrow(() => assertUIProduction(repo, { entries: [] }, plan));
      assert.throws(() => check([{ ...observations[0], inputTargets: ['phone'] }]), /未登记输入/);
      assert.throws(() => check([{ ...observations[0], itemCounts: [1] }]), /itemCounts/);
      return;
    }
    assert.match(manual, /app-workflow-control\/references\/ui-data-input\.md/);
    // 同一项目的目标可以是触控或外接设备，板卡示例选硬件按键，不从栈名推断输入。
    const device = stack === 'esp32'
      ? { id: 'panel', platform: 'device', primary: 'hardware', interaction: '旋钮选项，按下确认' }
      : { id: 'phone', platform: 'mobile', primary: 'touch', interaction: '轻点选择，滑动时取消点击' };
    const design = { entries: [{ id: group.id, kind: 'element', assembly: 'dynamic-container' }], inputTargets: [device] };
    Object.assign(group, { kind: GAME_STACKS.includes(stack) ? 'hud' : 'ui', dependsOn: [], assembly: 'dynamic-container',
      dynamic: { source: 'data', dataSource: group.id, container: '可复用的选项列表', rule: '重排后保留选中项',
        templates: [{ collection: '', templateId: 'option', itemKey: 'id' }] }, inputTargets: [device.id] });
    work.productionGroupsRef = store('groups.json', plan);
    assert.doesNotThrow(() => assertUIPlan(design));
    assert.doesNotThrow(() => assertUIProduction(repo, design, plan, { producing: true }));
    assert.doesNotThrow(() => assertNativeModule(repo, work, 'V2', plan));
    observations[0].itemCounts = [0];
    observations[1].inputTargets = [device.id];
    assert.throws(() => check(observations), /itemCounts/);
    observations[1].itemCounts = [3, 1];
    assert.doesNotThrow(() => check(observations));
    delete observations[1].inputTargets;
    assert.throws(() => check(observations), /缺少实际输入/);
    observations[0].inputTargets = ['unknown'];
    assert.throws(() => check(observations), /未登记输入/);
  });

  test(stack + ' 的生产、运行与局部变体验证无需人工批准', (t) => {
    const { repo, work, plan, observations, outputs, check } = fixture(t, stack);
    assert.doesNotThrow(() => assertNativeModule(repo, work, 'V2', plan));
    assert.doesNotThrow(() => check(observations));
    assert.throws(() => check(observations.slice(1)), /缺少组件组/);
    assert.throws(() => check(observations, outputs.slice(1)), /缺少/);
    assert.throws(() => check([{ ...observations[0], groupId: 'unregistered' }]), /有效组件组/);
    if (work.visual) {
      assert.throws(() => assertNativeModule(repo, work, 'V2', { ...plan, productionEvidence: [] }), /noAssetsReason/);
      assert.doesNotThrow(() => assertNativeModule(repo, work, 'V2', { ...plan, productionEvidence: [], noAssetsReason: '全部由原生控件实现' }));
    }
  });

  if (stack !== 'nodejs') test(stack + ' 只允许程序纯色填充，真实素材和纯色按组跨状态回读', t => {
    const { repo, work, plan, observations, store, check } = fixture(t, stack);
    const group = plan.groups[0];
    const solid = { target: '底色', kind: 'solid', color: '#2E374080' };
    const asset = { target: '图案', kind: 'asset', assetRef: store('asset', 'texture') };
    const produce = () => assertNativeModule(repo, work, 'V2', plan);
    group.art = [solid, asset];
    assert.doesNotThrow(produce);
    work.productionGroupsRef = store('groups.json', plan);
    observations[0].art = [solid];
    assert.throws(() => check(observations), /缺少美术目标/);
    observations[1].art = [asset];
    assert.doesNotThrow(() => check(observations));
    observations[1].art = [asset, { ...solid, color: '#FF0000' }];
    assert.throws(() => check(observations), /来源或纯色与 V2 不一致/);
    assert.throws(() => assertNativeModule(repo, work, 'V2', { ...plan, productionEvidence: [], noAssetsReason: '纯原生' }), /未绑定.*导入输出/);
    for (const invalid of [undefined, [solid, solid], [{ ...solid, kind: 'gradient' }], [{ ...solid, color: 'red, blue' }],
      [{ ...solid, shadow: true }], [{ ...solid, color: ['#FF0000', '#00FF00'] }], [{ ...asset, assetRef: group.sourceRef }]]) {
      group.art = invalid;
      assert.throws(produce, /美术目标|美术来源|纯色/);
    }
    group.art = [solid];
    plan.gameStyle = 'SaaS 管理后台';
    if (GAME_STACKS.includes(stack)) {
      assert.throws(produce, /游戏 App 禁用 SaaS/);
      delete plan.gameStyle;
      assert.throws(produce, /gameStyle/);
    } else assert.doesNotThrow(produce);
  });
}

/** 在真实的证据读取链中准备冷启动、并发请求、退场以及宿主退出。 */
function overlayFixture(t, stack, layerType) {
  const { repo, work, plan, check, store, observations } = fixture(t, stack);
  const toast = layerType === 'toast';
  const identity = { objectId: 'tip', hostId: 'play', layerType };
  work.workItemType = 'DISPLAY_LAYER';
  Object.assign(work.visual, identity);
  plan.overlay = { ...identity, groupId: 'toolbar', load: 'on-demand', cache: 'template',
    dispose: 'destroy', concurrency: toast ? 'parallel' : 'single' };
  work.productionGroupsRef = store('groups.json', plan);
  const events = [];
  /** 每次拦截都使用独立的外部请求，只有原请求可以持有实例。 */
  function duplicate() {
    if (!toast) events.push({ action: 'duplicate', requestId: 'extra-' + events.length, ownerRequestId: 'first' });
  }
  /** Toast 第二次触发须与第一条并发，弹窗第二次触发须等前一次完全销毁。 */
  function open(requestId, instanceId) {
    events.push({ action: 'request', requestId, ...(toast && { messageKey: 'bag.full' }) });
    if (requestId === 'first') duplicate();
    events.push({ action: requestId === 'first' ? 'loaded' : 'cached', requestId }, { action: 'create', requestId, instanceId });
    if (requestId === 'first') duplicate();
    events.push({ action: 'shown', requestId, instanceId, ...(toast && { text: '背包已满，请先整理背包' }) });
  }
  open('first', 'a');
  duplicate();
  if (toast) open('next', 'b');
  events.push({ action: 'close', requestId: 'first', instanceId: 'a' });
  duplicate();
  events.push({ action: 'destroy', requestId: 'first', instanceId: 'a' });
  if (!toast) open('next', 'b');
  events.push({ action: 'host-exit' }, { action: 'destroy', requestId: 'next', instanceId: 'b' });
  const trace = { ...identity, initialChildren: 0, initialInstances: 0, finalChildren: 0, finalInstances: 0, events };
  /** V2 与 V3 分别走原生模块校验入口。 */
  function produce() { assertNativeModule(repo, work, 'V2', plan); }
  /** 逐项改变当前层的运行观察，保留相同的 PASS 输出。 */
  function verify(overlayTrace) { check([{ ...observations[0], overlayTrace }, observations[1]]); }
  return { trace, produce, verify, plan };
}

for (const stack of GAME_STACKS) {
  test(stack + ' 游戏弹窗和 Toast 必须按需创建、退出销毁，实例身份和并发规则不能互换', t => {
    for (const type of ['popup', 'modal', 'drawer', 'toast']) {
      const { trace, produce, verify, plan } = overlayFixture(t, stack, type);
      const toast = type === 'toast';
      produce();
      verify(trace);
      const cancelled = { ...trace, events: [{ action: 'request', requestId: 'old', messageKey: 'bag.full' },
        { action: 'cancel', requestId: 'old' }, ...trace.events] };
      verify(cancelled);
      cancelled.events.splice(3, 0, { action: 'loaded', requestId: 'old' });
      assert.throws(() => verify(cancelled), /失效回调/);
      const spec = plan.overlay;
      for (const patch of [{ cache: 'pool' }, { dispose: 'hide' }, { load: 'preload' }, { hostId: 'other' },
        { concurrency: toast ? 'single' : 'parallel' }]) {
        plan.overlay = { ...spec, ...patch };
        assert.throws(produce, /游戏|overlay/);
      }
      delete plan.overlay;
      assert.throws(produce, /overlay/);
      plan.overlay = spec;
      assert.throws(() => verify(undefined), /overlayTrace/);
      for (const patch of [{ initialChildren: 1 }, { initialInstances: 1 }, { finalInstances: 1 },
        { finalChildren: 1 }, { hostId: 'different' }, { layerType: 'ignored' }]) {
        assert.throws(() => verify({ ...trace, ...patch }), /overlayTrace/);
      }
      for (const change of [
        events => events.shift(), events => events.pop(),
        events => { events.find(row => row.action === 'loaded').action = 'cached'; },
        events => { events.find(row => row.action === 'destroy').action = 'pool'; },
        events => { events.find(row => row.action === 'create' && row.instanceId === 'b').instanceId = 'a'; },
        events => events.push({ action: 'shown', requestId: 'first', instanceId: 'a' }),
        events => events.splice(1, 0, { action: toast ? 'duplicate' : 'request', requestId: 'another', ownerRequestId: 'first' }),
        events => {
          if (toast) events.find(row => row.requestId === 'next' && row.action === 'shown').text = '另一条提示';
          else events.splice(events.findIndex(row => row.action === 'duplicate'), 1);
        },
      ]) {
        const bad = structuredClone(trace);
        change(bad.events);
        assert.throws(() => verify(bad), /V3/);
      }
      if (toast) {
        for (const event of trace.events) if (event.action === 'shown') event.text = 'HTTP 500';
        assert.throws(() => verify(trace), /原始诊断/);
      }
    }
  });
}

test('应用显示层不套用游戏实例策略', t => {
  const { work, repo, plan, observations, check } = fixture(t, 'flutter');
  work.workItemType = 'DISPLAY_LAYER';
  work.visual.layerType = 'toast';
  assertNativeModule(repo, work, 'V2', plan);
  check(observations);
});

/** 采集逐次结算，HUD 读数可合并，须通过连续输入的实测检查。 */
function pickupPlan() {
  return { entries: [
    { kind: 'function', id: 'collect', design: {
      feedback: '逐件入账并显示合计提示', impacts: [{ kind: 'state', id: 'ready', effect: '更新采集总量' }],
      feedbackCases: [{ event: 'pickup.accepted', trigger: '玩家拾取物品', targets: ['state:ready'], notice: 'none', mode: 'new', checks: ['rapid'] }],
    } },
    { kind: 'state', id: 'ready' },
  ] };
}

/** 静态图例没有拾取操作，宿主和独立显示层都无需为它另建事件。 */
function legendPlan() {
  return { entries: [
    { kind: 'function', id: 'legend', design: {
      feedback: '只显示物品图例', impacts: [{ kind: 'state', id: 'ready', effect: '显示物品名称' }],
      feedbackCases: [{ event: 'legend.show', trigger: '进入物品图例', targets: ['state:ready'],
        notice: 'none', mode: 'none', reason: '纯静态物品图例，仅展示名称，没有玩家操作或结算' }],
    } },
    { kind: 'state', id: 'ready' },
  ] };
}

/** 用真实的 V1 功能标识关联可反复触发的一个事件，两个状态共用同组手感与反馈。 */
function pickup() {
  return { event: 'pickup.accepted', functionId: 'collect', gameFeel: '采集立即生效且不阻塞下一次移动',
    juice: '200 毫秒内只展示一次合计提示', fallback: '静音和减少动态时保留总量',
    level: 'L1', channels: ['text'], timing: '入账后立即提示 200 毫秒', stop: '窗口结束或离开场景时清除提示',
    repeat: { policy: 'merge', maxConcurrent: 1, windowMs: 200, reset: '合并窗口结束时恢复' } };
}

for (const stack of GAME_STACKS) {
  test(stack + ' 主动交接操作手感与 Juice，V3 跨状态只需一份实际事件观察', t => {
    const { work, plan, observations, check, store } = fixture(t, stack);
    work.workItemType = 'SCENE';
    const v1 = pickupPlan();
    const group = plan.groups[0];
    group.kind = 'world';
    assert.match(feedbackGuidance(work, 'V2'), /Game Feel.*Juice/);
    const staticPlan = { ...plan, noFeedbackReason: '纯静态场景只展示图例和物品名称' };
    assert.throws(() => assertGameFeedback(work, legendPlan(), plan), /Game Feel/);
    assert.doesNotThrow(() => assertGameFeedback(work, legendPlan(), staticPlan));
    assert.throws(() => assertGameFeedback(work, v1, staticPlan), /pickup.accepted|noFeedbackReason/);
    group.feedbackEvents = [pickup()];
    assert.doesNotThrow(() => assertGameFeedback(work, v1, plan));
    assert.throws(() => assertGameFeedback(work, v1, { ...plan, noFeedbackReason: '重复说明' }), /noFeedbackReason/);
    work.productionGroupsRef = store('groups.json', plan);
    Object.assign(observations[0], { consumer: '物品栏', action: '拾取物品', result: '更新物品总量并显示合计提示' });
    /** 同组的事件名和高频检查均须绑定原始的 V1 采集决定。 */
    const verify = () => check(observations, undefined, {}, v1);
    assert.throws(verify, /缺少反馈事件.*pickup/);
    observations[0].feedbackEvents = ['pickup.accepted'];
    assert.throws(verify, /rapid/);
    observations[0].feedbackChecks = [{ event: 'pickup.accepted', scenario: 'rapid',
      action: '200 毫秒内连续拾取三件物品', result: '三件均入账，合计提示只显示一次' }];
    assert.doesNotThrow(verify);
    observations[1].feedbackEvents = ['other'];
    assert.throws(verify, /反馈事件与生产组不匹配/);
    observations[1].feedbackEvents = ['pickup.accepted', 'pickup.accepted'];
    assert.throws(verify, /不重复的事件名/);
  });
}

test('反馈归属唯一，不能绑定状态冒充玩法功能，数据增量和应用不引入游戏交接', () => {
  const work = { stack: 'phaser', workItemType: 'SCENE' };
  const v1 = pickupPlan();
  const ref = { path: 'src/collect.ts' };
  const event = pickup();
  const group = { id: 'actor', name: '移动与采集', kind: 'world', art: [], sourceRef: ref,
    dependsOn: [], stateIds: ['ready'], feedbackEvents: [event] };
  const data = { schemaVersion: '1.0', workItemId: 'play', modulePlanRef: ref,
    groups: [group], states: [{ stateId: 'ready', groupIds: ['actor'] }] };
  const schema = new URL('../skills/app-workflow-control/schemas/production-groups.schema.json', import.meta.url);
  const validate = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(schema, 'utf8')));
  assert.equal(validate(data), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...data, noFeedbackReason: '重复说明' }), false);
  assert.throws(() => assertGameFeedback(work, v1, { groups: [group, { ...group, id: 'score', kind: 'hud' }] }), /只能归属/);
  for (const key of Object.keys(event)) {
    const missing = structuredClone(data);
    delete missing.groups[0].feedbackEvents[0][key];
    // repeat 是否必填取决于 V1 的 rapid 决定，仅检查 V2 的结构无法推断。
    if (key === 'repeat') {
      assert.throws(() => assertGameFeedback(work, v1, missing), /repeat|rapid/);
      continue;
    }
    assert.equal(validate(missing), false, key);
    assert.throws(() => assertGameFeedback(work, v1, missing), /反馈事件/);
  }
  event.functionId = 'ready';
  assert.throws(() => assertGameFeedback(work, v1, data), /V1 功能/);
  group.kind = 'data';
  assert.equal(validate(data), false);
  assert.throws(() => assertGameFeedback(work, v1, data), /归属玩法/);
  const layer = { stack: 'phaser', workItemType: 'DISPLAY_LAYER' };
  assert.match(feedbackGuidance(layer, 'V2'), /Game Feel.*Juice.*宿主已有的事件直接复用/);
  assert.match(feedbackGuidance(layer, 'V3'), /实际宿主/);
  assert.doesNotThrow(() => assertGameFeedback(layer, legendPlan(), { groups: [{ kind: 'hud' }] }));
  const extension = { stack: 'phaser', workItemType: 'MODULE' };
  assert.match(feedbackGuidance(extension, 'V2', { kind: 'content' }), /复用既有操作手感/);
  for (const candidate of [extension, { stack: 'expo', workItemType: 'PAGE' }]) {
    const basicPlan = { entries: [{ kind: 'function', id: 'collect' }, { kind: 'state', id: 'ready' }] };
    assert.doesNotThrow(() => assertGameFeedback(candidate, basicPlan, { groups: [{ kind: 'data' }] }));
    assert.equal(feedbackGuidance(candidate, 'V2'), undefined);
  }
});

test('原生证据不允许静态自报、错绑分组或无关文件冒充运行输出', (t) => {
  const { repo, work, plan, observations, store, check } = fixture(t, 'expo');
  const stale = { ...observations[0], outputRef: store('standalone.log', 'unbound') };
  assert.throws(() => check([stale, observations[1]]), /独立 PASS/);
  store('asset', 'stale');
  assert.doesNotThrow(() => assertNativeModule(repo, work, 'V2', plan));
  store(observations[0].outputRef.path, 'overwritten');
  assert.throws(() => check(observations, undefined, {}, undefined, undefined, true), /module-observations/);
});

test('显式素材组必须被导入报告覆盖，不能由无素材理由或人工决定替代', (t) => {
  const { repo, work, plan, observations, outputs, store, check } = fixture(t, 'expo');
  const groups = [...plan.groups, { id: 'icon', kind: 'asset', sourceRef: store('icon', 'image') }];
  const noAssets = { ...plan, groups, productionEvidence: [], noAssetsReason: '声称仅原生' };
  assert.throws(() => assertNativeModule(repo, work, 'V2', noAssets), /已声明素材组/);
  assert.throws(() => assertNativeModule(repo, work, 'V2', { ...plan, groups }), /未覆盖素材组 icon/);
  assert.throws(() => check(observations, outputs, { decision: 'APPROVED' }), /人工决定/);
  assert.throws(() => check(observations, outputs, { status: 'FAIL' }), /失败结论/);
  const source = plan.groups[0].sourceRef;
  assert.throws(() => check([{ ...observations[0], outputRef: source }], [...outputs, { status: 'PASS', path: source.path }]), /独立 PASS/);
});
