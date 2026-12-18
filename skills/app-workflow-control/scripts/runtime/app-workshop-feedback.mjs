import { feedbackScenarios } from './module-feedback.mjs';

/** 工坊只展示登记过的词汇。未知档位或策略不套用默认标记，也不回显内部字段。 */
const levels = { L0: '持续', L1: '轻量', L2: '明确', L3: '强调', L4: '阶段', L5: '里程碑' };
/** 表现通道按制作方申报的顺序列出。 */
const channels = { visual: '视觉', motion: '动作', particle: '粒子', camera: '镜头', audio: '声音', haptic: '触觉', text: '文字' };
/** V1 行为预期不等同于 V3 实测结果。 */
const checks = { rapid: '连续高频', chain: '连锁', reject: '拒绝', interrupt: '中断', overlap: '叠加', restore: '恢复' };
/** 降级条件由正式生产通道推导，沿用运行检查的场景名称。 */
const scenarios = { ...checks, reduced: '减少动态效果', silent: '静音', 'no-haptic': '关闭触觉' };
/** 事件是否由本轮制作。 */
const modes = { new: '新增', reuse: '复用', none: '无需新增' };
/** 审阅时明确玩家会看到什么，技术事件只保留诊断。 */
const notices = { business: 'Toast', decision: '确认弹窗', technical: '技术错误静默', background: '后台失败静默' };
/** 同一事件重复触发时的控制方式。 */
const policies = { merge: '合并', throttle: '限频', replace: '替换', stack: '叠加', queue: '排队' };

/** 同时供纯文本和原卡 Markdown 简述使用，避免带入路径、链接、标签和哈希。 */
function plain(value) {
  if (typeof value !== 'string' || /[\\/<>\[\]\x60]|[a-f0-9]{64}|\.(?:png|jpe?g|webp|svg|glb|wav|mp3|ogg|json|md|js|ts|cs|lua)\b/iu.test(value)) return '';
  return value.replace(/\s+/gu, ' ').replace(/[\p{Cf}\p{Cc}*_~]/gu, '').trim();
}

/** 预览按字段分别裁剪，详情保留原参数，避免长手感文案遮住表现与降级。 */
function short(value, limit) {
  const chars = Array.from(value);
  return chars.length > limit ? chars.slice(0, limit).join('').trimEnd() + '…' : value;
}

/** 缺失的可选清单不生成占位行。 */
function rows(value) {
  return Array.isArray(value) ? value : [];
}

/** 不接受对象原型属性或非文本枚举。 */
function label(dict, value) {
  return typeof value === 'string' && Object.hasOwn(dict, value) ? dict[value] : '';
}

/** 多选项只列一次。 */
function names(dict, values) {
  return [...new Set(rows(values).map(value => label(dict, value)).filter(Boolean))].join('、');
}

/** 可选信息以独立分栏呈现，空值连同标题一起省略。 */
function field(name, value) {
  return value ? name + ' · ' + value : '';
}

/** 只使用能按顺序完全还原的真实流程，缺少步骤时不能把前后两步直接相连。 */
function representativeFlow(plan) {
  const steps = new Map(rows(plan.entries).filter(entry => entry?.kind === 'step' && typeof entry.id === 'string')
    .map(entry => [entry.id, short(plain(entry.description), 100)]));
  for (const flow of rows(plan.rules?.flows)) {
    const ids = rows(flow?.stepIds);
    // 合法回环保留每次经过的步骤。先核对整条链，再限制展开长度，避免长说明被反复放大。
    if (!ids.length || ids.some(id => !steps.get(id))) continue;
    const labels = ids.slice(0, 24).map(id => steps.get(id));
    return labels.join(' → ') + (ids.length > labels.length ? ' → …' : '');
  }
  return '';
}

/** 按功能列出每次触发的体验预期，复用依据只取说明，不把来源标识作为展示名。 */
function expectations(plan) {
  const items = [], details = [];
  let count = 0;
  for (const entry of rows(plan.entries)) {
    if (entry?.kind !== 'function') continue;
    const expected = plain(entry.design?.feedback);
    if (!expected) continue;
    const cases = rows(entry.design.feedbackCases);
    let showExpected = cases.length > 1;
    for (const row of cases) {
      const event = plain(row?.event), trigger = plain(row?.trigger);
      if (!event || !trigger) continue;
      count += 1;
      if (items.length < 3) items.push(short(event, 24) + '｜' + short(trigger, 36) + '｜预期 · ' + short(expected, 60));
      // 同一功能可能有大量触发分支，完整预期在组内只展示一次。
      if (showExpected) {
        details.push(field('操作预期', expected));
        showExpected = false;
      }
      details.push([event, label(modes, row.mode), label(notices, row.notice), field('触发', trigger), cases.length === 1 && field('预期', expected),
        field('关注', names(checks, row.checks)), field('依据', plain(row.reason))].filter(Boolean).join('｜'));
    }
  }
  if (!count) return null;
  const flow = representativeFlow(plan);
  const preview = short(flow, 100);
  const text = ['方案预期涵盖 ' + count + ' 个事件', field('代表操作', preview)].filter(Boolean).join('。');
  if (flow !== preview) details.unshift(field('代表操作', flow));
  return { text, items, details };
}

/** 只按已知强度名展示档位，避免用未知枚举暗示强化。 */
function intensity(level) {
  return label(levels, level) && level + ' ' + levels[level];
}

/** 高频控制只读已声明的参数，不从策略猜测冷却时间或并发上限。 */
function repeatPlan(repeat) {
  const policy = label(policies, repeat?.policy);
  if (!policy) return '';
  const { maxConcurrent, windowMs } = repeat;
  return [policy, Number.isSafeInteger(maxConcurrent) && maxConcurrent > 0 && '最多同时 ' + maxConcurrent + ' 个',
    Number.isFinite(windowMs) && windowMs >= 0 && '窗口 ' + windowMs + ' ms',
    field('强化', plain(repeat.escalation)), field('上限', intensity(repeat.maxLevel)), field('重置', plain(repeat.reset))]
    .filter(Boolean).join('，');
}

/** 按实际风险编排试玩，静态提示和单次入口不附加不存在的连发或恢复操作。 */
function trial(events) {
  const normal = events.find(row => ['L1', 'L2'].includes(row.level));
  const stronger = normal && events.find(row => ['L3', 'L4', 'L5'].includes(row.level));
  const chain = events.find(row => row.risks.includes('chain'));
  const rapid = chain ?? events.find(row => row.risks.includes('rapid'));
  const restore = events.find(row => row.reset || row.risks.includes('interrupt') || row.risks.includes('restore'));
  const first = normal ?? chain ?? events.find(row => row.level !== 'L0') ?? events[0];
  const action = first.trigger ? short(first.trigger, 36) + '，体验' : '试';
  const steps = [first.level === 'L0' ? '查看「' + short(first.event, 24) + '」，判断当前状态是否清楚。'
    : '先' + action + '「' + short(first.event, 24) + '」，感受操作是否及时。'];
  if (stronger) steps[0] += '再试「' + short(stronger.event, 24) + '」，对比普通和强化的差别。';
  if (rapid) {
    const contrast = chain && !stronger ? '对比单次和连锁强化的差别，' : '';
    steps.push('连续高频触发「' + short(rapid.event, 24) + '」，' + contrast + '留意提示是否堆叠或遮挡。');
  }
  if (restore) steps.push('在「' + short(restore.event, 24) + '」中断后恢复，检查效果是否残留、能否继续操作。');
  const question = first.level === 'L0' ? '提示是否醒目，请在实际界面判断。'
    : '强弱是否合适，请以实际试玩判断，方案无法反映真实延迟。';
  return steps.map((step, i) => (i + 1) + '. ' + step).join(' ') + question;
}

/** 只从同一功能下的原事件补充触发方式和风险。复用事件单列，不能在 V2 冒充新制作的表现。 */
function plannedEvents(plan) {
  const cases = new Map();
  const reused = [];
  for (const entry of rows(plan?.entries)) {
    if (entry?.kind !== 'function') continue;
    for (const row of rows(entry.design?.feedbackCases)) {
      const trigger = plain(row?.trigger);
      if (row?.mode === 'new') cases.set(row.event, { id: entry.id, trigger, checks: rows(row.checks) });
      if (row?.mode === 'reuse' && trigger && plain(row.event) && plain(row.source?.event)) {
        reused.push({ event: plain(row.event), trigger, risks: rows(row.checks), reason: plain(row.reason) });
      }
    }
  }
  return { cases, reused };
}

/** 待观察项与试玩步骤共用生产风险，不将计划推导成实际体验。 */
function eventScenarios(row, planned) {
  const event = { channels: rows(row.channels), repeat: label(policies, row.repeat?.policy) ? row.repeat : undefined };
  return feedbackScenarios(event, planned?.checks);
}

/** 事件明细按真实责任组排列，资源只列本组可读名称，不投影文件、内部标识或来源引用。 */
function production(stage, manifest, plan) {
  const items = [], details = [], events = [];
  const { cases, reused } = plannedEvents(plan);
  for (const group of rows(manifest.groups)) {
    let showGroup = true;
    for (const row of rows(group?.feedbackEvents)) {
      const event = plain(row?.event), feel = plain(row?.gameFeel), juice = plain(row?.juice), fallback = plain(row?.fallback);
      if (!event || !feel || !juice || !fallback) continue;
      const match = cases.get(row.event);
      const planned = match?.id === row.functionId ? match : undefined;
      const risks = eventScenarios(row, planned);
      events.push({ event, level: row.level, trigger: planned?.trigger, risks,
        reset: label(policies, row.repeat?.policy) && plain(row.repeat.reset) });
      if (items.length < 3) items.push(short(event, 24) + '｜操作手感 · ' + short(feel, 60)
        + '｜表现反馈 · ' + short(juice, 60) + '｜降级 · ' + short(fallback, 48));
      if (stage === 'V4') {
        details.push([event, field('操作', planned?.trigger), field('感受', feel), field('留意', juice),
          field('效果受限时', fallback)].filter(Boolean).join('｜'));
        continue;
      }
      if (showGroup) {
        const art = [...new Set(rows(group.art).map(item => plain(item?.target)).filter(Boolean))].join('、');
        const heading = [field('分组', plain(group.name)), field('可复用资源', art)].filter(Boolean).join('｜');
        if (heading) details.push(heading);
        showGroup = false;
      }
      details.push([event, field('强度', intensity(row.level)), field('通道', names(channels, row.channels)),
        field('操作手感', feel), field('表现反馈', juice), field('时序', plain(row.timing)), field('停止', plain(row.stop)),
        field('高频处理', repeatPlan(row.repeat)), field('降级', fallback),
        stage === 'V3' && field('待观察', names(scenarios, risks))].filter(Boolean).join('｜'));
    }
  }
  // 完全复用也要在本层实际触发；这里只给观察与试玩提示，不推断来源效果已经生效。
  for (const { event, trigger, risks, reason } of reused) {
    events.push({ event, trigger, risks });
    if (items.length < 3) items.push(short(event, 24) + '｜复用 · ' + short(trigger, 36));
    if (stage === 'V2') {
      details.push([event, field('本层复用触发条件', trigger), field('复用依据', reason)].filter(Boolean).join('｜'));
      continue;
    }
    const focus = stage === 'V3' ? '待观察 · 本层实际触发复用反馈' : '请在当前界面操作，感受原有反馈是否及时、是否重复出现';
    details.push([event, field('操作', trigger), focus, names(checks, risks)].filter(Boolean).join('｜'));
  }
  if (!events.length) return null;
  let text = (reused.length ? '本轮含复用共 ' : '生产方案涵盖 ') + events.length + ' 个事件'
    + (events.length > items.length ? '，展示前 ' + items.length + ' 个' : '');
  if (stage === 'V3') text += '。实现时请对照时序和清理条件，实际表现请查看运行记录。';
  if (stage === 'V4') text += '。' + trial(events);
  return { text, items, details };
}

/** 投影只增补可折叠的只读明细，不回写原方案和决定。 */
export function feedbackSummary(stage, manifest, plan) {
  const summary = stage === 'V1' ? expectations(manifest) : production(stage, manifest, plan);
  return summary && { title: '操作手感与反馈', ...summary };
}
