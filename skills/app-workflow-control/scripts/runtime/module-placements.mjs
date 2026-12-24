import { isDeepStrictEqual } from 'node:util';
import { checkControlGroup, compareControlCopy, controlCopy, derivePresentation, displaysTerm, meaningful } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { existsSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { getWorkChannels, getWorkMonetization } from './work-source.mjs';
import { assertCompactControls } from './compact-controls.mjs';
import { assertMonetizationAssessment } from './monetization-assessment.mjs';

/** 业务自定义的广告形式使用产品表中的原名。购买和商店资格有单独的兑现路径。 */
const purchases = new Set(['purchase', 'paid-download']);

/** 只校验已启用的业务点，指向具体点位、缺失字段和修正位置。 */
function details(record, keys, label) {
  for (const key of keys) {
    const value = record?.[key];
    if (!meaningful(value) || /^(?:-|待定|待确认|待补充|无)$/u.test(value.trim())) {
      throw new WorkflowError(`${label}.${key} 实际为 ${JSON.stringify(value) ?? '缺失'}，须填写具体约定`);
    }
  }
}

/** 以已复核的真实选择为准。独立增量没有项目卡片时，仍须有本轮明确的需求依据。 */
function assertScope(work, plan, point, label) {
  const bound = getWorkMonetization(work);
  const scope = getWorkChannels(work);
  const commercial = purchases.has(point.format);
  const mode = bound ?? plan.monetization?.mode;
  if (!bound && (work.gameProjectRef || work.productProjectRef)) {
    // 冻结后的制图、历史读回可只持有方案引用；实际送审、冻结时必须先完成项目复核。
    if ((work.visual?.stage ?? work.moduleStage) !== 'V1') return;
    throw new WorkflowError(label + ' 缺少本次已核验的阶段 2 盈利决定');
  }
  if (!bound) details(plan.monetization, ['basis'], label + ' 的独立增量盈利依据 monetization');
  const allowed = commercial ? (point.format === 'purchase' ? ['iap', 'hybrid'] : ['paid-download', 'hybrid']) : ['ads', 'hybrid'];
  if (!allowed.includes(mode)) throw new WorkflowError(`${label} 的 ${point.format} 与已选模式 ${mode ?? '未决'} 冲突，须先核对产品决定`);
  if (!scope) return;
  const channel = scope.get(point.channel);
  if (!channel) throw new WorkflowError(`${label}.channel 实际为 ${point.channel}，期望产品范围内的 ${[...scope.keys()].join('、')}`);
  if (commercial) return;
  const expected = channel.formats.get(point.format);
  if (!channel.ads || expected !== point.delivery) {
    const choice = { deferred: '暂缓', inapplicable: '不适用' }[expected] ?? expected ?? '未评估';
    throw new WorkflowError(`${label} ${point.channel} 的 ${point.format} 实际为 ${point.delivery}，阶段 2 为 ${choice}，请修正点位或复审产品规格`);
  }
}

/** 上限与插页触发阈值是不同概念。没有数值限制时记录依据，不补默认次数或时长。 */
function assertFrequency(rule, label) {
  details(rule, ['event', 'scope', 'reset'], label);
  for (const key of ['limit', 'threshold', 'cooldownMs']) {
    if (rule[key] === undefined) continue;
    if (!Number.isSafeInteger(rule[key]) || rule[key] < (key === 'cooldownMs' ? 0 : 1)) {
      throw new WorkflowError(`${label}.${key} 实际为 ${rule[key]}，期望${key === 'cooldownMs' ? '非负毫秒数' : '正整数'}`);
    }
  }
  if (rule.cooldownMs) details(rule, ['cooldownFrom'], label);
  if (!rule.limit && !rule.threshold && !rule.cooldownMs) details(rule, ['reason'], label);
}

/** 同一份权益在不同入口共享发放身份和上限，展示、重试及请求号不能重置额度。 */
export function assertSharedBenefits(placements) {
  const seen = new Map();
  for (const point of placements) {
    const { benefit, frequency } = point;
    if (!benefit) continue;
    const key = JSON.stringify([point.channel, benefit.id]);
    const previous = seen.get(key);
    if (previous) {
      for (const field of ['type', 'operation', 'value', 'unit', 'duration', 'owner', 'dedupeKey']) {
        if (benefit[field] !== previous.benefit[field]) throw new WorkflowError(
          `点位 ${point.id} 与 ${previous.id} 共用权益 ${benefit.id}，benefit.${field} 实际为 ${benefit[field]}，期望 ${previous.benefit[field]}`);
      }
      if (frequency && previous.frequency) {
        for (const field of ['event', 'scope', 'limit', 'reset']) {
          if (frequency[field] !== previous.frequency[field]) throw new WorkflowError(
            `点位 ${point.id} 与 ${previous.id} 共用权益 ${benefit.id}，frequency.${field} 实际为 ${frequency[field]}，期望 ${previous.frequency[field]}`);
        }
      }
    }
    if (!previous || !previous.frequency) seen.set(key, point);
  }
}

/** 价格来自商品配置。已购资格的检查不能变成应用内第二次售卖。 */
function assertPurchase(point, label) {
  const { product, removesAds } = point;
  details(product, ['id', 'restore'], label + '.product');
  if (point.format === 'paid-download') details(product, ['eligibilitySource'], label + '.product');
  else {
    details(product, ['priceSource'], label + '.product');
    if (!['consumable', 'permanent', 'subscription'].includes(product.kind)) {
      throw new WorkflowError(label + '.product.kind 须区分消耗品、永久功能或订阅');
    }
    if (product.kind === 'subscription') details(product, ['period'], label + '.product');
  }
  if (removesAds === 'all') details(point, ['alternative'], label + ' 全部去广告后的替代权益');
  else if (removesAds !== undefined && (!Array.isArray(removesAds) || !removesAds.length ||
      new Set(removesAds).size !== removesAds.length || removesAds.some(format => !meaningful(format) || purchases.has(format)))) {
    throw new WorkflowError(label + '.removesAds 须为 all 或已承诺移除的广告形式数组');
  }
}

/** 状态与触发功能须同时可达，不能分别从两条流程中拼出一个入口。 */
function onSameFlow(plan, functionId, stateId) {
  return Array.isArray(plan.rules?.flows) && plan.rules.flows.some(flow =>
    Array.isArray(flow?.functionIds) && flow.functionIds.includes(functionId)
    && Array.isArray(flow.stateIds) && flow.stateIds.includes(stateId));
}

/** 功能条目提供来源需求、触发、成功结果和验收命令，点位仅补充该分支特有的事实。 */
function assertPoint(plan, work, point, index, points, states, functions) {
  const label = `V1 placements[${index}] 点位 ${point?.id ?? '缺失'}`;
  details(point, ['id', 'format', 'channel', 'functionId', 'eligibility', 'fallback', 'exceptionCase'], label);
  if (point.id !== point.id.trim() || points.has(point.id)) throw new WorkflowError(label + ' 的 id 重复或含首尾空格');
  points.set(point.id, point);
  if (!['simulated', 'live'].includes(point.delivery)) throw new WorkflowError(label + '.delivery 期望 simulated 或 live');
  assertScope(work, plan, point, label);
  const entry = functions.get(point.functionId);
  if (!entry) throw new WorkflowError(label + ' 未关联可达的 function 条目 ' + point.functionId);
  details(entry, ['requirementId', 'trigger', 'resolution', 'acceptance', 'command'], label + ' 关联的 function ' + entry.id);
  if (work.visual || point.stateId !== undefined) {
    if (!states.has(point.stateId)) throw new WorkflowError(label + '.stateId 未关联本模块的状态 ' + point.stateId);
    if (work.visual && !onSameFlow(plan, entry.id, point.stateId)) {
      throw new WorkflowError(label + ' 的功能和出现状态须同属一条已登记流程');
    }
  }
  const purchase = purchases.has(point.format);
  if (work.visual) {
    details(point, ['visibleWhen', 'conflicts'], label);
  }
  if (!purchase && (work.visual || point.frequency !== undefined)) assertFrequency(point.frequency, label + '.frequency');
  if (!purchase && point.removesAds !== undefined) throw new WorkflowError(label + ' 不能将广告展示本身作为去广告购买');
  if (purchase) assertPurchase(point, label);
  if (point.format === 'rewarded' || purchase) {
    const { benefit } = point;
    details(benefit, ['id', 'type', 'owner', 'duration', 'dedupeKey'], label + '.benefit');
    if (/^(?:request[ _.\-]?id|请求(?:编号|号|ID))$/iu.test(benefit.dedupeKey.trim())) {
      throw new WorkflowError(label + '.benefit.dedupeKey 不能只用请求编号，须绑定原任务的业务结算');
    }
    const multiple = benefit.operation === 'multiply';
    if (multiple || benefit.operation === 'add') {
      details(benefit, ['unit'], label + '.benefit');
      if (!Number.isFinite(benefit.value) || benefit.value <= (multiple ? 1 : 0)) {
        throw new WorkflowError(`${label}.benefit.value 实际为 ${benefit.value}，期望${multiple ? '大于 1 的倍率' : '正增量'}`);
      }
    } else if (!['unlock', 'access'].includes(benefit.operation) || benefit.value !== undefined) {
      throw new WorkflowError(label + '.benefit.operation 期望 multiply、add、unlock 或 access，非数值权益不填 value');
    }
  } else {
    if (point.benefit !== undefined) throw new WorkflowError(label + ' 非激励广告无奖励，请移除 benefit');
    details(point, ['destination'], label);
    if (point.format === 'interstitial') details(point, ['reachableWhen'], label);
    if (work.visual && point.format === 'banner') details(point.banner, ['mount', 'collapse', 'unmount', 'resize'], label + '.banner');
  }
}

/** 从 V1 提取制图必需的字段，避免把发放方、频控、渠道备注或验收命令发给制图工具。 */
export function plannedControls(plan) {
  const points = new Map((plan.placements ?? []).map(point => [point.id, point]));
  return (plan.controls ?? []).map(control => {
    const { id, stateId, placementId, baseVisible, semantic, accessibleName, exception, compactGroup, interactive } = control;
    const point = points.get(placementId);
    const condition = point ? (purchases.has(point.format) ? 'purchase' : 'ad') : control.condition;
    const benefit = point?.benefit ?? control.benefit;
    const presentation = derivePresentation(semantic, control.presentation, benefit);
    // 简报独立持有已签数据，防止编辑原方案时嵌套数组联动改写此前的出稿依据。
    const fields = { id, stateId, placementId, condition, baseVisible, semantic, presentation, accessibleName, exception, compactGroup, interactive,
      benefit: benefit && { type: benefit.type, operation: benefit.operation, ...(benefit.value !== undefined && { value: benefit.value }) },
    };
    return structuredClone(Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)));
  });
}

/** 同一项目的共享表达按用途、语境和语言分别命名。比对模板而非瞬时数据，不把库存变化当作风格冲突。 */
export function assertSharedPresentation(plans) {
  const seen = new Map();
  for (const plan of plans) for (const spec of plannedControls(plan)) {
    const { sharedKey, action, object } = spec.semantic ?? {};
    if (!sharedKey) continue;
    const identity = (plan.objectId ?? '当前模块') + '/' + spec.stateId + '/' + spec.id;
    const template = { action, object, condition: spec.condition ?? 'ordinary', presentation: spec.presentation };
    const prior = seen.get(sharedKey);
    if (prior && !isDeepStrictEqual(template, prior.template)) {
      throw new WorkflowError('共享表达 ' + sharedKey + ' 在 ' + prior.identity + ' 与 ' + identity + ' 的语义、条件或 presentation 不一致');
    }
    seen.set(sharedKey, { identity, template });
  }
}

/** 只对控件本身核对条件、权益和文案，页面中无关的同名操作与帮助文本仍可独立呈现。 */
function assertControls(plan, work, points, states) {
  if (plan.controls?.length && !work.visual) throw new WorkflowError('无界面服务不登记 controls，交由实际显示入口核对');
  const keys = new Set();
  const assigned = new Set();
  const elements = new Set(plan.entries.filter(row => row.kind === 'element').map(row => row.id));
  const covered = new Set();
  for (const row of plan.controls ?? []) {
    const label = 'V1 控件 ' + (row?.id ?? '缺失');
    details(row, ['id', 'stateId', 'accessibleName'], label);
    if (row.compactGroup !== undefined && (!meaningful(row.compactGroup) || row.compactGroup !== row.compactGroup.trim())) {
      throw new WorkflowError(label + ' 的 compactGroup 须为有效的同尺寸组名');
    }
    if (!elements.has(row.id)) throw new WorkflowError(label + ' 未关联同名 element 显示要素');
    if (row.visibleText !== undefined || row.iconMeaning !== undefined) throw new WorkflowError(label + ' 只在 presentation 登记 icons、visibleText');
    covered.add(row.id);
    if (row.interactive !== undefined && typeof row.interactive !== 'boolean') throw new WorkflowError(label + '.interactive 须为布尔值');
    const key = JSON.stringify([row.stateId, row.id]);
    if (!states.has(row.stateId) || keys.has(key)) throw new WorkflowError(label + ' 的 stateId 未登记或同状态重复 ' + row.stateId);
    keys.add(key);
    const point = points.get(row.placementId);
    if (row.placementId === undefined) {
      if (['ad', 'purchase'].includes(row.condition)) throw new WorkflowError(label + ' 的商业条件缺少 placementId');
      continue;
    }
    if (!point) throw new WorkflowError(label + ' 未绑定启用点位 ' + row.placementId);
    // 同一按钮可在差异状态中继续出现，不能用仅在其他状态出现的按钮代替真实触发入口。
    if (point.stateId !== row.stateId && !onSameFlow(plan, point.functionId, row.stateId)) {
      throw new WorkflowError(label + ' 的差异状态未关联点位 ' + point.id + ' 的功能');
    }
    if (row.benefit !== undefined || row.condition !== undefined) throw new WorkflowError(label + ' 须直接引用点位的条件和权益，不能重复定义 condition 或 benefit');
    if (point.format === 'purchase') {
      const { price, period, kind } = point.product;
      const values = row.presentation?.visibleText;
      const location = label + ' 点位 ' + point.id + ' 的 visibleText 实际 ' + JSON.stringify(values);
      if (!displaysTerm(values, price)) {
        throw new WorkflowError(location + '，须按 product.priceSource 显示实际价格 product.price，期望 ' + (price ?? '填写渠道价格'));
      }
      if (kind === 'subscription' && !displaysTerm(values, period)) {
        throw new WorkflowError(location + '，期望显示订阅周期 ' + period);
      }
    }
    if (point.stateId === row.stateId && row.interactive !== false) assigned.add(row.placementId);
  }
  if (work.visual) for (const point of points.values()) {
    if (['rewarded', 'purchase'].includes(point.format) && !assigned.has(point.id)) {
      throw new WorkflowError('V1 点位 ' + point.id + ' 缺少同一状态的 controls 入口');
    }
  }
  // 同一份要素清单覆盖普通页面和商业入口。纯装饰、容器外壳没有独立信息，不凭名称猜测用途。
  if (work.visual) for (const entry of plan.entries) {
    if (entry.kind !== 'element') continue;
    if (entry.control === false && covered.has(entry.id)) throw new WorkflowError('V1 ' + entry.id + ' 已登记 controls，不能标为非控件');
    if (!covered.has(entry.id) && entry.control !== false && entry.assembly !== 'dynamic-container') {
      throw new WorkflowError('V1 显示要素 ' + entry.id + ' 缺少 controls，纯装饰或结构节点须标明 control: false');
    }
  }
  const issues = [];
  const specs = plannedControls(plan);
  for (const spec of specs) controlCopy(spec, issues);
  checkControlGroup(specs, issues);
  if (issues.length) throw new WorkflowError('V1 controls ' + issues.join('；'));
  assertSharedPresentation([plan]);
}

/** 即使没有控件或点位，已选商业模式的模块也要说明评估结果。 */
export function assertPlacementPlan(work, plan) {
  // 纯业务方案无须生成控件规格，仍按当前项目和负责模块检查漏报。
  if (plan.placements === undefined && plan.controls === undefined &&
      !(work.visual && Array.isArray(plan.entries) && plan.entries.some(row => row?.kind === 'element'))) {
    return assertMonetizationAssessment(work, plan, new Map());
  }
  for (const key of ['placements', 'controls']) {
    if (plan[key] !== undefined && !Array.isArray(plan[key])) throw new WorkflowError('V1 ' + key + ' 必须为数组');
  }
  if (!Array.isArray(plan.entries) || plan.entries.some(entry => !entry)) throw new WorkflowError('V1 点位须对应实际方案条目 entries');
  const entries = plan.entries;
  const states = new Set(entries.filter(entry => entry.kind === 'state').map(entry => entry.id));
  const functions = new Map(entries.filter(entry => entry.kind === 'function').map(entry => [entry.id, entry]));
  const points = new Map();
  for (const [index, point] of (plan.placements ?? []).entries()) assertPoint(plan, work, point, index, points, states, functions);
  assertSharedBenefits(points.values());
  assertControls(plan, work, points, states);
  assertMonetizationAssessment(work, plan, points);
}

/** 同版已定稿页面共用表达和权益。并行规划中尚未落稿的页面留到其送审及最终集成再查。 */
export function assertPlacementPeers(repo, work, plan, production) {
  if ((work.visual?.stage ?? work.moduleStage) !== 'V1') return;
  const current = (plan.placements ?? []).filter(point => point.benefit);
  if (!current.length && !plan.controls?.some(row => row.semantic?.sharedKey)) return;
  const paths = new Set([
    ...(production?.scope.versionVisual?.workItemPaths ?? []),
    ...(work.productionDependencies ?? []).map(item => item.workItemRef.path),
    ...(work.visual?.functionDependencies ?? []).map(item => dependencyPath(repo, item.workItemRef.path)),
  ]);
  for (const path of paths) {
    if (!existsSync(repoPath(repo, path).absolute)) continue;
    const peer = readJson(repo, path, '共享权益来源');
    const ref = peer.visual?.modulePlanRef ?? peer.modulePlanRef;
    if (!ref || !peer.modulePlanDecisionRef || peer.workItemId === work.workItemId || peer.stack !== work.stack
        || peer.projectId !== work.projectId || (peer.visual && peer.visual.objectId === work.visual?.objectId)) continue;
    const other = readJson(repo, productionIdentity(repo, ref, '已确认的共享权益方案'), '共享权益方案');
    assertSharedPresentation([other, plan]);
    const shared = (other.placements ?? []).filter(row => current.some(point =>
      point.channel === row.channel && point.benefit.id === row.benefit?.id));
    assertSharedBenefits([...shared, ...current]);
  }
}

/** 按组和状态回读实际控件。只有可操作项要求命中区域，纯状态显示不能附加点击行为。 */
export function assertControlObservations(plan, observations, data, languages = []) {
  if (!plan?.controls?.length) {
    // 空清单也要核对，避免省略 V1 登记后在运行时偷偷添加普通控件。
    for (const [i, row] of observations.entries()) {
      if (row.controls === undefined || (Array.isArray(row.controls) && !row.controls.length)) continue;
      const extra = row.controls?.[0];
      throw new WorkflowError('V3 observations[' + i + '] 控件 ' + (extra?.id ?? '缺失') +
        (extra?.placementId ? ' 的点位 ' + extra.placementId : '') + ' 未在 V1 controls 登记');
    }
    return;
  }
  const specs = plannedControls(plan);
  const pending = new Map(specs.map((spec, index) => [JSON.stringify([spec.stateId, spec.id]), { spec, input: plan.controls[index] }]));
  const displayGroups = new Set(data.groups.filter(group => ['ui', 'hud', 'world'].includes(group.kind)).map(group => group.id));
  const viewport = data.visualTarget?.viewport;
  const issues = [];
  checkControlGroup(specs, issues);
  for (const [i, row] of observations.entries()) {
    if (row.controls === undefined) continue;
    const label = 'V3 observations[' + i + '].controls';
    if (!Array.isArray(row.controls) || !displayGroups.has(row.groupId)) throw new WorkflowError(label + ' 须为显示组的实测控件数组');
    for (const actual of row.controls) {
      const key = JSON.stringify([row.stateId, actual?.id]);
      const entry = pending.get(key);
      if (!entry) throw new WorkflowError(label + ' 控件 ' + actual?.id + ' 重复或不属于状态 ' + row.stateId);
      pending.delete(key);
      const { spec, input } = entry;
      compareControlCopy(spec, actual, label, issues);
      if (actual.stateFeedback !== spec.presentation?.stateFeedback) {
        issues.push(label + ' 控件 ' + spec.id + ' 的 stateFeedback 与 presentation 不一致，期望 ' + spec.presentation?.stateFeedback);
      }
      // 直接原生实现可能没有 V2.2 拆解，仍须从本组当前状态回读图标素材，不能只上报语义。
      if (spec.condition === 'ad' && spec.benefit && (!meaningful(actual.iconArtTarget)
          || !row.art?.some(item => item.kind === 'asset' && item.target === actual.iconArtTarget))) {
        issues.push(label + ' 激励控件 ' + spec.id + ' 的 iconArtTarget 须指向同组同状态 art 中实际使用的广告图标素材');
      }
      if (actual.visible !== true) issues.push(label + ' 控件 ' + spec.id + ' 在 ' + row.stateId + ' 应可见');
      const rect = actual.hitBounds;
      if (input.interactive === false) {
        if (rect !== undefined) issues.push(label + ' 非交互控件 ' + spec.id + ' 不应有 hitBounds');
      } else if (![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite)
          || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
          || (viewport && (rect.x + rect.width > viewport.width || rect.y + rect.height > viewport.height))) {
        issues.push(label + ' 控件 ' + spec.id + ' 的 hitBounds 实际 ' + JSON.stringify(rect) + '，期望视口内有效点击范围');
      }
    }
  }
  for (const { spec } of pending.values()) compareControlCopy(spec, undefined, 'V3 observations.controls', issues);
  if (issues.length) throw new WorkflowError(issues.join('；'));
  assertCompactControls(specs, data, observations, languages);
}
