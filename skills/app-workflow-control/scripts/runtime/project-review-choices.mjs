import { renderWorkshopMarkdown, workshopMarkdownHeadingRanges, workshopMarkdownLabel } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';

/** 浏览器只回传本轮问题和选项的标识，选项文案及推荐状态始终由服务端从原稿读取。 */
export const choiceAnswersSchema = {
  type: 'array', minItems: 1,
  items: {
    type: 'object', required: ['groupId', 'optionIds'], additionalProperties: false,
    properties: {
      groupId: { type: 'string', pattern: '^q[1-9][0-9]*$' },
      optionIds: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', pattern: '^o[1-9][0-9]*$' } },
    },
  },
};

/** 明确标注选择方式，避免把并列的需求清单、验收步骤或代码示例误作用户取舍。 */
function question(title) {
  const prefix = title.match(/^(单选|多选|请选择|选项|备选方案)\s*[：:]\s*(.*)$/u);
  const suffix = title.match(/^(.*?)\s*[（(](单选|多选|二选一|三选一)[）)]$/u);
  if (!prefix && !suffix) return;
  const name = (prefix ? prefix[2] : suffix[1]).trim();
  if (!name) throw new WorkflowError('选择题须写明要决定的问题');
  return { title: name, multiple: (prefix ? prefix[1] : suffix[2]) === '多选' };
}

/** 核心方向须早于灰盒确定。V1 只确认已选玩法的实现，不能在同一张卡改选另一套规则。 */
function checkGameplayChoices(groups, kind) {
  if (!['gdd-positioning', 'module-plan', 'display-requirements'].includes(kind)) return;
  const titles = new Set();
  for (const { title, multiple, options } of groups) {
    if (!/^核心玩法(?:\s*·\s*\S.*)?$/u.test(title)) continue;
    if (kind !== 'gdd-positioning') throw new WorkflowError('新增独立核心玩法须在 V0 先选定方向，再提交 V1 方案和灰盒');
    const names = options.map(({ label }) => label.split('｜')[0].trim());
    if (titles.has(title) || multiple || options.length < 2 || options.length > 3
      || names.includes('') || new Set(names).size !== names.length || options.filter(item => item.recommended).length !== 1) {
      throw new WorkflowError('「' + title + '」须为独立单选题，列出 2～3 个不同名称的核心玩法，恰好一项以（推荐）结尾');
    }
    titles.add(title);
  }
  if (kind === 'gdd-positioning' && !titles.size) {
    throw new WorkflowError('产品定位须提供「### 单选：核心玩法」，列出 2～3 个方案并标明一项（推荐）');
  }
}

/** 只转换紧随问题的平级列表。正文另行展示，原文及其路径不因卡片排版而改变。 */
export function projectReviewChoices(text, variant = {}) {
  const wechat = variant.kind === 'gdd-release-scope' && variant.basis?.wechatOperations;
  if (!wechat && variant.kind !== 'gdd-positioning' && !/单选|多选|请选择|选项|备选方案|[二三]选一/u.test(text)) return;
  const lines = text.split(/\r?\n/u);
  const groups = [];
  for (const heading of workshopMarkdownHeadingRanges(text, true)) {
    const group = question(workshopMarkdownLabel(heading.title));
    if (!group) continue;
    if (variant.options || variant.routePlan || variant.camera) {
      throw new WorkflowError('盈利、游戏视角和技术路线请使用对应卡片的专用候选，其他取舍写在相应的正文审阅卡中');
    }
    const options = [];
    let end = heading.end;
    while (end < lines.length) {
      if (!lines[end].trim()) { end++; continue; }
      const item = lines[end].match(/^ {0,3}(?:[-+*]|\d+[.)])\s+(.+)$/u);
      if (!item) break;
      const value = workshopMarkdownLabel(item[1].replace(/^\[[ xX]\]\s+/u, ''));
      const label = value.replace(/\s*[（(]推荐[）)]$/u, '').trim();
      if (!label || options.some(option => option.label === label)) {
        throw new WorkflowError('「' + group.title + '」的选项须非空且不能重名');
      }
      options.push({ id: 'o' + (options.length + 1), label, ...(label !== value && { recommended: true }) });
      end++;
    }
    if (options.length < 2) throw new WorkflowError('「' + group.title + '」下须逐行列出至少两个候选项');
    groups.push({ id: 'q' + (groups.length + 1), ...group, options });
    lines.fill('', heading.start, end);
  }
  checkGameplayChoices(groups, variant.kind);
  // 保留正文原有题号，渠道专属问题始终追加在最后。推荐只加标记，不代填用户决定。
  if (wechat) groups.push({ id: 'q' + (groups.length + 1), title: '微信小游戏运营能力', multiple: true,
    wechat: true, options: wechat.options });
  if (groups.length) return { groups, displayText: lines.join('\n').trim() };
}

/** V1 方案仍整卡确认。只从清单的说明提取取舍，附件、实体、证据和程序生成的摘要不参与出题。 */
export function moduleReviewChoices(manifest, items) {
  if (manifest.stage !== 'V1' || !['module-plan', 'display-requirements'].includes(manifest.kind)) return;
  const groups = [];
  for (const item of items) {
    for (const row of [item, ...(item.children ?? [])]) {
      if (!row.description) continue;
      const choices = projectReviewChoices(row.description, { kind: manifest.kind });
      if (!choices) continue;
      if (manifest.mode !== 'all') throw new WorkflowError('候选卡已使用选稿控件，分组问题须写入整卡审阅的方案');
      // 只改展示副本。各标签里的问题共用整卡编号，组名标明来源，避免切换后认错同名问题。
      row.description = choices.displayText;
      row.descriptionHtml = renderWorkshopMarkdown(row.description);
      for (const group of choices.groups) groups.push({ ...group, id: 'q' + (groups.length + 1), title: row.title + ' · ' + group.title });
    }
  }
  if (groups.length) return { groups };
}

/** 每组都须由用户明确作答，重复提交以原稿顺序归一，不能凭推荐标记、空数组或重复 ID 完成确认。 */
export function checkedReviewChoices(choices, decision, answers) {
  if (!choices || decision !== 'APPROVED') {
    if (answers !== undefined) throw new WorkflowError('当前审阅或退回操作不接受选择结果');
    return {};
  }
  if (!Array.isArray(answers) || answers.length !== choices.groups.length) throw new WorkflowError('请完成卡片中的每一项选择');
  const labels = [];
  const choiceAnswers = choices.groups.map(({ id, title, multiple, options, wechat }) => {
    const answer = answers.find(row => row?.groupId === id);
    const ids = answer?.optionIds;
    if (!Array.isArray(ids) || !ids.length || (!multiple && ids.length !== 1) || ids.length > options.length
      || Object.keys(answer).some(key => !['groupId', 'optionIds'].includes(key))) {
      throw new WorkflowError('请为「' + title + '」选择' + (multiple ? '至少一项' : '一项'));
    }
    const requested = new Set(ids);
    const selected = options.filter(option => requested.has(option.id));
    if (ids.length !== selected.length) throw new WorkflowError('「' + title + '」含有无效或重复的选项');
    if (wechat && ids.length > 1 && selected.some(row => row.operation === 'none')) {
      throw new WorkflowError('暂不接入不能与具体微信运营能力同时选择');
    }
    labels.push(title + '：' + selected.map(option => option.label).join('、'));
    return { groupId: id, optionIds: selected.map(option => option.id) };
  });
  return { choiceAnswers, summary: labels.join('\n') };
}
