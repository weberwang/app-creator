import { WorkflowError } from './io.mjs';

/** 类型只决定要检查的玩家行为。小规模例子不代表交付数量，也不作为试玩证据。 */
const genreChecks = {
  puzzle: {
    label: '解谜', focus: '换一个约束后，玩家是否需要重新推理，还是照搬上一题的步骤？',
    example: '沿用同一张推箱地图，把开关移到箱子后方，观察玩家是否先留出绕行空间。',
  },
  simulation: {
    label: '模拟经营', focus: '解锁后，订单和资源瓶颈能否改变下一笔投入？',
    example: '只提供矿镐和背包两项升级，调换短途急单与长途大单，看玩家是否改变升级顺序。',
  },
  roguelike: {
    label: '肉鸽', focus: '随机奖励与已有能力的组合能否改变构筑和冒险路线？',
    example: '在同一个岔路口，分别带着吸血和远射能力开局，看玩家会挑战精英还是进补给房。',
  },
  idle: {
    label: '放置', focus: '离线回来后，积累的资源是否带来新选择，玩家能否看出下次回来的目标？',
    example: '用同一笔离线收益试两次，短时在线可提速，长时间离开可扩仓，比较下次收获。',
  },
  'tower-defense': {
    label: '塔防', focus: '敌群和路径的变化能否让玩家调整布防位置、塔种或升级时机？',
    example: '同一路口先来快兵再来重甲，限制为两个塔位，观察玩家何时把减速塔换成破甲塔。',
  },
  'open-world': {
    label: '开放世界', focus: '地标、通路和发现的奖励能否让玩家主动改变探索路线？',
    example: '只用一座山谷，让玩家看见塔顶和洞口，检查从洞内打开的近路是否改变返程。',
  },
  card: {
    label: '卡牌', focus: '手牌、费用和对手意图是否改变出牌次序或留牌决定？',
    example: '只给一点费用，切换对手的蓄力与重击预告，观察玩家选择攻击牌还是格挡牌。',
  },
  racing: {
    label: '竞速', focus: '弯道和路况能否让玩家通过调整走线、刹车或加速提高成绩？',
    example: '用同一段发卡弯对比晚刹抢内线和提前减速走外线，记录出弯速度与分段用时。',
  },
  rpg: {
    label: '角色扮演', focus: '角色成长和队伍分工能否改变完成任务的方法？',
    example: '同一场护送战只给一个技能点，分别试护盾和定身，观察队伍保护目标时的站位。',
  },
  rhythm: {
    label: '音游', focus: '节奏变化能否引出新的读谱和操作方式，失误反馈能否帮助校正？',
    example: '在同一段四小节里把两次正拍换成切分，重试时检查玩家能否根据偏早或偏晚的提示纠正落点。',
  },
  party: {
    label: '派对', focus: '同伴和对手的行动是否改变分工，落后者能否继续参与？',
    example: '用一间双人厨房交换备菜与出餐职责，临时改变一张订单，观察双方是否重新分工。',
  },
  arcade: {
    label: '街机', focus: '重开后，玩家能否靠改善操作时机和风险判断提高得分？',
    example: '重复一段障碍，在危险边缘放一枚连击奖励，比较稳妥绕行和贴边抢分的结果。',
  },
  other: {
    focus: '找出该类型最有代表性的操作，改变一个条件后，玩家会如何调整做法？',
    example: '同一场景只改一次目标，例如从抢时间改成保住资源，比较两轮的首个操作和结果。',
  },
};

/** 运营方向只供取舍，不把留存缺口自动转换为活动要求。 */
const liveOpsTips = {
  puzzle: '单机解谜可按章节发放解题纪念章，不设每日签到，让玩家按自己的进度解题。',
  simulation: '模拟经营可在离线结算后提供一张每日订单，允许跳过，保留原有生产安排。',
  roguelike: '肉鸽可用每日种子让玩家比较同一起点的不同构筑，普通开局仍可自由选择。',
  idle: '放置游戏可在回归时直接结算离线收益，签到只作额外奖励，漏签不清空累计进度。',
  'tower-defense': '塔防可复用已有地图做限阵挑战，限定可选塔种，主线仍允许使用已解锁的全部防御塔。',
  'open-world': '开放世界可轮换探索委托，提供地标线索，错过委托也能随时探索原区域。',
  card: '卡牌可轮换预组套牌供玩家试用，避免把持有稀有卡设为参赛条件。',
  racing: '竞速可轮换一条赛道做统一用车的计时挑战，保留自由练习和个人最佳成绩。',
  rpg: '角色扮演可在章节结束后开放可回看的伙伴支线，避免限时任务打断主线剧情。',
  rhythm: '音游可每周推荐一组已有曲目，允许自选难度，活动结束后仍可练习原曲。',
  party: '派对游戏可在房间结算后让全员投票选择下一轮趣味规则，保留原规则和自由退出选项。',
  arcade: '街机可在结算页提供每日挑战，保留一键重开，避免活动弹窗打断连续挑战。',
};

/** 按已校验的主副玩法顺序给出建议。纯支撑模块不推断游戏类型。 */
export function genreLiveOpsTips(depth) {
  return (depth?.genres ?? []).map(id => id === 'other'
    ? depth.customGenre + '可在一轮结束后展示个人最佳记录，允许直接离开，先观察玩家是否愿意再试。'
    : liveOpsTips[id]);
}

/** 玩法缺口与内容缺口分别处理，另行记录商业化、运营与留存情况。 */
const dimensionLabels = {
  core: '核心玩法', strategy: '策略', content: '内容', growth: '成长',
  goals: '长期目标', replay: '重玩价值', monetization: '商业化', retention: '运营与留存',
};

/** 仅清理用于比较的文本，展示保留玩家操作、数值和原始标点。 */
function shortText(value, name, limit, concrete) {
  const text = concrete(value, name);
  const key = text.normalize('NFKC').replace(/[\s\p{P}\p{Cf}]/gu, '').toLowerCase();
  if (/[\p{Cc}\u2028\u2029]/u.test(text) || [...text].length > limit
    || !/\p{L}/u.test(key) || /<[^>]*>|\{[^}]*\}|^\[.*\]$|^【.*】$/u.test(text)
    || /^(?:请填写|占位|待填写|待补充)|^(?:模板|示例|待验证|待试玩|待评估|暂无数据|暂无|未知|不适用|其他|自定义|具体依据|具体说明)$/u.test(key)
    || /^(?:足够|不足|有缺口|enough|gap|unknown|na|other|placeholder|x+)$/u.test(key)) {
    throw new WorkflowError(name + ' 须提供不超过 ' + limit + ' 字的单行具体内容，不能使用模板或占位词');
  }
  return key;
}

/** 按填写顺序展示混合类型的各自检查点，不允许输入覆盖内置检查内容。 */
function checksForGenres(depth, concrete) {
  const { genres, customGenre } = depth;
  if (!Array.isArray(genres) || !genres.length || genres.length > 3 || new Set(genres).size !== genres.length
    || genres.some(id => typeof id !== 'string' || !Object.hasOwn(genreChecks, id))) {
    throw new WorkflowError('playDepth.genres 须为 1–3 个不重复的有效游戏类型');
  }
  if (genres.includes('other')) shortText(customGenre, 'playDepth.customGenre', 24, concrete);
  else if (Object.hasOwn(depth, 'customGenre')) throw new WorkflowError('仅 genres 含 other 时可填写 playDepth.customGenre');
  return genres.map(id => id === 'other' ? { label: customGenre, ...genreChecks.other } : { ...genreChecks[id] });
}

/** 即使尚未验证或不适用，也要写明缺少哪项观察或为什么不适用。 */
function validateDimensions(dimensions, fields, concrete) {
  const keys = Object.keys(dimensionLabels);
  if (!dimensions) throw new WorkflowError('playDepth.dimensions 须提供八个维度的判断和依据');
  fields(dimensions, keys);
  const findings = new Set();
  for (const key of keys) {
    const row = dimensions[key];
    const name = 'playDepth.dimensions.' + key;
    if (!row) throw new WorkflowError(name + ' 须提供 status 和 finding');
    fields(row, ['status', 'finding']);
    if (!['enough', 'gap', 'unknown', 'na'].includes(row.status)
      || (row.status === 'na' && ['core', 'content'].includes(key))) {
      throw new WorkflowError(name + '.status 无效，核心玩法和内容不可填 na');
    }
    const finding = shortText(row.finding, name + '.finding', 120, concrete);
    if ([...finding].length < 4) throw new WorkflowError(name + '.finding 须写明具体依据');
    if (findings.has(finding)) throw new WorkflowError(name + '.finding 与其他维度重复，须分别说明依据');
    findings.add(finding);
  }
}

/** 先处理已经明确的玩法问题。只有试玩证明缺少应用机会，且各适用玩法维度均有结论时，才考虑扩量。 */
function decide({ choice, coverage, source, boundary, dimensions }) {
  const mechanics = ['core', 'strategy', 'growth', 'goals', 'replay'];
  const gaps = mechanics.filter(key => dimensions[key].status === 'gap');
  if (choice === 'same' || gaps.length) {
    const reason = choice === 'same' ? '玩家仍沿用同一做法' : gaps.map(key => dimensionLabels[key]).join('、') + '存在缺口';
    return { decision: 'deepen', decisionReason: reason + '，先在现有范围内加深玩法。' };
  }
  if (choice === 'unknown' || coverage === 'unknown') {
    const missing = choice === 'unknown' ? '玩家是否会改变做法' : '现有内容能否覆盖验证目标';
    return { decision: 'test', decisionReason: '先试玩确认' + missing + '。' };
  }
  const unknown = ['core', 'strategy', 'content'].find(key => dimensions[key].status === 'unknown');
  if (unknown) return { decision: 'test', decisionReason: dimensionLabels[unknown] + '的依据不足，先在现有内容中验证。' };
  if (coverage === 'enough' && dimensions.content.status === 'enough') {
    return { decision: 'keep', decisionReason: '玩家做法已有变化，现有内容足以覆盖验证目标。' };
  }
  if (coverage !== 'exhausted' || dimensions.content.status !== 'gap') {
    return { decision: 'test', decisionReason: '内容判断与实际覆盖情况不一致，先核对是否缺少应用机会。' };
  }
  if (source !== 'playtest') return { decision: 'test', decisionReason: '目前只有设计推演，先试玩验证内容是否耗尽。' };
  // 商业化与留存状态均不触发扩量，也不阻止已有充分玩法证据的后续建议。
  const untested = mechanics.find(key => dimensions[key].status === 'unknown');
  if (untested) return { decision: 'test', decisionReason: dimensionLabels[untested] + '仍待试玩验证，暂不建议扩量。' };
  if (boundary === 'fixed') return { decision: 'deepen', decisionReason: '试玩发现应用机会不足，规模已限定，先重组现有内容。' };
  return { decision: 'expand', decisionReason: '试玩已验证不同做法，现有应用机会已耗尽，建议后续补充最小增量。' };
}

/** 复用 V0 记录校验，对每次输入和回放重新推导类型检查点、结论及原因。 */
export function evaluatePlayDepth(depth, { fields, concrete }) {
  const checks = checksForGenres(depth, concrete);
  validateDimensions(depth.dimensions, fields, concrete);
  return { ...decide(depth), genreChecks: checks };
}
