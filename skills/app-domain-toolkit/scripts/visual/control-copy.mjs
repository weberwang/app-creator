/** 控件语义只用于比对，内部身份、读屏名称和例外依据不进入生图正文。 */
import { isDeepStrictEqual } from 'node:util';

/** 只有具体依据能放宽单个控件的可见短句，不能豁免业务数值或改变奖励种类。 */
export function validCopyException(entry, ad = false) {
  const { reason, basis, adjustment, text } = entry ?? {};
  // 观看条件靠专用图标表达，不能自行用“怕看不懂”恢复观看前缀或文字角标。
  if (ad && !['user', 'platform'].includes(reason) && meaningful(text) && adAction(text)) return false;
  return ['user', 'platform', 'clarity', 'accessibility', 'consequence'].includes(reason) && meaningful(basis)
    && !/^(?:可能看不懂|更保险|图标不清楚|用户要求|平台要求)$/u.test(basis.trim())
    && (reason !== 'clarity' || meaningful(adjustment));
}

/** 拒绝空白与模板占位，保留实际文案的大小写及空格。 */
export function meaningful(value) {
  return typeof value === 'string' && Boolean(value.trim()) && !/^(?:todo|tbd|待填写.*|replace(?:[-_ ].*)?|<[^>]+>|\.\.\.)$/iu.test(value.trim());
}

/** 只核对用户实际读到的原文。保留模拟经营、操作演示等业务用语，不扫描资源路径、文案键或验证记录。 */
export function hasDraftMarker(value) {
  if (typeof value !== 'string') return false;
  const text = value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '').trim();
  const marker = /(?<![a-z0-9])(?:mock(?:[-_ ]?(?:up|data|api))?|demo|placeholder|lorem\s+ipsum|(?:fake|dummy|sample|test)[-_ ]+(?:data|text)|tbd)(?![a-z0-9])/iu;
  const description = /(?:模拟|演示|测试|示例|临时|占位)数据|(?:临时|测试|占位|示例)(?:文本|文案|标题|字样)|仅供(?:演示|测试)|(?:接口|功能)(?:尚未|暂未|待)接入|模拟(?:接口|返回|成功)|假数据/u;
  // 西语 Todo 和中文“模拟”都可以是正常业务用语，仅匹配独立的编辑标记。
  const tag = /(?:^|[(【\[])\s*(?:模拟|演示|占位|调试|测试用|待替换|待填写|此处填写文案|todo|stub|dummy)\s*(?:$|[)】\]]|:)/iu;
  return marker.test(text) || description.test(text) || tag.test(text);
}

/** 中文去空格后匹配，英文保留词界。入口检查和图文去重共用同一组观看动词。 */
const watchChinese = /(?:看|观看|觀看|觀賞|播放)(?:完|一段|一次|完整|激励|激勵)*(?:广告|廣告|视频|視頻|影片)/u;
const watchEnglish = /\bwatch\s*(?:an?\s*)?(?:rewarded\s*)?(?:ads?|videos?)\b/iu;

/** 只识别明确的观看动作，不把广告不可用、隐私说明等独立状态当作按钮副本。 */
export function adAction(value) {
  const text = value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '').trim();
  const label = text.replace(/\s+/gu, '');
  return watchChinese.test(label) || /^(?:广告|廣告|ads?)$/iu.test(label) || watchEnglish.test(text);
}

/** 观看和所得动作必须相连，不能将两处独立的视频说明拼成一项奖励。 */
const rewardChinese = new RegExp(watchChinese.source
  + /(?:后|後|即可|可|来|來|以|免费|免費|立即|并|並|再|换取|換取|[,:·])*/u.source
  + /(?:跳[过過]?(?:本|此|这|這)?[关關]|复活|復活|继续挑战|续命|重试|换款|換款|解[锁鎖]|领取|領取|获得|獲得|得(?=[\p{L}\d])|翻倍|双倍|加速|[+×x]\d)/u.source, 'iu');
const rewardEnglish = new RegExp(watchEnglish.source
  + /\s+(?:(?:to|and|for)\s+)?(?:skip|revive|retry|unlock|claim|get|double|earn|continue)\b/u.source, 'iu');

/** 识别把观看条件和所得动作拼在一起的入口，不把播放回放、流量提醒等正文当成奖励。 */
export function rewardedAction(value) {
  if (!meaningful(value)) return false;
  const text = value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '');
  return rewardChinese.test(text.replace(/\s+/gu, '')) || rewardEnglish.test(text);
}

/** 仅用于表意比对。保留原始画面文字与读屏文案，避免影响本地化格式。 */
function normalized(text) {
  return text.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
}

/** 从组合中分离数值后再核对图标或邻近上下文。不同对象的同值不构成重复。 */
export function repeatsIcon(meaning, value, ad) {
  if (ad && adAction(value)) return true;
  const icon = normalized(meaning);
  const label = normalized(value).replace(/^点击(?:进入)?/u, '');
  const quantity = /[+\-×x]?\p{Nd}+(?:[.,:/]\p{Nd}+)*/gu;
  return label === icon || label.replace(quantity, '') === icon;
}

/** 素材按各自的图标含义登记。多图标入口中只有专用广告图形能证明观看条件。 */
export function isAdIcon(icon) {
  return meaningful(icon) && /(?:广告|廣告|\bads?\b)/iu.test(icon);
}

/** 仅从明确的数据语义推导数值模板。未声明的文字不从名称、对象键或策划说明回填。 */
export function derivePresentation(semantic, presentation, benefit) {
  if (!presentation || presentation.visibleText !== undefined) return presentation;
  const source = benefit ?? semantic;
  if (!Number.isFinite(source?.value)) return presentation;
  const operation = benefit ? benefit.operation : semantic.action;
  const formats = new Map([
    ['add', '+{value}'], ['multiply', 'x{value}'], ['claim', '+{value}'],
    ['inventory', '×{value}'], ['balance', '{value}'], ['count', '{value}'],
  ]);
  const format = formats.get(operation);
  return format ? { ...presentation, visibleText: [format] } : presentation;
}

/** 必要文字保留原文。数字两侧不能接续位数、小数或千位分隔，防止 ¥12 错配 ¥120。 */
export function displaysTerm(values, term) {
  if (!Array.isArray(values) || !meaningful(term)) return false;
  return values.some(text => {
    if (typeof text !== 'string') return false;
    for (let start = text.indexOf(term); start >= 0; start = text.indexOf(term, start + term.length)) {
      if (/^\p{Nd}/u.test(term) && /\p{Nd}[.,，．]?$/u.test(text.slice(0, start))) continue;
      if (/\p{Nd}$/u.test(term) && /^[.,，．]?\p{Nd}/u.test(text.slice(start + term.length))) continue;
      return true;
    }
    return false;
  });
}

/** 只核对明确登记的数值，按整枚数字检查变化方向。例外可用短句表达增量，不能改变数值。 */
function checkNumber(spec, values, allowed, label, issues) {
  const { action, value } = spec.semantic ?? {};
  if (!Number.isFinite(value) || (!values.length && spec.presentation?.stateFeedback === 'progress')) return;
  const matches = values.some(text => {
    const numbers = normalized(text).replace(/−/gu, '-').replace(/,(?=\d{3}(?!\d))/gu, '').match(/[+\-]?\d+(?:\.\d+)?/gu) ?? [];
    return numbers.some(token => Number(token) === value &&
      (action !== 'claim' || token.startsWith('+') || (allowed && text === spec.exception.text)));
  });
  if (!matches) {
    issues.push(label + ' 的 visibleText 缺少正确的 semantic.value ' + value + ' 或变化方向');
  }
}

/** 只检查有清晰语义依据的重复和缺失。危险操作与必读信息不能因图标、状态或同名上下文被删除。 */
function checkInformation(spec, icons, values, allowed, label, issues) {
  const { action, object, value, context = [], requiredText = [], group, sharedKey } = spec.semantic ?? {};
  if (![action, object].every(meaningful)) issues.push(label + ' 须在 semantic 中声明 action 和 object');
  if (value !== undefined && (!Number.isFinite(value) || spec.benefit?.value !== undefined)) {
    issues.push(label + ' 的 semantic.value 须为有限数值，权益数值只由 benefit 提供');
  }
  if ([group, sharedKey].some(key => key !== undefined && !meaningful(key))) issues.push(label + ' 的 semantic.group 或 sharedKey 无效');
  if (![context, requiredText].every(list => Array.isArray(list) && list.every(meaningful))) {
    issues.push(label + ' 的 semantic.context 和 requiredText 须为非空短语组成的数组');
    return;
  }
  const important = ['delete', 'pay', 'purchase', 'authorize'].includes(action) || spec.semantic?.critical === true;
  if (important && !values.some(text => /\p{L}/u.test(text))) issues.push(label + ' 重要操作须用文字说明动作和对象');
  for (const term of requiredText) if (!displaysTerm(values, term)) issues.push(label + ' 缺少必要文字 ' + term);
  const feedback = spec.presentation?.stateFeedback;
  if (!meaningful(feedback)) issues.push(label + ' 须声明 presentation.stateFeedback，静态内容用 none');
  if (!icons.length && !values.length && !['loading', 'progress'].includes(feedback)) {
    issues.push(label + ' 没有可见原文，须提供独立表意的图标或可见状态反馈');
  }
  checkNumber(spec, values, allowed, label, issues);
  const seen = new Set();
  for (const text of values) {
    const key = normalized(text);
    // 分数的分子和分母可能相等。只对具有相同文字含义的片段或明确的单值用途消重。
    if (seen.has(key) && (/\p{L}/u.test(text) || ['claim', 'inventory', 'balance', 'count'].includes(action))) {
      issues.push(label + ' 的 visibleText 重复表达 ' + text);
    }
    seen.add(key);
    if (allowed && text === spec.exception.text) continue;
    // 不能通过标记必读文字绕过广告标识和指定原文的专门约束。
    if ((important || requiredText.includes(text)) && !(spec.condition === 'ad' && adAction(text))) continue;
    if (context.some(term => repeatsIcon(term, text, false)) || (feedback !== 'none' && meaningful(feedback) && normalized(feedback) === key)) {
      issues.push(label + ' 的 visibleText 重复上下文或状态反馈 ' + text);
    }
    if (icons.some(icon => repeatsIcon(icon, text, spec.condition === 'ad'))) {
      issues.push(label + ' 的 visibleText 实际 ' + JSON.stringify(values) + ' 重复图标含义，期望只保留必要数值或动作'
        + (spec.condition === 'ad' ? '。不能用 clarity 补回观看条件或文字角标' : '，确需原文时填写本控件 exception'));
    }
    if (spec.interactive !== false && /^点击进入.+/u.test(key)) issues.push(label + ' 请精简操作描述，仅保留实际动作 ' + text);
  }
}

/** 图标相对文字的位置。生图只消费排版指令，不能把字段值作为画面文案。 */
export const controlArrangements = Object.freeze({
  'icon-top': '图标在上，文字在下，水平中心对齐',
  'icon-bottom': '文字在上，图标在下，水平中心对齐',
  'icon-left': '图标在左，文字在右，垂直中心对齐',
  'icon-right': '文字在左，图标在右，垂直中心对齐',
});

/** 只在同屏同一信息组中合并同义说明，互斥状态、不同对象和仅数值相同的控件互不影响。 */
export function checkControlGroup(specs, issues) {
  const seen = new Map();
  const directions = new Map();
  for (const spec of specs) {
    // 无方向的纯文字按钮可与图文按钮等大。未声明的图文方向到拆解时按实测边界复核。
    const direction = spec?.presentation?.arrangement;
    if (spec?.compactGroup && direction !== undefined) {
      const key = JSON.stringify([spec.stateId, spec.compactGroup]);
      if (directions.has(key) && directions.get(key) !== direction) issues.push('同组控件 ' + spec.compactGroup + ' 图文排列方向不一致');
      directions.set(key, direction);
    }
    const { group, action, object, value, requiredText } = spec?.semantic ?? {};
    if (!meaningful(group)) continue;
    const { label, visibleText } = controlCopy(spec, []);
    for (const text of visibleText) {
      if (!/\p{L}/u.test(text)) continue;
      const key = JSON.stringify([spec.stateId, group, action, object, value, normalized(text).replace(/[。.!！]+$/u, '')]);
      if (seen.has(key) && spec.exception?.text !== text && !(Array.isArray(requiredText) && requiredText.includes(text))) {
        issues.push(label + ' 与 ' + seen.get(key) + ' 重复说明，请合并标题、正文或相邻控件的共享信息');
      }
      seen.set(key, spec.id);
    }
  }
}

/** 数值直接来自业务定义。中文读屏可使用「双倍」，其他语言用 {value} 自行组织语序。 */
function formatCopy(text, benefit) {
  if (!benefit || typeof text !== 'string') return text;
  const { operation, value } = benefit;
  if (operation === 'multiply') text = text.replaceAll('{multiplier}', value === 2 ? '双倍' : value + '倍');
  return Number.isFinite(value) ? text.replaceAll('{value}', String(value)) : text;
}

/** 只识别控件自己明确的变化量，避免把其他控件、帮助正文或基数当作奖励。 */
function numericConflict(text, benefit) {
  const words = { 双: 2, 翻: 2, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const matches = text.normalize('NFKC').matchAll(/(?<![\da-z])([x×+])\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*倍|([双翻两二三四五六七八九十])倍/giu);
  for (const [, sign, number, times, word] of matches) {
    const operation = sign === '+' ? 'add' : 'multiply';
    if (operation !== benefit.operation || Number(words[word] ?? number ?? times) !== benefit.value) return true;
  }
  return false;
}

/** 生成预期文案，供方案、提示词、节点和运行观察使用；返回的问题都定位到原控件和状态。 */
export function controlCopy(spec, issues) {
  const { id, stateId, placementId, condition = 'ordinary', benefit, presentation, accessibleName, exception } = spec ?? {};
  const label = (placementId ? '点位 ' + placementId + ' ' : '') + '控件 ' + (id ?? '缺失') + '（' + (stateId ?? '缺失') + '）';
  if (![id, stateId, accessibleName].every(meaningful)) issues.push(label + ' 须声明 id、stateId 和完整读屏名称 accessibleName');
  if (!['ad', 'purchase', 'free', 'resource', 'ordinary'].includes(condition)) issues.push(label + ' 缺少有效的 condition 操作条件');
  if (spec?.visibleText !== undefined || spec?.iconMeaning !== undefined) issues.push(label + ' 只在 presentation 登记 icons、visibleText');
  const icons = Array.isArray(presentation?.icons) ? presentation.icons.filter(meaningful) : [];
  if (icons.length !== presentation?.icons?.length || !Array.isArray(presentation?.icons) || new Set(icons).size !== icons.length) {
    issues.push(label + ' 的 presentation.icons 须为不重复的图标数组，无图标传 []');
  }
  const adIcon = icons.some(isAdIcon);
  if (condition === 'ad' && !adIcon) {
    issues.push(label + ' 须提供明确广告标识 iconMeaning，普通播放键不能表示广告条件');
  }
  if (condition !== 'ad' && icons.some(icon => /^(?:观看|看|激励)?(?:广告|廣告|ads?)(?:标识|图标)?(?:$|[、，+ ])/iu.test(icon))) {
    issues.push(label + ' 无广告条件，不能使用广告标识');
  }
  // 读屏不依赖图标。只检查能明确判断的中文名称，不要求其他语种夹入中文。
  if (condition === 'ad' && /领取|观看|增加|复活|解锁|批处理|跳[过過]?(?:本|此)?[关關]/u.test(accessibleName) && !isAdIcon(accessibleName)) {
    issues.push(label + ' 的中文 accessibleName 须说明广告条件');
  }
  const { operation, value } = benefit ?? {};
  const numeric = ['multiply', 'add'].includes(operation);
  if (benefit !== undefined && (!meaningful(benefit?.type) || !['multiply', 'add', 'unlock', 'access'].includes(operation)
      || (numeric ? !Number.isFinite(value) || value <= (operation === 'multiply' ? 1 : 0) : value !== undefined))) {
    issues.push(label + ' 须提供有效权益类型、操作及适用数值 benefit');
  }
  const multiple = operation === 'multiply';
  if (multiple && typeof spec.baseVisible !== 'boolean') issues.push(label + ' 须用 baseVisible 说明基数是否已显示');
  if (numeric && !(multiple ? /\{value\}|\{multiplier\}/u : /\{value\}/u).test(accessibleName)) {
    issues.push(label + ' 的 accessibleName 须引用本次收益 {value}' + (multiple ? ' 或 {multiplier}' : ''));
  }
  // 已知基数时只显示倍率。固定增量可用带对象和单位的短句，仍引用同一数值。
  const compact = multiple ? 'x' + value : '+' + value;
  const supplied = derivePresentation(spec?.semantic, presentation, benefit)?.visibleText;
  const source = numeric ? benefit : spec?.semantic;
  let visibleText = [];
  if (!Array.isArray(supplied) || !supplied.every(meaningful)) {
    issues.push(label + ' 须在 visibleText 列出可见原文，无文字时传 []');
  } else visibleText = supplied.map(text => formatCopy(text, source));
  const ad = condition === 'ad';
  // 预览稿可能把场记板标成普通播放键。先核对交互条件，不能靠省略广告字段跳过检查。
  if (!ad && spec?.interactive !== false && visibleText.some(rewardedAction)) {
    issues.push(label + ' 的按钮文字混入观看条件，请声明 condition 为 ad，用激励广告图标配动作或收益');
  }
  const allowed = validCopyException(exception, ad) && meaningful(exception?.text) && visibleText.includes(exception.text);
  const arrangement = presentation?.arrangement;
  if (arrangement !== undefined && (typeof arrangement !== 'string' || !Object.hasOwn(controlArrangements, arrangement)
      || !icons.length || !visibleText.length)) {
    issues.push(label + ' 的 presentation.arrangement 仅用于图文组合，须选 icon-top、icon-bottom、icon-left 或 icon-right');
  }
  checkInformation(spec ?? {}, icons, visibleText, allowed, label, issues);
  const name = formatCopy(accessibleName, source);
  if (visibleText.some(hasDraftMarker)) issues.push(label + ' 的 visibleText 须使用正式方案文案');
  if (hasDraftMarker(name)) issues.push(label + ' 的 accessibleName 须使用正式方案文案');
  if ([...visibleText, name].some(text => typeof text === 'string' && /\{(?:multiplier|value)\}/u.test(text))) {
    issues.push(label + ' 的文案包含未解析的数值模板，须与 benefit.operation 匹配');
  }
  if (exception !== undefined && !allowed) {
    issues.push(label + ' 的 exception 须绑定本控件的可见原文与具体例外依据');
  }
  if (numeric) {
    const compactOnly = multiple && spec.baseVisible;
    const invalid = compactOnly ? !isDeepStrictEqual(visibleText, [compact])
      : !visibleText.some(text => text.includes(compact) || (multiple && text.includes(formatCopy('{multiplier}', benefit))));
    if (!(allowed && visibleText.length === 1) && (invalid || (multiple && !spec.baseVisible && isDeepStrictEqual(visibleText, [compact])))) {
      issues.push(label + ' 的 visibleText 实际 ' + JSON.stringify(visibleText)
        + '，期望 ' + compact + (multiple && !spec.baseVisible ? ' 及可理解的基数说明' : ''));
    }
  }
  if (benefit && [...visibleText, name].some(text => meaningful(text) && numericConflict(text, benefit))) {
    issues.push(label + ' 的 visibleText 或 accessibleName 与权益不符，实际 ' + JSON.stringify([visibleText, name])
      + '，期望 ' + (numeric ? compact : benefit.type));
  }
  return { label, visibleText, accessibleName: name, iconMeaning: icons.length > 1 ? icons : icons[0] };
}

/** 按本状态同一控件比对真实文字与业务身份。只比较已登记的字段，页面其他正文不参与。 */
export function compareControlCopy(spec, actual, source, issues) {
  const { label, visibleText, accessibleName, iconMeaning } = controlCopy(spec, issues);
  if (!actual) {
    issues.push(label + ' 在 ' + source + ' 中缺失，期望 ' + JSON.stringify(visibleText));
    return;
  }
  const expected = { placementId: spec.placementId, benefitType: spec.benefit?.type, iconMeaning, visibleText, accessibleName };
  for (const [key, value] of Object.entries(expected)) {
    if (!isDeepStrictEqual(actual[key], value)) {
      issues.push(label + ' ' + source + '.' + key + (key === 'benefitType' ? ' 奖励类型冲突' : '')
        + '，实际 ' + (JSON.stringify(actual[key]) ?? '缺失') + '，期望 ' + (JSON.stringify(value) ?? '不设置'));
    }
  }
}

/** 只将该控件声明的下标映射为实际文字，禁止通过更换下标借用邻近控件的正确数值。 */
export function checkPromptControls(inputs, issues, checkInstructions) {
  const { controlSpecs, sections, requiredVisibleText, stateId } = inputs;
  if (controlSpecs === undefined) {
    if (Array.isArray(sections) && sections.some(section => section?.placementId !== undefined || section?.benefitType !== undefined)) {
      issues.push('含点位或权益的 sections 须绑定本状态的 controlSpecs');
    }
    return;
  }
  if (!Array.isArray(controlSpecs) || !meaningful(stateId)) {
    issues.push('controlSpecs 必须为当前 stateId 的控件数组');
    return;
  }
  const byId = new Map((Array.isArray(sections) ? sections : []).map(section => [section?.id, section]));
  const ids = new Set();
  const assigned = new Set();
  checkControlGroup(controlSpecs, issues);
  for (const spec of controlSpecs) {
    if (!meaningful(spec?.id) || spec.stateId !== stateId || ids.has(spec.id)) {
      issues.push('controlSpecs 控件 ' + (spec?.id ?? '缺失') + ' 重复或不属于当前状态 ' + stateId);
      continue;
    }
    ids.add(spec.id);
    const section = byId.get(spec.id);
    const indexes = section?.visibleTextIndexes;
    if (Array.isArray(indexes)) for (const index of indexes) assigned.add(index);
    const visibleText = Array.isArray(indexes) ? indexes.map(index => requiredVisibleText?.[index]) : undefined;
    compareControlCopy(spec, section && { ...section, visibleText }, 'sections[' + spec.id + '] 对应 requiredVisibleText', issues);
    // 单节内明确要求绘制的标签须属于该控件，即使该文字已列在页面其他位置。
    if (typeof section?.text === 'string' && Array.isArray(visibleText)) checkInstructions?.(section, visibleText, spec);
  }
  if (Array.isArray(requiredVisibleText)) requiredVisibleText.forEach((text, index) => {
    if (!assigned.has(index)) issues.push('requiredVisibleText[' + index + '] ' + text + ' 未归属于当前状态的 presentation.visibleText');
  });
  for (const section of byId.values()) {
    if (!ids.has(section?.id) && (section?.placementId !== undefined || section?.benefitType !== undefined
      || section?.iconMeaning !== undefined || section?.visibleTextIndexes !== undefined)) {
      issues.push('sections 中的控件 ' + section.id + ' 未绑定状态 ' + stateId + ' 的 controlSpecs');
    }
  }
}
