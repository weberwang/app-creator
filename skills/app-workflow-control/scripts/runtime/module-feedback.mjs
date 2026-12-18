import { GAME_STACKS } from './constants.mjs';
import { hasDraftMarker } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { requireText } from './validation.mjs';

/** 强度从持续状态到里程碑排列，连锁上限不得低于单次强度。 */
const levels = ['L0', 'L1', 'L2', 'L3', 'L4', 'L5'];
/** 只有会影响实际观察的通道单独登记，不按通道复制游戏事件。 */
const channels = new Set(['visual', 'motion', 'particle', 'camera', 'audio', 'haptic', 'text']);
/** 设计阶段只选行为风险，静音和减少动态等条件由实际生产通道推导。 */
const risks = new Set(['rapid', 'chain', 'reject', 'interrupt', 'overlap', 'restore']);
/** 允许在同一份运行报告中补测其他已知风险，未知名称不能抵消缺项。 */
const scenarios = new Set([...risks, 'reduced', 'silent', 'no-haptic']);
/** 复用沿用已有责任组，独立显示层只生产自己的界面或 HUD 反馈。 */
const owners = ['world', 'hud', 'ui', 'logic'];
/** 分开表示业务结果与系统诊断，纯玩法反馈不必产生独立提示。 */
const noticeRoutes = new Map([['none', undefined], ['business', 'toast'], ['decision', 'popup'],
  ['technical', 'silent'], ['background', 'silent']]);

/** 普通应用、探索稿和纯扩关继续执行原有业务或数据检查。 */
function feedbackModule(work) {
  return GAME_STACKS.includes(work.stack) && work.visual?.designIntent !== 'proposal'
    && ['SCENE', 'DISPLAY_LAYER', 'PAGE'].includes(work.workItemType);
}

/** 拒绝占位说明，是否符合实际玩法仍由设计审阅和试玩判断。 */
function concrete(value, label) {
  requireText(value, label);
  if (/^(?:待定|待确认|待补充|待填写|无|不需要|无需反馈|默认|沿用默认效果|同上|略|TODO|TBD|N\/?A|<[^>]*>)[。.!！\s]*$/i.test(value.trim())) {
    throw new WorkflowError(label + ' 须填写具体内容，不能使用占位说明');
  }
}

/** 固定交接字段，避免把拼错的风险或复用来源当作未声明。 */
function fields(row, names, label) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new WorkflowError(label + ' 必须是对象');
  const extra = Object.keys(row).filter(key => !names.includes(key));
  if (extra.length) throw new WorkflowError(label + ' 包含未知或不适用字段 ' + extra.join('、'));
}

/** 一项事件可以解释多个真实影响，风险和通道也都只列一次。 */
function selections(values, allowed, label, allowEmpty = false) {
  if (!Array.isArray(values) || (!allowEmpty && !values.length) || new Set(values).size !== values.length
    || values.some(value => !allowed.has(value))) throw new WorkflowError(label + ' 须为不重复的有效选项数组');
}

/** 回读冻结方案只提取事件与功能的归属，防止追溯来源时递归打开整棵宿主依赖树。 */
function frozenCases(plan) {
  const cases = new Map();
  for (const entry of plan?.entries ?? []) {
    if (entry.kind !== 'function') continue;
    for (const row of entry.design?.feedbackCases ?? []) {
      if (cases.has(row.event)) throw new WorkflowError('冻结的 V1 反馈事件重复 ' + row.event);
      cases.set(row.event, { ...row, functionId: entry.id });
    }
  }
  return cases;
}

/** 只接受本层宿主或工作项已经声明的依赖，不能借用工程内任意一份事件清单。 */
function assertSourcePeer(repo, work, source, peer, data) {
  const host = work.workItemType === 'DISPLAY_LAYER' && work.visual?.hostId
    && work.visual.hostId === peer?.visual?.objectId;
  const paths = [
    ...(work.productionDependencies ?? []).map(item => item.workItemRef.path),
    ...(work.visual?.functionDependencies ?? []).map(item => dependencyPath(repo, item.workItemRef.path)),
    work.visual?.reuse?.sourceWorkItemRef?.path,
  ];
  if (!peer?.workItemId || peer.workItemId === work.workItemId || peer.stack !== work.stack
    || !work.projectId || peer.projectId !== work.projectId
    || (!host && !paths.some(path => path && fileIdentityKey(repo, path) === fileIdentityKey(repo, source.workItemPath)))) {
    throw new WorkflowError('反馈复用来源必须是同项目同栈的真实宿主或已声明的依赖');
  }
  const ref = peer.productionGroupsRef;
  if (!ref?.path || ref.sha256 !== source.groupsRef.sha256
    || peer.invalidatedRefs?.some(row => row?.path && fileIdentityKey(repo, row.path) === fileIdentityKey(repo, ref.path))
    || fileIdentityKey(repo, ref.path) !== fileIdentityKey(repo, source.groupsRef.path)) {
    throw new WorkflowError('反馈复用来源与当前工作项的冻结生产分组不匹配 ' + source.event);
  }
  const planRef = peer.visual?.modulePlanRef ?? peer.modulePlanRef;
  if (data?.workItemId !== peer.workItemId || !planRef?.path || !data.modulePlanRef?.path
    || planRef.sha256 !== data.modulePlanRef.sha256
    || peer.invalidatedRefs?.some(row => row?.path && fileIdentityKey(repo, row.path) === fileIdentityKey(repo, planRef.path))
    || fileIdentityKey(repo, planRef.path) !== fileIdentityKey(repo, data.modulePlanRef.path)) {
    throw new WorkflowError('反馈复用分组不属于指定工作项的当前 V1 方案');
  }
  const plan = readJson(repo, productionIdentity(repo, planRef, '反馈复用来源方案'));
  if (plan?.workItemId !== peer.workItemId || plan.objectId !== peer.visual?.objectId || !Array.isArray(plan.entries)) {
    throw new WorkflowError('反馈复用来源方案与宿主身份不匹配');
  }
  return frozenCases(plan);
}

/** 先收齐新事件再解析复用，允许前向引用，但不接受循环、二次转引或过期分组。 */
function assertReuse(work, item, cases, { repo, historical }, cache) {
  const { source } = item;
  fields(source, ['event', 'workItemPath', 'groupsRef'], '反馈复用来源 source');
  concrete(source.event, '反馈复用来源事件');
  if (source.workItemPath === undefined && source.groupsRef === undefined) {
    if (cases.get(source.event)?.mode !== 'new') throw new WorkflowError('本模块反馈复用须直接引用已登记的新增事件 ' + source.event);
    if (cases.get(source.event).notice !== item.notice) throw new WorkflowError('复用不能改变原事件的提示分流');
    return;
  }
  requireText(source.workItemPath, '反馈复用来源 workItemPath');
  if (!repo || !source.groupsRef?.path) throw new WorkflowError('跨模块反馈复用须绑定工作项和冻结生产分组 groupsRef');
  const key = JSON.stringify([source.workItemPath, source.groupsRef.path, source.groupsRef.sha256]);
  if (!cache.has(key)) {
    const data = readJson(repo, productionIdentity(repo, source.groupsRef, '反馈复用来源分组'));
    // 归档回读以当时冻结的分组为准，允许宿主在后续版本已经切换到新一轮生产。
    const origin = historical ? undefined
      : assertSourcePeer(repo, work, source, readJson(repo, source.workItemPath, '反馈复用工作项'), data);
    if (data?.schemaVersion !== '1.0' || !data.workItemId || data.workItemId === work.workItemId || !Array.isArray(data.groups)) {
      throw new WorkflowError('反馈复用分组须来自其他工作项');
    }
    // 大型 HUD 可能多次消费同一宿主，按来源分组只建一次索引并保留重复计数。
    const events = new Map();
    for (const group of data.groups) {
      if (!owners.includes(group?.kind) || !Array.isArray(group.feedbackEvents)) continue;
      for (const row of group.feedbackEvents) {
        const expected = origin?.get(row?.event);
        if (origin && (expected?.mode !== 'new' || expected.functionId !== row.functionId)) {
          throw new WorkflowError('反馈复用来源事件未绑定原 V1 功能 ' + row?.event);
        }
        if (row?.event && row.functionId) events.set(row.event, events.has(row.event) ? null : row);
      }
    }
    cache.set(key, events);
  }
  const original = cache.get(key).get(source.event);
  if (!original) throw new WorkflowError('反馈复用来源缺少唯一的已生产事件 ' + source.event);
  if (original.delivery !== noticeRoutes.get(item.notice)) throw new WorkflowError('复用不能改变宿主的提示分流');
}

/** 在 V1 确定是否需要面向玩家的提示。静默故障与其造成的业务结果须拆开记录。 */
function assertNoticePlan(row, label) {
  if (!noticeRoutes.has(row.notice)) throw new WorkflowError(label + ' 须用 notice 明确提示类别');
  const route = noticeRoutes.get(row.notice);
  if (route === 'silent' && row.mode !== 'none') throw new WorkflowError(label + ' 技术错误和后台失败只能静默处理');
  if (route === 'toast' || route === 'popup') {
    if (row.mode === 'none' || typeof row.messageKey !== 'string' || !row.messageKey.trim() || row.messageKey.trim() !== row.messageKey) {
      throw new WorkflowError(label + ' 玩家提示须绑定本地化 messageKey，不能免做');
    }
  } else if (row.messageKey !== undefined) throw new WorkflowError(label + ' 无提示事件不得绑定提示文案');
}

/** V1 将玩家可感知的结果逐项映射到新增、复用或无需额外反馈的决定，供 V2 反向核对。 */
export function assertFeedbackPlan(work, plan, options = {}) {
  const cases = new Map();
  const entries = Array.isArray(plan?.entries) ? plan.entries : [];
  const functions = entries.filter(row => row?.kind === 'function');
  if (!feedbackModule(work)) {
    if (functions.some(row => row.design?.feedbackCases !== undefined)) throw new WorkflowError('仅正式游戏显示模块登记 feedbackCases');
    return cases;
  }
  if (!functions.length) throw new WorkflowError('游戏反馈须绑定 V1 功能和 design.feedbackCases');
  const keys = new Set(entries.map(row => row?.kind + ':' + row?.id));
  for (const { id, design } of functions) {
    const label = 'V1 功能 ' + id + ' 的 design.feedbackCases';
    if (!Array.isArray(design?.feedbackCases) || !design.feedbackCases.length) throw new WorkflowError(label + ' 须逐项说明关键结果');
    concrete(design.feedback, 'V1 功能 ' + id + ' 的 design.feedback');
    const targets = new Set((Array.isArray(design.impacts) ? design.impacts : [])
      .filter(row => ['state', 'transition', 'step', 'progress'].includes(row?.kind))
      .map(row => row.kind + ':' + row.id));
    if (!targets.size || [...targets].some(key => !keys.has(key))) throw new WorkflowError(label + ' 须对应真实的 design.impacts 结果');
    const remaining = new Set(targets);
    for (const row of design.feedbackCases) {
      concrete(row?.event, label + ' 事件名');
      if (row.event.trim() !== row.event || cases.has(row.event)) throw new WorkflowError(label + ' 事件名重复或含首尾空格 ' + row.event);
      concrete(row.trigger, label + ' 触发条件');
      selections(row.targets, targets, label + ' 的 targets');
      for (const key of row.targets) remaining.delete(key);
      if (!['new', 'reuse', 'none'].includes(row.mode)) throw new WorkflowError(label + ' 的 mode 须为 new、reuse 或 none');
      assertNoticePlan(row, label);
      const names = ['event', 'trigger', 'targets', 'mode', 'notice', 'messageKey'];
      if (row.mode !== 'new') {
        names.push('reason');
        concrete(row.reason, label + ' 的复用或免做依据 reason');
      }
      if (row.mode === 'reuse') names.push('source');
      if (row.mode !== 'none') {
        names.push('checks');
        if (row.mode === 'new' || row.checks !== undefined) selections(row.checks, risks, label + ' 的 checks', true);
      }
      fields(row, names, label);
      cases.set(row.event, { ...row, functionId: id });
    }
    if (remaining.size) throw new WorkflowError(label + ' 遗漏影响结果 ' + [...remaining].join('、'));
  }
  const cache = new Map();
  for (const row of cases.values()) if (row.mode === 'reuse') assertReuse(work, row, cases, options, cache);
  return cases;
}

/** 高频事件必须说明并发与复位，连锁还须给出升级方式和封顶强度。 */
function assertRepeat(event, checks, label) {
  const repeat = event.repeat;
  if (repeat === undefined && !checks.includes('rapid') && !checks.includes('chain')) return;
  fields(repeat, ['policy', 'maxConcurrent', 'windowMs', 'reset', 'escalation', 'maxLevel'], label + ' repeat');
  if (!['merge', 'throttle', 'replace', 'stack', 'queue'].includes(repeat.policy)
    || !Number.isSafeInteger(repeat.maxConcurrent) || repeat.maxConcurrent < 1) {
    throw new WorkflowError(label + ' repeat 须指定有效的 policy 和正整数 maxConcurrent');
  }
  const windowed = ['merge', 'throttle'].includes(repeat.policy);
  if ((windowed || repeat.windowMs !== undefined)
    && (!Number.isFinite(repeat.windowMs) || repeat.windowMs < 0 || (windowed && !repeat.windowMs))) {
    throw new WorkflowError(label + ' windowMs 不得为负，合并或限频须提供正数时间窗');
  }
  concrete(repeat.reset, label + ' repeat.reset');
  if (checks.includes('chain') || repeat.escalation !== undefined || repeat.maxLevel !== undefined) {
    concrete(repeat.escalation, label + ' 连锁升级 escalation');
    if (levels.indexOf(repeat.maxLevel) < levels.indexOf(event.level)) throw new WorkflowError(label + ' 连锁上限 maxLevel 不得低于单次强度');
  }
}

/** V2 只让真实责任组交接新增事件，不以一条笼统的豁免覆盖未生产的结果。 */
export function assertGameFeedback(work, plan, data, options = {}) {
  const cases = assertFeedbackPlan(work, plan, options);
  const events = new Set();
  for (const group of data.groups) {
    if (group.feedbackEvents === undefined) continue;
    if (!feedbackModule(work) || !owners.includes(group.kind)
      || (work.workItemType === 'DISPLAY_LAYER' && !['ui', 'hud'].includes(group.kind))) {
      throw new WorkflowError('游戏手感和表现反馈须归属玩法、HUD、界面或逻辑组，独立显示层只使用 ui 或 hud');
    }
    if (!Array.isArray(group.feedbackEvents) || !group.feedbackEvents.length) throw new WorkflowError('feedbackEvents 须为非空的游戏事件清单');
    for (const row of group.feedbackEvents) {
      const label = group.id + ' 反馈事件 ' + (row?.event ?? '');
      const text = ['event', 'functionId', 'gameFeel', 'juice', 'fallback', 'timing', 'stop'];
      fields(row, [...text, 'level', 'channels', 'repeat', 'delivery'], label);
      for (const name of text) concrete(row[name], label + ' ' + name);
      const expected = cases.get(row.event);
      if (expected?.mode !== 'new' || expected.functionId !== row.functionId) throw new WorkflowError(label + ' 未绑定 V1 功能的新增事件 ' + row.functionId);
      if (events.has(row.event)) throw new WorkflowError('一个反馈事件只能归属一个生产组 ' + row.event);
      if (!levels.includes(row.level)) throw new WorkflowError(label + ' 的 level 必须是 L0 至 L5');
      selections(row.channels, channels, label + ' 的 channels');
      if (row.delivery !== noticeRoutes.get(expected.notice)) throw new WorkflowError(label + ' delivery 与 V1 提示分流不符');
      // 独立提示由统一服务控制并发，普通游戏手感的合并、限频和排队策略不可套用。
      if (row.delivery) {
        if (!row.channels.includes('text') || row.repeat !== undefined) {
          throw new WorkflowError(label + ' 玩家提示须含 text 通道，由显示层控制并发，禁止 repeat');
        }
      } else assertRepeat(row, expected.checks, label);
      events.add(row.event);
    }
  }
  const missing = [...cases.values()].filter(row => row.mode === 'new' && !events.has(row.event));
  if (missing.length) throw new WorkflowError('V2 遗漏 V1 反馈事件 ' + missing.map(row => row.event).join('、'));
  if (data.noFeedbackReason !== undefined) {
    if (!feedbackModule(work) || events.size) throw new WorkflowError('已交接游戏反馈事件或非游戏模块不能填 noFeedbackReason');
    concrete(data.noFeedbackReason, '沿用或无需新增游戏反馈的依据 noFeedbackReason');
  } else if (feedbackModule(work) && work.workItemType === 'SCENE' && !events.size) {
    throw new WorkflowError('V2 游戏场景须按关键事件交接 Game Feel 与 Juice，纯静态或完全沿用时填写 noFeedbackReason');
  }
}

/** 风险以冻结方案和实际使用的通道为准，卡片、执行提示和运行验收共用这一份推导。 */
export function feedbackScenarios(event, checks = []) {
  const required = new Set(checks);
  if (event.repeat) required.add('rapid');
  if (event.repeat?.escalation) required.add('chain');
  if (event.channels.some(name => ['motion', 'particle', 'camera'].includes(name))) required.add('reduced');
  if (event.channels.includes('audio')) required.add('silent');
  if (event.channels.includes('haptic')) required.add('no-haptic');
  return [...required];
}

/** 本地复用沿实际组依赖回查来源，跨工作项的来源已在读取生产分组时验签。 */
function consumesFeedback(groups, id, source, bindings, layer) {
  const kind = groups.get(id)?.kind;
  if (!(layer ? ['ui', 'hud'] : owners).includes(kind)) return false;
  if (source.workItemPath) return true;
  const origin = bindings.get(source.event);
  if (!origin) return false;
  const pending = new Set([id]);
  for (const current of pending) {
    if (current === origin) return true;
    for (const dependency of groups.get(current)?.dependsOn ?? []) pending.add(dependency);
  }
  return false;
}

/** 分类和实际去向是主约束，文本检查用于拦截误标成业务结果的常见原始诊断。 */
export function assertPlayerNotice(text, key, label) {
  concrete(text, label + ' 文案');
  if (hasDraftMarker(text)) throw new WorkflowError(label + ' 须使用正式方案文案');
  const diagnostic = /\b(?:HTTP(?:\/\d(?:\.\d)?)?\s*[:：]?\s*[45]\d\d|\w*(?:Exception|Error)\b|SDK\b|E(?:CONNRESET|TIMEDOUT|CONNREFUSED|NOTFOUND)\b)/iu;
  const detail = /\bat\s+\S+\s*\(.+:\d+|堆栈|技术错误|系统异常|系统错误|错误码|https?:\/\/|(?:^|\s)\/api\/|^(?:[45]\d\d|0x[0-9a-f]+)$/iu;
  if (text.trim() === key || diagnostic.test(text) || detail.test(text.trim())) {
    throw new WorkflowError(label + ' 不得展示系统技术错误或原始诊断');
  }
}

/** 逐事件核对提示去向和消费行，不能用其他状态的一次正确输出掩盖漏报。 */
function assertNoticeObservations(cases, observations, groups) {
  const missing = new Set([...cases.values()].filter(item => noticeRoutes.get(item.notice)).map(item => item.event));
  for (const row of observations) {
    if (row.notices !== undefined && !Array.isArray(row.notices)) throw new WorkflowError('V3 notices 必须是提示采样数组');
    const triggered = new Set([...(row.feedbackEvents ?? []),
      ...(row.feedbackChecks ?? []).filter(check => check.scenario === 'reuse').map(check => check.event)]
      .filter(event => noticeRoutes.get(cases.get(event)?.notice)));
    const seen = new Set();
    for (const sample of row.notices ?? []) {
      const event = sample?.event;
      const item = cases.get(event);
      const route = noticeRoutes.get(item?.notice);
      if (!route || route !== sample.delivery || seen.has(event)) throw new WorkflowError('V3 提示重复或分流错误 ' + event);
      seen.add(event);
      const label = 'V3 提示 ' + event;
      if (route === 'silent') {
        fields(sample, ['event', 'delivery', 'outputCount'], label);
        if (sample.outputCount !== 0 || !owners.includes(groups.get(row.groupId)?.kind)) {
          throw new WorkflowError(label + ' 技术错误或后台失败须在实际消费者验证零提示');
        }
      } else {
        fields(sample, ['event', 'delivery', 'messageKey', 'text'], label);
        if (!triggered.delete(event) || sample.messageKey !== item.messageKey) throw new WorkflowError(label + ' 未绑定实际消费或文案键');
        assertPlayerNotice(sample.text, item.messageKey, label);
      }
      missing.delete(event);
    }
    if (triggered.size) throw new WorkflowError('V3 当前消费行缺少 notices 分流采样 ' + [...triggered].join('、'));
  }
  if (missing.size) throw new WorkflowError('V3 缺少 notices 分流采样 ' + [...missing].join('、'));
}

/** V3 单次结果和风险场景都借用原有观察行的真实消费者、状态与独立运行输出。 */
export function assertFeedbackObservations(plan, observations, modulePlan) {
  const cases = frozenCases(modulePlan);
  const groups = new Map(plan.groups.map(group => [group.id, group]));
  const bindings = new Map();
  const pending = new Map();
  for (const group of plan.groups) {
    for (const row of group.feedbackEvents ?? []) {
      const item = cases.get(row.event);
      if (item?.mode !== 'new' || item.functionId !== row.functionId) throw new WorkflowError('V3 反馈事件未绑定冻结的 V1 功能 ' + row.event);
      bindings.set(row.event, group.id);
      pending.set(row.event, new Set(feedbackScenarios(row, item.checks)));
    }
  }
  // 宿主拥有原始效果，本层只需要证明实际消费了一次，不重新生产或冒领宿主的事件。
  for (const item of cases.values()) {
    if (item.mode === 'reuse') pending.set(item.event, new Set(['reuse', ...(item.checks ?? [])]));
  }
  const remaining = new Set(bindings.keys());
  for (const row of observations) {
    if (row.feedbackEvents !== undefined) {
      if (!Array.isArray(row.feedbackEvents) || new Set(row.feedbackEvents).size !== row.feedbackEvents.length) {
        throw new WorkflowError('V3 观察中的 feedbackEvents 须为不重复的事件名数组');
      }
      for (const event of row.feedbackEvents) {
        if (!bindings.has(event) || bindings.get(event) !== row.groupId) throw new WorkflowError('V3 反馈事件与生产组不匹配 ' + event);
        remaining.delete(event);
      }
    }
    if (row.feedbackChecks === undefined) continue;
    if (!Array.isArray(row.feedbackChecks) || !row.feedbackChecks.length) throw new WorkflowError('V3 feedbackChecks 须为非空场景观察数组');
    const seen = new Set();
    for (const check of row.feedbackChecks) {
      fields(check, ['event', 'scenario', 'action', 'result'], 'V3 feedbackChecks');
      const { event, scenario } = check;
      const item = cases.get(event);
      const reuse = item?.mode === 'reuse';
      if (!pending.has(event) || (reuse ? !consumesFeedback(groups, row.groupId, item.source, bindings, modulePlan.hostId)
        : bindings.get(event) !== row.groupId)) {
        throw new WorkflowError('V3 反馈检查与事件或消费组不匹配 ' + event);
      }
      if (!scenarios.has(scenario) && !(reuse && scenario === 'reuse')) {
        throw new WorkflowError('V3 反馈检查场景无效 ' + scenario);
      }
      const key = JSON.stringify([event, scenario]);
      if (seen.has(key)) throw new WorkflowError('V3 同一观察中的反馈检查重复 ' + event + ' ' + scenario);
      seen.add(key);
      concrete(check.action, 'V3 反馈检查 action');
      concrete(check.result, 'V3 反馈检查 result');
      pending.get(event).delete(scenario);
    }
  }
  if (remaining.size) throw new WorkflowError('V3 缺少反馈事件的实际运行观察 ' + [...remaining].join('、'));
  const gaps = [...pending].flatMap(([event, checks]) => [...checks].map(name => event + ' ' + name));
  if (gaps.length) throw new WorkflowError('V3 缺少反馈场景的实际运行观察 feedbackChecks ' + gaps.join('、'));
  if (cases.size) assertNoticeObservations(cases, observations, groups);
}

/** 只为实际游戏模块主动安排手感和反馈，扩关按事件密度和节奏变化定向回归。 */
export function feedbackGuidance(work, stage, level) {
  if (!GAME_STACKS.includes(work.stack) || work.visual?.designIntent === 'proposal') return;
  if (level?.kind === 'content') {
    if (stage === 'V2' || stage === 'V3') return '扩关复用既有操作手感与表现反馈。节奏或事件密度变化时，回归高频响应、遮挡和清理。';
    return;
  }
  if (!feedbackModule(work)) return;
  const layer = work.workItemType === 'DISPLAY_LAYER';
  return {
    V1: '按 skills/app-feedback/SKILL.md 从输入、接触、状态、资源、可用性、连续、情绪和异常恢复梳理行为链。用 design.feedback 说明玩家感知，在 design.feedbackCases 覆盖每个关键结果，标明新增、复用或无需额外反馈的依据与风险。'
      + '每个结果用 notice 区分 none、business、decision、technical、background，玩家提示绑定 messageKey。' + (layer ? '区分本层与宿主的责任。' : ''),
    V2: '主动按 skills/app-feedback/SKILL.md 制作 Game Feel（操作手感）与 Juice（表现反馈）。在所属组 feedbackEvents 逐项对齐 V1 新增事件，确定强度、通道、时机、收尾、降级和连发上限。'
      + '业务提示用 toast，确认选择用 popup，技术错误与后台失败静默。'
      + (layer ? '只在本层 ui 或 hud 组交接，宿主已有的事件直接复用。按 game-project-stages.md#game-overlay-lifecycle 交接 overlay。' : '共享事件只做一次，静态或完全复用的场景填 noFeedbackReason，无需逐项确认。'),
    V3: (layer ? '在实际宿主验证显示层输入、关闭和恢复，提交 overlayTrace 生命周期轨迹。' : '在正式玩法调试响应、判定和表现时序。')
      + '用 notices 核对提示去向、实际文案和静默结果。'
      + '在 module-runtime 的 observations[].feedbackEvents 关联事件和真实输出，按风险与通道用 feedbackChecks 复验连发、拒绝、中断、恢复、降级和复用。调优时保持同一输入与场景对比。',
    V4: '提供可重复的试玩入口和具体操作，让用户判断响应、力度、节奏、遮挡和恢复。按反馈定位事件和受影响组，修改后复验。',
  }[stage];
}
