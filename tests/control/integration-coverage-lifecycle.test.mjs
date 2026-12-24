import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { collectIntegrationSystemSources, functionCoverageOrigins } from '../../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs';
import { validateIntegrationSystemMappings } from '../../skills/app-workflow-control/scripts/runtime/integration-system-coverage.mjs';
import { validateExecutionState } from '../../skills/app-workflow-control/scripts/runtime/execution-state.mjs';
import { validateIntegrationScope } from '../../skills/app-workflow-control/scripts/runtime/final-integration.mjs';
import { placementLinks, assertLinkedPlacementRuns } from '../../skills/app-workflow-control/scripts/runtime/placement-integration.mjs';
import { validateSystemCoverage } from '../../skills/app-workflow-control/scripts/runtime/system-coverage.mjs';
import { coverageIdentity, putCoveragePackage } from './integration-coverage-fixture.mjs';
import { bindMonetizationSource } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { readMonetizationScope } from '../../skills/app-workflow-control/scripts/runtime/monetization-scope.mjs';
import { scopeFixture } from './stage2-gdd-fixture.mjs';

/** 创建隔离的合同测试工程，所有完成标记均为测试替身，不表示运行验收。 */
function fixture(t, stack = 'flutter') {
  const root = resolve(tmpdir());
  const repo = mkdtempSync(join(root, 'integration-coverage-lifecycle-'));
  t.after(() => { assert.equal(dirname(repo), root); rmSync(repo, { recursive: true, force: true }); });
  /** 保存合成需求、工作项或冻结快照。 */
  const put = (path, value) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), typeof value === 'string' ? value : JSON.stringify(value));
    return coverageIdentity(repo, path);
  };
  const project = { projectId: 'project', stack };
  const work = { ...project, workItemId: 'final', workItemType: 'INTEGRATION', integrationPurpose: 'final', evidenceRoot: 'final/evidence', implementationPackageRef: { path: 'final/pack.json' } };
  const { pack } = putCoveragePackage(repo, work, { path: work.implementationPackageRef.path, resultPath: 'final/evidence/result.json' });
  /** 为来源建立唯一工作项及可追溯的当前实施包。 */
  const source = (id, extra = {}) => {
    const value = { ...project, workItemId: id, workItemType: 'MODULE', globalState: 'COMPLETE', evidenceRoot: `evidence/${id}`, implementationPackageRef: { path: `records/${id}-pack.json` }, ...extra };
    const created = putCoveragePackage(repo, value, { path: value.implementationPackageRef.path, resultPath: `${value.evidenceRoot}/unit.json`, ownedPath: `src/${id}.mjs` });
    const ref = put(`records/${id}-work.json`, value);
    return { work: value, ref, pack: created.pack, packRef: created.ref };
  };
  const passed = () => ({ status: 'PASS', blocking: [] });
  return { repo, project, work, pack, source, put, passed };
}

/** 产品清单经由实际工作项和冻结方案追溯，防止历史入口替代本版交付。 */
test('最终集成须承接已采用机会，拒绝缺失模块、历史点位及其他模块冒领', t => {
  const f = fixture(t);
  f.work.productProjectRef = {};
  bindMonetizationSource(f.work.productProjectRef, 'ads', readMonetizationScope(scopeFixture('ads'), 'ads'));
  /** 只替换严格检查已负责的模块内部数据，保留真实的冻结引用及遍历过程。 */
  function page(id, objectId, dependencies = [], withPoint = true) {
    const modulePlanRef = f.put(id + '-plan.json', {
      workItemId: id, objectId: 'result',
      placements: withPoint ? [{ id: 'result.extra', channel: '首版 Web', format: 'rewarded', delivery: 'simulated' }] : [],
      monetizationAssessment: { decision: 'adopted', opportunities: [
        { decision: 'adopted', opportunityId: 'extra', placementId: 'result.extra' },
      ] },
    });
    const source = f.source(id, { workItemType: 'PAGE', visual: { objectId, stage: 'V4', modulePlanRef }, productionDependencies: dependencies });
    return { objectId, workItemRef: source.ref };
  }
  const current = page('current', 'result');
  const other = f.source('other', { productionDependencies: [current] });
  const collect = object => collectIntegrationSystemSources(f.repo, f.work, { objects: [object] }, f.passed);
  assert.throws(() => collect({ objectId: 'other', workItemRef: other.ref }), /最终集成.*盈利评估.*首版 Web.*extra.*result/);
  assert.throws(() => collect(page('fake', 'preview')), /最终集成.*盈利评估.*preview/);
  assert.throws(() => collect(page('absent', 'result', [], false)), /最终集成.*缺少点位 result.extra/);
  assert.doesNotThrow(() => collect(current));
});

/** 使用实际冻结的增量方案建立检查范围，历史计划只提供系统追溯。 */
test('最终集成只采用本版增量，替换后不能混入旧点位或借用其他渠道的同名机会', t => {
  const f = fixture(t);
  f.work.productProjectRef = {};
  const channels = readMonetizationScope(scopeFixture('ads'), 'ads');
  bindMonetizationSource(f.work.productProjectRef, 'ads', channels);
  const point = { id: 'inventory.shield', channel: '首版 Web', format: 'rewarded', delivery: 'simulated' };
  const row = { decision: 'adopted', opportunityId: 'shield', placementId: point.id, scenario: '背包领取', value: '一件护盾' };
  const change = { action: 'replace', channel: point.channel, opportunityId: 'shield', replaces: 'extra',
    reason: '将额外额度替换为护盾', benefitDisposition: '保留已经发放的额度' };
  const increment = { placements: [point], monetizationAssessment: { decision: 'adopted', changes: [change], opportunities: [row] } };
  const old = { ...point, id: 'result.extra' };
  const oldRow = { ...row, opportunityId: 'extra', placementId: old.id };
  const modulePlanRef = f.put('old-plan.json', { placements: [old], monetizationAssessment: { opportunities: [oldRow] } });
  const oldWork = f.source('old', { workItemType: 'PAGE', visual: { objectId: 'result', stage: 'V4', modulePlanRef } });
  const placements = new Map();
  /** 保留一个真实历史来源，便于核对它没有进入本轮机会或联测入口。 */
  function collect(extra = {}) {
    const moduleIncrementRef = f.put('increment.json', increment);
    const source = f.source('new', { workItemType: 'PAGE', visual: { objectId: 'result', stage: 'V4', modulePlanRef },
      productionDependencies: [{ workItemRef: oldWork.ref }], moduleIncrementRef, ...extra });
    return collectIntegrationSystemSources(f.repo, f.work, { objects: [{ objectId: 'result', workItemRef: source.ref }] }, f.passed, placements);
  }
  assert.doesNotThrow(() => collect());
  assert.deepEqual(placements.get('result'), [point]);
  assert.throws(() => collect({ moduleChanges: [{ status: 'pending' }] }), /待验证的模块增量/);
  increment.placements.push(old);
  increment.monetizationAssessment.opportunities.push(oldRow);
  assert.throws(() => collect(), /盈利评估.*extra/);
  increment.placements.pop();
  increment.monetizationAssessment.opportunities.pop();
  channels.set('桌面版', structuredClone(channels.get(point.channel)));
  assert.throws(() => collect(), /遗漏已采用机会.*桌面版.*extra/);
  channels.delete('桌面版');
  change.benefitDisposition = 'TODO';
  assert.throws(() => collect(), /benefitDisposition/);
});

test('最终集成发现遗漏的同版已交付增量，必须纳入真实来源才可抵扣', t => {
  const f = fixture(t);
  const productProjectRef = f.put('project.json', { id: 'project' });
  f.work.productProjectRef = productProjectRef;
  bindMonetizationSource(productProjectRef, 'none', readMonetizationScope(scopeFixture('none'), 'none'));
  const point = { id: 'shield.reward', channel: '首版 Web', format: 'rewarded', delivery: 'simulated' };
  const userDecision = { source: '用户本轮需求 17', request: '背包增加自愿观看激励领取护盾', mode: 'ads', safeguards: '免费路径不变' };
  const change = { action: 'add', channel: point.channel, opportunityId: 'shield', userDecision, reason: '可选激励与金币兑换互斥' };
  const moduleIncrementRef = f.put('increment.json', { placements: [point], monetizationAssessment: { decision: 'adopted',
    changes: [change], opportunities: [{ decision: 'adopted', opportunityId: 'shield', placementId: point.id, scenario: '装备护盾', value: '一件护盾' }] } });
  const added = f.source('inventory', { productProjectRef, stageId: 'scene-production', moduleIncrementRef,
    moduleChanges: [{ kind: 'product', resolution: 'sync-only', source: userDecision.source, after: userDecision.request, status: 'effective' }] });
  const workItemRef = f.put('.workflow-control/work-items/inventory.json', added.work);
  const main = f.source('main', { productProjectRef });
  const scope = { objects: [{ objectId: 'main', workItemRef: main.ref }] };
  const collect = () => collectIntegrationSystemSources(f.repo, f.work, scope, f.passed);
  assert.throws(collect, /缺少本版增量来源 inventory/);
  scope.systemSources = [{ workItemRef, objectIds: ['main'] }];
  assert.doesNotThrow(collect);
  added.work.moduleChanges[0].after = '其他用途';
  scope.systemSources[0].workItemRef = f.put('.workflow-control/work-items/inventory.json', added.work);
  assert.throws(collect, /来源和原始要求/);
});

/** 从真实冻结来源收集联测范围，同一权益在两页发生只能合计入账一次。 */
test('当前页面共享发放上限，旧批不参与，不同页面须对同一结算联测', t => {
  const f = fixture(t);
  const point = { format: 'rewarded', channel: '首版 Web', delivery: 'simulated', frequency: { limit: 1 },
    benefit: { id: 'paid-extra', operation: 'multiply', type: '金币', value: 2, owner: '统一账本' } };
  /** 每个对象独立冻结点位及工作项，以实际来源而非用例自报确定权益范围。 */
  function page(id, limit, dependencies = []) {
    const modulePlanRef = f.put(id + '-plan.json', { placements: [{ ...point, id: id + '.more', frequency: { limit } }] });
    const source = f.source(id, { workItemType: 'PAGE', visual: { objectId: id, stage: 'V4', modulePlanRef }, productionDependencies: dependencies });
    return { objectId: id, workItemRef: source.ref };
  }
  const old = page('old', 5);
  const result = page('result', 1, [old]);
  const scope = { objects: [result, page('detail', 2)] };
  assert.throws(() => collectIntegrationSystemSources(f.repo, f.work, scope, f.passed), /detail.more.*result.more.*limit/);
  scope.objects[1] = page('detail', 1);
  const plans = new Map();
  collectIntegrationSystemSources(f.repo, f.work, scope, f.passed, plans);
  assert.deepEqual([...plans.keys()], ['result', 'detail']);
  assert.throws(() => placementLinks(plans, [{ objectIds: ['detail'] }]), /result.more.*跨对象/);
  const row = { caseId: 'sync', objectIds: ['result', 'detail'] };
  const links = placementLinks(plans, [row]);
  assert.throws(() => assertLinkedPlacementRuns(links, [row]), /缺少.*同次结算/);
  const paid = { placementId: 'result.more', event: 'completed', source: 'simulated', confirmed: true, settlementId: 'same',
    grantedTo: 'same', grants: 1, base: 100, total: 200, sequence: ['confirmed', 'grant'] };
  const retry = { ...paid, placementId: 'detail.more', grants: 0, sequence: ['confirmed'] };
  row.placementRuns = [paid, retry];
  assert.doesNotThrow(() => assertLinkedPlacementRuns(links, [row]));
  const replay = { ...row, caseId: 'replay', placementRuns: [retry] };
  assert.doesNotThrow(() => assertLinkedPlacementRuns(links, [row, replay]));
  replay.placementRuns = [paid];
  assert.throws(() => assertLinkedPlacementRuns(links, [row, replay]), /replay.*result.more.*grants.*实际 2/);
  // 独立的入账与两笔重放即使结算号一样，也不能拼成一次真实跨页去重观察。
  const onlyRetries = [{ ...paid, grants: 0, sequence: ['confirmed'] }, retry];
  assert.throws(() => assertLinkedPlacementRuns(links, [{ ...row, placementRuns: onlyRetries }, replay]), /缺少.*同次结算/);
  retry.grants = 1;
  retry.sequence = ['confirmed', 'grant'];
  assert.throws(() => assertLinkedPlacementRuns(links, [row]), /detail.more.*grants.*实际 2/);
  retry.grantedTo = retry.settlementId = 'different';
  assert.throws(() => assertLinkedPlacementRuns(links, [row]), /缺少.*同次结算/);
});

/** 购买页没有广告时仍需在实际消费页检查撤下与后续请求，按同渠道和承诺过滤。 */
test('跨页购买或恢复去广告时须联测承诺覆盖的入口，不能只验证购买页或借用其他渠道', () => {
  const member = { id: 'pro', format: 'purchase', delivery: 'simulated', channel: '移动版', removesAds: 'all' };
  const banner = { id: 'catalog.banner', channel: member.channel, format: 'banner' };
  const optIn = { ...banner, id: 'extra', format: 'rewarded', benefit: { id: 'extra' } };
  const plans = new Map([['store', [member]], ['catalog', [banner, optIn]], ['other', [{ ...banner, channel: '桌面版', id: 'desktop' }]]]);
  const row = { caseId: 'restore', objectIds: ['store', 'catalog'] };
  assert.throws(() => placementLinks(plans, [{ objectIds: ['store', 'other'] }]), /pro.*catalog.banner.*切页/);
  const links = placementLinks(plans, [row]);
  const hidden = { placementId: banner.id, mounted: false, requests: 0 };
  const restored = { placementId: member.id, source: 'simulated', event: 'restored', entitled: true, adChecks: [hidden] };
  row.placementRuns = [restored];
  assert.throws(() => assertLinkedPlacementRuns(links, [row]), /pro.*adChecks.*extra/);
  restored.adChecks.push({ ...hidden, placementId: optIn.id });
  assert.doesNotThrow(() => assertLinkedPlacementRuns(links, [row]));
  hidden.requests = 1;
  assert.throws(() => assertLinkedPlacementRuns(links, [row]), /catalog.banner.*requests.*实际 1/);
  hidden.requests = 0;
  member.removesAds = ['banner'];
  restored.event = 'purchased';
  restored.adChecks.pop();
  assert.doesNotThrow(() => assertLinkedPlacementRuns(placementLinks(plans, [row]), [row]));
  member.product = { kind: 'permanent' };
  Object.assign(restored, { resaleOffered: false, repurchases: 1 });
  assert.throws(() => assertLinkedPlacementRuns(placementLinks(plans, [row]), [row]), /pro.*repurchases.*实际 1/);
  restored.repurchases = 0;
  assert.doesNotThrow(() => assertLinkedPlacementRuns(placementLinks(plans, [row]), [row]));
});

test('游戏与 App 的最终来源同时保留当前包和原 V1 系统身份', (t) => {
  for (const stack of ['cocos', 'flutter']) {
    const f = fixture(t, stack);
    const page = f.source('page', { workItemType: stack === 'cocos' ? 'SCENE' : 'PAGE', visual: { objectId: 'page', stage: 'V4' } });
    const old = putCoveragePackage(f.repo, { ...page.work, visual: { ...page.work.visual, stage: 'V1' } }, { path: 'records/page-v1-pack.json', resultPath: 'evidence/page-v1/unit.json' });
    const baseline = { mode: 'local', work: { ...page.work, implementationPackageRef: { path: old.ref.path } }, files: [old.ref] };
    page.work.visual.functionBaselineRef = f.put('records/page-baseline.json', baseline);
    page.ref = f.put('records/page-work.json', page.work);
    const scope = { objects: [{ objectId: 'page', workItemRef: page.ref }], cases: [{ caseId: 'flow', objectIds: ['page'] }] };
    const sources = collectIntegrationSystemSources(f.repo, f.work, scope, f.passed);
    assert.equal(sources.length, 2);
    scope.systemCoverageMappings = sources.slice(0, 1).flatMap((source) => source.pack.systemCoverage.requirements.map((requirement) => ({
      sourcePackageRef: source.packRef, requirementId: requirement.requirementId, moduleIds: requirement.moduleIds, objectIds: ['page'],
      verifications: [{ caseId: 'flow', unitId: 'integration-unit', command: 'node --version' }],
    })));
    assert.throws(() => validateIntegrationSystemMappings(f.repo, f.work, scope, { sources, pack: f.pack }), /缺少来源需求/);
    const origins = functionCoverageOrigins(f.repo, baseline);
    assert.deepEqual(origins, [old.ref]);
    const refreshed = { mode: 'local-regression', systemCoverageOrigins: origins, work: page.work, files: [page.packRef] };
    assert.deepEqual(functionCoverageOrigins(f.repo, refreshed).map((ref) => ref.path).sort(), [old.ref.path, page.packRef.path].sort());
  }
});

test('替换共享功能来源时，原共享模块的需求身份继续保留', (t) => {
  const f = fixture(t);
  const previous = f.source('previous');
  const next = f.source('next');
  const old = { mode: 'dependencies', sources: [{ implementationPackageRef: { path: previous.packRef.path }, files: [previous.packRef] }] };
  const preserved = functionCoverageOrigins(f.repo, old);
  const page = f.source('page', { workItemType: 'PAGE', visual: { objectId: 'page', stage: 'V4', functionDependencies: [{ workItemRef: next.ref }] } });
  page.work.visual.functionBaselineRef = f.put('records/page-baseline.json', { mode: 'dependencies', systemCoverageOrigins: preserved, dependencies: [{ workItemRef: next.ref }], sources: [] });
  page.ref = f.put('records/page-work.json', page.work);
  const sources = collectIntegrationSystemSources(f.repo, f.work, { objects: [{ objectId: 'page', workItemRef: page.ref }] }, f.passed);
  assert.ok(sources.some((source) => source.packRef.path === previous.packRef.path));
  assert.ok(sources.some((source) => source.packRef.path === next.packRef.path));
});

test('历史来源通过后，显式当前来源仍须执行更严格的检查', (t) => {
  const f = fixture(t);
  const dependency = f.source('dependency');
  const page = f.source('page', { productionDependencies: [{ workItemRef: dependency.ref }] });
  const scope = { objects: [{ objectId: 'page', workItemRef: page.ref }], systemSources: [{ workItemRef: dependency.ref, objectIds: ['page'] }] };
  const modes = [];
  assert.throws(() => collectIntegrationSystemSources(f.repo, f.work, scope, (repo, source, options) => {
    if (source.workItemId === 'dependency') {
      modes.push(options.historical);
      if (!options.historical) return { status: 'BLOCKED', blocking: ['当前业务交付缺失'] };
    }
    return f.passed();
  }), /严格检查未通过/);
  assert.deepEqual(modes, [true, false]);
});

test('历史前批的共享功能依赖保持历史检查模式', (t) => {
  const f = fixture(t);
  const shared = f.source('shared');
  const batch = f.source('batch', { visual: { objectId: 'page', stage: 'V4', functionDependencies: [{ workItemRef: shared.ref }] } });
  const page = f.source('page', { productionDependencies: [{ workItemRef: batch.ref }] });
  const modes = [];
  collectIntegrationSystemSources(f.repo, f.work, { objects: [{ objectId: 'page', workItemRef: page.ref }] }, (repo, source, options) => {
    if (source.workItemId === 'shared') modes.push(options.historical);
    return f.passed();
  });
  assert.deepEqual(modes, [true]);
});

test('REVIEW 来源严格检查失败时不能只凭 COMPLETE 和 V4 开始集成', (t) => {
  const f = fixture(t);
  const page = f.source('page', { workItemType: 'PAGE', visual: { objectId: 'page', stage: 'V4', functionBaselineRef: f.put('records/baseline.json', { mode: 'local' }) } });
  const scope = { schemaVersion: '1.0', ...f.project, workItemId: f.work.workItemId, objects: [{ objectId: 'page', workItemRef: page.ref, functionBaselineRef: page.work.visual.functionBaselineRef }], cases: [{ caseId: 'flow', objectIds: ['page'] }] };
  f.work.integrationScopeRef = f.put('records/final-scope.json', scope);
  assert.throws(() => validateIntegrationScope(f.repo, f.work), /必须|无效|缺少|绑定/);
});

test('实施后 final 改标 feature 或移除身份时，冻结执行状态拒绝继续', (t) => {
  const f = fixture(t, 'nodejs');
  const state = { schemaVersion: '1.0', workItemId: f.work.workItemId, stack: f.work.stack, implementationPackageRef: f.work.implementationPackageRef.path, integrationScopeRef: { path: 'scope.json', sha256: 'a'.repeat(64) } };
  const downgraded = { ...f.work, integrationPurpose: 'feature', stageId: 'cross-module-integration' };
  assert.throws(() => validateExecutionState(f.repo, downgraded, f.pack, state), /最终集成用途.*冻结/);
  assert.throws(() => validateExecutionState(f.repo, { ...downgraded, workItemType: 'MODULE' }, f.pack, state), /最终集成用途.*冻结/);
});

test('需求和设计本身不能作为复用证据自证', (t) => {
  const f = fixture(t);
  const source = f.source('reused');
  const module = source.pack.systemCoverage.modules[0];
  module.status = 'reuse';
  module.implementationUnitIds = [];
  module.evidenceRefs = [source.pack.systemCoverage.requirementsRef];
  assert.throws(() => validateSystemCoverage(f.repo, source.work, source.pack), /复用证据不能使用需求或设计文件自证/);
});

test('最终实施任务不能覆盖其范围引用的来源包或设计依据', (t) => {
  const f = fixture(t);
  const baselineRef = f.put('records/page-baseline.json', { objectId: 'page' });
  const page = f.source('page', { workItemType: 'PAGE', visual: { objectId: 'page', stage: 'V4', functionBaselineRef: baselineRef } });
  const requirement = page.pack.systemCoverage.requirements[0];
  const scope = { schemaVersion: '1.0', ...f.project, workItemId: f.work.workItemId,
    objects: [{ objectId: 'page', workItemRef: page.ref, functionBaselineRef: baselineRef }],
    cases: [{ caseId: 'flow', objectIds: ['page'] }],
    systemCoverageMappings: [{ sourcePackageRef: page.packRef, requirementId: requirement.requirementId, moduleIds: requirement.moduleIds, objectIds: ['page'],
      verifications: [{ caseId: 'flow', unitId: 'integration-unit', command: 'node --version' }] }],
  };
  f.work.integrationScopeRef = f.put('records/final-scope.json', scope);
  f.pack.executionUnits[0].paths = [page.packRef.path];
  f.put(f.work.implementationPackageRef.path, f.pack);
  assert.throws(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.passed }), /不能修改冻结的系统需求/);
  f.pack.executionUnits[0].paths = [page.pack.systemCoverage.requirementsRef.path];
  f.put(f.work.implementationPackageRef.path, f.pack);
  assert.throws(() => validateIntegrationScope(f.repo, f.work, { inspectSource: f.passed }), /不能修改冻结的系统需求/);
});

test('带计划但只完成 V2 的设计提案不能冒充实际生产来源', (t) => {
  const f = fixture(t);
  const proposal = f.source('proposal', { workItemType: 'PAGE', visual: { objectId: 'page', stage: 'V2', designRoute: 'figma-app', designIntent: 'proposal' } });
  assert.throws(() => collectIntegrationSystemSources(f.repo, f.work, { objects: [{ objectId: 'page', workItemRef: proposal.ref }] }, f.passed), /不能采用仅设计提案/);
});
