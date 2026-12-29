import { WorkflowError } from './io.mjs';

/** 与 play-depth 的玩法标识一致。推荐只用于展示，任何玩法都可以暂不接入。 */
const genreOptions = {
  puzzle: { label: '解谜', recommended: ['share', 'favorite', 'materials'] },
  simulation: { label: '模拟经营', recommended: ['favorite', 'club', 'daily', 'subscribe', 'analytics'] },
  roguelike: { label: '肉鸽', recommended: ['share', 'ranking', 'daily', 'analytics'] },
  idle: { label: '放置', recommended: ['favorite', 'subscribe', 'analytics'] },
  'tower-defense': { label: '塔防', recommended: ['ranking', 'club', 'daily', 'materials'] },
  'open-world': { label: '开放世界', recommended: ['share', 'favorite', 'club', 'materials'] },
  card: { label: '卡牌', recommended: ['club', 'daily', 'analytics', 'materials'] },
  racing: { label: '竞速', recommended: ['share', 'challenge', 'ranking', 'daily', 'analytics'] },
  rpg: { label: '角色扮演', recommended: ['favorite', 'club', 'subscribe', 'materials'] },
  rhythm: { label: '音游', recommended: ['challenge', 'ranking', 'favorite', 'daily'] },
  party: { label: '派对', recommended: ['share', 'club', 'analytics'] },
  arcade: { label: '街机', recommended: ['share', 'challenge', 'ranking', 'analytics'] },
  other: { label: '其他', recommended: ['analytics', 'materials'] },
};

/** 面板只接收类型标识和中文名称，切换玩法不改动用户勾选。 */
export const WECHAT_GENRES = Object.entries(genreOptions).map(([id, { label }]) => ({ id, label }));

/** 按运营用途分组。接口仅列渠道 SDK 顶级方法，事件是可选埋点的候选项。 */
export const WECHAT_OPERATIONS = [
  {
    id: 'share', label: '好友分享与场景还原', group: '好友互动',
    reason: '好友能直接进入分享的关卡或房间。',
    flow: '玩家主动分享，冷启动和回前台时校验场景参数并还原入口。',
    requires: '限定可还原的场景，私有房间由服务端校验权限和时效。',
    check: '校验过期链接、重复唤起和取消分享，禁止分享发奖。',
    fallback: '参数无效时返回大厅，保留原进度。',
    apis: ['shareAppMessage', 'getLaunchOptionsSync', 'onShow', 'offShow', 'onHide', 'offHide'],
    events: ['share_click', 'share_scene_enter'],
  },
  {
    id: 'challenge', label: '微信擂台赛', group: '好友互动',
    reason: '让好友按相同规则挑战一局成绩。',
    flow: '初始化时监听应战，上报擂主成绩后创建擂台，应战结束再报分。',
    requires: '微信后台配置玩法标识和计分规则，核对擂台管理器可用性。',
    check: '核对应战关卡、中途退出和重复回调，每局只结算一次。',
    fallback: '擂台不可用时保留普通开局与个人成绩。',
    apis: ['getRankManager'], events: ['challenge_create', 'challenge_start', 'challenge_finish'],
  },
  {
    id: 'ranking', label: '好友排行榜', group: '好友互动',
    reason: '让玩家比较同一玩法下的好友成绩。',
    flow: '结算后更新个人最佳成绩，仅在开放数据域获取并绘制好友榜。',
    requires: '配置开放数据域、好友授权、成绩键和排序方向。',
    check: '验证同分、空榜和授权拒绝，好友数据不得回传主域。',
    fallback: '读取失败时只展示个人最佳成绩。',
    apis: ['setUserCloudStorage', 'getOpenDataContext', 'getFriendCloudStorage'],
    events: ['round_end', 'ranking_open'],
  },
  {
    id: 'favorite', label: '添加到我的小程序引导', group: '持续回访',
    reason: '玩家下次能从常用入口找回游戏。',
    flow: '结算后查询添加状态，未添加时展示可关闭的手动操作指引。',
    requires: '支持查询添加状态，并记录引导展示间隔。',
    check: '已添加或刚关闭时不再提示，不自动添加。',
    fallback: '状态未知时跳过引导，继续游戏。',
    apis: ['checkIsAddedToMyMiniProgram'], events: ['favorite_guide_show', 'favorite_guide_close'],
  },
  {
    id: 'club', label: '游戏圈入口', group: '持续回访',
    reason: '方便玩家交流攻略和反馈问题。',
    flow: '在大厅创建游戏圈按钮，离开时隐藏，销毁页面时释放。',
    requires: '微信后台开通游戏圈，预留原生按钮区域。',
    check: '验证返回大厅、重复进入和弹窗遮挡，禁止按钮叠加。',
    fallback: '未开通或创建失败时隐藏入口。',
    apis: ['createGameClubButton'], events: ['club_button_show', 'club_button_tap'],
  },
  {
    id: 'daily', label: '每日挑战', group: '持续回访',
    reason: '用每天变化的条件给玩家一个重玩目标。',
    flow: '展示当日规则，按同一配置开局，完成后保存当期结果。',
    requires: '确定重置时区和期次，涉及奖励时由服务端校验并幂等发奖。',
    check: '检查跨日、断线重试和重复结算，同一玩家同一期不重复领奖。',
    fallback: '配置失效时关闭挑战，保留普通模式。',
    apis: [], events: ['daily_enter', 'daily_finish'],
  },
  {
    id: 'subscribe', label: '订阅消息', group: '持续回访',
    reason: '在玩家选择的事件发生时提醒回访。',
    flow: '玩家主动点击后请求订阅，按模板记录同意结果，事件发生后由服务端发送。',
    requires: '微信后台核准模板，服务端校验订阅授权并按事件幂等发送。',
    check: '拒绝不追问，未授权不发送，重复触发不重复推送。',
    fallback: '无模板或发送失败时仅保留游戏内提示。',
    apis: ['requestSubscribeMessage'], events: ['subscribe_request', 'subscribe_result'],
  },
  {
    id: 'analytics', label: '运营埋点', group: '数据与内容',
    reason: '观察玩家从进入游戏到完成一局的转化。',
    flow: '按已选事件记录触发点和必要参数，核对后台计数。',
    requires: '在微信后台配置事件与字段，核对隐私授权和采集范围。',
    check: '每次操作只上报一次，不上传身份标识、好友数据或原始链接。',
    fallback: '未获授权或上报失败时跳过采集，不阻塞游戏。',
    apis: ['reportEvent'], events: ['game_enter', 'round_end'],
  },
  {
    id: 'materials', label: '运营素材草稿', group: '数据与内容',
    reason: '根据已选功能整理待审核的公告和攻略。',
    flow: '填写草稿中的实际玩法、入口和时间，交由人工核对。',
    requires: '使用已确认的版本内容和有使用权的素材。',
    check: '核对入口、规则和时间，不虚构数据，不自动发布。',
    fallback: '缺少事实时保留待填项，暂缓发布。',
    apis: [], events: [],
  },
];

/** 自定义玩法使用 other，未知标识不能静默套用推荐。 */
function checkGenre(genre) {
  if (typeof genre !== 'string' || !Object.hasOwn(genreOptions, genre)) {
    throw new WorkflowError('请选择有效的微信小游戏类型');
  }
}

/** 每次返回独立的建议列表，防止面板编辑污染后续推荐。 */
export function recommendWechatOperations(genre) {
  checkGenre(genre);
  return [...genreOptions[genre].recommended];
}

/** 仅为已选的玩家可见能力追加文案，埋点不作为面向玩家的宣传内容。 */
const featureDrafts = {
  share: '分享文案｜我在【关卡或房间】试了【玩法】，一起来试试？',
  challenge: '擂台邀请｜来【玩法】挑战我的【实际成绩】，按【计分规则】一较高下！',
  ranking: '好友榜攻略｜从【入口】查看好友成绩，排名依据为【排序规则】。',
  favorite: '添加指引｜想下次接着玩？打开【菜单位置】，选择“添加到我的小程序”。',
  club: '游戏圈话题｜你是怎么完成【目标】的？欢迎到【游戏圈入口】聊聊你的思路。',
  daily: '每日挑战公告｜从【入口】参加【当日挑战】，本期规则为【规则】，于【时间和时区】重置。',
  subscribe: '订阅说明｜希望在【事件】发生时收到提醒？可在【入口】自愿订阅。',
};

/** 只交接明确勾选的能力，空选是有效决定，缺失选择不能替代空选。 */
export function wechatOperationsPlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['genre', 'selected'].includes(key))) {
    throw new WorkflowError('微信小游戏运营方案仅接受 genre 和 selected');
  }
  const { genre, selected } = input;
  checkGenre(genre);
  if (!Array.isArray(selected)) throw new WorkflowError('微信运营能力须为数组，暂不接入请提交空数组');
  const chosen = new Set(selected);
  if (chosen.size !== selected.length) throw new WorkflowError('微信运营能力不能重复选择');
  // 用目录反查，同时排除未知标识、非字符串和稀疏数组，忽略传入顺序。
  const steps = WECHAT_OPERATIONS.filter(item => chosen.has(item.id));
  if (steps.length !== chosen.size) throw new WorkflowError('微信运营能力包含未知或无效标识');
  const events = chosen.has('analytics') ? [...new Set(steps.flatMap(item => item.events))] : [];
  const drafts = chosen.has('materials') ? [
    '公告草稿｜【游戏名称】将于【时间】开放【已确认内容】，请从【入口】进入。',
    '玩法攻略｜在【场景】里，先【操作】，再【操作】，即可完成【目标】。',
    ...steps.map(item => featureDrafts[item.id]).filter(Boolean),
  ] : [];
  return { genre, selected: steps.map(item => item.id), steps: structuredClone(steps), events, drafts };
}
