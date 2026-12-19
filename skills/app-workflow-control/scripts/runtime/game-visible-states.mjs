import { GAME_STACKS } from './constants.mjs';
import { readGameRequirements } from './game-project.mjs';
import { WorkflowError } from './io.mjs';

// 只识别有明确故障对象的表现，不用“失败”“重试”判断业务性质。
// 存档写入、奖励待入账、断线重连和战败重开各有产品语义，不能被一并拦截。
const faults = [
  /(?:无法|未能|不能)读取(?:本地|玩家|游戏)?(?:档案|存档|文件)|(?:档案|存档|主档|备份|本地文件)(?:文件)?(?:读取|加载|解析)?(?:失败|损坏|不可读|异常)|读档(?:失败|异常)|(?:save file|profile|local file) (?:corrupt|read (?:failed|error))|failed to (?:read|load) (?:save|profile|local file)/iu,
  /(?:场景|地图|关卡|城区)(?:加载|载入|切换)(?:失败|异常|出错)|(?:无法|未能)(?:加载|载入)(?:本地|游戏|目标)?(?:场景|地图|关卡|城区)|^(?:无法|未能)进入(?:场景|城区)$|(?:scene|level|map) load(?:ing)? (?:failed|error)|failed to load (?:scene|level|map)/iu,
  /(?:资源|配置)(?:文件|包)?(?:缺失|丢失|损坏|不存在|(?:加载|解析|读取)失败)|配置(?:文件)?错误|(?:missing|corrupt) (?:asset|config)|(?:asset|config) (?:missing|corrupt)/iu,
];

/** 只检查状态本身。正常状态对失败去向的补充说明、工程验收用例均不属于新画面。 */
function stateLabel(text) {
  if (typeof text !== 'string') return '';
  const label = text.trim().replace(/^[\d\s.、·：:【】()\[\]（）#*-]+/u, '');
  return /^(?:不展示|不显示|无需展示|排除|仅测试|不设|不包含)/u.test(label) ? '' : label;
}

// 只匹配独立的准备态标签。后台预加载说明、平台实际展示、不可用和奖励结果均有各自语义。
const adPreparation = [
  /^(?:正在)?(?:准备|预?加载)(?:激励视频|激励|视频|插屏|插页)?广告(?:中)?(?:状态|提示|等待层|界面|页)?[.。…！!\s]*$/u,
  /^(?:激励视频|激励|视频|插屏|插页)?广告(?:正在)?(?:准备|预?加载)中?(?:状态|提示|等待层|界面|页)?[.。…！!\s]*$/u,
  /^(?:(?:loading|preparing) (?:an? )?(?:rewarded |video |interstitial )?ad|ad (?:loading|preparation))[.…!\s]*$/iu,
];

/** 广告准备对所有客户端静默。工程故障的产品恢复例外只适用于游戏。 */
function checkStates(repo, work, rows, label) {
  const game = GAME_STACKS.includes(work.stack);
  let requirements;
  for (const { item, texts, transition } of rows) {
    const labels = texts.map(stateLabel);
    // SDK 事件仍可作为内部转换条件，不能把它单独做成画面。
    if (!transition && adPreparation.some((pattern) => labels.some((text) => pattern.test(text)))) {
      throw new WorkflowError(`${label}「${item.id}」将广告准备列为显示状态。请在后台静默准备，保留实际入口和业务结果。`, 'AD_PREPARATION_VISIBLE');
    }
    if (!game || !work.visual) continue;
    const matches = faults.filter((fault) => labels.some((text) => fault.test(text)));
    if (!matches.length) continue;
    const quote = item.recoveryRequirement;
    if (typeof quote === 'string' && matches.every((fault) => fault.test(quote) || labels.some((text) => fault.test(text) && quote.includes(text)))
      && !/自动重试|后台重试|无需玩家|无需交互|不显示|不提示|automatic retry/iu.test(quote)
      && /重试|重读|重新加载|恢复|修复|选择备份|retry|restore|recover/iu.test(quote)) {
      requirements ??= readGameRequirements(repo, work);
      if (requirements.includes(quote)) continue;
    }
    throw new WorkflowError(`${label}「${item.id}」包含工程故障。请移至工程防错与测试，同步修正状态、转换和覆盖路径。产品明确要求玩家处理时，请用 recoveryRequirement 引用本轮需求原文。`, 'GAME_TECHNICAL_FAULT');
  }
}

/** 状态说明和转移触发条件决定可达性。验收字段仍可要求故障注入测试。 */
export function assertGameModuleStates(repo, work, entries) {
  const rows = entries.filter((entry) => entry?.kind === 'state' || entry?.kind === 'transition')
    .map((item) => ({ item, transition: item.kind === 'transition', texts: [item.kind === 'state' ? item.description : item.trigger] }));
  checkStates(repo, work, rows, 'V1 状态或转换');
}

/** 仅在新送审或确认时核对当前卡片，保留历史回读与退回修订能力。 */
export function assertGameReviewStates(repo, work, manifest, entries) {
  if (!work.visual && manifest.kind !== 'loading-design') return;
  // 已绑定的方案可能把故障藏在通用“重试”标题下，与输入预检共用同一次读出的 V1 条目。
  if (Array.isArray(entries)) assertGameModuleStates(repo, work, entries);
  const items = manifest.items.flatMap((item) => [item, ...(item.children ?? [])]);
  checkStates(repo, work, items.map((item) => {
    // 线框中的实际提示也属于画面。说明正文可讨论故障防护和离开本状态的条件。
    const lines = manifest.kind === 'display-requirements'
      ? (item.description ?? '').split('\n').filter((line) => line.includes('│')).map((line) => line.split('│').at(-1)) : [];
    return { item, texts: [item.title, ...lines] };
  }), '审阅项');
}

/** 核对每张草图的名称、状态和实际显示的区域文字，单状态直接出稿也要检查。 */
export function assertGameSketchStates(repo, work, sketches) {
  // 差异可能单独引入故障画面，恢复需求只能为它所绑定的状态作证。
  const rows = sketches.flatMap((item) => [
    { item, texts: [item.name, item.state, ...item.regions.map(({ label }) => label)] },
    ...(item.variants ?? []).map((variant) => ({
      item: { ...variant, id: variant.stateId }, texts: [variant.state, variant.difference],
    })),
  ]);
  checkStates(repo, work, rows, 'V2 草图');
}
