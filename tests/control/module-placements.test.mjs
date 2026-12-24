import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPlacementPlan, assertPlacementPeers, plannedControls, assertControlObservations } from '../../skills/app-workflow-control/scripts/runtime/module-placements.mjs';
import { assertControlComponents, assertDesignControls, assertReusableControls, assertRewardIcons } from '../../skills/app-workflow-control/scripts/runtime/control-design.mjs';
import { bindMonetizationSource, getWorkChannels } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { controlCopy } from '../../skills/app-domain-toolkit/scripts/visual/control-copy.mjs';
import { prepareGenerationPrompt } from '../../skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { readMonetizationScope } from '../../skills/app-workflow-control/scripts/runtime/monetization-scope.mjs';
import { summarizeUIPlan } from '../../skills/app-workflow-control/scripts/runtime/module-ui.mjs';
import { scopeFixture } from './stage2-gdd-fixture.mjs';
import { frozenReview, putJson } from './controller-fixture.mjs';

/** 一份已保存的导出，用户可选额外额度。各用例独立构造，不继承其他渠道和项目的配置。 */
function fixture(mode = 'ads') {
  const work = { workItemId: 'export', projectId: 'editor', stack: 'flutter', visual: { stage: 'V1', objectId: 'result' }, productProjectRef: {} };
  bindMonetizationSource(work.productProjectRef, mode, readMonetizationScope(scopeFixture(mode), mode));
  const point = {
    id: 'result.extra', channel: '首版 Web', format: 'rewarded', delivery: 'simulated', functionId: 'batch', stateId: 'saved',
    visibleWhen: '已导出且仍可领', eligibility: '本任务未领', conflicts: '请求中锁定，当前任务不接插页',
    frequency: { event: '有效入账', scope: '本次导出', limit: 1, reset: '新任务' },
    benefit: { id: 'quota', type: '批处理', operation: 'add', value: 1, unit: '次', owner: '额度服务', duration: '本次任务', dedupeKey: '任务号和权益' },
    fallback: '已保存原图始终可取，取消返回结果页', exceptionCase: '重放确认仍只增加一次，取消可分享',
  };
  const control = { id: 'extra', stateId: 'saved', placementId: point.id, semantic: { action: 'claim', object: 'quota' },
    accessibleName: '观看广告，增加{value}次批处理机会',
    presentation: { icons: ['激励广告'], visibleText: ['批处理 +{value} 次'], stateFeedback: 'press' } };
  const plan = {
    entries: [{ kind: 'state', id: 'saved' }, { kind: 'element', id: 'extra' }, { kind: 'state', id: 'waiting' },
      { kind: 'function', id: 'batch', requirementId: 'export-1', trigger: '主动点击', resolution: '有效确认才入账',
        acceptance: '可多处理一次', command: 'node --test' }],
    rules: { flows: [{ functionIds: ['batch'], stateIds: ['saved', 'waiting'] }] },
    placements: [point], controls: [control],
  };
  const adopted = { type: 'benefit-boost', scenario: '导出完成后需要继续批处理', decision: 'adopted',
    value: '保留已保存结果，另加一次批处理额度', opportunityId: 'extra', placementId: point.id };
  if (mode !== 'none') plan.monetizationAssessment = { decision: 'adopted', opportunities: [adopted] };
  return { work, plan, point, control, adopted };
}

/** 其他模块承接激励入口，当前页只做评估，特意省略两个数组以覆盖无控件时的早退路径。 */
function unplacedFixture() {
  const { work, plan } = fixture();
  work.visual.objectId = 'preview';
  plan.entries = plan.entries.filter(row => row.kind !== 'element');
  delete plan.placements;
  delete plan.controls;
  delete plan.monetizationAssessment;
  return { work, plan };
}

/** 所有反例须指出修正位置，不能把读取异常当成成功拦截。 */
function rejectMutation(change, pattern) {
  const f = fixture();
  change(f);
  assert.throws(() => assertPlacementPlan(f.work, f.plan), { name: 'WorkflowError', message: pattern });
}

test('V1 复核签署的模式、渠道和接入程度，无商业化及暂缓项不能新增广告', () => {
  const { work, plan } = fixture('none');
  assert.doesNotThrow(() => assertPlacementPlan(work, { entries: plan.entries.filter(row => row.kind !== 'element'), controls: [] }));
  assert.throws(() => assertPlacementPlan(work, plan), /result.extra.*none/);
  rejectMutation(({ point }) => { point.channel = '另一渠道'; }, /result.extra.*另一渠道.*首版 Web/);
  rejectMutation(({ point }) => { point.format = 'banner'; }, /result.extra.*banner.*不适用/);
  rejectMutation(({ point }) => { point.format = 'interstitial'; }, /result.extra.*暂缓/);
  rejectMutation(({ point }) => { point.delivery = 'live'; }, /result.extra.*live.*simulated/);
  rejectMutation(({ work }) => { work.productProjectRef = {}; }, /缺少.*阶段 2/);
  rejectMutation(({ work }) => { delete work.productProjectRef; }, /独立增量.*basis/);
  rejectMutation(({ work, plan }) => { delete work.productProjectRef; plan.monetization = { basis: '现有产品文档' }; }, /未决/);
});

test('V1 已知盈利模式即使没有点位也须评估，仅无商业化可禁用', () => {
  const { work, plan } = unplacedFixture();
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  assert.throws(() => assertPlacementPlan(work, { ...plan, placements: [], controls: [] }), /盈利评估/);
  assert.throws(() => assertPlacementPlan(work, { ...plan, monetization: { mode: 'none' } }), /盈利评估.*冲突/);
  assert.doesNotThrow(() => assertPlacementPlan({ ...work, workflowMode: 'light' }, plan));
  plan.monetizationAssessment = { decision: 'disabled', opportunities: [] };
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  const free = fixture('none').work;
  assert.doesNotThrow(() => assertPlacementPlan(free, plan));
  delete work.productProjectRef;
  plan.monetization = { mode: 'ads', basis: '独立改版保留导出后的激励入口' };
  delete plan.monetizationAssessment;
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  const standalone = fixture();
  delete standalone.work.productProjectRef;
  standalone.plan.monetization = plan.monetization;
  assert.doesNotThrow(() => assertPlacementPlan(standalone.work, standalone.plan));
  delete standalone.adopted.opportunityId;
  assert.throws(() => assertPlacementPlan(standalone.work, standalone.plan), /盈利评估/);
});

test('V1 未采用的机会须说明原因，按间接关联、暂缓、不适用的优先级汇总', () => {
  const { work, plan } = unplacedFixture();
  const excluded = { type: 'banner', scenario: '预览原图', decision: 'not-applicable', reason: '横幅会遮住原图校对区域' };
  const assessment = { decision: 'not-applicable', opportunities: [] };
  plan.monetizationAssessment = assessment;
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  assessment.opportunities.push(excluded);
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  assert.equal(summarizeUIPlan(plan).text, '盈利评估：不适用');
  for (const field of ['type', 'scenario', 'decision', 'reason']) {
    assessment.opportunities[0] = { ...excluded, [field]: '' };
    assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  }
  assessment.opportunities[0] = { ...excluded, reason: '不适用' };
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  assessment.opportunities[0] = excluded;
  const deferred = { type: 'interstitial', scenario: '预览切换', decision: 'deferred', reason: '切换图片时需要连续对比' };
  assessment.opportunities.push(deferred);
  assessment.decision = 'deferred';
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  deferred.reviewWhen = '新增批量对比结束页后';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  assessment.decision = 'not-applicable';
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  const indirect = { type: 'benefit-boost', scenario: '预览批处理结果', decision: 'indirect', reason: '导出后由结果页统一发放额度' };
  assessment.opportunities.push(indirect);
  assessment.decision = 'indirect';
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  indirect.relatedModuleId = 'result';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  indirect.relatedModuleId = work.visual.objectId;
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估.*相邻模块/);
  delete indirect.relatedModuleId;
  indirect.benefitId = 'quota';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  assessment.decision = 'deferred';
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  assessment.decision = 'indirect';
  work.visual.objectId = 'result';
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
});

test('V1 每个采用入口须唯一对应实际点位，已采用优先于其他评估结论', () => {
  rejectMutation(({ plan }) => { delete plan.monetizationAssessment; }, /盈利评估/);
  for (const field of ['type', 'scenario', 'decision', 'value', 'opportunityId', 'placementId']) {
    rejectMutation(({ adopted }) => { delete adopted[field]; }, /盈利评估/);
  }
  rejectMutation(({ adopted }) => { adopted.placementId = 'ghost'; }, /盈利评估/);
  rejectMutation(({ plan, adopted }) => { plan.monetizationAssessment.opportunities.push({ ...adopted }); }, /盈利评估/);
  const { work, plan } = fixture();
  plan.monetizationAssessment.opportunities.push({ type: 'benefit-boost', scenario: '同步到预览页',
    decision: 'indirect', reason: '预览页复用已到账额度', relatedModuleId: 'preview' });
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  plan.monetizationAssessment.decision = 'indirect';
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
});

test('V1 依据渠道和机会编号核对采用状态、形式、负责模块及全部应落地机会', () => {
  rejectMutation(({ adopted }) => { adopted.opportunityId = 'ghost'; }, /盈利评估/);
  for (const change of [{ decision: 'deferred' }, { format: 'purchase' }, { owner: 'preview' }]) {
    rejectMutation(({ work }) => {
      const opportunities = getWorkChannels(work).get('首版 Web').opportunities;
      opportunities.set('extra', { ...opportunities.get('extra'), ...change });
    }, /盈利评估/);
  }
  const { work, plan } = fixture();
  const channels = getWorkChannels(work);
  const web = channels.get('首版 Web');
  const another = { id: 'extra', decision: 'adopted', owner: 'result', format: 'rewarded' };
  // 相同编号在另一渠道仍需独立落地，不能被首版 Web 的入口抵消。
  channels.set('桌面版', { ...web, opportunities: new Map([['extra', another]]) });
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  another.owner = 'toolbar';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  web.opportunities.set('second', { ...another, id: 'second', owner: 'result' });
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
});

test('V1 点位属于同一流程，具备触发与回退、适用频控、发放身份和实际入口', () => {
  const { work, plan } = fixture();
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  assert.equal(summarizeUIPlan(plan).text, '盈利点位 1 个（仅验证流程 1 个）');
  assert.equal(summarizeUIPlan({ placements: [{ delivery: 'live' }, ...plan.placements] }).text, '盈利点位 2 个（仅验证流程 1 个、计划接入 1 个）');
  assert.equal(summarizeUIPlan({ placements: [] }), null);
  for (const field of ['fallback', 'exceptionCase', 'eligibility', 'conflicts', 'visibleWhen']) {
    rejectMutation(({ point }) => { delete point[field]; }, new RegExp('result.extra.*' + field));
  }
  rejectMutation(({ point }) => { point.functionId = 'ghost'; }, /result.extra.*ghost/);
  rejectMutation(({ plan }) => { plan.rules.flows[0].stateIds = ['waiting']; }, /result.extra.*流程/);
  rejectMutation(({ point }) => { point.frequency.limit = -1; }, /frequency.limit.*-1/);
  rejectMutation(({ point }) => { point.frequency.cooldownMs = 500; }, /cooldownFrom/);
  rejectMutation(({ point }) => { point.benefit.dedupeKey = 'requestId'; }, /dedupeKey.*请求/);
  rejectMutation(({ plan }) => { plan.controls = []; }, /result.extra.*controls/);
  rejectMutation(({ point }) => { point.benefit.value = 0; }, /benefit.value.*0/);
  rejectMutation(({ control }) => { control.id = 'another'; }, /another.*element/);
  rejectMutation(({ control }) => { control.placementId = 'other'; }, /extra.*other/);
  rejectMutation(({ control }) => { control.condition = 'free'; }, /extra.*重复定义/);
  rejectMutation(({ control }) => { control.presentation.icons[0] = '播放'; }, /extra.*广告标识/);
  rejectMutation(({ control }) => { control.presentation.visibleText = ['观看广告，批处理 +{value} 次']; }, /extra.*重复图标含义/);
  rejectMutation(({ control }) => { control.presentation.visibleText = ['批处理 +{value} 次（Mock）']; }, /extra.*visibleText.*正式方案文案/);
  rejectMutation(({ control }) => { control.accessibleName += '（仅供测试）'; }, /extra.*accessibleName.*正式方案文案/);
});

/** 已签方案与运行报告写着同一错误短句时也要拦截，避免把流程说明自动变成按钮文案。 */
test('激励换款不能用辨认困难豁免观看前缀或文字角标，保留读屏及逐项指定的原文', () => {
  const { work, plan, point, control } = fixture();
  point.benefit.operation = 'access';
  point.benefit.type = '单次体验';
  delete point.benefit.value;
  control.presentation.icons[0] = '广告标识';
  control.accessibleName = '观看广告换下一款，仅本次体验';
  for (const text of ['看视频换款', '广告', 'Watch video to switch']) {
    control.presentation.visibleText = [text];
    control.exception = { text, reason: 'clarity', basis: '与免费操作并列时需要说明换款条件', adjustment: '体验期限移至预告' };
    assert.throws(() => assertPlacementPlan(work, plan), /extra.*重复图标含义.*clarity/);
    const actual = { ...control, benefitType: point.benefit.type, visible: true, hitBounds: { x: 1, y: 1, width: 80, height: 32 } };
    assert.throws(() => assertControlObservations(plan, [{ groupId: 'hud', stateId: control.stateId, controls: [actual] }],
      { groups: [{ id: 'hud', kind: 'hud' }] }), /extra.*重复图标含义/);
    control.exception = { text, reason: 'user', basis: '用户要求在本次活动换款按钮显示该原文' };
    assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  }
  delete control.exception;
  control.presentation.visibleText = ['广告', '换款'];
  assert.throws(() => assertPlacementPlan(work, plan), /重复图标含义/);
  control.presentation.visibleText = ['换款'];
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
});

/** 无商业化模块也能登记工具栏和免费动作，不用编造点位或把只读状态设为按钮。 */
test('免费入口可以只用图标或独立动作，隐藏内容、误标广告和凭空上报点位不能放行', () => {
  const { work, plan } = fixture('none');
  delete plan.placements;
  const control = { id: 'extra', stateId: 'saved', condition: 'free', semantic: { action: 'export', object: 'original' },
    presentation: { icons: [], visibleText: [], stateFeedback: 'press' }, accessibleName: '免费导出原图' };
  plan.controls = [control];
  assert.throws(() => assertPlacementPlan(work, plan), /extra.*没有可见原文/);
  control.presentation.icons[0] = '导出';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  control.presentation.icons[0] = '广告图标 + 导出';
  assert.throws(() => assertPlacementPlan(work, plan), /extra.*不能使用广告标识/);
  control.presentation.icons = [];
  control.presentation.visibleText = ['导出'];
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  assert.throws(() => assertControlObservations({}, [{ controls: [{ id: 'extra', placementId: 'unknown' }] }], {}),
    /extra.*unknown.*未在 V1/);
});

test('V1 共享权益入口沿用同一发放方、去重键和上限，同版已审页面参与比对', async t => {
  const { work, plan, point, control } = fixture();
  const peerPoint = { ...structuredClone(point), id: 'toolbar.extra', stateId: 'waiting' };
  plan.placements.push(peerPoint);
  plan.controls.push({ ...control, stateId: 'waiting', placementId: peerPoint.id });
  assert.throws(() => assertPlacementPlan(work, plan), /盈利评估/);
  plan.monetizationAssessment.opportunities.push({ ...plan.monetizationAssessment.opportunities[0], placementId: peerPoint.id });
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  peerPoint.frequency.limit = 2;
  assert.throws(() => assertPlacementPlan(work, plan), /toolbar.extra.*result.extra.*frequency.limit.*2.*1/);
  peerPoint.frequency.limit = 1;
  peerPoint.benefit.owner = '页面';
  assert.throws(() => assertPlacementPlan(work, plan), /benefit.owner.*页面.*额度服务/);
  const repo = await mkdtemp(join(tmpdir(), 'shared-benefits-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const modulePlanRef = await frozenReview(repo, await putJson(repo, 'other-plan.json', { placements: [peerPoint] }));
  const path = await putJson(repo, 'other.json', { ...work, workItemId: 'toolbar', modulePlanDecisionRef: {},
    visual: { ...work.visual, objectId: 'tools', modulePlanRef } });
  const production = { scope: { versionVisual: { workItemPaths: [path, 'future.json'] } } };
  plan.placements.pop();
  plan.monetizationAssessment.opportunities.pop();
  assert.throws(() => assertPlacementPeers(repo, work, plan, production), /result.extra.*toolbar.extra.*benefit.owner/);
  point.benefit.id = 'different';
  assert.doesNotThrow(() => assertPlacementPeers(repo, work, plan, production));
});

test('无界面服务只要求实际事件、资格、结果、恢复及用例，无奖励广告不填发放数值', () => {
  const { work, plan, point } = fixture();
  delete work.visual;
  Object.assign(work, { moduleStage: 'V1', workItemId: 'result' });
  delete point.stateId;
  delete point.visibleWhen;
  delete point.conflicts;
  delete point.frequency;
  assert.throws(() => assertPlacementPlan(work, plan), /无界面服务/);
  delete plan.controls;
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  delete work.productProjectRef;
  plan.monetization = { mode: 'ads', basis: '需求书中的下一任务切换' };
  point.format = 'interstitial';
  assert.throws(() => assertPlacementPlan(work, plan), /非激励.*无奖励/);
  delete point.benefit;
  point.destination = '继续原任务';
  assert.throws(() => assertPlacementPlan(work, plan), /reachableWhen/);
  point.reachableWhen = '下一章节已解锁';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  work.visual = { stage: 'V1' };
  plan.entries = plan.entries.filter(row => row.kind !== 'element');
  Object.assign(point, { format: 'banner', stateId: 'saved', visibleWhen: '目录有可用区域', conflicts: '全屏时收起',
    frequency: { event: '实际展示', scope: '目录一次停留', reset: '离页', reason: '按空间判断' } });
  assert.throws(() => assertPlacementPlan(work, plan), /banner.mount/);
  point.banner = { mount: '预留区', collapse: '键盘弹起', unmount: '离页', resize: '重算安全区' };
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
});

test('购买显示商品实际价格与订阅周期，全部去广告有替代权益，商店已购不编造售价', () => {
  const { work, plan, point, control, adopted } = fixture('hybrid');
  const channel = getWorkChannels(work).get('首版 Web');
  channel.opportunities = new Map([['pro', { id: 'pro', decision: 'adopted', format: 'purchase', owner: 'result' }]]);
  Object.assign(adopted, { opportunityId: 'pro', type: 'membership', value: '订阅期间免广告' });
  point.format = 'purchase';
  point.removesAds = 'all';
  point.product = { id: 'pro', priceSource: '商店查询', kind: 'subscription', period: '每月', price: '¥12', restore: '同步账户' };
  point.benefit = { id: 'pro', type: '订阅', operation: 'access', duration: '一个计费周期', owner: '账户', dedupeKey: '交易号' };
  Object.assign(control, { semantic: { action: 'subscribe', object: 'membership' }, accessibleName: '订阅，每月十二元',
    presentation: { icons: ['会员'], visibleText: ['解锁'], stateFeedback: 'press' } });
  assert.throws(() => assertPlacementPlan(work, plan), /alternative/);
  point.alternative = '每项任务直接取得加额资格';
  assert.throws(() => assertPlacementPlan(work, plan), /显示实际价格/);
  control.presentation.visibleText = ['¥12'];
  assert.throws(() => assertPlacementPlan(work, plan), /周期/);
  control.presentation.visibleText = ['每月 ¥12'];
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
  for (const price of ['¥120', '¥12.99', '¥12,000']) {
    control.presentation.visibleText = ['每月 ' + price];
    assert.throws(() => assertPlacementPlan(work, plan), /extra.*result.extra.*实际.*期望 ¥12/);
  }
  point.product.period = '3个月';
  control.presentation.visibleText = ['13个月 ¥12'];
  assert.throws(() => assertPlacementPlan(work, plan), /13个月.*期望显示订阅周期 3个月/);
  point.format = 'paid-download';
  channel.opportunities = new Map([['app', { id: 'app', decision: 'adopted', format: 'paid-download', owner: 'result' }]]);
  Object.assign(adopted, { opportunityId: 'app', type: 'entitlement', value: '已购用户恢复访问' });
  point.product = { id: 'app', restore: '重新核验购买记录' };
  delete plan.controls;
  plan.entries = plan.entries.filter(row => row.kind !== 'element');
  assert.throws(() => assertPlacementPlan(work, plan), /eligibilitySource/);
  point.product.eligibilitySource = '本渠道购买记录';
  assert.doesNotThrow(() => assertPlacementPlan(work, plan));
});

test('V2 简报只投影必要信息，增量值与读屏共同派生，不能在简报或文字拆解中换成另一种奖励', () => {
  const { plan, point } = fixture();
  const [spec] = plannedControls(plan);
  assert.equal(spec.benefit.owner, undefined);
  assert.doesNotMatch(JSON.stringify(spec), /触发|node --test|频控|额度服务/);
  const brief = { controlSpecs: [spec], stateLabels: { saved: '导出完成' } };
  const actual = controlCopy(spec, []);
  assert.deepEqual(actual.visibleText, ['批处理 +1 次']);
  assert.equal(actual.accessibleName, '观看广告，增加1次批处理机会');
  const shared = { elementIds: ['extra'], stateIds: ['saved'], groupId: 'toolbar' };
  const frame = { ...shared, role: 'container', compactFrame: true, bounds: { x: 0, y: 0, width: 196, height: 44 } };
  const part = { ...shared, role: 'text', text: { value: '批处理 +1 次', fontSize: 20 }, bounds: { x: 52, y: 10, width: 120, height: 24 } };
  const icon = { ...shared, role: 'asset', iconMeaning: spec.presentation.icons[0], artTarget: 'reward-icon', bounds: { x: 24, y: 10, width: 24, height: 24 } };
  assertControlComponents(brief, [frame, part, icon]);
  assert.throws(() => assertControlComponents(brief, [part]), /extra.*独立广告图标/);
  assert.throws(() => assertControlComponents(brief, [part, { ...icon, iconMeaning: undefined }]), /extra.*独立广告图标/);
  assert.throws(() => assertControlComponents(brief, [part, { ...part, text: { value: '广告' } }]), /extra.*text.value.*广告/);
  // V3 必须在同一状态、同一控件组实际消费已登记的图标素材。
  const row = { stateId: 'saved', groupId: 'toolbar', controls: [{ id: 'extra', iconArtTarget: icon.artTarget }] };
  assertRewardIcons(brief, [part, icon], [row]);
  for (const change of [{ controls: [{ id: 'extra', iconArtTarget: 'button-bg' }] }, { groupId: 'other' }, { stateId: 'waiting' }]) {
    assert.throws(() => assertRewardIcons(brief, [part, icon], [{ ...row, ...change }]), /V3.*extra.*图标消费/);
  }
  assert.throws(() => assertControlComponents(brief, [{ ...part, text: { value: 'x2' } }]), /extra.*x2.*批处理/);
  assertReusableControls(brief, brief);
  point.benefit.value = 3;
  const revised = { ...brief, controlSpecs: plannedControls(plan) };
  assert.throws(() => assertReusableControls(revised, brief), /extra.*实际.*\+1.*期望.*\+3/);
  const generationInputs = { mode: 'explore', stateId: 'saved', artifact: { kind: '页面', purpose: '额外批处理' },
    controlSpecs: [spec], requiredVisibleText: actual.visibleText, sections: [{ id: 'extra', origin: 'fact', text: '激励广告图标紧邻增量。',
      placementId: point.id, benefitType: '批处理', iconMeaning: spec.presentation.icons[0], visibleTextIndexes: [0], accessibleName: actual.accessibleName }] };
  const record = { stateId: 'saved', generationInputs, observedVisibleText: ['批处理 +1 次'], prompt: prepareGenerationPrompt(generationInputs).prompt };
  assertDesignControls('', {}, brief, record);
  assert.throws(() => assertDesignControls('', {}, revised, record), /extra.*实际.*\+1.*期望.*\+3/);
  // 即使在交稿中同时替换来源规格、提示、可见清单和读屏，也不能改变已冻结的解锁权益。
  point.benefit = { id: 'skin', type: '外观', operation: 'unlock' };
  plan.controls[0].presentation.visibleText = ['解锁外观'];
  plan.controls[0].accessibleName = '观看广告解锁外观';
  assert.throws(() => assertDesignControls('', {}, { ...brief, controlSpecs: plannedControls(plan) }, record), /extra.*奖励类型冲突.*批处理.*外观/);
});
