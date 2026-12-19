import { WorkflowError } from './io.mjs';

/** 给每个反例保留运行报告中的行号和字段，便于对照该行绑定的实际输出。 */
function mismatch(label, field, expected, actual) {
  throw new WorkflowError(`${label}.${field} 期望 ${expected}，实际 ${JSON.stringify(actual) ?? '缺失'}`);
}

/** 数值和布尔值必须是实际测量类型，不能把字符串或缺项当作零。 */
function expect(label, row, field, ...allowed) {
  if (!allowed.includes(row[field])) mismatch(label, field, allowed.join(' 或 '), row[field]);
}

/** 计数和毫秒间隔允许从零开始。 */
function count(label, row, field) {
  if (!Number.isSafeInteger(row[field]) || row[field] < 0) mismatch(label, field, '非负整数', row[field]);
  return row[field];
}

/** 以日志里的首次有效回调核对动作顺序。迟到的回调可重复，实际入账或导航不可重复。 */
function checkSequence(label, run, action) {
  const { sequence } = run;
  const reward = action === 'grant';
  const actions = reward ? run.grants : run.navigations;
  if (!actions && sequence === undefined) return;
  if (!Array.isArray(sequence) || sequence.some(event => typeof event !== 'string' || !event.trim())) {
    mismatch(label, 'sequence', '按时间排列的事件字符串数组', sequence);
  }
  if (sequence.filter(event => event === action).length !== actions) {
    mismatch(label, 'sequence', `${action} 出现 ${actions} 次`, sequence);
  }
  if (reward && sequence.includes('confirmed') !== run.confirmed) {
    mismatch(label, 'sequence', run.confirmed ? '包含 confirmed' : '不包含 confirmed', sequence);
  }
  if (!actions) return;
  const before = reward ? 'confirmed' : run.event;
  const start = sequence.indexOf(before);
  const end = sequence.indexOf(action);
  if (start < 0 || start >= end) mismatch(label, 'sequence', `${before} 早于 ${action}`, sequence);
  if (reward && run.event === 'save-retried') {
    const failure = sequence.indexOf('save-failed');
    if (failure <= start || failure >= end) mismatch(label, 'sequence', 'confirmed → save-failed → grant', sequence);
  }
}

/** 仅对量化权益核算实际合计，给浮点运算保留舍入误差。 */
function checkTotal(label, run, benefit) {
  if (!['multiply', 'add'].includes(benefit.operation)) return;
  if (!Number.isFinite(run.base)) mismatch(label, 'base', '实际基数', run.base);
  const expected = benefit.operation === 'multiply' ? run.base * benefit.value : run.base + benefit.value;
  if (!Number.isFinite(expected) || !Number.isFinite(run.total) ||
      Math.abs(run.total - expected) > Number.EPSILON * Math.max(1, Math.abs(expected))) {
    mismatch(label, 'total', expected, run.total);
  }
}

/** 模块与跨页集成共用业务结算身份，请求号和入口不能重置上限，注入样本不能为真实样本补账。 */
export function rewardSettlementKey(placement, run) {
  return JSON.stringify([placement.channel, run.source, placement.benefit.id, run.settlementId]);
}

/** 校验有效确认和实际入账。重试、重复回调、跨入口请求均使用原任务的同一结算身份。 */
export function assertRewardRun(label, placement, run, settlements) {
  expect(label, run, 'event', 'completed', 'save-retried', 'not-ready', 'incomplete', 'cancelled', 'no-fill', 'failed', 'timeout', 'expired');
  expect(label, run, 'confirmed', true, false);
  const retried = run.event === 'save-retried';
  if (retried) {
    // 从收到有效确认到最终落账统计整个写入过程，不能通过再次观看恢复保存。
    expect(label, run, 'confirmed', true);
    expect(label, run, 'rewatches', 0);
    expect(label, run, 'grants', 1);
    if (count(label, run, 'writeAttempts') < 2) mismatch(label, 'writeAttempts', '至少 2 次', run.writeAttempts);
  } else if (run.event !== 'completed') expect(label, run, 'confirmed', false);
  if (run.confirmed) expect(label, run, 'grants', 0, 1);
  else expect(label, run, 'grants', 0);
  checkSequence(label, run, 'grant');
  if (run.event === 'not-ready') {
    expect(label, run, 'ready', false);
    expect(label, run, 'shows', 0);
    // 未就绪时必须同步返回。随后只允许迟到的加载通知，排队或补播均使本次观察无效。
    const { sequence } = run;
    if (sequence?.[0] !== 'trigger' || sequence[1] !== 'returned' || sequence[2] !== 'loaded' ||
        sequence.slice(3).some(event => event !== 'loaded')) {
      mismatch(label, 'sequence', 'trigger → returned → loaded（仅 loaded 可重复）', sequence);
    }
  }
  if (!run.confirmed) {
    expect(label, run, 'baseKept', true);
    return false;
  }
  if (typeof run.settlementId !== 'string' || !run.settlementId.trim() || run.settlementId !== run.settlementId.trim()) {
    mismatch(label, 'settlementId', '原任务的业务结算标识', run.settlementId);
  }
  const key = rewardSettlementKey(placement, run);
  const settlement = settlements.get(key) ?? { label, grants: 0 };
  settlement.grants += run.grants;
  if (settlement.grants > 1) mismatch(label, 'grants', `结算 ${run.settlementId} 合计 1`, settlement.grants);
  settlements.set(key, settlement);
  if (run.grants) {
    expect(label, run, 'grantedTo', run.settlementId);
    checkTotal(label, run, placement.benefit);
  }
  return !retried;
}

/** 全部入口收集完再核对最终入账，避免依赖不同页面回传观察的顺序。 */
export function assertRewardSettlements(settlements) {
  for (const { label, grants } of settlements.values()) {
    if (grants !== 1) mismatch(label, 'grants', '已确认结算合计 1', grants);
  }
}

/** 资格取触发前的条件，原任务是否有效取回调时的状态，两者不能混用。 */
function checkInterstitial(label, { frequency = {} }, run) {
  for (const name of ['reachable', 'conflict', 'ready', 'taskValid']) expect(label, run, name, true, false);
  const enough = !frequency.threshold || count(label, run, 'count') >= frequency.threshold;
  // 阈值统计触发事件，上限统计本次决策前同一频控范围内的实际展示。
  const belowLimit = !frequency.limit || count(label, run, 'shownBefore') < frequency.limit;
  const cooled = !frequency.cooldownMs || count(label, run, 'elapsedMs') >= frequency.cooldownMs;
  const eligible = enough && belowLimit && cooled && run.reachable && !run.conflict && run.ready;
  if (!eligible) {
    expect(label, run, 'shows', 0);
    expect(label, run, 'event', 'skipped');
  } else {
    expect(label, run, 'event', 'closed', 'failed', 'timeout');
    // 失败或超时可能发生在展示之前，也可能发生在展示之后。
    if (run.event === 'closed') expect(label, run, 'shows', 1);
    else expect(label, run, 'shows', 0, 1);
  }
  expect(label, run, 'navigations', run.reachable && run.taskValid ? 1 : 0);
  checkSequence(label, run, 'navigate');
  return run.event === 'closed' && run.taskValid;
}

/** 组和状态的观察顺序并非事件时间顺序。同一任务发起过激励，即使取消，也不能再自动接插页。 */
function recordTask(tasks, placements, placement, run, label) {
  const { channel, format } = placement;
  if (!['rewarded', 'interstitial'].includes(format)) return;
  const other = format === 'rewarded' ? 'interstitial' : 'rewarded';
  // 注入可覆盖任一接入方式。没有互斥形式时，仍可主动提供任务标识来检查跨回调次数。
  if (run.taskId === undefined && !placements.some(point => point.channel === channel &&
      point.format === other && (point.delivery === run.source || run.source === 'injected'))) return;
  if (typeof run.taskId !== 'string' || !run.taskId.trim() || run.taskId !== run.taskId.trim()) {
    mismatch(label, 'taskId', '同一业务任务的非空标识，不含首尾空格', run.taskId);
  }
  const key = JSON.stringify([channel, run.source, run.taskId]);
  const task = tasks.get(key) ?? { shows: 0, navigations: 0 };
  tasks.set(key, task);
  if (format === 'rewarded') task.rewarded = true;
  else {
    task.shows += run.shows;
    task.navigations += run.navigations;
    const path = label + ' 任务 ' + run.taskId;
    if (task.shows > 1) mismatch(path, 'shows', '累计最多 1', task.shows);
    if (task.navigations > 1) mismatch(path, 'navigations', '累计最多 1', task.navigations);
    if (!run.conflict) task.unblocked = path;
  }
  if (task.rewarded && task.unblocked) mismatch(task.unblocked, 'conflict', '已发起激励，须为 true', false);
}

/** 核对生命周期内的过期挂载和最终挂载状态，避免短暂遮挡被最后一帧掩盖。 */
function checkBanner(label, run) {
  expect(label, run, 'event', 'loaded', 'leave', 'resize', 'keyboard', 'ineligible', 'fullscreen', 'failed', 'no-fill');
  expect(label, run, 'staleMounts', 0);
  expect(label, run, 'overlap', false);
  if (['loaded', 'resize', 'keyboard'].includes(run.event)) {
    expect(label, run, 'space', true, false);
    if (run.space && run.event !== 'loaded') {
      // 尺寸变化后可以等待新请求，也可以按新布局重新挂载。
      expect(label, run, 'mounted', true, false);
      return false;
    }
  }
  const loaded = run.event === 'loaded' && run.space;
  expect(label, run, 'mounted', loaded);
  return loaded;
}

/** 逐入口检查切页后的撤下和请求拦截，模块与集成回归分别传入此次覆盖的点位。 */
export function assertAdRemoval(label, placement, run, placements) {
  const scope = placement.removesAds;
  if (!scope) return;
  const pending = new Set();
  for (const ad of placements) {
    if (ad.channel !== placement.channel || ['purchase', 'paid-download'].includes(ad.format)) continue;
    if (scope === 'all' || scope.includes(ad.format)) pending.add(ad.id);
  }
  if (!pending.size && run.adChecks === undefined) return;
  if (!Array.isArray(run.adChecks)) mismatch(label, 'adChecks', [...pending].join('、'), run.adChecks);
  for (const [index, check] of run.adChecks.entries()) {
    const path = `${label}.adChecks[${index}]`;
    if (!pending.delete(check?.placementId)) mismatch(path, 'placementId', '范围内未核对的广告点位', check?.placementId);
    expect(path + ' 点位 ' + check.placementId, check, 'mounted', false);
    expect(path + ' 点位 ' + check.placementId, check, 'requests', 0);
  }
  if (pending.size) mismatch(label, 'adChecks', '覆盖 ' + [...pending].join('、'), run.adChecks);
}

/** 仅检查本次资格结果，不要求填造价格、赠送次数或无关的广告信息。 */
export function assertPurchaseRun(label, placement, run, placements) {
  const events = placement.format === 'paid-download'
    ? ['owned', 'restored', 'not-owned', 'unverified']
    : ['purchased', 'restored', 'owned', 'cancelled', 'pending', 'expired', 'failed', 'unverified'];
  expect(label, run, 'event', ...events);
  const entitled = ['purchased', 'restored', 'owned'].includes(run.event);
  expect(label, run, 'entitled', entitled);
  if (entitled && placement.product?.kind === 'permanent') {
    // 首次支付不计入重复购买，检查资格确认后再次进入商品入口时的状态和新交易。
    expect(label, run, 'resaleOffered', false);
    expect(label, run, 'repurchases', 0);
  }
  if (entitled) assertAdRemoval(label, placement, run, placements);
  return entitled;
}

/** 返回本次是否为正常路径。项目扩展的广告形式只核对展示次数与主流程。 */
function checkRun(label, placement, run, placements, settlements) {
  switch (placement.format) {
    case 'rewarded': return assertRewardRun(label, placement, run, settlements);
    case 'interstitial': return checkInterstitial(label, placement, run);
    case 'banner': return checkBanner(label, run);
    case 'paid-download':
    case 'purchase': return assertPurchaseRun(label, placement, run, placements);
    default:
      expect(label, run, 'event', 'shown', 'skipped', 'no-fill', 'failed', 'timeout');
      expect(label, run, 'shows', run.event === 'shown' ? 1 : 0);
      expect(label, run, 'continued', true);
      return run.event === 'shown';
  }
}

/** 在已核实组、状态和独立 PASS 输出的观察上，按 V1 启用点位汇总正常与适用异常。 */
export function assertPlacementObservations(placements, observations) {
  // 未启用点位时普通组观察无需扩展，但仍要拦截报告中凭空出现的商业入口。
  placements ??= [];
  const byId = new Map(placements.map(item => [item.id, item]));
  const normal = new Set();
  const exceptions = new Set();
  const settlements = new Map();
  const tasks = new Map();
  for (const [i, row] of observations.entries()) {
    if (row.placementRuns === undefined) continue;
    const path = `V3 observations[${i}]`;
    if (!Array.isArray(row.placementRuns)) mismatch(path, 'placementRuns', '数组', row.placementRuns);
    for (const [j, run] of row.placementRuns.entries()) {
      const label = `${path}.placementRuns[${j}] 点位 ${run?.placementId ?? '缺失'}`;
      const placement = byId.get(run?.placementId);
      if (!placement) mismatch(label, 'placementId', 'V1 已启用点位', run?.placementId);
      if (placement.stateId !== undefined) expect(label, row, 'stateId', placement.stateId);
      expect(label, run, 'source', placement.delivery, 'injected');
      const success = checkRun(label, placement, run, placements, settlements);
      recordTask(tasks, placements, placement, run, label);
      if (!success) exceptions.add(placement.id);
      else if (run.source === placement.delivery) normal.add(placement.id);
    }
  }
  assertRewardSettlements(settlements);
  for (const { id, delivery } of placements) {
    const label = 'V3 点位 ' + id;
    if (!normal.has(id)) mismatch(label, 'placementRuns', delivery + ' 正常路径', undefined);
    if (!exceptions.has(id)) mismatch(label, 'placementRuns', '一条适用异常路径', undefined);
  }
}
