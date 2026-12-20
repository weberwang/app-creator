/** 控件语义只用于比对，内部身份、读屏名称和例外依据不进入生图正文。 */
import { isDeepStrictEqual } from 'node:util';

/** 只有具体依据能放宽单个控件的可见短句，不能豁免业务数值或改变奖励种类。 */
export function validCopyException(entry, ad = false) {
  const { reason, basis, adjustment, text } = entry ?? {};
  // 观看条件靠专用图标表达，不能自行用“怕看不懂”恢复观看前缀或文字角标。
  if (ad && reason === 'clarity' && meaningful(text) && adAction(text)) return false;
  return ['user', 'platform', 'clarity'].includes(reason) && meaningful(basis)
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

/** 只识别明确的观看动作，不把广告不可用、隐私说明等独立状态当作按钮副本。 */
export function adAction(value) {
  const text = value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '').trim();
  const label = text.replace(/\s+/gu, '');
  // 中英文分别识别，保留英文词界，避免 “Watch video to …” 去空格后漏检。
  return /(?:看|观看|觀看|觀賞|播放)(?:完|一段|一次|完整|激励|激勵)*(?:广告|廣告|视频|視頻|影片)/u.test(label)
    || /^(?:广告|廣告|ads?)$/iu.test(label)
    || /\bwatch\s*(?:an?\s*)?(?:rewarded\s*)?(?:ads?|videos?)\b/iu.test(text);
}

/** 方案、直接设计与生图共用同一图标含义判断。收益数值和独立动作不算重复说明。 */
export function repeatsIcon(meaning, value, ad) {
  const label = value.normalize('NFKC').replace(/\s+/gu, '');
  const icon = meaning.normalize('NFKC').replace(/\s+/gu, '');
  if (ad && adAction(value)) return true;
  return label === icon || label === '点击' + icon || label === '点击进入' + icon;
}

/** 数值直接来自业务定义。中文读屏可使用「双倍」，其他语言用 {value} 自行组织语序。 */
function formatCopy(text, benefit) {
  if (!benefit || typeof text !== 'string') return text;
  const { operation, value } = benefit;
  if (operation === 'multiply') text = text.replaceAll('{multiplier}', value === 2 ? '双倍' : value + '倍');
  return ['multiply', 'add'].includes(operation) ? text.replaceAll('{value}', String(value)) : text;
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
  const { id, stateId, placementId, condition, benefit, iconMeaning, accessibleName, exception } = spec ?? {};
  const label = (placementId ? '点位 ' + placementId + ' ' : '') + '控件 ' + (id ?? '缺失') + '（' + (stateId ?? '缺失') + '）';
  if (![id, stateId, accessibleName].every(meaningful)) issues.push(label + ' 须声明 id、stateId 和完整读屏名称 accessibleName');
  if (!['ad', 'purchase', 'free', 'resource', 'ordinary'].includes(condition)) issues.push(label + ' 缺少有效的 condition 操作条件');
  if (iconMeaning !== undefined && !meaningful(iconMeaning)) issues.push(label + ' 的 iconMeaning 须说明图标含义');
  const adIcon = meaningful(iconMeaning) && /(?:广告|廣告|\bads?\b)/iu.test(iconMeaning);
  if (condition === 'ad' && !adIcon) {
    issues.push(label + ' 须提供明确广告标识 iconMeaning，普通播放键不能表示广告条件');
  }
  if (condition !== 'ad' && /^(?:观看|看|激励)?(?:广告|廣告|ads?)(?:标识|图标)?(?:$|[、，+ ])/iu.test(iconMeaning)) {
    issues.push(label + ' 无广告条件，不能使用广告标识');
  }
  // 读屏不依赖图标。只检查能明确判断的中文名称，不要求其他语种夹入中文。
  if (condition === 'ad' && /领取|观看|增加|复活|解锁|批处理/u.test(accessibleName) && !/(?:广告|廣告|\bads?\b)/iu.test(accessibleName)) {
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
  const supplied = spec?.visibleText === undefined && numeric ? [compact] : spec?.visibleText;
  let visibleText = [];
  if (!Array.isArray(supplied) || !supplied.every(meaningful)) {
    issues.push(label + ' 须在 visibleText 列出可见原文，无文字时传 []');
  } else visibleText = supplied.map(text => formatCopy(text, benefit));
  if (!visibleText.length && !meaningful(iconMeaning)) issues.push(label + ' 没有可见原文，须用 iconMeaning 说明独立表意的图标');
  const ad = condition === 'ad';
  const allowed = validCopyException(exception, ad) && meaningful(exception?.text) && isDeepStrictEqual(visibleText, [exception.text]);
  if (!allowed && meaningful(iconMeaning) && visibleText.some(text => repeatsIcon(iconMeaning, text, ad))) {
    issues.push(label + ' 的 visibleText 实际 ' + JSON.stringify(visibleText) + ' 重复图标含义，期望只保留必要数值或动作'
      + (ad ? '。用专用广告图标配「换款」等动作，不能用 clarity 补回观看条件或文字角标' : '，确需原文时填写本控件 exception'));
  }
  const name = formatCopy(accessibleName, benefit);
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
    if (!allowed && (invalid || (multiple && !spec.baseVisible && isDeepStrictEqual(visibleText, [compact])))) {
      issues.push(label + ' 的 visibleText 实际 ' + JSON.stringify(visibleText)
        + '，期望 ' + compact + (multiple && !spec.baseVisible ? ' 及可理解的基数说明' : ''));
    }
  }
  if (benefit && [...visibleText, name].some(text => meaningful(text) && numericConflict(text, benefit))) {
    issues.push(label + ' 的 visibleText 或 accessibleName 与权益不符，实际 ' + JSON.stringify([visibleText, name])
      + '，期望 ' + (numeric ? compact : benefit.type));
  }
  return { label, visibleText, accessibleName: name };
}

/** 按本状态同一控件比对真实文字与业务身份。只比较已登记的字段，页面其他正文不参与。 */
export function compareControlCopy(spec, actual, source, issues) {
  const { label, visibleText, accessibleName } = controlCopy(spec, issues);
  if (!actual) {
    issues.push(label + ' 在 ' + source + ' 中缺失，期望 ' + JSON.stringify(visibleText));
    return;
  }
  const expected = { placementId: spec.placementId, benefitType: spec.benefit?.type, iconMeaning: spec.iconMeaning, visibleText, accessibleName };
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
  for (const spec of controlSpecs) {
    if (!meaningful(spec?.id) || spec.stateId !== stateId || ids.has(spec.id)) {
      issues.push('controlSpecs 控件 ' + (spec?.id ?? '缺失') + ' 重复或不属于当前状态 ' + stateId);
      continue;
    }
    ids.add(spec.id);
    const section = byId.get(spec.id);
    const indexes = section?.visibleTextIndexes;
    const visibleText = Array.isArray(indexes) ? indexes.map(index => requiredVisibleText?.[index]) : undefined;
    compareControlCopy(spec, section && { ...section, visibleText }, 'sections[' + spec.id + '] 对应 requiredVisibleText', issues);
    // 单节内明确要求绘制的标签须属于该控件，即使该文字已列在页面其他位置。
    if (typeof section?.text === 'string' && Array.isArray(visibleText)) checkInstructions?.(section, visibleText, spec);
  }
  for (const section of byId.values()) {
    if (!ids.has(section?.id) && (section?.placementId !== undefined || section?.benefitType !== undefined)) {
      issues.push('sections 中的控件 ' + section.id + ' 未绑定状态 ' + stateId + ' 的 controlSpecs');
    }
  }
}
