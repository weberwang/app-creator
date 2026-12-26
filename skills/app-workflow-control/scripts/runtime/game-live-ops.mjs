import { WorkflowError } from './io.mjs';
import { genreLiveOpsTips } from './play-depth.mjs';

/** 运营活动按玩家看到的玩法分类，商业化方式单独说明。自定义活动沿用通用的规则和恢复检查。 */
const activityTypes = new Set(['checkin', 'daily', 'achievement', 'welcome', 'chest', 'wheel', 'offline',
  'leaderboard', 'streak', 'limited', 'season', 'pass', 'guild', 'custom']);

/** 先判断是否需要活动，再写回访路径。一次通关游戏和原型可直接给出不做的理由。 */
export function assessLiveOps(value, depth, { fields, concrete, flowSteps }) {
  if (!value) throw new WorkflowError('游戏 V0 须提供 liveOps 运营与留存分析，首版可明确不新增活动');
  fields(value, ['target', 'plan', 'recommendation', 'reason', 'metric', 'flow']);
  if (!['prototype', 'launch', 'live'].includes(value.target) || !['none', 'existing', 'recommend'].includes(value.plan)) {
    throw new WorkflowError('liveOps 须区分原型、首版或上线后，以及不新增、沿用或推荐新增活动');
  }
  const parts = ['recommendation', 'reason', 'metric'].map(key => concrete(value[key], 'liveOps.' + key));
  if (new Set(parts).size !== parts.length) throw new WorkflowError('运营推荐、判断依据和观察指标须分别说明');
  if (value.plan !== 'none' || value.flow !== undefined) flowSteps(value.flow);
  // 类型建议来自已核验的玩法，不能用填写的推荐替代实际回访证据。
  return { ...value, genreTips: genreLiveOpsTips(depth) };
}

/** 仅登记方案，真实广告、支付、开奖和发奖仍须单独按产品决定与渠道权限核验。 */
export function validateLiveActivity(activity, view, { fields, concrete }) {
  if (!view.liveOps || !activity) throw new WorkflowError('运营建议须有游戏 liveOps 分析和 activity 活动设计');
  const details = ['unlock', 'rule', 'reset', 'reward', 'economy', 'verification', 'recovery', 'risk'];
  fields(activity, ['type', 'timing', 'commercial', 'draw', ...details]);
  if (!activityTypes.has(activity.type)) throw new WorkflowError('activity.type 须为已知活动或 custom');
  if (!['current', 'later'].includes(activity.timing)) throw new WorkflowError('activity.timing 须为本批 current 或后续储备 later');
  if (!['free', 'ads', 'iap', 'hybrid'].includes(activity.commercial)) {
    throw new WorkflowError('activity.commercial 须说明免费、广告、内购或混合方式');
  }
  for (const key of details) concrete(activity[key], 'activity.' + key);
  // 免费转盘也需要披露概率和保护措施，不能把免费入口误当成确定性奖励。
  if (activity.type === 'wheel' || activity.draw !== undefined) {
    if (!activity.draw) throw new WorkflowError('转盘须填 activity.draw，说明概率和玩家保护措施');
    fields(activity.draw, ['odds', 'protection']);
    const odds = concrete(activity.draw.odds, 'activity.draw.odds');
    const protection = concrete(activity.draw.protection, 'activity.draw.protection');
    if (odds === protection) throw new WorkflowError('请分别说明奖池概率和玩家保护措施');
  }
}

/** 多轮讨论保留原有待决项。历史已答复的活动不替代本轮新增建议，也不强迫重新询问。 */
export function checkActivityScope(view) {
  const pending = view.proposals.some(row => row.decision === 'pending' && row.activity?.timing === 'current');
  if (pending && view.liveOps?.plan !== 'recommend') {
    throw new WorkflowError('有本批待决活动时须保持 liveOps.plan=recommend，不能用不新增或沿用隐去待决项');
  }
  if (!pending && view.liveOps?.plan === 'recommend') {
    throw new WorkflowError('推荐新增活动须用 propose 列出本批可独立勾选的 liveOps 建议，已确定的活动用 existing');
  }
}

/** 只把已确认且属于当前范围的规则交接给制作，用户改写后必须重新推演所有旧条件。 */
export function liveOpsHandoff(view) {
  const activities = view?.handoff?.filter(row => row.decisionType === 'liveOps') ?? [];
  if (!activities.length) return '';
  return '按 game-live-ops.md 核对本批已采纳活动的开放、重置、经济影响、防重复发奖、异常补偿与关闭方案。'
    + (activities.some(row => row.redesign) ? '改写项按用户全文重新设计，不沿用原奖励或商业化条件。' : '')
    + (activities.some(row => row.activity?.draw) ? '随机奖励须核验实际奖池、概率展示和玩家保护。' : '')
    + (activities.some(row => row.activity && row.activity.commercial !== 'free')
      ? '广告与内购另核对盈利决定、渠道权限和免费路径，未授权不接入。' : '')
    + '活动采纳不授权上线或发奖。';
}

/** 在已存在的研发阶段交接运营范围，不增加独立审批或预设必须上线的活动。 */
export function gameLiveOpsStep(work, exploration) {
  if (work.workflowMode === 'light') return;
  if (work.stageId === 'scene-production') {
    if (!exploration?.handoff.some(row => row.decisionType === 'liveOps')) return;
    const stage = work.visual?.stage ?? work.moduleStage;
    if (stage === 'V2') return '仅为当前模块已确认的活动设计入口、进度、领取反馈和结束状态，随机奖励展示概率与限制。';
    if (stage === 'V3' || stage === 'V4') return '按已批准的活动方案核对版本开关、跨日重置、断线补领、防重发奖、经济上限和关闭恢复，保留验收证据。';
    return;
  }
  if (!['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work.globalState)
    && !(work.stageId === 'release' && ['VALIDATING', 'RELEASING'].includes(work.globalState))) return;
  return {
    'commercial-initiation': '说明玩家继续或回访的理由，允许一次通关作品不做日常活动。',
    'requirements-scope': '在「持续游玩设计」区分首版运营、后续储备或不做的理由，写清回访假设与观察指标，试玩不代替长期数据。',
    'global-baseline': '只为已确认的运营范围规划时间源、状态保存、幂等发奖、开关和恢复能力。',
    'foundation-engineering': '按技术方案落地活动所需的公共能力，不预制未确认的签到或转盘。',
    release: '首版有运营活动时按 skills/app-workflow-control/references/game-live-ops.md 逐项核对正式配置、权限、奖励上限、回滚和异常补偿。未授权不开放活动。',
  }[work.stageId];
}
