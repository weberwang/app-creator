/** 生图输入的客观准备与覆盖校验；不调用工具、不登记发送或视觉验收。 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { adAction, checkPromptControls, controlArrangements, hasDraftMarker, meaningful, repeatsIcon, rewardedAction, validCopyException } from './control-copy.mjs';
import { assessDesignSize } from './design-size.mjs';

/** 方向紧随所属控件，防止相邻按钮互换排法后仍被判断成提示词完整。 */
function sectionInstruction(inputs, section) {
  const text = typeof section?.text === 'string' ? section.text.trim() : '';
  const spec = Array.isArray(inputs.controlSpecs) && inputs.controlSpecs.find(item => item?.id === section?.id);
  const direction = spec?.presentation?.arrangement;
  return typeof direction === 'string' && Object.hasOwn(controlArrangements, direction)
    ? text + '（' + controlArrangements[direction] + '，图文整体居中）' : text;
}

/** 普通对象与数组分开校验，避免将任意 JSON 当作制作输入。 */
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

/** 卡片任务和提示词使用同一规则，避免游戏与应用各写一套文案要求。 */
export const VISUAL_COPY_RULE = '同一信息只表达一次。优先用图形、图标、数字和状态表达操作与结果，避免复述上下文。只使用清单内的正式方案文案，保留指定文案、业务正文、关键条件和必要数值。不要绘制内部名称、读屏说明、研发标签、设计说明、额外文字、占位字或伪文字。';

/** 设计时先收紧内容与容器，已冻结的还原稿和独立部件不重新排版。 */
export const UI_LAYOUT_RULE = '设计界面时，图标已表意就禁止另加同义标题、图注或操作说明。用可辨认的图形和必要数值表达条件，保留能区分操作、费用和后果的文字。必要数值紧邻图标，去掉空槽。按钮底板按图文组加适量内边距紧凑排布，面板随内容收拢。弹窗同组纵排按钮按最宽图文统一宽度，默认同宽同高、沿同一竖直中轴排列，图文整体居中，上下留足内距，组内净距约为按钮高度的四分之一。避免细长底板、文字贴边或遮挡主内容。遵守指定文案和布局。';

/** 常态与事件分开描述，避免把短时反馈画进底板。局部编辑不得改变冻结区域。 */
const UI_LIGHTING_RULE = '在本次可设计范围内，先用位置、留白、填充和轮廓突出主操作，次要入口降低反差。控件常态保持低反射，材质反光跟随光源，主操作可用局部亮边。避免装饰性白色亮斑、整圈亮边和常驻外发光。强光仅用于本帧明确触发的短时反馈，避开文字和图标。';

/** 还原稿沿用已确认的材质；纯展示内容不引入额外的操作提示。 */
function needsLightingRule(inputs) {
  return inputs?.mode !== 'reproduce' && Array.isArray(inputs?.controlSpecs)
    && inputs.controlSpecs.some(spec => spec && spec.interactive !== false);
}

/** 只查明确要求的强装饰光。按分句区分主体、控件和否定指令，避免误拦机甲反光或去高光的返修。 */
function checkControlLighting(text, issues, id) {
  if (!meaningful(text)) return;
  const strong = /(?:明亮|强烈?|刺眼|耀眼|镜面|高亮|纯?白色?)的?(?:高光|亮斑|反光)|(?:整圈|环绕|一圈|全周)的?(?:白色?)?(?:发光描边|亮边|光边|高光)|(?:常驻|持续|永久|一直)的?(?:[金蓝黄红白青紫]色?)?(?:外发光|发光描边|辉光|扫光|闪烁)|(?:bright|strong) highlights?|persistent outer glow/giu;
  for (const sentence of text.split(/[。！？；;\n]/u)) {
    let onControl = Boolean(id);
    for (const clause of sentence.split(/[，,]|但是?|同时要求/u)) {
      if (buttonContext.test(clause) || /控件|操作区/u.test(clause)) onControl = true;
      else if (/角色|装甲|机甲|武器|场景|背景|展台/u.test(clause)) onControl = false;
      if (!onControl) continue;
      for (const match of clause.matchAll(strong)) {
        const before = clause.slice(0, match.index);
        if (/(?:禁止|不要|不加|不得|不使用|不带|没有|避免|移除|去除|去掉|取消|无|禁用|关闭(?!按钮|入口|控件)|勿|不允许|no |without )(?:(?!改为|另加|换成).)*$/iu.test(before)) continue;
        // 有材质、光源和局部范围依据的反射不等于装饰；整圈亮边和常驻光不适用此例外。
        if (/高光|反光|亮斑/u.test(match[0]) && !/整圈|环绕|一圈|全周/u.test(match[0])
          && /金属|玻璃|烤漆|釉面|光滑/u.test(clause) && /主光|光源|受光|入射光/u.test(clause)
          && /局部|小块|小范围|倒角/u.test(clause)) continue;
        // 短时反馈要同时说明触发动作和收尾，不能只写“奖励”就放行常驻发光。
        if (/按下|点击|触发|到账|达成/u.test(clause) && /短暂|瞬间|短时|淡出|消退|毫秒/u.test(clause)
          && !/常驻|持续|永久|一直/u.test(match[0])) continue;
        issues.push((id ? '控件 ' + id : '提示词') + ' 含常态强光「' + match[0] + '」，请改用低反射填充、局部亮边，或写明触发动作与短时反馈');
      }
    }
  }
}

/** 只识别明确的广告图形，普通播放键可能代表回放，不能据此省掉观看条件。 */
function hasAdIcon(text) {
  return /(?:广告|廣告|广告视频|\bads?)\s*(?:图标|圖標|标识|徽标|icon\b)/iu.test(text);
}

/** 否定指令只在当前短句内生效，避免把后续明确要求绘制的内容一起忽略。 */
function positiveInstructions(text) {
  return text.replace(/(?:不要|不得|禁止|避免|无需|别|勿|不再|不应|不允许|不)\s*(?:显示|绘制|画|写上|写|添加|另加|标注|加上?|使用|放置)[^，。！？；,\n]*/gu, '');
}

/** 独立预览可能只描述图形和动作，没有广告点位或正式的控件清单。 */
const buttonContext = /按钮|按鈕|按键|入口|场记板|場記板|\b(?:button|cta|clapperboard)s?\b/iu;

/** 只在同一句内判断，避免借用其他段的按钮。 */
function hasRewardButtonInstruction(text) {
  return positiveInstructions(text).split(/[。！？；;\n]/u).some(sentence =>
    buttonContext.test(sentence) && rewardedAction(sentence));
}

/** 直接调用也核对激励按钮，不能只靠是否出现“广告图标”四个字决定是否检查。 */
export function needsAdCopyCheck(prompt) {
  if (typeof prompt !== 'string') return false;
  if (hasRewardButtonInstruction(prompt)) return true;
  if (!hasAdIcon(prompt)) return false;
  // 只剔除明确禁止绘制的短语；同一段后面的正向指令仍需检查。
  const visible = prompt.replace(/(?:不|不要|不得|禁止|避免|无需|别|勿|不再|不应|不允许)\s*(?:显示|绘制|写上|写|添加|另加|标注|加上?)\s*(?:文字|标签|文案)?[：:]?\s*(?:[「“『"‘']([^」”』"’'\n]+)[」”』"’']|(?:观看|看)(?:广告|视频))/gu, '');
  return hasAdIcon(visible) && (adAction(visible) || /[「“『"‘']\s*(?:广告|廣告|ads?)\s*[」”』"’']/iu.test(visible));
}

/** 直接调用、独立预览和交稿使用同一判定，拆出的背景、底板和图标不代表完整控件。 */
export function needsUiTask(prompt) {
  if (!meaningful(prompt)) return false;
  // 单部件还原合同在中间插入全局风格段，还会逐项列出不得烘焙的相邻控件。
  // 仅排除合同中的否定条目，保留实际资产段、状态段和任何追加操作。
  const drawing = prompt.replace(/^不应烘焙进该资产的其他对象[：:].*$/gmu, '')
    .replaceAll('无关 UI、数字、标签、水印或其他组件', '')
    .replaceAll('sprite sheet，整屏 UI，设计展示板', '')
    .replaceAll('UI形状与全局视觉锚点一致', '');
  const text = positiveInstructions(drawing.normalize('NFKC').replace(/^避免:[^。;\n]*/gmu, ''))
    .replace(/(?:不含|没有|不带|无|去掉|移除|不画)\s*(?:任何|全部|所有)?\s*(?:界面|按钮|控件|UI|HUD)/giu, '')
    .replace(/(?:界面|页面|按钮|弹窗|面板|菜单|工具栏|\bUI\b|\bbutton\b)\s*的?(?:背景图?|底板|底图|图标|纹理|边框|贴图|icon\b|background\b)/giu, '');
  // 单纯的面板也可能是无字背景部件，结合用途或其他控件判断。
  return /界面|页面|弹窗|弹框|菜单|工具栏|(?:设置|操作|控制|结算|奖励|任务|背包)面板|按钮|按鈕|控件|操作区|奖励入口|激励入口|\b(?:UI|GUI|HUD|screen|page|dialog|modal|menu|buttons?|CTA|mockup)\b/iu.test(text)
    || needsAdCopyCheck(drawing) || rewardedAction(text)
    || (hasAdIcon(text) && /领取|复活|跳关|解锁|翻倍|换款|[x×+]\d/iu.test(text));
}

/** 既检查任务也检查实际发送稿，不能用通用产物名、缺失规格或空数组跳过控件核对。 */
function checkUiTask(inputs, body, issues) {
  if (Array.isArray(inputs.controlSpecs) && inputs.controlSpecs.length) {
    // 绑定普通标题不能替代激励入口，发送时追加的图标也必须有对应的广告控件。
    if (hasAdIcon(positiveInstructions(body)) && !inputs.controlSpecs.some(spec => spec?.condition === 'ad')) {
      issues.push('出现激励广告图标，须在 controlSpecs 中绑定 condition 为 ad 的控件');
    }
    return;
  }
  const sections = Array.isArray(inputs.sections) ? inputs.sections : [];
  const declared = sections.some(section => section?.iconMeaning !== undefined || section?.visibleTextIndexes !== undefined);
  if (declared || /^(?:面板|panel)$/iu.test(inputs.artifact?.kind) || needsUiTask(body)) {
    issues.push('界面稿须提供当前 stateId 和非空 controlSpecs，按控件绑定图标、可见文字和读屏名');
  }
}

/** 按控件和出现位置绑定例外，不能凭一处用户指定放行整页相同文案。 */
function checkIconCopy(inputs, issues, prompt) {
  const values = inputs.requiredVisibleText;
  if (!Array.isArray(values) || !Array.isArray(inputs.sections)) return;
  const used = new Set();
  const planned = new Map((Array.isArray(inputs.controlSpecs) ? inputs.controlSpecs : []).map(spec => [spec?.id, spec]));
  let adPresent = hasAdIcon(prompt);
  for (const section of inputs.sections) {
    if (!object(section)) continue;
    const { id, text, iconMeaning, visibleTextIndexes, iconCopyExceptions = [] } = section;
    const spec = planned.get(id);
    const ad = spec?.condition === 'ad' || hasAdIcon(text) || hasAdIcon(iconMeaning) || /^(?:看广告|观看广告|激励广告|广告|廣告|ads?)$/iu.test(iconMeaning);
    // 无 V1 的预览也按控件下标检查。普通播放键与场记板不能替代激励广告标识。
    if (!ad && !spec && (buttonContext.test(text) || iconMeaning !== undefined)
      && Array.isArray(visibleTextIndexes) && visibleTextIndexes.some(index => rewardedAction(values[index]))) {
      issues.push('控件 ' + id + ' 的观看条件须用激励广告图标表达，按钮只保留动作或收益');
    }
    adPresent ||= ad;
    if (iconMeaning === undefined && visibleTextIndexes === undefined && section.iconCopyExceptions === undefined) continue;
    // 同屏的业务说明也可单独声明文字归属，不与图标按钮共用同一次出现。
    const isControl = ad || iconMeaning !== undefined || section.iconCopyExceptions !== undefined;
    const icons = Array.isArray(iconMeaning) ? iconMeaning : [iconMeaning];
    if ((isControl && (!icons.length || !icons.every(meaningful))) || !Array.isArray(visibleTextIndexes) || !Array.isArray(iconCopyExceptions)) {
      issues.push('图标控件 ' + id + ' 须声明 iconMeaning 和 visibleTextIndexes，无可见文字时传 []，iconCopyExceptions 须为数组');
      continue;
    }
    const exceptions = new Set();
    for (const entry of iconCopyExceptions) {
      const { index } = entry ?? {};
      // 依据只留在制作记录中。可辨性例外还要说明调整过的图形或布局，真实性由原审阅核实。
      if (!Number.isSafeInteger(index) || !visibleTextIndexes.includes(index) || exceptions.has(index)
        || values[index] !== entry?.text || !validCopyException(entry, ad)
        || (spec && (spec.exception?.text !== entry.text || spec.exception?.basis !== entry.basis
          || spec.exception?.reason !== entry.reason || spec.exception?.adjustment !== entry.adjustment))) {
        issues.push('图标控件 ' + id + ' 的文字例外须逐项绑定清单下标、原文、原因和具体依据，辨认困难时还须记录已做的调整');
        continue;
      }
      exceptions.add(index);
    }
    for (const index of visibleTextIndexes) {
      if (!Number.isSafeInteger(index) || index < 0 || !meaningful(values[index]) || used.has(index)) {
        issues.push('图标控件 ' + id + ' 的 visibleTextIndexes 必须指向未占用的有效文案下标');
        continue;
      }
      used.add(index);
      // 已绑定的控件在公共语义检查中同时核实重要后果、无障碍等依据，避免此处再次误删必要文字。
      if (!spec && isControl && !exceptions.has(index) && icons.some(icon => repeatsIcon(icon, values[index], ad))) {
        issues.push('图标控件 ' + id + ' 的 requiredVisibleText[' + index + '] 重复图标含义，请仅保留必要数值或动作'
          + (ad ? '，不可用 clarity 重复观看条件' : '，确需文字时逐项说明依据'));
      }
    }
  }
  values.forEach((value, index) => {
    if (!used.has(index) && meaningful(value) && ((adPresent && adAction(value)) || rewardedAction(value))) {
      issues.push('观看文案 requiredVisibleText[' + index + '] 须用 visibleTextIndexes 标明归属，删除重复文案或逐项说明依据');
    }
  });
}

/** 用有序清单保留大小写、空格和重复次数，避免把尺寸或描述里的数字认作画面文字。 */
export function visibleTextBlock(values) {
  const instruction = values.length
    ? '仅按指定位置逐项绘制，每项一次，清单标记不入画。准确文字：' + JSON.stringify(values)
    : '画面无文字，不加标签、占位字或伪文字。';
  return VISUAL_COPY_RULE + '\n' + instruction;
}

/** 仅在交稿后核对独立记录的成稿文字，包含出现顺序和次数。不能用发送清单替代实际读数或人工验收。 */
export function checkObservedText(inputs, actual, issues) {
  const expected = inputs?.requiredVisibleText;
  if (!Array.isArray(actual) || !isDeepStrictEqual(actual, expected)) {
    issues.push('成稿 observedVisibleText 实际 ' + (JSON.stringify(actual) ?? '缺失')
      + '，期望 ' + JSON.stringify(expected) + '，请核实并修正多字、漏字或错字后再送审');
  }
}

/** 接受整数比例，交叉相乘时不引入浮点误差。 */
function parseRatio(value) {
  if (typeof value === 'string' && /^[1-9]\d*\s*:\s*[1-9]\d*$/.test(value)) return value.split(':').map(BigInt);
}

/** 设计稿的宽高声明表示目标视口，不能要求生图工具按视口像素强制导出。 */
const DESIGN_SIZE_RULE = '保持目标方向，原稿像素尺寸可不同，整图居中等比适配，禁止拉伸或裁切。宽高比相对偏差优先控制在 0.5% 以内，最多 2%。';

/** 独立任务只有明确选择设计稿策略并给出完整视口，才能按宽高比容差验收。 */
function checkSizePolicy(output, issues) {
  if (output.sizePolicy !== undefined && !['design', 'exact'].includes(output.sizePolicy)) {
    issues.push('output.sizePolicy 必须为 design 或 exact');
  }
  if (output.sizePolicy === 'design' && (output.width === undefined || output.height === undefined)) {
    issues.push('output.sizePolicy 为 design 时须用 output.width 和 height 明确目标视口');
  }
}

/** 独立任务精确核对成稿，完整设计稿按视口评估原图并单独核对目标声明。 */
export function checkGenerationSize(inputs, actual, issues, { viewport, exact = false } = {}) {
  const output = inputs?.output ?? {};
  const initial = issues.length;
  checkSizePolicy(output, issues);
  if (issues.length !== initial) return;
  const design = viewport !== undefined || output.sizePolicy === 'design';
  const target = viewport === undefined ? output : viewport;
  let mapping;
  if (design) {
    try {
      mapping = assessDesignSize(target, actual, { exact: exact || output.sizePolicy === 'exact' });
    } catch (error) {
      issues.push(error.message);
      return;
    }
  }
  const { width, height } = design ? mapping.viewport : actual;
  const label = '成稿实际尺寸 ' + actual.width + '×' + actual.height;
  if ((output.width !== undefined && width !== output.width) || (output.height !== undefined && height !== output.height)) {
    const declared = (output.width ?? '不限') + '×' + (output.height ?? '不限');
    issues.push(design ? `输出尺寸 ${declared} 的声明与目标视口 ${width}×${height} 不一致` : label + '，期望 ' + declared);
  }
  const ratio = parseRatio(output.aspectRatio);
  if (output.aspectRatio !== undefined && !ratio) issues.push('output.aspectRatio 必须是正数比例，例如 4:3');
  if (ratio) {
    const [w, h] = ratio;
    if (BigInt(width) * h !== BigInt(height) * w) {
      issues.push((design ? `目标视口 ${width}×${height}` : label) + '，不符合输出比例 ' + output.aspectRatio);
    }
  }
  if (issues.length === initial) return mapping;
}

/** 独立任务没有工坊视口兜底，不能让写在用途里的画幅仅作为自然语言建议。 */
function checkCanvasRatio(inputs, text, issues) {
  if (!meaningful(text)) return;
  const { aspectRatio, width, height } = inputs.output ?? {};
  const declared = parseRatio(aspectRatio) ?? (Number.isSafeInteger(width) && Number.isSafeInteger(height) && [BigInt(width), BigInt(height)]);
  for (const match of text.matchAll(/(?<!\d)([1-9]\d*)\s*[:：]\s*([1-9]\d*)(?![\d:：])/gu)) {
    // 读屏时间、比分和参考图比例不代表交付画幅。
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (/(?:原图|参考图|从|原先|原有|原来的?)\s*(?:为|是|[：:])?\s*$/u.test(before)) continue;
    if (!/(?:输出比例|宽高比|画幅|目标视口|竖屏|横屏|单张|输出|扩展成)\s*(?:为|是|[：:])?\s*$/u.test(before)
      && !/^\s*(?:竖屏|横屏|竖版|横版|画幅|满版|视口|画面|构图)/u.test(after)) continue;
    const [w, h] = [BigInt(match[1]), BigInt(match[2])];
    if (!declared || w * declared[1] !== h * declared[0]) {
      issues.push('画幅 ' + w + ':' + h + ' 须在 output.aspectRatio 或 output.width 和 height 中一致声明');
    }
  }
}

/** 仅剔除一份已登记的约束，不能用禁止项里的同名短语掩盖额外追加的正向指令。 */
function checkAddedInstructions(inputs, extra, issues) {
  const lighting = needsLightingRule(inputs);
  if (lighting && !extra.includes(UI_LIGHTING_RULE)) issues.push('实际提示词遗漏控件常态高光与短时反馈约束');
  let added = extra.replace(UI_LIGHTING_RULE, '');
  for (const [label, list] of [['保持', inputs.preserve], ['避免', inputs.avoid], ['参考', inputs.references]]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const value = typeof item === 'string' ? item : item?.purpose;
      if (!meaningful(value)) continue;
      const text = value.trim();
      const labeled = label + '：' + text;
      added = added.replace(added.includes(labeled) ? labeled : text, '');
    }
  }
  if (lighting) checkControlLighting(added, issues);
  checkCanvasRatio(inputs, added, issues);
}

/** 从同一份文件字节校验身份与尺寸。仅在交稿时加载运行依赖，准备和委派预检无需解码器。 */
async function checkResultImage(record, issues) {
  const { imageRef, generationInputs: inputs } = record;
  if (!meaningful(imageRef?.path) || typeof imageRef.sha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(imageRef.sha256)) {
    issues.push('请用 imageRef.path 和 imageRef.sha256 绑定本次实际交付的图片');
    return;
  }
  const bytes = readFileSync(resolve(imageRef.path));
  if (createHash('sha256').update(bytes).digest('hex') !== imageRef.sha256.toLowerCase()) {
    issues.push('成稿 imageRef.sha256 与实际图片不符，请重新核对交付文件和文字');
    return;
  }
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  // 解码完整数据段，避免只查文件头而误放行损坏的图片。这里只读取尺寸，不分析像素内容。
  const { info: { width, height } } = await sharp(bytes, { limitInputPixels: 100_000_000, failOn: 'error' })
    .raw().toBuffer({ resolveWithObject: true });
  const designMapping = checkGenerationSize(inputs, { width, height }, issues);
  return { width, height, designMapping };
}

/** 仅检查明确的绘字指令，普通场景描述、位置说明与视觉语义留给人工审阅。 */
function checkCopyInstructions(body, values, issues) {
  // 只检查绘制说明，已登记的例外原文由末尾清单按控件下标唯一提供。
  if (hasRewardButtonInstruction(body)) issues.push('按钮绘制说明混入观看条件，请用激励广告图标配动作或收益，指定原文仅在对应清单项登记');
  if (/准确文字[：:]|画面无文字，不加标签、占位字或伪文字。/.test(body)) issues.push('请只在末尾声明一次画面文案清单');
  for (const match of body.matchAll(/(?:显示|绘制|写上|加上|添加|另加|加文字|文字为|文案为|标注)\s*(?:文字|标签|文案)?[：:]?\s*[「“『"]([^」”』"\n]+)[」”』"]/gu)) {
    // 排除“不要显示……”等负面示例，避免把禁画要求当作新增文案。
    if (/(?:不|不要|不得|禁止|避免|无需|别|勿|不再|不应|不允许)\s*$/u.test(body.slice(Math.max(0, match.index - 12), match.index))) continue;
    if (!values.includes(match[1])) issues.push('绘字指令包含清单外文字：' + match[1]);
  }
}

/** 只读有明确绘字位置的变化量。逐个比对完整标记，不能把 x20 中的前两位当成 x2。 */
function checkBenefitInstructions(body, values, issues) {
  const allowed = new Set();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const match of value.matchAll(/[x×+]\s*\d+(?:\.\d+)?|(?:双倍|翻倍|[二三四五六七八九十\d]+倍)领取/giu)) allowed.add(match[0]);
  }
  const instruction = /(?:显示|绘制|写上|紧邻|标注|配|文字为|文案为|按钮上|图标旁|广告图标|另加|加上|添加)\s*(?:金色|白色|加粗|醒目|大号|小号|文字|标签|文案|倍率|增量|数字)*[：:]?\s*[「“『"]?([x×+]\s*\d+(?:\.\d+)?|(?:双倍|翻倍|[二三四五六七八九十\d]+倍)领取)/giu;
  for (const [, token] of body.matchAll(instruction)) {
    if (!allowed.has(token)) issues.push('含未分配的文字 ' + token);
  }
}

/** 按本控件的定义复核实际制图说明，其他控件、帮助正文和禁止绘制的示例不参与。 */
function checkControlInstructions(section, values, spec, issues) {
  const local = [];
  const body = positiveInstructions(section.text);
  checkCopyInstructions(body, values, local);
  if (spec.condition === 'ad' && !hasAdIcon(body)) local.push('须在实际绘图指令中标明广告图标');
  if (spec.condition !== 'ad' && hasAdIcon(body)) local.push('与无广告条件冲突');
  if (spec.benefit) checkBenefitInstructions(body, values, local);
  const name = section.accessibleName;
  if (meaningful(name) && body.includes(name) && !values.includes(name) && (adAction(name) || body === name || body.includes('「' + name + '」'))) {
    local.push('把读屏名称 ' + name + ' 写进了制图正文');
  }
  for (const issue of local) {
    issues.push((spec.placementId ? '点位 ' + spec.placementId + ' ' : '') + '控件 ' + section.id + ' 的 sections.text ' + issue
      + '，期望 ' + JSON.stringify(values));
  }
}

/** 构建可直接发送的提示词，并返回仅涉及输入事实的结构问题。 */
export function prepareGenerationPrompt(inputs) {
  const issues = [];
  const lines = [];
  if (!object(inputs)) return { prompt: '', issues: ['generationInputs 必须是对象'] };
  const artifact = inputs.artifact;
  if (!object(artifact) || !meaningful(artifact.kind) || !meaningful(artifact.purpose)) issues.push('artifact 必须包含有效 kind 和 purpose');
  else lines.push(`产物：${artifact.kind}；用途：${artifact.purpose}`);
  if (!['explore', 'edit', 'reproduce'].includes(inputs.mode)) issues.push('mode 必须为 explore、edit 或 reproduce');
  if (!Array.isArray(inputs.sections) || inputs.sections.length === 0) issues.push('sections 至少包含一项实际制作内容');
  const sectionIds = new Set();
  for (const [index, section] of (Array.isArray(inputs.sections) ? inputs.sections : []).entries()) {
    if (!object(section) || !meaningful(section.id) || !meaningful(section.text) || !['fact', 'decision'].includes(section.origin)) {
      issues.push(`sections[${index}] 需要有效 id、text 和 fact/decision 来源`);
      continue;
    }
    const sectionId = section.id.trim();
    if (sectionIds.has(sectionId)) issues.push(`sections 存在重复 id：${sectionId}`);
    sectionIds.add(sectionId);
    // 依据与内部身份只供追溯；只有可见表现进入发送文本。
    lines.push(sectionInstruction(inputs, section));
  }
  const references = inputs.references ?? [];
  if (!Array.isArray(references)) issues.push('references 必须是数组');
  const referenceIds = new Set();
  for (const [index, ref] of (Array.isArray(references) ? references : []).entries()) {
    if (!object(ref) || !meaningful(ref.id) || !meaningful(ref.role) || !meaningful(ref.purpose) || !meaningful(ref.ref)) {
      issues.push(`references[${index}] 需要有效 id、role、purpose 和来源标识 ref`);
      continue;
    }
    const referenceId = ref.id.trim();
    if (referenceIds.has(referenceId)) issues.push(`references 存在重复 id：${referenceId}`);
    referenceIds.add(referenceId);
    // 编号对应本次工具附件顺序，内部引用身份和路径不进入画面提示。
    lines.push(`参考图${index + 1}（${ref.role.trim()}）：${ref.purpose.trim()}`);
  }
  /** 准确文字保留原始空格和重复项，其他列表去除首尾空白。 */
  function appendList(key, label) {
    if (inputs[key] === undefined) return [];
    if (!Array.isArray(inputs[key])) { issues.push(`${key} 必须是数组`); return []; }
    const values = inputs[key].filter((value, index) => {
      // 保留原下标供控件和差异稿定位问题，不能删掉不合规文字后继续出图。
      if (key === 'requiredVisibleText' && hasDraftMarker(value)) issues.push(key + '[' + index + '] 须使用正式方案文案');
      if (meaningful(value)) return true;
      issues.push(`${key}[${index}] 不能为空或占位`);
      return false;
    });
    if (!label) return values;
    for (const value of values) lines.push(label + '：' + value.trim());
    return values.map((value) => value.trim());
  }
  if (inputs.requiredVisibleText === undefined) issues.push('须声明 requiredVisibleText，无文字时传空数组');
  const requiredVisibleText = appendList('requiredVisibleText');
  checkIconCopy(inputs, issues, lines.join('\n'));
  checkPromptControls(inputs, issues, (section, values, spec) => checkControlInstructions(section, values, spec, issues));
  const preserve = appendList('preserve', '保持');
  const allowedChanges = appendList('allowedChanges', '允许变化');
  const avoid = appendList('avoid', '避免');
  if (['edit', 'reproduce'].includes(inputs.mode)) {
    if (!Array.isArray(references) || !references.some((ref) => object(ref) && ref.role === 'source-target' && meaningful(ref.ref) && meaningful(ref.purpose))) issues.push('编辑或还原必须声明实际 source-target 参考及其作用');
    if (preserve.length === 0) issues.push('编辑或还原必须声明保持边界');
    if (inputs.mode === 'edit' && allowedChanges.length === 0) issues.push('编辑必须声明允许变化的边界');
  }
  for (const value of preserve) if (avoid.includes(value) || allowedChanges.includes(value)) issues.push(`同一内容存在相反边界：${value}`);
  // 仅拦截逐字相同的明确冲突，不推断语义接近的文案。
  for (const value of requiredVisibleText) if (avoid.includes(value)) issues.push(`准确文字与避免项冲突：${value}`);
  if (inputs.output !== undefined) {
    if (!object(inputs.output)) issues.push('output 必须是对象');
    else {
      const output = inputs.output;
      if (output.format !== undefined) {
        if (!meaningful(output.format)) issues.push('output.format 不能为空或占位');
        else lines.push(`输出格式：${output.format.trim()}`);
      }
      if (output.transparentBackground !== undefined) {
        if (typeof output.transparentBackground !== 'boolean') issues.push('output.transparentBackground 必须是布尔值');
        else lines.push(output.transparentBackground ? '输出背景：透明' : '输出背景：不透明');
      }
      if (output.transparentBackground === true && /^(?:image\/)?jpe?g$/i.test(typeof output.format === 'string' ? output.format.trim() : '')) issues.push('JPEG 不支持透明背景');
      checkSizePolicy(output, issues);
      for (const key of ['width', 'height']) if (output[key] !== undefined && (!Number.isSafeInteger(output[key]) || output[key] <= 0)) issues.push(`output.${key} 必须是安全范围内的正整数`);
      const hasWidth = Number.isSafeInteger(output.width) && output.width > 0;
      const hasHeight = Number.isSafeInteger(output.height) && output.height > 0;
      if (output.sizePolicy === 'design') {
        if (hasWidth && hasHeight) lines.push(`目标视口：${output.width}×${output.height}。${DESIGN_SIZE_RULE}`);
      } else {
        if (hasWidth) lines.push(`输出宽度：${output.width}`);
        if (hasHeight) lines.push(`输出高度：${output.height}`);
      }
      if (output.aspectRatio !== undefined) {
        const ratio = parseRatio(output.aspectRatio);
        if (!ratio) issues.push('output.aspectRatio 必须是正数比例，例如 4:3');
        else {
          lines.push((output.sizePolicy === 'design' ? '目标宽高比：' : '输出比例：') + output.aspectRatio.trim());
          // 同时指定尺寸和比例时，明确相反的输出要求不能交给生成工具猜测。
          const [ratioWidth, ratioHeight] = ratio;
          if (hasWidth && hasHeight && BigInt(output.width) * ratioHeight !== BigInt(output.height) * ratioWidth) issues.push('output 尺寸与比例相互矛盾');
        }
      }
    }
  }
  const body = lines.join('\n');
  checkUiTask(inputs, body, issues);
  checkCopyInstructions(body, requiredVisibleText, issues);
  // 参考图、保持项和禁止项可描述旧画幅和待删除的光效，不能当作当前的绘制要求。
  checkCanvasRatio(inputs, artifact?.kind, issues);
  checkCanvasRatio(inputs, artifact?.purpose, issues);
  for (const change of allowedChanges) checkCanvasRatio(inputs, change, issues);
  for (const section of Array.isArray(inputs.sections) ? inputs.sections : []) checkCanvasRatio(inputs, section?.text, issues);
  if (needsLightingRule(inputs)) {
    checkControlLighting(artifact?.purpose, issues);
    for (const change of allowedChanges) checkControlLighting(change, issues);
    const actions = new Set(inputs.controlSpecs.filter(spec => spec?.interactive !== false).map(spec => spec?.id));
    for (const section of Array.isArray(inputs.sections) ? inputs.sections : []) {
      checkControlLighting(section?.text, issues, actions.has(section?.id) ? section?.id : undefined);
    }
    lines.push(UI_LIGHTING_RULE);
  }
  // 只给明确的界面探索稿补充排版建议，避免独立图标或背景被画成带按钮的界面。
  if (inputs.mode === 'explore' && needsUiTask(artifact?.kind)) {
    lines.push(UI_LAYOUT_RULE);
    // 广告仅是操作条件的一种，普通界面不向制图工具暗示额外的广告入口。
    if (Array.isArray(inputs.controlSpecs) && inputs.controlSpecs.some(spec => spec?.condition === 'ad')) {
      lines.push('激励广告入口用专用图形配倍率、增量或动作，禁止用文字角标代替图形。只保留清单明确指定的文字。');
    }
  }
  lines.push(visibleTextBlock(requiredVisibleText));
  return { prompt: lines.join('\n'), issues: [...new Set(issues)] };
}

/** 转义输出值，只用明确数字和单位核对已记录的提示词。 */
function regexText(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** 仅识别明确逐项编号且用途交叉对调的冲突，不要求自然语序补标签。 */
function explicitReferenceSwaps(inputs, actualPrompt) {
  const references = Array.isArray(inputs?.references) ? inputs.references : [];
  if (references.length < 2) return [];
  const markers = [...actualPrompt.matchAll(/(?:参考图|reference\s+image)\s*(\d+)(?!\d)[ \t]*(?:[（(][^）)\r\n]*[）)])?[ \t]*[:：]?/gi)];
  const segments = markers.map((marker, index) => ({
    index: Number(marker[1]) - 1,
    // 限定编号之后的同一局部项，避免把后续普通说明误当作对应用途。
    text: actualPrompt.slice(marker.index + marker[0].length, markers[index + 1]?.index ?? actualPrompt.length).split(/[\r\n；;]/, 1)[0],
  }));
  const issues = [];
  for (const segment of segments) {
    const own = references[segment.index]?.purpose;
    if (!meaningful(own) || segment.text.includes(own.trim())) continue;
    for (const other of segments) {
      const foreign = references[other.index]?.purpose;
      if (other === segment || !meaningful(foreign)) continue;
      const ownText = own.trim(); const foreignText = foreign.trim();
      // 用途包含关系或仅在一处出现不能证明对调，交由真实调用记录核对。
      if (ownText.includes(foreignText) || foreignText.includes(ownText)) continue;
      if (segment.text.includes(foreignText) && other.text.includes(ownText) && !other.text.includes(foreignText)) {
        issues.push(`实际发送提示词参考图${segment.index + 1}与参考图${other.index + 1}的用途对调`);
        break;
      }
    }
  }
  return issues;
}

/** 清单被改写时仍按发送稿中的真实下标给出差异。解析失败保留原始错误，不推测缺失控件的内容。 */
function reportChangedCopy(inputs, prompt, issues) {
  issues.push('实际提示词遗漏或改写图形优先规则及准确文字清单，预期 ' + JSON.stringify(inputs.requiredVisibleText));
  if (!Array.isArray(inputs.controlSpecs) || !inputs.controlSpecs.length) return;
  const lastLine = prompt.slice(prompt.lastIndexOf('\n') + 1);
  const list = /准确文字[：:]\s*(\[.*\])$/u.exec(lastLine);
  let values = [];
  if (list) {
    try { values = JSON.parse(list[1]); } catch { return; }
  } else if (lastLine !== '画面无文字，不加标签、占位字或伪文字。') return;
  const changed = [];
  checkPromptControls({ ...inputs, requiredVisibleText: values }, changed);
  for (const issue of changed) issues.push('实际提示词 ' + issue);
}

/** 比对已记录的实际发送原文；准备器的包装标签不是发送合同。 */
export function validateGenerationPromptProjection(inputs, actualPrompt) {
  const prepared = prepareGenerationPrompt(inputs);
  const issues = [...prepared.issues];
  if (!meaningful(actualPrompt)) return [...new Set([...issues, '实际发送的完整提示词为空或占位'])];
  // 文案约束单独逐字核对，其余制作内容仍允许自然语序。
  if (Array.isArray(inputs?.requiredVisibleText)) {
    const block = visibleTextBlock(inputs.requiredVisibleText);
    const normalized = actualPrompt.trimEnd().replaceAll('\r\n', '\n');
    if (!normalized.endsWith(block)) reportChangedCopy(inputs, normalized, issues);
    else {
      actualPrompt = normalized.slice(0, -block.length);
      checkUiTask(inputs, actualPrompt, issues);
      checkCopyInstructions(actualPrompt, inputs.requiredVisibleText, issues);
      // 实际发送时可能又加入了图标，按去掉文案清单的正文重查，避免检查规则本身被当作画面描述。
      if (hasAdIcon(actualPrompt)) checkIconCopy(inputs, issues, actualPrompt);
      if (Array.isArray(inputs.controlSpecs) && inputs.controlSpecs.length) {
        // 已声明归属的同名帮助和操作可共存。追加的绘字指令必须先回到对应节，不能借用同页清单。
        let extra = actualPrompt;
        for (const section of Array.isArray(inputs.sections) ? inputs.sections : []) {
          if (meaningful(section?.text)) extra = extra.replace(sectionInstruction(inputs, section), '');
        }
        const extraIssues = [];
        checkAddedInstructions(inputs, extra, issues);
        const additions = positiveInstructions(extra);
        checkCopyInstructions(additions, [], extraIssues);
        checkBenefitInstructions(additions, [], extraIssues);
        if (extraIssues.length) issues.push('实际提示词出现未归属控件的绘字指令，请修正 sections，' + extraIssues.join('、'));
      } else if (inputs.output?.sizePolicy === 'design') {
        // 非交互主稿同样要检查发送时追加或改写的画幅，不能只验证准备阶段的声明。
        checkAddedInstructions(inputs, actualPrompt, issues);
      }
    }
  }
  /** 只检查声明的原子内容，不能把提示词格式差异当作信息缺失。 */
  function requireText(value, label) {
    if (meaningful(value) && !actualPrompt.includes(value.trim())) issues.push(`实际发送提示词遗漏制作内容：${label} ${value.trim()}`);
  }
  requireText(inputs?.artifact?.kind, '产物');
  requireText(inputs?.artifact?.purpose, '用途');
  for (const section of Array.isArray(inputs?.sections) ? inputs.sections : []) requireText(sectionInstruction(inputs, section), '内容 ' + (section?.id ?? ''));
  for (const ref of Array.isArray(inputs?.references) ? inputs.references : []) requireText(ref?.purpose, '参考作用');
  issues.push(...explicitReferenceSwaps(inputs, actualPrompt));
  for (const key of ['preserve', 'allowedChanges', 'avoid']) for (const value of Array.isArray(inputs?.[key]) ? inputs[key] : []) requireText(value, key);
  const output = object(inputs?.output) ? inputs.output : {};
  if (meaningful(output.format)) {
    const format = output.format.trim().replace(/^image\//i, '');
    if (!new RegExp(`(?:^|[^a-z])${regexText(format)}(?:$|[^a-z])`, 'i').test(actualPrompt)) issues.push(`实际发送提示词遗漏制作内容：输出格式 ${format}`);
  }
  if (typeof output.transparentBackground === 'boolean') {
    // 不允许“透明背景”被“不透明背景”误判，同时接受常用自然语序。
    const transparent = /(?<![不非])透明\s*(?:背景|底色|底)|(?:背景|底色)\s*(?:为|是|[:：])?\s*透明|(?<!non-)(?<!not\s)transparent\s+background|background\s*(?:is|:)?\s*transparent/i;
    const opaque = /不透明\s*(?:背景|底色|底)|(?:背景|底色)\s*(?:为|是|[:：])?\s*不透明|opaque\s+background|background\s*(?:is|:)?\s*opaque/i;
    if (!(output.transparentBackground ? transparent : opaque).test(actualPrompt)) issues.push(`实际发送提示词遗漏制作内容：${output.transparentBackground ? '透明背景' : '不透明背景'}`);
  }
  const { width, height } = output;
  if (output.sizePolicy === 'design') {
    // 视口声明本身必须准确，允许偏差的只有解码后的原稿，不能借用正文中碰巧相同的数字。
    requireText(DESIGN_SIZE_RULE, '设计稿等比适配与偏差限制');
    const targets = [...actualPrompt.matchAll(/目标视口\s*(?:为|是|[:：])?\s*(\d+)\s*[xX×]\s*(\d+)(?!\d|\.\d)/gu)];
    if (!targets.length) issues.push(`实际发送提示词遗漏制作内容：目标视口 ${width}×${height}`);
    for (const [, w, h] of targets) {
      try { assessDesignSize(output, { width: Number(w), height: Number(h) }, { exact: true }); }
      catch (error) { issues.push('实际发送提示词目标视口声明有误，' + error.message); }
    }
    return [...new Set(issues)];
  }
  const hasWidth = Number.isSafeInteger(width) && width > 0;
  const hasHeight = Number.isSafeInteger(height) && height > 0;
  // 尺寸按宽×高配对，不能仅因两个数字均出现便放过宽高写反。
  const dimensions = hasWidth && hasHeight && new RegExp(`(?<!\\d)${width}\\s*[xX×]\\s*${height}(?!\\d)`).test(actualPrompt);
  let dimensionsCovered = Boolean(dimensions);
  let missingDimension = false;
  for (const [key, value, word] of [['width', width, '宽'], ['height', height, '高']]) {
    if (!Number.isSafeInteger(value) || value <= 0) continue;
    const english = key === 'width' ? 'wide' : 'high';
    const pattern = new RegExp(`${word}(?:度)?\\s*(?:为|是|[:：])?\\s*${value}(?!\\d)|(?<!\\d)${value}\\s*(?:px|像素)?\\s*${word}|\\b${key}\\b\\s*(?:is|[:：=])?\\s*${value}(?!\\d)|(?<!\\d)${value}\\s*(?:px|pixels?)?\\s*${english}\\b`, 'i');
    if (!dimensions && !pattern.test(actualPrompt)) { issues.push(`实际发送提示词遗漏制作内容：${key} ${value}`); missingDimension = true; }
  }
  if (hasWidth && hasHeight && !missingDimension) dimensionsCovered = true;
  if (parseRatio(output.aspectRatio)) {
    const [w, h] = output.aspectRatio.split(':').map((part) => part.trim());
    if (!dimensionsCovered && !new RegExp(`(?<!\\d)${w}\\s*[:：]\\s*${h}(?!\\d)`).test(actualPrompt)) issues.push(`实际发送提示词遗漏制作内容：输出比例 ${w}:${h}`);
  }
  return [...new Set(issues)];
}

/** 从既有任务或来源 JSON 准备文本；只向标准输出返回结果，不写入记录。 */
async function main(args) {
  const { generationBody } = await import('./global-visual-consistency-contract.mjs');
  // 直接生图入口在发起调用前核对实际文本，依据留在任务文件中，绝不附到画面提示词。
  if (args[0] === '--check-stdin') {
    const prompt = generationBody(readFileSync(0, 'utf8'));
    if (args.length === 1) {
      if (needsUiTask(prompt)) throw new Error('界面请求须用 -GenerationTaskPath 或 --task 提供含 generationInputs 和 controlSpecs 的任务。激励入口使用专用广告图标配动作或收益');
      return;
    }
    if (args.length !== 3 || args[1] !== '--task') throw new Error('用法：--check-stdin [--task <任务 JSON>]');
    const { generationInputs } = JSON.parse(readFileSync(resolve(args[2]), 'utf8'));
    const issues = validateGenerationPromptProjection(generationInputs, prompt);
    if (issues.length) throw new Error(issues.join('；'));
    return;
  }
  if (args.length !== 2 || !['--task', '--check-result'].includes(args[0])) throw new Error('用法：node generation-prompt.mjs --task 或 --check-result <任务 JSON>');
  const record = JSON.parse(readFileSync(resolve(args[1]), 'utf8'));
  // 聊天预览没有正式交稿控制器，也须独立核对实际读数，不能从期望清单自动回填。
  if (args[0] === '--check-result') {
    const issues = validateGenerationPromptProjection(record.generationInputs, generationBody(record.prompt));
    checkObservedText(record.generationInputs, record.observedVisibleText, issues);
    const size = await checkResultImage(record, issues);
    if (issues.length) throw new Error(issues.join('；'));
    const manualReview = ['构图与主次', '色彩与材质', '文字可读性'];
    if (size.designMapping?.status === 'warn') manualReview.push('宽高比相对偏差超过 0.5%，核对等比适配后的留边与布局');
    if (size.designMapping?.lowResolution) manualReview.push('原稿放大超过 1.5 倍，核对细节与文字清晰度');
    if (needsLightingRule(record.generationInputs)) manualReview.push('常态高光、反射范围与触发反馈');
    process.stdout.write(JSON.stringify({ ...size, manualReview }) + '\n');
    return;
  }
  const result = prepareGenerationPrompt(record.generationInputs);
  // 失败时只交回诊断，避免委派方忽略退出码后继续转发未通过检查的提示词。
  if (result.issues.length) {
    result.prompt = '';
    process.exitCode = 1;
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
