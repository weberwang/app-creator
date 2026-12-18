import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import {
  assertFeedbackObservations, assertFeedbackPlan, assertGameFeedback, feedbackGuidance, feedbackScenarios,
} from '../../skills/app-workflow-control/scripts/runtime/module-feedback.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, putJson, readWork } from './controller-fixture.mjs';
import { approvePlan } from './module-phase-fixture.mjs';

/** 直接读取对外交付的三段示例，避免文档、生产分组和实际运行观察彼此脱节。 */
const guide = readFileSync(new URL('../../skills/app-workflow-control/references/version-visual-gate.md', import.meta.url), 'utf8')
  .split('<a id="game-feedback"></a>')[1].split('## 实现、验收与返工')[0];
/** 独立校验 V2 文件形状，跨阶段关系由运行时继续核对。 */
const validate = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(
  new URL('../../skills/app-workflow-control/schemas/production-groups.schema.json', import.meta.url), 'utf8')));

/** 两类结果共用一个功能和一个生产组，在不同状态下观察。 */
function sample() {
  const [design, events, observed] = [...guide.matchAll(/~~~json\s+([\s\S]*?)~~~/gu)].map(match => JSON.parse(match[1]));
  const work = { projectId: 'wood', stack: 'phaser', workItemType: 'SCENE', workItemId: 'collect', visual: { objectId: 'forest' } };
  const plan = { entries: [{ kind: 'function', id: 'collect', design }, { kind: 'progress', id: 'wood' }, { kind: 'state', id: 'full' }] };
  const ref = { path: 'input.json', sha256: 'a'.repeat(64) };
  const group = { id: 'storage', name: '背包', stateIds: ['full'], kind: 'hud', sourceRef: ref, art: [], dependsOn: [], feedbackEvents: events };
  const data = { schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: ref,
    groups: [group], states: [{ stateId: 'full', groupIds: [group.id] }] };
  const row = { ...observed, groupId: group.id };
  return { work, plan, design, cases: design.feedbackCases, group, data, events, row };
}

/** 复用决定必须是独立的本地触发，不能凭一个已存在的效果名自我放行。 */
function reused(source) {
  return { event: 'bag.accepted', trigger: '背包收到拾取通知', targets: ['progress:wood'], notice: 'none', mode: 'reuse',
    reason: '沿用宿主入账提示，本层只更新木材总数', source };
}

/** 在测试专用目录中生成真实、可更换版本的工作项和冻结分组。 */
function hosted(t) {
  const repo = mkdtempSync(join(tmpdir(), 'feedback-source-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 对实际写出的字节计算摘要，后续测试分别污染路径、摘要和内容。 */
  function put(path, value) {
    const bytes = JSON.stringify(value);
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const { work: host, data, plan, design } = sample();
  host.visual.modulePlanRef = data.modulePlanRef = put('host-plan.json', {
    ...plan, schemaVersion: '1.0', workItemId: host.workItemId, objectId: host.visual.objectId,
  });
  const groupsRef = put('host-groups.json', data);
  host.productionGroupsRef = groupsRef;
  const workItemPath = put('host.json', host).path;
  const work = { ...host, workItemId: 'bag', workItemType: 'DISPLAY_LAYER', visual: { objectId: 'bag', hostId: 'forest' } };
  delete work.productionGroupsRef;
  const source = { event: 'pickup.accepted', workItemPath, groupsRef };
  plan.hostId = work.visual.hostId;
  design.feedbackCases = [reused(source)];
  design.impacts = design.impacts.slice(0, 1);
  const layer = { groups: [{ kind: 'ui', id: 'bag-list' }] };
  /** 经 V2 实际交接入口重读来源。 */
  const verify = (historical = false) => assertGameFeedback(work, plan, layer, { repo, historical });
  return { host, data, work, source, put, verify, plan, layer };
}

test('连续拾取的文档示例可贯穿 V1、V2 结构和 V3 风险核对，允许按状态拆分观察', () => {
  const { work, plan, data, row } = sample();
  assert.equal(validate(data), true, JSON.stringify(validate.errors));
  assert.equal(assertFeedbackPlan(work, plan).size, 2);
  assert.doesNotThrow(() => assertGameFeedback(work, plan, data));
  assert.doesNotThrow(() => assertFeedbackObservations(data, [row], plan));
  const states = ['pickup.accepted', 'pickup.full'].map(event => ({
    notices: row.notices.filter(sample => sample.event === event),
    groupId: row.groupId, feedbackEvents: [event], feedbackChecks: row.feedbackChecks.filter(check => check.event === event),
  }));
  assert.doesNotThrow(() => assertFeedbackObservations(data, states, plan));
  assert.throws(() => assertFeedbackObservations(data, [row]), /冻结的 V1/);
});

test('玩家提示只走 Toast，决策走弹窗，V3 不允许漏报、换文案键或显示原始异常', () => {
  const { work, plan, data, cases, events, row } = sample();
  const [notice] = row.notices;
  assert.throws(() => assertFeedbackObservations(data, [row, {
    groupId: row.groupId, feedbackEvents: [notice.event],
  }], plan), /当前消费行缺少/);
  for (const patch of [{ notice: undefined }, { notice: 'technical' }, { messageKey: ' ' }, { notice: 'background' }]) {
    const original = cases[1];
    cases[1] = { ...original, ...patch };
    assert.throws(() => assertFeedbackPlan(work, plan), /feedbackCases/);
    cases[1] = original;
  }
  for (const patch of [{ delivery: 'popup' }, { delivery: undefined }, { channels: ['audio'] }, { repeat: events[0].repeat }]) {
    const original = events[1];
    events[1] = { ...original, ...patch };
    assert.throws(() => assertGameFeedback(work, plan, data), /提示/);
    events[1] = original;
  }
  for (const notices of [[], [notice, notice], ...[
    { delivery: 'popup' }, { messageKey: 'bag.unknown' }, { text: 'HTTP 503' }, { text: 'TypeError: undefined' },
    { text: 'SDK 返回失败' }, { text: '系统错误' }, { text: '领取成功（mock）' }, { text: '仅供演示' }, { raw: '内部日志' },
  ].map(patch => [{ ...notice, ...patch }])]) {
    assert.throws(() => assertFeedbackObservations(data, [{ ...row, notices }], plan), /V3/);
  }
  cases[1].notice = 'decision';
  events[1].delivery = 'popup';
  notice.delivery = 'popup';
  notice.text = '现在整理背包吗？';
  assertGameFeedback(work, plan, data);
  assertFeedbackObservations(data, [row], plan);
});

test('后台和技术失败只能静默，与玩家操作结果分别核对', () => {
  const { work, plan, data, cases, row } = sample();
  for (const notice of ['technical', 'background']) {
    cases.push({ notice, event: notice, mode: 'none', trigger: '连接超时', reason: '仅写脱敏诊断', targets: ['state:full'] });
    assertGameFeedback(work, plan, data);
    assert.throws(() => assertFeedbackObservations(data, [row], plan), /缺少 notices/);
    const silent = { event: notice, delivery: 'silent', outputCount: 0 };
    for (const patch of [{ outputCount: 1 }, { text: '超时' }, { delivery: 'toast' }]) {
      assert.throws(() => assertFeedbackObservations(data, [{ ...row, notices: [...row.notices, { ...silent, ...patch }] }], plan), /V3/);
    }
    row.notices.push(silent);
    assertFeedbackObservations(data, [row], plan);
  }
});

test('V1 逐功能覆盖实际结果，不能用无效目标、重复事件、占位或多余字段跳过决定', () => {
  const { work, plan, cases, design } = sample();
  for (const patch of [
    { event: 'pickup.full' }, { event: ' ' }, { trigger: '待确认' }, { checks: undefined }, { checks: ['typo'] },
    { checks: ['rapid', 'rapid'] }, { targets: ['state:else'] }, { targets: ['state:full'] },
    { targets: ['progress:wood', 'progress:wood'] }, { targets: [] }, { mode: 'skip' }, { reason: '随便' },
    { source: { event: 'pickup.full' } },
  ]) {
    design.feedbackCases = [{ ...cases[0], ...patch }, cases[1]];
    assert.throws(() => assertFeedbackPlan(work, plan), /feedbackCases/);
  }
  design.feedbackCases = [cases[0]];
  assert.throws(() => assertFeedbackPlan(work, plan), /遗漏影响结果 state:full/);
  design.feedbackCases = cases;
  plan.entries.push({ kind: 'function', id: 'another', design: { ...design, feedbackCases: undefined } });
  assert.throws(() => assertFeedbackPlan(work, plan), /another/);
  plan.entries.pop();
  plan.entries.pop();
  assert.throws(() => assertFeedbackPlan(work, plan), /真实的 design.impacts/);
});

test('V1 正式送审前拦截缺失事件，补回后原卡即可冻结，无需新增审阅步骤', async t => {
  const fixture = await createFixture({ type: 'SCENE', stack: 'cocos', designRoute: 'game-ui' });
  const { repo, workPath } = fixture;
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const { plan, planPath } = await prepareFormalVisualFixture(fixture);
  const work = await readWork(repo, workPath);
  const { design } = plan.entries.find(entry => entry.kind === 'function');
  /** 每次修改方案都换成真实的新摘要，排除过期引用本身造成的拒绝。 */
  async function bind(cases) {
    design.feedbackCases = cases;
    work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, planPath, plan));
    await putJson(repo, workPath, work);
  }
  const cases = design.feedbackCases;
  await bind(undefined);
  await assert.rejects(approvePlan(repo, workPath), /design.feedbackCases/);
  assert.equal((await readWork(repo, workPath)).modulePlanDecisionRef, undefined);
  await bind(cases);
  await approvePlan(repo, workPath);
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V2');
});

test('V1 逐结果免做需有明确依据，纯静态场景不能以总说明冒充新事件', () => {
  const { work, plan, design, group, data } = sample();
  delete group.feedbackEvents;
  data.noFeedbackReason = '仅列举背包容量和木材上限';
  assert.throws(() => assertGameFeedback(work, plan, data), /pickup.accepted.*pickup.full/);
  const none = { event: 'legend', notice: 'none', mode: 'none', targets: ['progress:wood', 'state:full'], trigger: '打开物品图例' };
  design.feedbackCases = [none];
  for (const reason of [undefined, 'TODO', '不需要', '沿用默认效果']) {
    none.reason = reason;
    assert.throws(() => assertGameFeedback(work, plan, data), /依据/);
  }
  none.reason = '常驻图例标明容量上限，没有交互或数值结算';
  assert.doesNotThrow(() => assertGameFeedback(work, plan, data));
  data.noFeedbackReason = '待定';
  assert.throws(() => assertGameFeedback(work, plan, data), /noFeedbackReason/);
  assert.doesNotThrow(() => assertFeedbackObservations(data, [], plan));
});

test('本地复用允许前向引用，拒绝循环引用、链式复用、重复交接和缺失的实际消费', () => {
  const { work, plan, cases, data, row, events } = sample();
  const local = reused({ event: cases[0].event });
  cases.unshift(local);
  assert.doesNotThrow(() => assertGameFeedback(work, plan, data));
  assert.throws(() => assertFeedbackObservations(data, [row], plan), /bag.accepted reuse/);
  const check = { event: local.event, scenario: 'reuse', action: '拾取时打开背包', result: '本地总数更新，提示只出现一次' };
  row.feedbackChecks.push(check);
  assert.doesNotThrow(() => assertFeedbackObservations(data, [row], plan));
  // 跨组可经逻辑组间接消费，但同一场景中的无关界面不能冒领运行观察。
  row.feedbackChecks.pop();
  data.groups.push({ id: 'logic', kind: 'logic', dependsOn: [row.groupId] }, { id: 'menu', kind: 'ui', dependsOn: [] });
  const external = { groupId: 'menu', feedbackChecks: [check] };
  assert.throws(() => assertFeedbackObservations(data, [row, external], plan), /消费组不匹配/);
  data.groups.at(-1).dependsOn.push('logic');
  assert.doesNotThrow(() => assertFeedbackObservations(data, [row, external], plan));
  events.push({ ...events[0], event: local.event });
  assert.throws(() => assertGameFeedback(work, plan, data), /新增事件/);
  events.pop();
  for (const event of ['bag.accepted', 'unknown']) {
    local.source.event = event;
    assert.throws(() => assertFeedbackPlan(work, plan), /直接引用/);
  }
  local.source.event = 'pickup.accepted';
  cases.push({ ...reused({ event: local.event }), event: 'bag.again' });
  assert.throws(() => assertFeedbackPlan(work, plan), /直接引用/);
});

test('跨模块复用核对真实宿主、依赖、项目、来源事件和冻结身份，历史回读不借用新分组', t => {
  const { work, source, host, data, put, verify } = hosted(t);
  assert.doesNotThrow(verify);
  work.visual.hostId = 'another';
  assert.throws(verify, /宿主或已声明的依赖/);
  work.visual.functionDependencies = [{ workItemRef: { path: './host.json' } }];
  assert.doesNotThrow(verify);
  for (const patch of [{ stack: 'unity' }, { projectId: 'alien' }, { workItemId: work.workItemId },
    { workItemId: 'unrelated' }, { productionGroupsRef: undefined }, { invalidatedRefs: [source.groupsRef] },
    { invalidatedRefs: [host.visual.modulePlanRef] },
    { visual: { ...host.visual, modulePlanRef: { ...host.visual.modulePlanRef, path: 'other-plan.json' } } }]) {
    put(source.workItemPath, { ...host, ...patch });
    assert.throws(verify, /反馈复用/);
  }
  put(source.workItemPath, host);
  source.event = 'missing';
  assert.throws(verify, /来源缺少唯一/);
  source.event = 'pickup.accepted';
  const next = put('host-v2.json', data);
  put(source.workItemPath, { ...host, productionGroupsRef: next });
  assert.throws(verify, /冻结生产分组不匹配/);
  assert.doesNotThrow(() => verify(true));
  put(source.groupsRef.path, { ...data, groups: [] });
  assert.throws(() => verify(true), /内容已变化/);
  assert.throws(verify, /内容已变化/);
});

test('宿主工作项仍保留旧引用时，复用也要核对来源方案字节和事件的功能归属', t => {
  const { host, source, data, put, verify } = hosted(t);
  const changed = structuredClone(data);
  changed.groups[0].feedbackEvents[0].functionId = 'other';
  source.groupsRef = host.productionGroupsRef = put('new-groups.json', changed);
  put(source.workItemPath, host);
  assert.throws(verify, /未绑定原 V1 功能/);
  put(host.visual.modulePlanRef.path, { workItemId: host.workItemId, entries: [] });
  assert.throws(verify, /反馈复用来源方案内容已变化/);
});

test('显示层只在本层消费组复验宿主反馈和本地风险，不能把逻辑或素材冒充本层交互', t => {
  const { plan, layer, verify } = hosted(t);
  plan.entries[0].design.feedbackCases[0].checks = ['restore'];
  assert.doesNotThrow(verify);
  layer.groups.push({ kind: 'asset', id: 'art' }, { kind: 'logic', id: 'logic' });
  const check = { event: 'bag.accepted', scenario: 'reuse', action: '背包展开时确认拾取', result: '总数同步且提示只播一次' };
  const row = { groupId: 'art', feedbackChecks: [check] };
  assert.throws(() => assertFeedbackObservations(layer, [row], plan), /消费组不匹配/);
  row.groupId = 'logic';
  assert.throws(() => assertFeedbackObservations(layer, [row], plan), /消费组不匹配/);
  row.groupId = 'bag-list';
  assert.throws(() => assertFeedbackObservations(layer, [row], plan), /restore/);
  row.feedbackChecks.push({ ...check, scenario: 'restore', action: '重开背包', result: '先前的入账提示没有再播' });
  assert.doesNotThrow(() => assertFeedbackObservations(layer, [row], plan));
});

test('V2 关键事件不能串用另一个已存在的功能，也不能在独立显示层交给逻辑组', () => {
  const { work, plan, data, group, events } = sample();
  plan.entries.push({ kind: 'function', id: 'other', design: {
    feedback: '容量说明常驻', impacts: [{ kind: 'state', id: 'full' }],
    feedbackCases: [{ notice: 'none', mode: 'none', event: 'full.legend', trigger: '查看容量', targets: ['state:full'], reason: '容量图例已在标题中展示' }],
  } });
  events[0].functionId = 'other';
  assert.throws(() => assertGameFeedback(work, plan, data), /未绑定 V1 功能/);
  events[0].functionId = 'collect';
  work.workItemType = 'DISPLAY_LAYER';
  group.kind = 'logic';
  assert.throws(() => assertGameFeedback(work, plan, data), /独立显示层/);
  group.kind = 'ui';
  assert.doesNotThrow(() => assertGameFeedback(work, plan, data));
});

test('V2 结构和运行校验共同拦截非法通道、强度、合并窗口、并发、复位和半套连锁配置', () => {
  const { work, plan, data, events } = sample();
  const event = events[0];
  const repeat = event.repeat;
  for (const patch of [
    { channels: [] }, { channels: ['audio', 'audio'] }, { channels: ['sparkle'] }, { level: 'L6' },
    { extra: '替代时序' }, { timing: '' }, { stop: '' }, { repeat: [] },
    ...[{ policy: 'free' }, { maxConcurrent: 0 }, { maxConcurrent: 1.5 }, { reset: '' },
      { windowMs: 0 }, { windowMs: -1 }, { windowMs: undefined }, { policy: 'throttle', windowMs: 0 },
      { escalation: '连击时加强' }, { maxLevel: 'L3' }, { maxLevel: 'L6', escalation: '变亮' },
    ].map(change => ({ repeat: { ...repeat, ...change } })),
  ]) {
    events[0] = { ...event, ...patch };
    assert.equal(validate(data), false, JSON.stringify(patch));
    assert.throws(() => assertGameFeedback(work, plan, data), /反馈事件/);
  }
});

test('连锁须有升级和封顶，V3 从 V1 风险、V2 策略和通道联合推导必测条件', () => {
  const { work, plan, data, events, cases, row } = sample();
  const event = events[0];
  cases[0].checks = ['chain', 'overlap', 'interrupt'];
  Object.assign(event, { level: 'L2', channels: ['visual', 'particle', 'camera', 'audio', 'haptic'] });
  assert.throws(() => assertGameFeedback(work, plan, data), /escalation/);
  Object.assign(event.repeat, { escalation: '每三件增强一次', maxLevel: 'L1' });
  assert.throws(() => assertGameFeedback(work, plan, data), /maxLevel/);
  event.repeat.maxLevel = 'L4';
  assert.doesNotThrow(() => assertGameFeedback(work, plan, data));
  const scenarios = feedbackScenarios(event, cases[0].checks);
  assert.deepEqual(scenarios, ['chain', 'overlap', 'interrupt', 'rapid', 'reduced', 'silent', 'no-haptic']);
  const checked = row.feedbackChecks.filter(check => check.event !== event.event);
  for (const scenario of scenarios) {
    /** 每次只补一条实际记录，尚未观察的条件需保持可追查。 */
    const verify = () => assertFeedbackObservations(data, [{ ...row, feedbackChecks: checked }], plan);
    assert.throws(verify, new RegExp(scenario));
    checked.push({ event: event.event, scenario, action: '在对应条件下连续收取木材', result: '总数准确，未遮挡路线' });
  }
  assert.doesNotThrow(() => assertFeedbackObservations(data, [{ ...row, feedbackChecks: checked }], plan));
  assert.deepEqual(feedbackScenarios(event), ['rapid', 'chain', 'reduced', 'silent', 'no-haptic']);
});

test('V3 真实动作和结果不能由串组、未知、空白或同一状态的重复检查代替', () => {
  const { plan, data, row } = sample();
  const [check, ...rest] = row.feedbackChecks;
  /** 只改变观察内容，不改动冻结方案中的预期。 */
  const verify = patch => assertFeedbackObservations(data, [{ ...row, ...patch }], plan);
  for (const bad of [{ action: '' }, { result: 'TODO' }, { event: 'invented' }, { scenario: 'reuse' }, { scenario: 'rapid2' }]) {
    assert.throws(() => verify({ feedbackChecks: [{ ...check, ...bad }, ...rest] }), /V3/);
  }
  assert.throws(() => verify({ feedbackChecks: [check, check, ...rest] }), /重复/);
  assert.throws(() => verify({ feedbackChecks: [] }), /非空/);
  assert.throws(() => verify({ groupId: 'asset', feedbackEvents: [] }), /消费组不匹配/);
});

test('游戏场景和独立显示层覆盖四阶段，应用、探索稿和纯数据扩关不要求重新生产', () => {
  const { work, plan, data } = sample();
  for (const type of ['PAGE', 'SCENE', 'DISPLAY_LAYER']) {
    const subject = { ...work, workItemType: type };
    for (const [stage, focus] of [['V1', /feedbackCases/], ['V2', /Game Feel.*Juice/], ['V3', /feedbackChecks/], ['V4', /试玩/]]) {
      assert.match(feedbackGuidance(subject, stage), focus);
    }
  }
  for (const subject of [{ ...work, stack: 'expo' }, { ...work, visual: { designIntent: 'proposal' } }, { ...work, workItemType: 'MODULE' }]) {
    assert.equal(feedbackGuidance(subject, 'V1'), undefined);
    assert.throws(() => assertGameFeedback(subject, plan, data), /仅正式游戏/);
  }
  assert.match(feedbackGuidance(work, 'V3', { kind: 'content' }), /事件密度/);
});
