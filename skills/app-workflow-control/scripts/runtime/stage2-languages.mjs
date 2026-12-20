import { WorkflowError } from './io.mjs';

/** 常用候选与需求阶段的项目语言清单一致，已有项目可以带入其他语言。 */
const languageNames = new Map([
  ['zh-CN', '简体中文'], ['en', '英语'], ['ja', '日语'], ['ru', '俄语'], ['es', '西班牙语'],
]);

/** 客户端在产品范围收敛前统一确认语言，服务端项目沿用单项选择。 */
export function scopeReviewTitle(stack) {
  return stack === 'nodejs' ? '盈利模式' : '盈利模式与界面语言';
}

/** 预选与最终决定沿用同一份项目配置结构，预选本身不构成批准。 */
export const languageSchema = {
  type: 'object', additionalProperties: false, required: ['languages', 'defaultLanguage'],
  properties: {
    languages: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1 } },
    defaultLanguage: { type: 'string', minLength: 1, description: '设备语言未匹配时使用的项目语言，新项目默认英语 en。' },
    allowLanguageSwitch: { type: 'boolean', default: false, description: '是否在设置中提供语言切换，仅多语言项目可开启。' },
  },
};

/** 只为比较规范化语言标签，项目配置保留原拼写。 */
function languageKey(id) {
  if (typeof id === 'string') {
    try { return Intl.getCanonicalLocales(id)[0]; }
    catch { /* 统一报告项目语言错误，避免将底层异常传给卡片。 */ }
  }
  throw new WorkflowError('界面语言须使用有效的语言代码');
}

/** 先校验清单，再限制本轮提交只能引用实际展示过的候选。 */
function checkLanguages(value, options) {
  const { languages, defaultLanguage, allowLanguageSwitch = false } = value ?? {};
  if (!Array.isArray(languages) || !languages.length || Object.keys(value).some(key => !Object.hasOwn(languageSchema.properties, key))) {
    throw new WorkflowError('请至少选择一种支持的界面语言');
  }
  if (new Set(languages.map(languageKey)).size !== languages.length) throw new WorkflowError('支持语言不能重复');
  if (!languages.includes(defaultLanguage)) throw new WorkflowError('默认语言必须属于支持语言');
  if (typeof allowLanguageSwitch !== 'boolean') throw new WorkflowError('允许手动切换语言必须为布尔值');
  if (allowLanguageSwitch && languages.length < 2) throw new WorkflowError('手动切换语言至少需要两种支持语言');
  if (options && languages.some(id => !options.some(option => option.id === id))) throw new WorkflowError('所选语言不在当前卡片的候选中');
  return { languages: [...languages], defaultLanguage, allowLanguageSwitch };
}

/** 保留已有项目的额外语种及区域代码，避免追加同一语言的大小写变体。 */
export function languagePanel(defaults = { languages: ['en'], defaultLanguage: 'en' }) {
  const languageDefaults = checkLanguages(defaults);
  const ids = new Map([...languageNames.keys()].map(id => [id, id]));
  for (const id of languageDefaults.languages) ids.set(languageKey(id), id);
  const languageOptions = [...ids].map(([key, id]) => ({ id, label: languageNames.get(key) ?? id }));
  return { languageOptions, languageDefaults };
}

/** 只有客户端首张范围卡的批准才允许写入语言，退回意见不能构成语言决定。 */
export const languageSelection = {
  schema: languageSchema,
  /** 浏览器提交和审阅回读使用相同的候选与约束。 */
  normalize(value, { decision, selectedId, variant }) {
    if (decision !== 'APPROVED' || !variant.languageOptions) {
      if (value !== undefined) throw new WorkflowError('当前审阅不接受界面语言选择');
      return;
    }
    if (!selectedId) throw new WorkflowError('请先选择有效的盈利模式');
    return checkLanguages(value, variant.languageOptions);
  },
  /** 确认文本同步记录语言，供总览和人工确认凭据使用。 */
  describe({ languages, defaultLanguage, allowLanguageSwitch }) {
    return '支持语言：' + languages.join('、') + '，按设备语言初始化，未匹配时使用 ' + defaultLanguage
      + (allowLanguageSwitch ? '，允许在设置中切换语言' : '，不提供手动切换');
  },
};

/** 阶段推进重新校验签署内容，防止替换清单或把推荐值当作已确认的选择。 */
export function checkedLanguageDecision(record) {
  const panel = record.stack === 'nodejs' ? {} : languagePanel(record.basis?.languageDefaults);
  return languageSelection.normalize(record.selectionDetails, { ...record, variant: panel });
}
