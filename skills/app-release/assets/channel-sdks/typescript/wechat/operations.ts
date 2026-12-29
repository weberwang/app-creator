/** 仅在项目选用具体玩法时调用，传入已初始化的小游戏渠道 API。 */
import type { Wechat, WechatApi } from './api';

/** 分享目标是项目自定义的关卡或场景短名，由本地代码映射到实际入口。 */
export function createFriendShare(api: WechatApi, targets: readonly string[]) {
  const allowed = new Set(targets);
  for (const id of allowed) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('分享目标只能使用字母、数字、下划线和连字符');
  }

  /** 只在玩家主动点击后调用。宿主受理分享不代表已转发或好友已进入。 */
  function share(target: string, card: Pick<Wechat.ShareAppMessageOption, 'title' | 'imageUrl' | 'imageUrlId'> = {}): void {
    if (!allowed.has(target)) throw new Error('未配置的分享目标');
    const { title, imageUrl, imageUrlId } = card;
    api.shareAppMessage({ title, imageUrl, imageUrlId, query: `target=${target}` });
  }

  /** 在游戏入口绑定一次。冷启动和前台通知只向业务交付白名单短名，忽略奖励、路径等参数。 */
  function listen(onTarget: (target: string) => void): () => void {
    const delivered = new Set<string>();
    let active = true;
    /** 同一次前台周期的启动参数和 onShow 可能重复到达。 */
    function enter(options: Pick<Wechat.OnShowListenerResult, 'query'>): void {
      const target = options.query?.target;
      if (!active || !allowed.has(target) || delivered.has(target)) return;
      delivered.add(target);
      onTarget(target);
    }
    /** 切到后台后允许玩家再次从同一张分享卡进入。 */
    function hide(): void { delivered.clear(); }
    /** 保留回调身份，避免卸载其他模块的监听。 */
    function dispose(): void {
      if (!active) return;
      active = false;
      try { api.offShow(enter); } finally { api.offHide(hide); }
    }
    try {
      api.onShow(enter);
      api.onHide(hide);
      enter(api.getLaunchOptionsSync());
    } catch (error) {
      // 注册中途失败也要撤销已经挂上的回调，保留最初的失败原因。
      try { dispose(); } catch {}
      throw error;
    }
    return dispose;
  }
  return { share, listen };
}

/** 每个已配置的玩法在渠道就绪后绑定一次，离开渠道前先调用 dispose。 */
export function bindChallenges(api: WechatApi, key: Wechat.OnChallengeStartCallbackResult, onStart: () => void) {
  const { scoreKey, subScoreKey } = key;
  if (!scoreKey.trim() || (subScoreKey !== undefined &&
      (!Number.isInteger(subScoreKey) || subScoreKey < 1 || subScoreKey > 1000))) {
    throw new Error('请核对擂台赛玩法标识和关卡编号');
  }
  const manager = api.getRankManager();
  const route = subScoreKey === undefined ? { scoreKey } : { scoreKey, subScoreKey };
  const consumed = new Set<string>();
  let disposed = false;
  let busy = false;
  let playing = false;

  /** 仅平台的立即挑战事件可以开局，普通分享参数不触发擂台赛。 */
  function start(event: Wechat.OnChallengeStartCallbackResult): void {
    if (disposed || playing || event.scoreKey !== scoreKey || event.subScoreKey !== subScoreKey) return;
    playing = true;
    onStart();
  }
  manager.onChallengeStart(start);

  /** 用 Promise 吸收重复终态回调，避免迟到的成功通知再次创建擂台赛。 */
  function update(score: number): Promise<void> {
    if (!Number.isFinite(score)) throw new Error('擂台赛分数无效');
    return new Promise((resolve, reject) => {
      manager.update({ ...route, score, success: () => resolve(), fail: reject });
    });
  }

  /** 普通局结算后由玩家发起，传入本局稳定的唯一编号。上报失败可由玩家重试。 */
  async function create(roundId: string, score: number): Promise<void> {
    if (disposed || busy || playing || !roundId.trim() || consumed.has(roundId)) {
      throw new Error('当前状态或局次不可发起擂台赛');
    }
    busy = true;
    try {
      await update(score);
      // 上报后玩家可能已离开或加入他人挑战。每局至多向宿主提交一次创建请求。
      if (disposed || playing) throw new Error('擂台赛发起已取消');
      consumed.add(roundId);
      await new Promise<void>((resolve, reject) => {
        manager.createChallenge({ ...route, success: () => resolve(), fail: reject });
      });
    } finally { busy = false; }
  }

  /** 挑战者只上报最终分数或退出，不用挑战成绩再创建一场擂台赛。 */
  async function settle(aborted: boolean, score: number): Promise<void> {
    if (disposed || busy || !playing) throw new Error('当前没有可结算的挑战');
    busy = true;
    try {
      if (aborted) {
        await new Promise<void>((resolve, reject) => manager.abort({ success: () => resolve(), fail: reject }));
      } else {
        await update(score);
      }
      playing = false;
    } finally { busy = false; }
  }

  /** 销毁只解绑，不代表玩家主动退出比赛。 */
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    consumed.clear();
    manager.offChallengeStart(start);
  }
  return {
    create, dispose,
    /** 玩家完成挑战。 */
    finish(score: number) { return settle(false, score); },
    /** 玩家主动中途退出。 */
    abort() { return settle(true, 0); },
  };
}

/** 业务日由项目按活动时区确定。种子仅复现同日同版本玩法，不能用于核验成绩或奖励。 */
export function dailyChallengeSeed(businessDay: string, ruleVersion: string): number {
  const date = new Date(`${businessDay}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDay) || !Number.isFinite(date.getTime())
      || date.toISOString().slice(0, 10) !== businessDay || !ruleVersion.trim()) {
    throw new Error('需要有效的 YYYY-MM-DD 业务日和规则版本');
  }
  // 固定按 UTF-16 码元混合，显式保留低 32 位，避免依赖运行设备的时钟或随机数。
  const input = `${businessDay}:${ruleVersion}`;
  let seed = 2166136261;
  for (let i = 0; i < input.length; i++) seed = Math.imul(seed ^ input.charCodeAt(i), 16777619);
  return seed >>> 0;
}

/** 只转发项目选定的事件及其标量字段，禁止直接透传整个启动参数或用户对象。 */
export function createEventReporter(api: WechatApi, events: Readonly<Record<string, readonly string[]>>) {
  const allowed = new Map(Object.entries(events).map(([id, fields]) => [id, new Set(fields)] as const));
  /** 返回值只表示是否调用了宿主接口，统计不可用时不阻塞游戏。 */
  return function report(eventId: string, data: Record<string, string | number | boolean> = {}): boolean {
    const fields = allowed.get(eventId);
    if (!fields) return false;
    const selected = Object.entries(data).filter(([name, value]) => fields.has(name) &&
      (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)));
    try { api.reportEvent(eventId, Object.fromEntries(selected)); return true; }
    catch { return false; }
  };
}

/** 仅查询是否加入“我的小程序”，查询失败不等于未添加。 */
export function isAddedToMyMiniProgram(api: WechatApi): Promise<boolean> {
  return new Promise((resolve, reject) => {
    api.checkIsAddedToMyMiniProgram({ success: ({ added }) => resolve(added), fail: reject });
  });
}

/** 进入页面时按项目布局显示游戏圈原生按钮，离开时调用返回的销毁函数。 */
export function mountGameClubButton(api: WechatApi, options: Wechat.CreateGameClubButtonOption): () => void {
  const button = api.createGameClubButton(options);
  let mounted = true;
  /** 同一页面可能先关闭弹层再销毁场景。 */
  function dispose(): void {
    if (!mounted) return;
    mounted = false;
    button.destroy();
  }
  try { button.show(); } catch (error) { dispose(); throw error; }
  return dispose;
}

/** 由玩家主动点击后请求单条模板，拒绝、封禁、过滤均不视为同意，也不自动重试。 */
export function requestReminder(api: WechatApi, templateId: string): Promise<'accept' | 'reject' | 'ban' | 'filter'> {
  return new Promise((resolve, reject) => {
    if (!templateId.trim()) throw new Error('缺少订阅模板编号');
    api.requestSubscribeMessage({
      tmplIds: [templateId], fail: reject,
      success: (result) => {
        const decision = result[templateId];
        if (decision === 'accept' || decision === 'reject' || decision === 'ban' || decision === 'filter') resolve(decision);
        else reject(new Error('未取得模板订阅结果'));
      },
    });
  });
}

/** 主域只写入项目已核实的最佳分数。托管接口直接覆盖原值，不负责比较新旧成绩。 */
export function saveFriendBestScore(api: WechatApi, scoreKey: string, bestScore: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!scoreKey.trim() || !Number.isFinite(bestScore)) throw new Error('好友榜分数键或成绩无效');
    api.setUserCloudStorage({
      KVDataList: [{ key: scoreKey, value: String(bestScore) }],
      success: () => resolve(), fail: reject,
    });
  });
}

/** 与项目开放数据域约定展示指令，好友数据的读取和绘制留在开放数据域内。 */
export function showFriendRanking(api: WechatApi, scoreKey: string): void {
  if (!scoreKey.trim()) throw new Error('缺少好友榜分数键');
  api.getOpenDataContext().postMessage({ type: 'showFriendRanking', scoreKey });
}

/** 仅供开放数据域内部绘制的最小榜单行，不包含好友标识。 */
export interface FriendRankingRow { rank: number; nickname: string; score: number }

/** 在已授权的开放数据域内处理展示消息。分数键和排序方向由该域本地配置，结果不可传回主域。 */
export async function readFriendRanking(
  api: Pick<WechatApi, 'getFriendCloudStorage'>, message: unknown, scoreKey: string, order: 'asc' | 'desc',
): Promise<FriendRankingRow[]> {
  if (!message || typeof message !== 'object') throw new Error('好友榜展示请求无效');
  const request = message as Record<string, unknown>;
  const keys = Object.keys(request);
  if (!scoreKey.trim() || (order !== 'asc' && order !== 'desc') || keys.length !== 2
      || !keys.includes('type') || !keys.includes('scoreKey') || request.type !== 'showFriendRanking' || request.scoreKey !== scoreKey) {
    throw new Error('好友榜展示请求无效');
  }
  const result = await new Promise<Wechat.GetFriendCloudStorageSuccessCallbackResult>((resolve, reject) => {
    api.getFriendCloudStorage({ keyList: [scoreKey], success: resolve, fail: reject });
  });
  if (!Array.isArray(result.data)) throw new Error('好友榜数据无效');
  const rows: FriendRankingRow[] = [];
  for (const user of result.data) {
    if (!Array.isArray(user?.KVDataList) || typeof user.nickname !== 'string') continue;
    const raw = user.KVDataList.find((item) => item?.key === scoreKey)?.value;
    if (typeof raw !== 'string') continue;
    // 只接收写入端 String(number) 的规范格式，空白、十六进制等不能被宽松转换为有效成绩。
    const score = Number(raw);
    if (Number.isFinite(score) && String(score) === raw) rows.push({ nickname: user.nickname, score, rank: 0 });
  }
  rows.sort((a, b) => order === 'asc' ? a.score - b.score : b.score - a.score);
  // 并列玩家占用各自的位置，下一个不同分数的排名按实际位置计算。
  rows.forEach((row, index) => {
    const previous = rows[index - 1];
    row.rank = previous?.score === row.score ? previous.rank : index + 1;
  });
  return rows;
}
