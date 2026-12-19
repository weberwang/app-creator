import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import {
  assertAdRemoval, assertPlacementObservations, assertPurchaseRun, assertRewardRun, assertRewardSettlements,
} from '../../skills/app-workflow-control/scripts/runtime/placement-observations.mjs';

/** 仅构造 V1 与 V3 交接字段，组和 PASS 文件由模块运行入口核验。 */
function placement(format, patch = {}) {
  return { id: format, format, channel: '首版 Web', delivery: 'simulated', functionId: 'finish', ...patch };
}

/** 构造一次独立观测，允许在同一行并列多条触发路径。 */
function run(placementId, event, patch = {}) {
  return { placementId, event, source: 'simulated', ...patch };
}

/** 每个反例都要报告点位、字段与差异，防止未捕获的运行错误被误当成拦截。 */
function rejects(placements, runs, pattern) {
  assert.throws(() => assertPlacementObservations(placements, [{ placementRuns: runs }]), {
    name: WorkflowError.name, message: pattern,
  });
}

test('无点位不补观察，有点位按原状态和渠道接入方式分别核对正常及异常', () => {
  assertPlacementObservations(undefined, []);
  assertPlacementObservations([], [{}]);
  const native = placement('native', { delivery: 'live', stateId: 'results' });
  const shown = run('native', 'shown', { source: 'live', shows: 1, continued: true });
  const missing = run('native', 'no-fill', { source: 'injected', shows: 0, continued: true });
  assertPlacementObservations(undefined, [{ placementRuns: [] }]);
  rejects(undefined, [shown], /native.*placementId.*期望 V1.*实际 "native"/);
  rejects([], [shown], /native.*placementId.*期望 V1.*实际 "native"/);
  assertPlacementObservations([native], [{ stateId: 'results', placementRuns: [shown, missing] }]);
  rejects([native], [shown], /native.*stateId.*期望 results.*实际 缺失/);
  const service = placement('native', { delivery: 'live' });
  rejects([service], [null], /placementId.*期望.*实际/);
  rejects([service], [run('other', 'shown')], /other.*placementId.*期望.*实际/);
  rejects([service], [shown], /native.*placementRuns.*期望.*异常.*实际/);
  rejects([service], [{ ...shown, source: 'simulated' }, missing], /native.*source.*期望 live.*实际 "simulated"/);
  rejects([service], [{ ...shown, source: 'injected' }, missing], /native.*placementRuns.*期望 live.*实际/);
  rejects([service], [shown, { ...missing, continued: false }], /native.*continued.*期望 true.*实际 false/);
});

test('已确认后写入失败只重试保存，回调重放与跨页汇总不能重复发放', () => {
  const { first, second, paid, retry } = rewardFixture();
  const recovered = { ...paid, event: 'save-retried', source: 'injected', writeAttempts: 2, rewatches: 0,
    sequence: ['confirmed', 'save-failed', 'grant'] };
  const point = { ...first, stateId: undefined };
  assertPlacementObservations([point], [{ placementRuns: [paid, recovered] }]);
  for (const patch of [{ confirmed: false }, { writeAttempts: 1 }, { rewatches: 1 }, { grants: 0 }]) {
    rejects([point], [paid, { ...recovered, ...patch }], /result.*(confirmed|writeAttempts|rewatches|grants).*期望.*实际/);
  }
  for (const sequence of [['confirmed', 'grant'], ['save-failed', 'confirmed', 'grant'], ['confirmed', 'grant', 'save-failed']]) {
    rejects([point], [paid, { ...recovered, sequence }], /result.*sequence.*期望.*save-failed.*实际/);
  }
  const settlements = new Map();
  assertRewardRun('工具栏', second, { ...retry, source: 'injected' }, settlements);
  assert.throws(() => assertRewardSettlements(settlements), /工具栏.*grants.*期望.*实际 0/);
  assertRewardRun('结果页', first, recovered, settlements);
  assertRewardSettlements(settlements);
  assert.throws(() => assertRewardRun('重复回调', first, recovered, settlements), /重复回调.*grants.*期望.*实际 2/);
});

/** 两个页面分别请求同一结算，只有第一个请求使原任务产生一次增量。 */
function rewardFixture() {
  const benefit = { id: 'batch', type: 'quota', operation: 'add', value: 1 };
  const first = placement('rewarded', { id: 'result', stateId: 'done', benefit });
  const second = { ...first, id: 'toolbar', stateId: 'browse' };
  const paid = run('result', 'completed', { confirmed: true, settlementId: 'task1', requestId: 'r1',
    grantedTo: 'task1', grants: 1, base: 4, total: 5, sequence: ['confirmed', 'grant'] });
  const retry = run('toolbar', 'completed', { confirmed: true, settlementId: 'task1', requestId: 'r2', grants: 0 });
  const cancel = run('result', 'cancelled', { source: 'injected', confirmed: false, grants: 0, baseKept: true });
  const noFill = { ...cancel, placementId: 'toolbar', event: 'no-fill' };
  return { first, second, paid, retry, cancel, noFill };
}

test('跨组跨状态按业务结算累计，换请求号或重复回调不增加额度，新任务可独立入账', () => {
  const { first, second, paid, retry, cancel, noFill } = rewardFixture();
  const observations = [
    { stateId: 'done', placementRuns: [paid, cancel, { ...paid, settlementId: 'task2', grantedTo: 'task2' }] },
    { stateId: 'browse', placementRuns: [retry, retry, noFill] },
  ];
  assertPlacementObservations([first, second], observations);
  observations[1].placementRuns.push({ ...paid, placementId: 'toolbar', requestId: 'r3' });
  assert.throws(() => assertPlacementObservations([first, second], observations), /toolbar.*grants.*期望.*task1.*实际 2/);
  const service = { ...first, stateId: undefined };
  rejects([service], [paid, paid, cancel], /result.*grants.*期望.*实际 2/);
  rejects([service], [{ ...paid, grants: 0, sequence: ['confirmed'] }, cancel], /result.*grants.*期望.*实际 0/);
  rejects([service], [{ ...paid, grantedTo: 'task2' }, cancel], /result.*grantedTo.*期望 task1.*实际 "task2"/);
  rejects([service], [paid, { ...paid, source: 'injected', grants: 0, sequence: ['confirmed'] }, cancel], /grants.*期望.*实际 0/);
  assertPlacementObservations([service], [{ placementRuns: [paid, { ...paid, source: 'injected' }, cancel] }]);
});

test('激励只在有效确认后入账一次，取消及未发放的回调顺序与计数一致', () => {
  const { first, paid, cancel } = rewardFixture();
  const point = { ...first, stateId: undefined };
  for (const sequence of [undefined, 'confirmed', ['confirmed', null, 'grant'], ['grant'], ['grant', 'confirmed'],
    ['confirmed', 'grant', 'confirmed', 'grant']]) {
    rejects([point], [{ ...paid, sequence }, cancel], /result.*sequence.*期望.*实际/);
  }
  const replay = { ...paid, grants: 0, sequence: ['confirmed'] };
  const late = { ...paid, sequence: ['confirmed', 'grant', 'confirmed'] };
  assertPlacementObservations([point], [{ placementRuns: [late, replay, { ...cancel, sequence: ['cancelled'] }] }]);
  rejects([point], [late, { ...replay, sequence: ['completed'] }, cancel], /result.*sequence.*期望.*confirmed.*实际/);
  rejects([point], [late, { ...cancel, sequence: ['confirmed'] }], /result.*sequence.*期望.*confirmed.*实际/);
  rejects([point], [late, { ...cancel, sequence: ['cancelled', 'grant'] }], /result.*sequence.*期望.*grant.*实际/);
});

/** 单独释放预加载回调，核对未就绪的触发没有被保留到就绪后执行。 */
test('激励未就绪须立即返回且迟到加载不补播，只计入异常覆盖', () => {
  const { first, paid, cancel } = rewardFixture();
  const point = { ...first, stateId: undefined };
  const skipped = { ...cancel, event: 'not-ready', ready: false, shows: 0, sequence: ['trigger', 'returned', 'loaded'] };
  assertPlacementObservations([point], [{ placementRuns: [paid, skipped] }]);
  const repeated = { ...skipped, source: 'live', sequence: [...skipped.sequence, 'loaded'] };
  const live = { ...point, delivery: 'live' };
  assertPlacementObservations([live], [{ placementRuns: [{ ...paid, source: 'live' }, repeated] }]);
  rejects([live], [repeated], /result.*placementRuns.*期望 live 正常路径/);
  for (const sequence of [undefined, ['trigger', 'returned'], ['trigger', 'loaded', 'returned'],
    ['trigger', 'queued', 'returned', 'loaded'], ['trigger', 'returned', 'queued', 'loaded'],
    ['trigger', 'returned', 'loaded', 'show'], ['trigger', 'returned', 'loaded', 'returned']]) {
    rejects([point], [paid, { ...skipped, sequence }], /result.*sequence.*期望.*实际/);
  }
  for (const patch of [{ ready: true }, { shows: 1 }, { confirmed: true }, { grants: 1 }, { baseKept: false }]) {
    rejects([point], [paid, { ...skipped, ...patch }], /result.*(ready|shows|confirmed|grants|baseKept).*期望.*实际/);
  }
});

test('取消、未完成、无填充、超时、过期与未获确认均保留基础结果，成功按本项目权益核算', () => {
  const { first, paid, cancel } = rewardFixture();
  const service = { ...first, stateId: undefined };
  for (const event of ['incomplete', 'cancelled', 'no-fill', 'failed', 'timeout', 'expired', 'completed']) {
    const invalid = { ...cancel, event };
    assertPlacementObservations([service], [{ placementRuns: [paid, invalid] }]);
    rejects([service], [paid, { ...invalid, grants: 1 }], /result.*grants.*期望 0.*实际 1/);
    rejects([service], [paid, { ...invalid, baseKept: false }], /result.*baseKept.*期望 true.*实际 false/);
  }
  rejects([service], [paid, { ...cancel, confirmed: true }], /confirmed.*期望 false.*实际 true/);
  rejects([service], [{ ...paid, settlementId: ' ' }, cancel], /settlementId.*期望.*实际/);
  const triple = { ...service, benefit: { ...first.benefit, operation: 'multiply', value: 3 } };
  rejects([triple], [paid, cancel], /result.*total.*期望 12.*实际 5/);
  assertPlacementObservations([triple], [{ placementRuns: [{ ...paid, total: 12 }, cancel] }]);
  const unlock = { ...service, benefit: { id: 'theme', type: 'appearance', operation: 'unlock' } };
  assertPlacementObservations([unlock], [{ placementRuns: [{ ...paid, base: undefined, total: undefined }, cancel] }]);
});

test('插页按项目次数与冷却共同判断，未就绪、互斥、不可达不展示，关闭及超时最多继续一次', () => {
  const ad = placement('interstitial', { frequency: { threshold: 7, cooldownMs: 1730 } });
  const closed = run('interstitial', 'closed', { count: 7, elapsedMs: 1730, reachable: true, conflict: false,
    ready: true, taskValid: true, shows: 1, navigations: 1, sequence: ['closed', 'navigate'] });
  for (const patch of [{ count: 6 }, { elapsedMs: 1729 }, { reachable: false, navigations: 0 }, { conflict: true }, { ready: false }]) {
    const skipped = { ...closed, event: 'skipped', shows: 0,
      sequence: patch.reachable === false ? ['skipped'] : ['skipped', 'navigate'], ...patch };
    assertPlacementObservations([ad], [{ placementRuns: [closed, skipped] }]);
    rejects([ad], [closed, { ...skipped, shows: 1 }], /interstitial.*shows.*期望 0.*实际 1/);
  }
  for (const event of ['closed', 'timeout', 'failed']) {
    const stale = { ...closed, event, taskValid: false, navigations: 0, sequence: [event] };
    assertPlacementObservations([ad], [{ placementRuns: [closed, stale] }]);
    rejects([ad], [closed, { ...stale, navigations: 1 }], /interstitial.*navigations.*期望 0.*实际 1/);
    rejects([ad], [closed, { ...closed, event, navigations: 2 }], /interstitial.*navigations.*期望 1.*实际 2/);
  }
  rejects([ad], [{ ...closed, elapsedMs: '1730' }], /interstitial.*elapsedMs.*期望.*实际/);
  rejects([ad], [{ ...closed, shows: 2 }], /interstitial.*shows.*期望 1.*实际 2/);
  rejects([ad], [{ ...closed, event: 'skipped', shows: 0 }], /interstitial.*event.*期望 closed.*实际/);
  const unlimited = { ...closed, count: undefined, elapsedMs: undefined };
  const timeout = { ...unlimited, event: 'timeout', sequence: ['timeout', 'navigate'] };
  assertPlacementObservations([placement('interstitial')], [{ placementRuns: [unlimited, timeout] }]);
});

test('插页须由本次终态触发唯一导航，允许迟到的结束回调，原任务失效时不能跳转', () => {
  const ad = placement('interstitial');
  const closed = run(ad.id, 'closed', { ready: true, conflict: false, reachable: true, taskValid: true,
    shows: 1, navigations: 1, sequence: ['closed', 'navigate', 'closed'] });
  const stale = { ...closed, taskValid: false, navigations: 0, sequence: undefined };
  assertPlacementObservations([ad], [{ placementRuns: [closed, stale] }]);
  rejects([ad], [closed, { ...stale, sequence: ['closed', 'navigate'] }], /interstitial.*sequence.*期望.*navigate.*实际/);
  for (const event of ['closed', 'failed', 'timeout', 'skipped']) {
    const current = { ...closed, event, ready: event !== 'skipped', shows: event === 'skipped' ? 0 : 1 };
    const late = { ...current, sequence: [event, 'navigate', 'closed', 'timeout'] };
    assertPlacementObservations([ad], [{ placementRuns: [closed, stale, late] }]);
    const wrong = event === 'closed' ? 'timeout' : 'closed';
    for (const sequence of [undefined, [event], ['navigate', event], [wrong, 'navigate', event], [event, 'navigate', 'navigate']]) {
      rejects([ad], [closed, stale, { ...current, sequence }], /interstitial.*sequence.*期望.*实际/);
    }
  }
});

test('插页实际展示上限与触发阈值分别计数，不把已完成任务数当展示数', () => {
  const ad = placement('interstitial', { frequency: { threshold: 7, limit: 2 } });
  const last = run(ad.id, 'closed', { count: 7, shownBefore: 1, reachable: true, conflict: false,
    ready: true, taskValid: true, shows: 1, navigations: 1, sequence: ['closed', 'navigate'] });
  const capped = { ...last, count: 8, shownBefore: 2, event: 'skipped', shows: 0, sequence: ['skipped', 'navigate'] };
  assertPlacementObservations([ad], [{ placementRuns: [last, capped] }]);
  rejects([ad], [last, { ...last, shownBefore: 2 }], /interstitial.*shows.*期望 0.*实际 1/);
  rejects([ad], [last, { ...capped, shownBefore: undefined }], /interstitial.*shownBefore.*期望.*实际 缺失/);
  rejects([ad], [last, { ...last, count: 6, shownBefore: 0 }], /interstitial.*shows.*期望 0.*实际 1/);
});

test('同任务发起或取消激励后不接插页，跨组累计展示和导航，独立任务与数据源互不混计', () => {
  const { first, paid, cancel } = rewardFixture();
  const points = [{ ...first, stateId: undefined }, placement('interstitial')];
  const confirmed = { ...paid, taskId: 'A' };
  const cancelled = { ...cancel, taskId: 'B', source: 'simulated' };
  const closed = run('interstitial', 'closed', { taskId: 'C', ready: true, reachable: true,
    conflict: false, taskValid: true, shows: 1, navigations: 1, sequence: ['closed', 'navigate'] });
  const skipped = { ...closed, taskId: 'B', event: 'skipped', conflict: true, shows: 0, sequence: ['skipped', 'navigate'] };
  const independent = { ...closed, taskId: 'A', source: 'injected' };
  const runs = [closed, skipped, confirmed, cancelled];
  assertPlacementObservations(points, [{ placementRuns: [closed, skipped] }, { placementRuns: [confirmed, cancelled, independent] }]);
  rejects(points, [paid, ...runs], /result.*taskId.*期望.*实际 缺失/);
  rejects(points, [...runs, { ...closed, taskId: undefined }], /interstitial.*taskId.*期望.*实际 缺失/);
  rejects(points, [...runs, { ...closed, taskId: 'A' }], /interstitial.*任务 A.*conflict.*期望.*实际 false/);
  rejects(points, [{ ...closed, taskId: 'B' }, cancelled], /interstitial.*任务 B.*conflict.*期望.*实际 false/);
  rejects(points, [...runs, closed], /interstitial.*任务 C.*shows.*期望.*实际 2/);
  rejects(points, [...runs, skipped], /interstitial.*任务 B.*navigations.*期望.*实际 2/);
  const other = { ...points[1], channel: '另一渠道' };
  assertPlacementObservations([points[0], other], [{ placementRuns: [paid, cancel, { ...closed, taskId: undefined }, skipped] }]);
});

/** 复用横幅正常加载与离页时的最终状态。 */
function bannerRuns() {
  const loaded = run('banner', 'loaded', { mounted: true, space: true, staleMounts: 0, overlap: false });
  return [loaded, { ...loaded, event: 'leave', mounted: false }];
}

test('横幅离页、旋转、键盘弹起或失去资格时不产生过期挂载或遮挡', () => {
  const banner = placement('banner');
  const [loaded, left] = bannerRuns();
  for (const event of ['leave', 'resize', 'keyboard', 'ineligible', 'fullscreen']) {
    const hidden = { ...left, event, space: false };
    assertPlacementObservations([banner], [{ placementRuns: [loaded, hidden] }]);
    rejects([banner], [loaded, { ...hidden, mounted: true }], /banner.*mounted.*期望 false.*实际 true/);
    rejects([banner], [loaded, { ...hidden, staleMounts: 1 }], /banner.*staleMounts.*期望 0.*实际 1/);
    rejects([banner], [loaded, { ...hidden, overlap: true }], /banner.*overlap.*期望 false.*实际 true/);
  }
  assertPlacementObservations([banner], [{ placementRuns: [loaded, { ...loaded, event: 'resize' }] }]);
});

test('购买和恢复后撤下并拦截承诺范围内的全部入口，按同渠道过滤，全部去广告包括自愿激励', () => {
  const { first, paid, cancel } = rewardFixture();
  const ads = [placement('banner'), { ...first, stateId: undefined }, placement('banner', { id: 'other', channel: '另一渠道' })];
  const runs = [...bannerRuns(), paid, cancel, ...bannerRuns().map(row => ({ ...row, placementId: 'other' })),
    run('purchase', 'pending', { entitled: false })];
  const member = placement('purchase', { removesAds: ['banner'] });
  const removed = { placementId: 'banner', mounted: false, requests: 0 };
  for (const event of ['purchased', 'restored']) {
    const active = run('purchase', event, { entitled: true, adChecks: [removed] });
    assertAdRemoval('跨页面', member, active, ads.values());
    assert.throws(() => assertAdRemoval('跨页面', member, active, [...ads, placement('banner', { id: 'catalog' })]),
      /跨页面.*adChecks.*期望.*catalog.*实际/);
    assertPlacementObservations([...ads, member], [{ placementRuns: [...runs, active] }]);
    const all = [...ads, { ...member, removesAds: 'all' }];
    rejects(all, [...runs, active], /purchase.*adChecks.*期望.*result.*实际/);
    const complete = { ...active, adChecks: [removed, { ...removed, placementId: 'result' }] };
    assertPlacementObservations(all, [{ placementRuns: [...runs, complete] }]);
    for (const patch of [{ mounted: true }, { requests: 1 }]) {
      const leak = { ...active, adChecks: [{ ...removed, ...patch }] };
      rejects([...ads, member], [...runs, leak], /purchase.*adChecks.*banner.*期望.*实际/);
    }
  }
});

test('永久权益购买、恢复或已有资格后不重新售卖，不将消耗品当永久权益', () => {
  const item = placement('purchase', { product: { kind: 'permanent' } });
  const cancelled = run(item.id, 'cancelled', { entitled: false });
  for (const event of ['purchased', 'restored', 'owned']) {
    const active = run(item.id, event, { entitled: true, resaleOffered: false, repurchases: 0 });
    assertPlacementObservations([item], [{ placementRuns: [active, cancelled] }]);
    assert.equal(assertPurchaseRun('跨页永久权益', item, active, [item]), true);
    assert.throws(() => assertPurchaseRun('跨页永久权益', item, { ...active, repurchases: 1 }, [item]),
      /跨页永久权益.*repurchases.*期望 0.*实际 1/);
    rejects([item], [cancelled, { ...active, resaleOffered: true }], /purchase.*resaleOffered.*期望 false.*实际 true/);
    rejects([item], [cancelled, { ...active, repurchases: 1 }], /purchase.*repurchases.*期望 0.*实际 1/);
  }
  const consumable = { ...item, product: { kind: 'consumable' } };
  assertPlacementObservations([consumable], [{ placementRuns: [run(item.id, 'purchased', { entitled: true }), cancelled] }]);
});

test('付费下载按资格观察，不要求广告、虚构奖励或价格', () => {
  const paid = placement('paid-download');
  const owned = run(paid.id, 'owned', { entitled: true });
  const unknown = run(paid.id, 'unverified', { entitled: false });
  assertPlacementObservations([paid], [{ placementRuns: [owned, unknown] }]);
  rejects([paid], [owned, { ...unknown, entitled: true }], /paid-download.*entitled.*期望 false.*实际 true/);
});
