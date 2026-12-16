import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv2020 from '../skills/app-skill-runtime/ajv2020.mjs';
import { GAME_STACKS, STACKS } from '../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { buildChangeScope } from '../skills/app-workflow-control/scripts/runtime/change-scope.mjs';
import { assertUIPlan, assertUIProduction } from '../skills/app-workflow-control/scripts/runtime/module-ui.mjs';
import { assertGameFeedback, feedbackGuidance } from '../skills/app-workflow-control/scripts/runtime/module-feedback.mjs';
import { loadProfile } from '../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { assertNativeModule } from '../skills/app-domain-toolkit/scripts/visual/module-contract.mjs';

/** 每栈使用磁盘上的独立报告和输出，验证状态覆盖与原生类别均不能由人工决定替代。 */
function fixture(t, stack) {
  const repo = mkdtempSync(join(tmpdir(), 'native-module-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 返回与文件实际内容绑定的生产记录。 */
  function store(path, data) {
    const bytes = JSON.stringify(data);
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const requirements = loadProfile(repo, stack).evidenceRequirements;
  const identity = { workItemId: 'checkout', stack };
  const work = { ...identity, ...(stack !== 'nodejs' && { visual: { stage: 'V2' } }) };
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
  const observations = (states.length ? states : [{}]).map(({ stateId }) => ({
    groupId: 'toolbar', stateId, consumer: 'Submit', action: 'click', result: 'disabled',
    outputRef: store(outputs.at(-1).path, 'measured result'),
  }));
  /** 在同一批记录内修改观察样本，保留其余真实来源。 */
  function check(rows, items = outputs, extra = {}) {
    const runtime = store('module.json', { ...identity, productionGroupsRef: work.productionGroupsRef, observations: rows, ...extra });
    return assertNativeModule(repo, work, 'V3', plan, { items: [...items, { category: 'module-runtime', status: 'PASS', path: runtime.path }] });
  }
  return { repo, work, plan, observations, outputs, check, store };
}

for (const stack of STACKS) {
  test(stack + ' 采用同一修改评估入口，显示模块核对五项，服务端独立判断消费方', t => {
    const { repo, work } = fixture(t, stack);
    const manual = readFileSync(join('skills', 'app-stack-' + stack, 'references/native-contracts.md'), 'utf8');
    assert.match(manual, /app-workflow-control\/references\/change-impact\.md/);
    const result = buildChangeScope(repo, 'work.json', work, { paths: ['component'], reason: '核实当前组件的改动影响' });
    assert.equal(result.displayRequired, stack !== 'nodejs');
    assert.deepEqual(result.displayChecks, stack === 'nodejs' ? undefined : ['layout', 'size', 'position', 'input', 'adaptation']);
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

/** 用真实的 V1 功能标识关联可反复触发的一个事件，两个状态共用同组手感与反馈。 */
function pickup() {
  return { event: 'pickup.accepted', functionId: 'collect', gameFeel: '采集立即生效且不阻塞下一次移动',
    juice: '200 毫秒内只展示一次合计提示', fallback: '静音和减少动态时保留总量' };
}

for (const stack of GAME_STACKS) {
  test(stack + ' 主动交接操作手感与 Juice，V3 跨状态只需一份实际事件观察', t => {
    const { work, plan, observations, check, store } = fixture(t, stack);
    work.workItemType = 'SCENE';
    const v1 = { entries: [{ kind: 'function', id: 'collect' }, { kind: 'state', id: 'ready' }] };
    const group = plan.groups[0];
    group.kind = 'world';
    assert.match(feedbackGuidance(work, 'V2'), /Game Feel.*Juice/);
    assert.throws(() => assertGameFeedback(work, v1, plan), /Game Feel/);
    assert.doesNotThrow(() => assertGameFeedback(work, v1, { ...plan, noFeedbackReason: '静态场景复用已验收的交互' }));
    group.feedbackEvents = [pickup()];
    assert.doesNotThrow(() => assertGameFeedback(work, v1, plan));
    assert.throws(() => assertGameFeedback(work, v1, { ...plan, noFeedbackReason: '重复说明' }), /noFeedbackReason/);
    work.productionGroupsRef = store('groups.json', plan);
    assert.throws(() => check(observations), /缺少反馈事件.*pickup/);
    observations[0].feedbackEvents = ['pickup.accepted'];
    assert.doesNotThrow(() => check(observations));
    observations[1].feedbackEvents = ['other'];
    assert.throws(() => check(observations), /反馈事件与生产组不匹配/);
    observations[1].feedbackEvents = ['pickup.accepted', 'pickup.accepted'];
    assert.throws(() => check(observations), /不重复的事件名/);
  });
}

test('反馈归属唯一，不能绑定状态冒充玩法功能，数据增量和应用不引入游戏交接', () => {
  const work = { stack: 'phaser', workItemType: 'SCENE' };
  const v1 = { entries: [{ kind: 'function', id: 'collect' }, { kind: 'state', id: 'ready' }] };
  const ref = { path: 'src/collect.ts', sha256: 'a'.repeat(64) };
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
  assert.doesNotThrow(() => assertGameFeedback(layer, v1, { groups: [{ kind: 'hud' }] }));
  const extension = { stack: 'phaser', workItemType: 'MODULE' };
  assert.match(feedbackGuidance(extension, 'V2', { kind: 'content' }), /复用既有操作手感/);
  for (const candidate of [extension, { stack: 'expo', workItemType: 'PAGE' }]) {
    assert.doesNotThrow(() => assertGameFeedback(candidate, v1, { groups: [{ kind: 'data' }] }));
    assert.equal(feedbackGuidance(candidate, 'V2'), undefined);
  }
});

test('原生证据不允许静态自报、旧组摘要或无关文件冒充运行输出', (t) => {
  const { repo, work, plan, observations, store, check } = fixture(t, 'expo');
  const stale = { ...observations[0], outputRef: store('standalone.log', 'unbound') };
  assert.throws(() => check([stale, observations[1]]), /独立 PASS/);
  store('asset', 'stale');
  assert.throws(() => assertNativeModule(repo, work, 'V2', plan), /已变化/);
  store(observations[0].outputRef.path, 'overwritten');
  assert.throws(() => check(observations), /已变化/);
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
