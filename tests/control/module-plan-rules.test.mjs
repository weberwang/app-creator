import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readModulePlan } from '../../skills/app-workflow-control/scripts/runtime/module-plan.mjs';
import { productionAnalysisFixture, withModuleEntityReview } from './module-rules-fixture.mjs';

/** 创建具备机制裁决、可达状态和循环步骤的方案，直接使用与 V1 推进相同的校验。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'module-plan-rules-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const work = { workItemId: 'module', projectId: 'project', stack: 'flutter', workItemType: 'PAGE', visual: { objectId: 'module', stage: 'V1' } };
  /** 为不同类型的条目生成已约定的验收依据。 */
  const entry = (kind, id, rule = {}) => ({
    kind, id, description: `规划 ${id}`, acceptance: `按约定观察 ${id}`,
    requirementId: 'active', command: 'node --test',
    ...(kind === 'function' && { design: {
      basis: '允许在本轮重复操作', boundary: '同帧重复输入只处理一次', feedback: '显示本轮结果',
      impacts: [{ kind: 'step', id: 'play', effect: '更新本轮可执行操作' }],
    } }), ...rule,
  });
  const plan = {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, dependencies: [],
    purpose: '允许进入一次操作流程并在重试时恢复初始状态。',
    productionAnalysis: productionAnalysisFixture('action', 'recovery'),
    dataLayer: {
      records: [{
        id: 'session-status', meaning: '本次操作会话的工作状态', identity: '当前操作会话只有一条记录',
        fields: [{
          id: 'status', meaning: '当前流程是否已启动', type: '枚举', constraints: '仅 ready 或 active，初始为 ready',
          update: '有效输入后置为 active，重试时恢复 ready',
          impacts: [{ kind: 'transition', id: 'start', effect: 'ready 时允许启动，启动后进入 active' }],
        }],
        source: '本模块输入与重试操作',
        owner: '本模块状态机', access: '动作和恢复入口写入，当前流程读取',
        persistence: '仅保留在内存', lifecycle: '进入时初始化，重试时复位，退出时释放',
        verification: { kind: 'state', id: 'ready' },
      }],
    },
    entries: [
      entry('function', 'action', { trigger: '收到有效输入', resolution: '更新局部状态' }),
      entry('function', 'recovery', { trigger: '进入可恢复状态后请求重新开始', resolution: '恢复初始状态' }),
      entry('state', 'ready'), entry('state', 'active'),
      entry('step', 'open'), entry('step', 'play'),
      entry('transition', 'start', { fromStateId: 'ready', toStateId: 'active', trigger: '执行有效操作' }),
      entry('progress', 'current'),
    ],
    rules: {
      flows: [{
        id: 'play', functionIds: ['action', 'recovery'], stateIds: ['ready', 'active'], initialStateIds: ['ready'],
        stepIds: ['open', 'play', 'open'], transitionIds: ['start'], progressIds: ['current'], combinationIds: ['interrupt'],
      }],
      combinations: [{
        id: 'interrupt', functionIds: ['action', 'recovery'], trigger: '动作期间收到恢复请求',
        resolution: '当前动作结束后再恢复，动作只结算一次', verification: { kind: 'step', id: 'play' },
      }],
    },
  };
  /** 把测试变化作为真实摘要引用写入临时项目。 */
  function freeze(path, data) {
    const bytes = JSON.stringify(data);
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  /** 通过公开读取入口触发与 V1 冻结一致的校验。 */
  function read(current = withModuleEntityReview(plan)) {
    work.visual.modulePlanRef = freeze('plan.json', current);
    const { entityReview, ...validated } = readModulePlan(repo, work);
    return validated;
  }
  return { work, plan, entry, freeze, read };
}

/** 为同一流程的正常操作和恢复各自绑定真实的步骤结果。 */
function gameFixture(t, stack) {
  const f = fixture(t);
  Object.assign(f.work, { stack, workItemType: 'SCENE' });
  for (const row of f.plan.entries.filter(entry => entry.kind === 'function')) {
    row.design.feedbackCases = [{ event: row.id, trigger: row.trigger, notice: 'none', mode: 'new',
      targets: ['step:play'], checks: row.id === 'recovery' ? ['restore'] : [] }];
  }
  return f;
}

// 图上可达并不能证明玩家在正常流程中会遇到该状态。
test('游戏 V1 冻结时拦截工程故障分支，工程验收仍可注入同一故障', (t) => {
  const f = gameFixture(t, 'unity');
  const state = f.plan.entries.find(({ id }) => id === 'active');
  const edge = f.plan.entries.find(({ id }) => id === 'start');
  state.description = '正在读取档案';
  state.acceptance = '模拟存档损坏和本地文件读取失败，验证原件保留';
  assert.doesNotThrow(f.read);
  edge.trigger = '城区加载失败';
  assert.throws(f.read, /工程故障/);
  edge.trigger = '执行有效操作';
  for (const label of ['无法读取档案', '本地文件读取失败', '配置文件缺失', '配置错误', '资源损坏', '场景加载失败']) {
    state.description = label;
    assert.throws(f.read, /工程故障/);
  }
});

// 引用的原文必须属于当前需求，不能拿技术方案或其他故障的重试要求放行。
test('游戏恢复交互按冻结的产品原文放行，伪造、错配或过期内容不能放行', (t) => {
  const f = gameFixture(t, 'phaser');
  const state = f.plan.entries.find(({ id }) => id === 'active');
  const quote = '存档损坏时，玩家可选择备份恢复进度。';
  const automatic = '存档损坏由系统自动重试。';
  const requirementsRef = f.freeze('requirements.json', { requirement: quote, automatic });
  f.work.planningRef = f.freeze('work-plan.json', { systemCoverage: { requirementsRef } });
  state.description = '存档损坏';
  state.recoveryRequirement = '存档损坏时可手动重试';
  assert.throws(f.read, /工程故障/);
  state.recoveryRequirement = automatic;
  assert.throws(f.read, /工程故障/);
  state.recoveryRequirement = quote;
  assert.doesNotThrow(f.read);
  state.description = '场景加载失败';
  assert.throws(f.read, /工程故障/);
  state.description = '存档损坏';
  f.freeze('requirements.json', { requirement: '不再显示恢复入口' });
  assert.throws(f.read, /SHA-256/);
});

test('V1 缺少任一数据实体的确认或尚有修改和新增时不能冻结', (t) => {
  const f = fixture(t);
  assert.throws(() => f.read(f.plan), /缺少绑定当前模块的实体审阅记录/);
  const current = withModuleEntityReview(f.plan);
  current.entityReview.confirmations = current.entityReview.confirmations.filter(({ key }) => key !== 'record:session-status');
  assert.throws(() => f.read(current), /尚未全部确认.*record:session-status/);
  const pending = withModuleEntityReview(f.plan);
  pending.entityReview.requests.push({ operation: 'add', status: 'pending' });
  assert.throws(() => f.read(pending), /仍有待处理的实体修改或新增/);
  const changed = withModuleEntityReview(f.plan);
  changed.dataLayer = structuredClone(changed.dataLayer);
  changed.dataLayer.records[0].meaning = '保存重试次数的会话记录';
  assert.throws(() => f.read(changed), /尚未全部确认.*record:session-status/);
  const unfinalized = withModuleEntityReview(f.plan);
  delete unfinalized.entityReview.finalizationDecisionRef;
  assert.throws(() => f.read(unfinalized), /缺少有效的最终确认/);
  const staleFinalization = withModuleEntityReview(changed);
  staleFinalization.entityReview.finalizationDataSha256 = current.entityReview.finalizationDataSha256;
  assert.throws(() => f.read(staleFinalization), /缺少有效的最终确认/);

  const presentation = withModuleEntityReview(f.plan);
  presentation.entries = presentation.entries.map((entry) => entry.id === 'current' ? { ...entry, description: '重试时保留本轮进度' } : entry);
  assert.doesNotThrow(() => f.read(presentation), '显示要素变化不要求重审数据实体');
  assert.deepEqual(f.read(), f.plan);
});

test('可执行的机制、状态、流程和组合规则使用同一合同，单机制无需组合', (t) => {
  for (const f of [fixture(t), gameFixture(t, 'unity'), gameFixture(t, 'phaser')]) {
    assert.deepEqual(f.read(), f.plan);
    f.plan.entries = f.plan.entries.filter((entry) => entry.id !== 'recovery');
    f.plan.productionAnalysis = productionAnalysisFixture('action');
    f.plan.rules.flows[0].functionIds = ['action'];
    f.plan.rules.flows[0].combinationIds = [];
    f.plan.rules.combinations = [];
    assert.deepEqual(f.read(), f.plan);
  }
});

test('V1 从已交付的冲刺示例读取设计，检查依据、真实影响与数值起点', (t) => {
  const f = gameFixture(t, 'unity');
  const file = new URL('../../skills/app-domain-toolkit/references/module-design/examples/combat-scene.md', import.meta.url);
  const design = JSON.parse(readFileSync(file, 'utf8').split('```json')[1].split('```')[0]);
  const action = f.plan.entries[0];
  action.design = design;
  f.plan.dataLayer = { records: [], noDataReason: '复用技能状态' };
  // 先拒绝不存在的引用，再在同一方案登记相应状态与独立 HUD 控件。
  assert.throws(f.read, /影响必须引用已登记/);
  f.plan.entries.push(f.entry('state', 'cooling'), f.entry('element', 'dash-button'),
    f.entry('transition', 'release', { fromStateId: 'active', toStateId: 'cooling', trigger: '成功释放' }));
  f.plan.controls = [{ id: 'dash-button', stateId: 'active', semantic: { action: 'dash', object: 'hero' },
    presentation: { icons: ['冲刺'], visibleText: [], stateFeedback: 'press' }, accessibleName: '冲刺' }];
  f.plan.rules.flows[0].stateIds.push('cooling');
  f.plan.rules.flows[0].transitionIds.push('release');
  assert.doesNotThrow(f.read);
  for (const field of ['basis', 'feedback', 'boundary', 'impacts']) {
    action.design = { ...design, [field]: '待定' };
    assert.throws(f.read, /机制 action/);
  }
  delete action.design;
  assert.throws(f.read, /design.basis/);
  action.design = design;
  const [param] = design.parameters;
  for (const bad of [[], [param, param], [{ ...param, value: '6' }], [{ ...param, formula: '配置值' }],
    [{ ...param, unit: ' ' }], [{ ...param, rationale: 'TODO' }], [{ ...param, value: undefined }]]) {
    action.design = { ...design, parameters: bad };
    assert.throws(f.read, /机制 action/);
  }
  for (const valid of [{ ...param, value: 0 }, { ...param, value: undefined, formula: 'base * (1 - rate)' }]) {
    action.design = { ...design, parameters: [valid] };
    assert.doesNotThrow(f.read);
  }
});

test('V1 同一机制复用到第二条流程时必须指明该流程的实际结果', (t) => {
  const f = fixture(t);
  const { impacts } = f.plan.entries[0].design;
  f.plan.entries.push(f.entry('step', 'practice'));
  f.plan.rules.flows.push({
    id: 'try', functionIds: ['action'], stateIds: ['ready'], initialStateIds: ['ready'],
    stepIds: ['practice'], transitionIds: [], progressIds: [], combinationIds: [],
  });
  f.plan.dependencies.push('hud');
  impacts.push({ kind: 'dependency', id: 'hud', effect: '更新展示' });
  assert.throws(f.read, /机制 action.*流程 try/);
  impacts.push({ kind: 'step', id: 'practice', effect: '练习时仅更新本地结果' });
  assert.doesNotThrow(f.read);
  f.plan.dependencies = [];
  assert.throws(f.read, /影响必须引用已登记/);
});

test('没有进度指标的多步骤玩法及各自独立的初始模式可以推进', (t) => {
  const f = fixture(t);
  f.plan.entries = f.plan.entries.filter((entry) => !['transition', 'progress'].includes(entry.kind));
  const first = f.plan.rules.flows[0];
  Object.assign(first, { stateIds: ['ready'], transitionIds: [], progressIds: [] });
  f.plan.dataLayer.records[0].fields[0].impacts = [
    { kind: 'state', id: 'ready', effect: '进入练习流程前显示可开始状态' },
  ];
  f.plan.rules.flows.push({ ...first, id: 'practice', stateIds: ['active'], initialStateIds: ['active'] });
  assert.deepEqual(f.read(), f.plan);
});

test('遗漏组合裁决、遗漏方案条目和无归属的组合用例均被拒绝', (t) => {
  const f = fixture(t);
  const flow = f.plan.rules.flows[0];
  f.plan.entries.push(f.entry('function', 'save', { trigger: '完成操作', resolution: '更新存档' }));
  f.plan.productionAnalysis = productionAnalysisFixture('action', 'recovery', 'save');
  assert.throws(f.read, /流程遗漏方案条目.*save/);
  flow.functionIds.push('save');
  assert.throws(f.read, /缺少机制 action 与 save 的组合规则/);
  f.plan.rules.combinations[0].functionIds.push('save');
  f.plan.rules.combinations[0].verification.id = 'missing';
  assert.throws(f.read, /缺少已登记的验收条目/);
  f.plan.rules.combinations[0].verification.id = 'play';
  flow.simultaneousGroups = [['action', 'recovery', 'save']];
  assert.deepEqual(f.read(), f.plan);
});

test('两两裁决不能覆盖实际会共同触发的三项机制', (t) => {
  const f = fixture(t);
  const flow = f.plan.rules.flows[0];
  f.plan.entries.push(f.entry('function', 'save', { trigger: '完成操作', resolution: '更新存档' }));
  f.plan.productionAnalysis = productionAnalysisFixture('action', 'recovery', 'save');
  flow.functionIds.push('save');
  const first = f.plan.rules.combinations[0];
  f.plan.rules.combinations.push(
    { ...first, id: 'action-save', functionIds: ['action', 'save'] },
    { ...first, id: 'recovery-save', functionIds: ['recovery', 'save'] },
  );
  flow.combinationIds.push('action-save', 'recovery-save');
  assert.throws(f.read, /尚未明确三个及以上机制/);
  flow.simultaneousGroups = [['action', 'recovery', 'save']];
  assert.throws(f.read, /共同触发的整体裁决/);
  f.plan.rules.combinations.push({
    ...first, id: 'all', functionIds: [...flow.functionIds],
    trigger: '结算期间同时收到恢复和保存请求', resolution: '结算完成后先恢复，再写入恢复后的状态',
  });
  flow.combinationIds.push('all');
  assert.deepEqual(f.read(), f.plan);
});

test('无法到达的状态、未登记的端点及遗漏进度会阻断 V1', (t) => {
  const f = fixture(t);
  const flow = f.plan.rules.flows[0];
  const transition = f.plan.entries.find((entry) => entry.kind === 'transition');
  transition.toStateId = 'missing';
  assert.throws(f.read, /起止状态未登记/);
  transition.toStateId = 'ready';
  assert.throws(f.read, /无法从初始状态到达.*active/);
  transition.toStateId = 'active';
  flow.progressIds = [];
  assert.throws(f.read, /流程遗漏方案条目.*progress:current/);
});

test('未决事项和待定裁决明确提示 V1 grilling', (t) => {
  const f = fixture(t);
  assert.throws(() => {
    f.plan.rules.openQuestions = ['恢复和结算同时触发时谁先执行'];
    f.read();
  }, { code: 'V1_GRILLING_REQUIRED' });
  f.plan.rules.openQuestions = [];
  f.plan.rules.combinations[0].resolution = '待确认：恢复优先级';
  assert.throws(f.read, { code: 'V1_GRILLING_REQUIRED' });
  f.plan.rules.combinations[0].resolution = '动作结算后恢复';
  f.plan.entries.find((entry) => entry.kind === 'state').acceptance = '待补充';
  assert.throws(f.read, { code: 'V1_GRILLING_REQUIRED' });
  f.plan.entries.find((entry) => entry.kind === 'state').acceptance = '进入初始状态后输入可用';
  f.plan.entries[0].trigger = 'TBD';
  assert.throws(f.read, { code: 'V1_GRILLING_REQUIRED' });
});

test('数据层核对实体基本定义、按需信息和验收，无实体时说明依据', (t) => {
  const f = fixture(t);
  const dataLayer = f.plan.dataLayer;
  delete f.plan.dataLayer;
  assert.throws(f.read, { code: 'V1_GRILLING_REQUIRED' });
  f.plan.dataLayer = dataLayer;
  const [record] = dataLayer.records;
  const owner = record.owner;
  for (const placeholder of ['待用户确认：状态是否由服务器持有', '待确定', 'pending']) {
    record.owner = placeholder;
    assert.throws(f.read, /权威所有者.*grilling/);
  }
  record.owner = owner;
  for (const key of ['source', 'access', 'persistence', 'lifecycle']) delete record[key];
  assert.deepEqual(f.read(), f.plan);
  for (const key of ['source', 'access', 'persistence', 'lifecycle']) {
    record[key] = '待确定';
    assert.throws(f.read, { code: 'V1_GRILLING_REQUIRED' });
    delete record[key];
  }
  dataLayer.records.push({ ...record });
  assert.throws(() => f.read(f.plan), /数据项标识重复/);
  dataLayer.records.pop();
  record.verification.id = 'missing';
  assert.throws(f.read, /缺少已登记的验收条目/);
  record.verification.kind = { toString: null };
  assert.throws(f.read, /缺少已登记的验收条目/);
  f.plan.dataLayer = { records: [] };
  assert.throws(f.read, { code: 'V1_GRILLING_REQUIRED' });
  f.plan.dataLayer.noDataReason = '仅固定装饰，无输入、读取或运行状态。';
  assert.deepEqual(f.read(f.plan), f.plan, '无数据实体的模块无需创建审阅记录');
});

/** 从最小有效定义逐项移除必填信息，避免审阅回执错误掩盖数据层错误。 */
test('D13 模块实体要求六项基本信息，按需字段允许单独提供', (t) => {
  const f = fixture(t);
  const [original] = f.plan.dataLayer.records;
  const { id, meaning, identity, owner, fields, verification } = original;
  const minimal = { id, meaning, identity, owner, fields, verification };
  f.plan.dataLayer.records = [minimal];
  assert.deepEqual(f.read(), f.plan);
  for (const key of ['source', 'access', 'persistence', 'lifecycle']) {
    f.plan.dataLayer.records = [{ ...minimal, [key]: original[key] }];
    assert.deepEqual(f.read(), f.plan);
  }
  for (const [key, message] of [
    ['id', /数据项标识/], ['meaning', /业务含义/], ['identity', /身份识别方式/],
    ['owner', /权威所有者/], ['fields', /fields 属性清单/], ['verification', /验收条目/],
  ]) {
    f.plan.dataLayer.records = [{ ...minimal, [key]: undefined }];
    assert.throws(() => f.read(f.plan), { code: 'V1_GRILLING_REQUIRED', message });
  }
  f.plan.dataLayer.records = [minimal, { ...minimal, id: ` ${id} ` }];
  assert.throws(() => f.read(f.plan), /数据项标识重复/);
});

/** 同名流程和步骤并存时，模块验收仍须精确指向已登记的条目类别。 */
test('D13 模块验收按 kind 和 id 联合定位，拒绝全局流程字符串和错误类别', (t) => {
  const f = fixture(t);
  const [record] = f.plan.dataLayer.records;
  record.verification = { kind: 'step', id: 'play' };
  assert.deepEqual(f.read(), f.plan);
  for (const invalid of ['play', { id: 'play' }, { kind: 'step' },
    { kind: 'flow', id: 'play' }, { kind: 'state', id: 'play' }]) {
    record.verification = invalid;
    assert.throws(() => f.read(f.plan), {
      code: 'V1_GRILLING_REQUIRED', message: /缺少已登记的验收条目/,
    });
  }
});

/** 不带审阅回执直接读取，以单独验证 V1 数据合同的准入规则。 */
test('V1 不为激励视频和插页广告服务的临时状态建立实体', (t) => {
  const f = fixture(t);
  const [record] = f.plan.dataLayer.records;
  for (const patch of [
    { id: 'AdRequest' }, { id: 'InterstitialAdRequest' }, { id: 'rewarded_video_ad_callback' },
    { id: 'AdMutex' }, { id: 'RewardedAdShowState' }, { id: '广告缓存' },
    { id: 'AdRequestRecord' }, { id: 'InterstitialAdResponse' }, { id: 'AdDisplayMutexLock' },
    { name: '插屏广告请求' }, { name: '广告请求记录' }, { name: '激励视频请求实体' },
    { name: '广告响应' }, { name: '广告就绪状态' }, { name: '广告展示互斥锁' },
    { name: '激励广告回调' }, { name: '插页展示状态' }, { meaning: '广告 SDK 请求' },
  ]) {
    f.plan.dataLayer.records = [{ ...record, ...patch }];
    assert.throws(() => f.read(f.plan), {
      code: 'V1_GRILLING_REQUIRED', message: /广告服务维护临时状态.*原任务结算/,
    });
  }
});

/** 权益、订单与配置有独立的业务含义，字段里的 SDK 类型也不是实体声明。 */
test('V1 允许广告关联的业务实体以及一般 SDK 请求类型', (t) => {
  const f = fixture(t);
  const [record] = f.plan.dataLayer.records;
  f.plan.dataLayer.records = [
    { ...record, id: 'RewardedAdEntitlement', name: '广告奖励权益', meaning: '激励广告回调后已领取的权益' },
    { ...record, id: 'AdRequestAudit', name: '广告请求审计记录', meaning: '广告请求异常的独立审计结果' },
    { ...record, id: 'AdRewardRecord', name: '激励视频发奖记录', meaning: '已发放的奖励流水' },
    { ...record, id: 'AdOrder', name: '广告订单', meaning: '广告请求对应的投放订单' },
    { ...record, id: 'AdRequestConfig', name: '广告请求配置', meaning: '广告业务配置',
      fields: [{ ...record.fields[0], type: 'AdRequest' }] },
    { ...record, id: 'SdkRequest', name: 'SDK 请求' },
  ];
  assert.doesNotThrow(f.read);
});

/** 模块字段在单个实体内去除首尾空白后查重，显示名称不参与判定。 */
test('D14 拒绝空属性清单、缺失基本信息和改名后仍重复的属性标识', (t) => {
  const f = fixture(t);
  const [record] = f.plan.dataLayer.records;
  const [field] = record.fields;
  for (const [fields, message] of [
    [[], /fields 属性清单/],
    [[{ ...field, id: ' ' }], /属性标识/],
    [[{ ...field, type: undefined }], /类型/],
    [[{ ...field, meaning: undefined }], /含义/],
    [[{ ...field, type: '待确定' }], /类型/],
    [[{ ...field, meaning: 'TODO' }], /含义/],
  ]) {
    record.fields = fields;
    assert.throws(() => f.read(f.plan), { code: 'V1_GRILLING_REQUIRED', message });
  }
  record.fields = [field, { ...field, name: '另一种显示名称', id: ` ${field.id} ` }];
  assert.throws(() => f.read(f.plan), /属性.*标识重复/);
});

/** 两个独立实体可以有同名属性，改显示名后仍通过原属性标识定位。 */
test('D14 跨实体复用属性 ID，显示名可独立修改', (t) => {
  const f = fixture(t);
  const [session] = f.plan.dataLayer.records;
  const action = {
    id: 'action-result', meaning: '单次操作的结果', identity: '按操作编号区分',
    owner: '操作处理器', verification: { kind: 'step', id: 'play' },
    fields: [{ id: 'status', name: '状态', type: '枚举', meaning: '本次操作是否已完成' }],
  };
  f.plan.dataLayer.records.push(action);
  assert.deepEqual(f.read(), f.plan);
  action.fields[0].name = '操作结果';
  const [savedSession, savedAction] = f.read().dataLayer.records;
  assert.deepEqual(savedSession, session);
  assert.equal(savedAction.fields[0].id, 'status');
  assert.equal(savedAction.fields[0].name, '操作结果');
});

/** 三项独立选填，逐一覆盖从全部省略到全部填写的八种组合。 */
test('D15 属性约束、更新和影响可以独立提供或组合使用', (t) => {
  const f = fixture(t);
  const [record] = f.plan.dataLayer.records;
  const { constraints, update, impacts, ...base } = record.fields[0];
  for (const limit of [{}, { constraints }]) {
    for (const change of [{}, { update }]) {
      for (const effects of [{}, { impacts }]) {
        record.fields = [{ ...base, ...limit, ...change, ...effects }];
        assert.deepEqual(f.read(), f.plan);
      }
    }
  }
});

/** 首条有效不能掩盖后续影响中错误的类别、依赖或缺失的后果。 */
test('D15 混合引用方案条目和依赖时逐项校验目标与后果', (t) => {
  const f = fixture(t);
  const [field] = f.plan.dataLayer.records[0].fields;
  const dependency = { kind: 'dependency', id: 'session-display', effect: '进入 active 后显示运行提示' };
  f.plan.dependencies.push(dependency.id);
  field.impacts.push(dependency);
  assert.deepEqual(f.read(), f.plan);
  for (const [patch, message] of [
    [{ kind: 'state', id: 'start' }, /影响必须引用已登记/],
    [{ id: 'ready' }, /影响必须引用已登记/],
    [{ effect: undefined }, /影响结果/],
    [{ effect: '  ' }, /影响结果/],
    [{ effect: '待确认' }, /影响结果/],
  ]) {
    field.impacts[1] = { ...dependency, ...patch };
    assert.throws(() => f.read(f.plan), { code: 'V1_GRILLING_REQUIRED', message });
  }
});

/** 无本地实体仍须显式提交空数组和理由，有定义时须移除理由字段。 */
test('D16 模块空清单拒绝缺失数组、占位理由及相互矛盾的定义', (t) => {
  const f = fixture(t);
  const { records } = f.plan.dataLayer;
  const noDataReason = '操作由当前页面管理，重试时重置，退出后无需恢复。';
  for (const invalid of [undefined, null, {}]) {
    f.plan.dataLayer = { records: invalid, noDataReason };
    assert.throws(() => f.read(f.plan), /必须登记 dataLayer.records/);
  }
  for (const invalid of [null, '  ', '待确定', 'TODO']) {
    f.plan.dataLayer = { records: [], noDataReason: invalid };
    assert.throws(() => f.read(f.plan), { code: 'V1_GRILLING_REQUIRED', message: /无需登记数据实体的依据/ });
  }
  f.plan.dataLayer = { records, noDataReason };
  assert.throws(() => f.read(f.plan), /不能同时填写 noDataReason/);
  f.plan.dataLayer = { records: [], noDataReason };
  assert.deepEqual(f.read(f.plan), f.plan);
});

/** 从正式方案入口验证本地定义和共享引用分别校验，防止空数组提前放行。 */
test('D16 本地空清单仍核对全局引用，引用也不能替代空清单理由', (t) => {
  const f = fixture(t);
  const globalData = { foundationWorkItemPath: 'foundation.json', records: [] };
  f.plan.dataLayer = { records: [], globalData };
  assert.throws(() => f.read(f.plan), { code: 'V1_GRILLING_REQUIRED', message: /无需登记数据实体的依据/ });
  f.plan.dataLayer.noDataReason = '只读取全局账户余额，当前模块不维护独立记录。';
  assert.throws(() => f.read(f.plan), { code: 'GLOBAL_DATA_REQUIRED', message: /无共享依赖时省略/ });
});

test('字段只需基本定义，已提供的约束、更新规则和影响必须有效', (t) => {
  const f = fixture(t);
  const purpose = f.plan.purpose;
  f.plan.purpose = '待确定';
  assert.throws(f.read, /模块目的.*grilling/);
  f.plan.purpose = purpose;

  const record = f.plan.dataLayer.records[0];
  const fields = record.fields;
  record.fields = 'status 为 ready 或 active';
  assert.throws(f.read, /逐项登记 fields 属性清单/);
  record.fields = [...fields, { ...fields[0] }];
  assert.throws(f.read, /属性.*标识重复/);
  record.fields = fields;
  const [field] = fields;
  delete field.constraints;
  delete field.update;
  delete field.impacts;
  assert.deepEqual(f.read(), f.plan);
  field.constraints = '待确定';
  assert.throws(f.read, /取值约束.*grilling/);
  field.constraints = '仅 ready 或 active，初始为 ready';
  field.update = '';
  assert.throws(f.read, /来源或更新时机.*grilling/);
  field.update = '有效输入后置为 active，重试时恢复 ready';
  field.impacts = [];
  assert.throws(f.read, /必须登记具体影响/);
  field.impacts = [{ kind: 'state', id: 'ready', effect: '待确定' }];
  assert.throws(f.read, /影响结果.*grilling/);
  field.impacts = [{ kind: 'state', id: 'missing', effect: '显示等待提示' }];
  assert.throws(f.read, /影响必须引用已登记/);
  field.impacts = [{ kind: 'dependency', id: 'session-display', effect: 'active 时显示运行提示' }];
  assert.throws(f.read, /影响必须引用已登记/);
  f.plan.dependencies.push('session-display');
  assert.deepEqual(f.read(), f.plan);
});

test('版本生产范围核对跨对象状态端点，并保留业务路径的步骤顺序及回环', (t) => {
  const f = fixture(t);
  const flow = f.plan.rules.flows[0];
  f.work.productionBatchId = 'release';
  f.plan.entries.push(f.entry('transition', 'next', { fromStateId: 'active', toStateId: 'peer-ready', trigger: '完成当前模块' }));
  flow.transitionIds.push('next');
  flow.stateIds.push('peer-ready');
  const scope = {
    schemaVersion: '1.0', scopeId: 'release', projectId: f.work.projectId, stack: f.work.stack,
    objects: [
      { objectId: 'module', workItemType: 'PAGE' }, { objectId: 'peer', workItemType: 'PAGE' },
    ],
    states: [
      { stateId: 'ready', objectId: 'module', description: '初始' },
      { stateId: 'active', objectId: 'module', description: '进行中' },
      { stateId: 'peer-ready', objectId: 'peer', description: '接到前序状态' },
    ],
    steps: [
      { stepId: 'open', objectIds: ['module'], stateIds: ['ready'], precondition: '可进入', action: '打开', expectedResult: '进入', caseId: 'open' },
      { stepId: 'play', objectIds: ['module'], stateIds: ['active'], precondition: '已进入', action: '操作', expectedResult: '继续', caseId: 'play' },
      { stepId: 'receive', objectIds: ['peer'], stateIds: ['peer-ready'], precondition: '前序完成', action: '接收', expectedResult: '准备', caseId: 'receive' },
    ],
    transitions: [
      { transitionId: 'start', fromStateId: 'ready', toStateId: 'active', trigger: '执行有效操作', expectedResult: '继续', caseId: 'play' },
      { transitionId: 'next', fromStateId: 'active', toStateId: 'peer-ready', trigger: '完成当前模块', expectedResult: '交给下一对象', caseId: 'receive' },
    ],
    paths: [{ pathId: 'replay', stepIds: ['open', 'play', 'open', 'receive'], caseId: 'loop' }],
    batches: [{ batchId: 'release', objectIds: ['module', 'peer'], stepIds: ['open', 'play', 'receive'],
      transitionIds: ['start', 'next'], pathIds: ['replay'] }],
  };
  f.work.productionScopeRef = f.freeze('scope.json', scope);
  assert.deepEqual(f.read(), f.plan);
  flow.stepIds = ['open', 'open', 'play'];
  assert.throws(f.read, /生产路径 replay.*步骤顺序/);
  flow.stepIds = ['open', 'play', 'open'];
  f.plan.entries.at(-1).fromStateId = 'ready';
  assert.throws(f.read, /起止状态与生产范围不一致/);
  f.plan.entries.at(-1).fromStateId = 'active';
  f.plan.entries.push(f.entry('state', 'peer-ready'));
  assert.throws(f.read, /peer-ready 属于其他对象.*流程边界/);
  f.plan.entries.pop();

  scope.states.push({ stateId: 'paused', objectId: 'module', description: '暂停' });
  scope.steps.find((step) => step.stepId === 'play').stateIds.push('paused');
  f.work.productionScopeRef = f.freeze('scope.json', scope);
  f.plan.entries.push(f.entry('state', 'paused'), f.entry('step', 'resume'));
  f.plan.rules.flows.push({
    id: 'pause', functionIds: ['recovery'], stateIds: ['paused'], initialStateIds: ['paused'],
    stepIds: ['resume'], transitionIds: [], progressIds: [], combinationIds: [],
  });
  assert.throws(f.read, /生产步骤 play 的适用状态/);
});
