import { STAGE_LABELS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { PRODUCT_REVIEW_TITLES } from './product-spec-review.mjs';
import { MAX_FEEDBACK_LENGTH } from './project-review-schema.mjs';
import { checkedReviewChoices } from './project-review-choices.mjs';
import { languageSelection } from './stage2-languages.mjs';
import { normalizeRouteChoices } from './stage3-technical-routes.mjs';

/** 新增卡片默认回到原卡，避免新门禁无意间继承普通文字批准。 */
const textReviews = new Set([
  'concept', 'critical-decisions', 'monetization', ...Object.keys(PRODUCT_REVIEW_TITLES), 'technical-plan', 'global-style',
  'foundation-review', 'module-plan', 'display-requirements', 'content-plan', 'native-handoff', 'integration-review',
  'version-scope', 'cross-module-review', 'release-candidate',
]);

/** 这些审阅允许提交文字返工，批准必须回到能查看原件或完成实际操作的入口。 */
const materialReviews = new Set([
  'game-camera',
  'global-visual-baseline', 'global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design', 'loading-design', 'blockout',
  'display-plan', 'formal-design', 'decomposition', 'layout', 'model-breakdown', 'asset-review',
]);

/** 模块设计图用来说明 V1 方案，其他媒体须在能展示实际素材的原卡确认。 */
function requiresMedia(items, kind) {
  return items?.some(item => item.hasModel || item.hasMedia
    || (item.hasImage && !(kind === 'module-plan' && item.id === 'module-design-diagram'))
    || requiresMedia(item.children, kind));
}

/** 先区分独立授权与文字意见，再校验是否允许批准，不能因卡片有单选项就放行。 */
function cardReason(snapshot, kind, revise, delegated) {
  if (['entity-review', 'foundation-data'].includes(kind)) return '请在实体审阅卡逐项核对并完成实体决定。';
  if (snapshot.styleSourceChoice) return '请在原卡选择参考来源后再审阅画法。';
  if (snapshot.tabReview?.edits?.some(edit => edit.operation === 'delete' || edit.change)) {
    return '已有删除或结构化修改草稿，请回原卡核对影响并提交。';
  }
  if (snapshot.decision !== 'PENDING') return '审阅已变化，请刷新工坊并打开当前待审卡。';
  // 聊天表单无法表达逐题单选和多选，不能把整卡勾选当作用户接受推荐。
  if (!revise && !delegated && snapshot.choiceGroups?.length) return '请回原卡逐题选择后再确认。';
  if (['core-loop', 'runtime-acceptance', 'final-acceptance'].includes(kind) || snapshot.prototypeRef
    || snapshot.prototypeHtml || snapshot.closeVersion || snapshot.comparison) {
    return revise ? undefined : '请在原卡核对实际原型、运行结果或验收证据后确认。';
  }
  if (kind === 'frame-animation' || snapshot.exported) {
    return revise ? undefined : '帧动画须在原卡导出图集并核对本次导出。';
  }
  if (materialReviews.has(kind) || snapshot.sketches || snapshot.v3
    || requiresMedia(snapshot.items, kind)) {
    return revise ? undefined : '请在原卡查看本轮视觉稿、模型或音视频原件后确认。';
  }
  if (!textReviews.has(kind)) return '此类审阅须在原卡完成。';
  if (!revise && kind === 'global-style' && snapshot.referenceResearch?.missing?.length) {
    return '视觉方向的调研依据尚未补齐，请在原卡核对后再确认。';
  }
  if (kind === 'technical-plan' && snapshot.selectionDetails?.technicalRoutes?.some(row => row.optionId === 'custom' && !row.customText?.trim())) {
    return '自定义技术路线尚未填写完整，请回原卡补全并保存预览。';
  }
}

/** 只展示可辨认的单行文字，避免材料中的换行、双向控制符冒充表单操作。 */
function display(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim();
}

/** 说明本次决定的完整范围，长文明确标为节选，图片、令牌和原始 HTML 不进入表单。 */
function reviewSummary(snapshot, kind) {
  const items = snapshot.items ?? [];
  // 聊天确认与原卡展示同一批增量，避免只看到未改动的总图标题。
  const changes = snapshot.moduleChangeSummary?.groups.flatMap(group => group.items.map(item =>
    display(group.title) + '「' + display(item.object) + '」' + display(item.before) + ' → ' + display(item.after))) ?? [];
  // 收尾卡的首项说明由服务端按当前生产范围生成，单看自定义标题无法分辨已完成的批次。
  const body = display(kind === 'version-scope' ? items[0]?.description
    : snapshot.conceptText ?? snapshot.reviewText ?? snapshot.designSummary ?? snapshot.reason);
  const impact = snapshot.impactPlan ?? snapshot.moduleChangeSummary?.impactPlan;
  return [
    ...changes,
    impact && '变更影响 · ' + display(impact.summary) + '。' + display(impact.next),
    body && `材料节选「${body.slice(0, 360)}${body.length > 360 ? '…' : ''}」`,
    items.length && `本轮共 ${items.length} 项「${items.map(item => display(item.title)).join('、')}」`,
    '本表单只列摘要，请先核对工坊中的完整材料。',
  ].filter(Boolean).join('\n');
}

/** 原生表单只传稳定 ID，同时列出候选的名称与含义，避免同名项混淆。 */
function choice(title, options, proposed) {
  if (!Array.isArray(options) || !options.length || options.some(({ id }) => !id || id !== display(id))) {
    throw new WorkflowError(`${title}候选无效，请重新打开原卡`);
  }
  const ids = options.map(option => option.id);
  if (new Set(ids).size !== ids.length) throw new WorkflowError(`${title}候选重复`);
  if (proposed !== undefined && !ids.includes(proposed)) throw new WorkflowError(`所选${title}不在当前候选中`);
  const description = options.map(option => `${option.id} · ${display(option.label ?? option.title)}`).join('，');
  return { type: 'string', title, description, enum: ids, ...(proposed !== undefined && { default: proposed }) };
}

/** 复用产品卡的语言候选与默认语言约束，文本清单可由仅支持基本类型的宿主编辑。 */
function languageFields(snapshot, proposal) {
  const defaults = { ...snapshot.languageDefaults, ...proposal };
  if (!snapshot.displayOptions && defaults.orientation !== undefined) throw new WorkflowError('当前审阅不接受游戏屏幕朝向');
  if (!Array.isArray(defaults.languages) || !defaults.languages.length
    || defaults.languages.some(id => !snapshot.languageOptions.some(option => option.id === id))) {
    throw new WorkflowError('请从本轮候选中选择支持语言');
  }
  const language = choice('默认语言', snapshot.languageOptions, defaults.defaultLanguage);
  // 若提议把多语言项目缩减为单语言，不沿用项目原有的开启状态。
  const allowLanguageSwitch = proposal?.allowLanguageSwitch ?? (defaults.languages.length > 1 && defaults.allowLanguageSwitch);
  if (allowLanguageSwitch && defaults.languages.length < 2) throw new WorkflowError('手动切换语言需要至少两种支持语言');
  return {
    ...(snapshot.displayOptions && { orientation: choice('屏幕朝向与设计分辨率', snapshot.displayOptions, defaults.orientation) }),
    languages: { type: 'string', title: '支持的界面语言', minLength: 1, maxLength: MAX_FEEDBACK_LENGTH,
      description: '请用逗号分隔语言代码。' + language.description, default: defaults.languages.join(', ') },
    defaultLanguage: { ...language,
      description: '首次启动时优先匹配设备语言，未匹配时使用所选默认语言。新项目默认为英语，可按项目需求修改。' + language.description },
    allowLanguageSwitch: { type: 'boolean', title: '允许手动切换语言',
      description: '开启后在设置中加入语言切换入口，需支持至少两种语言。', default: allowLanguageSwitch },
  };
}

/** 聊天表单和原卡共用一份推荐。只展示已核对的快照，不开放额外候选或改写原文。 */
function styleRecommendation(snapshot, proposal) {
  const { recommendedId, customDirectionDraft, presentations, recommendedPresentationId } = snapshot;
  const custom = recommendedId === 'custom';
  const style = custom ? customDirectionDraft
    : [...snapshot.presets, ...(snapshot.onlineStyles ?? [])].find(item => item.id === recommendedId)?.label;
  const strategy = presentations?.find(item => item.id === recommendedPresentationId);
  if (!style || (presentations && !strategy)) throw new WorkflowError('视觉方向的推荐内容不完整，请回原卡核对');
  if ((proposal.selectedId !== undefined && proposal.selectedId !== recommendedId)
    || (proposal.selectionDetails !== undefined && (!custom || proposal.selectionDetails.customDirection !== customDirectionDraft))) {
    throw new WorkflowError('只能确认本轮推荐，请提交修改意见后调整方案');
  }
  return {
    summary: [`推荐方向「${display(style)}」`, strategy && `界面策略「${display(strategy.label)}」${display(snapshot.presentationReason)}`]
      .filter(Boolean).join('\n'),
    args: { selectedId: recommendedId, ...(custom && { selectionDetails: { customDirection: customDirectionDraft } }) },
  };
}

/** 路线与版本始终取自已展示的服务端草稿。改选须先保存新预览，不能通过聊天覆盖。 */
function savedRoutes(snapshot, decision) {
  const { technicalRoutes, routeDraftVersion, routeSyncRequired } = snapshot;
  if (!technicalRoutes?.length || !Number.isSafeInteger(routeDraftVersion) || routeDraftVersion < 0) {
    throw new WorkflowError('请先在原卡保存技术路线草稿');
  }
  const selectionDetails = normalizeRouteChoices(snapshot.selectionDetails, { variant: { routePlan: { goals: technicalRoutes } }, decision });
  const lines = selectionDetails.technicalRoutes.map((row, index) => {
    const goal = technicalRoutes[index];
    const option = goal.options.find(item => item.id === row.optionId);
    const name = option ? `${option.title}（${option.id}）` : '自定义方案';
    return `${display(goal.title)}（${goal.id}） → ${display(name)} · ${display(option?.description ?? row.customText)}`
      + (row.note ? `，补充说明「${display(row.note)}」` : '');
  });
  const action = decision === 'REJECTED' ? '退回方案并保留以下路线选择'
    : routeSyncRequired?.length ? '确认以下路线并授权自动同步相关章节，校验一致后直接继续' : '确认技术方案并将以下路线决定写入正文';
  return { action, summary: [`路线草稿第 ${routeDraftVersion} 版，改选请先回原卡保存。`, ...lines].join('\n'),
    args: { selectionDetails, routeDraftVersion } };
}

/** 将纯文字初始值和选择建议放入可编辑控件，不能回填到缺少真实答复的提交中。 */
function inputFields(snapshot, kind, proposal) {
  if (proposal.intent === 'revise') {
    return { feedback: { type: 'string', title: '修改意见', minLength: 1, maxLength: MAX_FEEDBACK_LENGTH,
      ...(proposal.feedback !== undefined && { default: proposal.feedback }) } };
  }
  if (proposal.feedback !== undefined) throw new WorkflowError('请用退回修改提交意见，不能同时批准');
  if (proposal.selectionDetails !== undefined) {
    const allowed = kind === 'monetization' && snapshot.languageOptions ? Object.keys(languageSelection.schema.properties)
      : kind === 'global-style' ? ['customDirection'] : [];
    if (!proposal.selectionDetails || typeof proposal.selectionDetails !== 'object' || Array.isArray(proposal.selectionDetails)
      || Object.keys(proposal.selectionDetails).some(key => !allowed.includes(key))) {
      throw new WorkflowError('当前审阅不接受该选择建议');
    }
  }
  if (kind === 'global-style') return {};
  if (kind === 'monetization') {
    return { selectedId: choice('盈利模式', snapshot.options, proposal.selectedId),
      ...(snapshot.languageOptions && languageFields(snapshot, proposal.selectionDetails)) };
  }
  if (snapshot.mode === 'select-one') return { selectedId: choice('本次选择', snapshot.items, proposal.selectedId) };
  if (proposal.selectedId !== undefined || proposal.selectionDetails !== undefined) throw new WorkflowError('本次审阅不接受额外选择');
  return {};
}

/** 两种渠道均按本轮字段逐项复核，只有宿主原生表单要求勾选。 */
function validateAnswer(content, properties, required) {
  if (!content || typeof content !== 'object' || Array.isArray(content)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(content))
    || Object.keys(content).some(key => !Object.hasOwn(properties, key))) throw new WorkflowError('审阅表单字段无效');
  if (properties.confirm && (!Object.hasOwn(content, 'confirm') || content.confirm !== true)) throw new WorkflowError('请明确勾选后提交本次审阅决定');
  for (const [key, field] of Object.entries(properties)) {
    if (key === 'confirm' || (!required.includes(key) && !Object.hasOwn(content, key))) continue;
    const value = content[key];
    // 未勾选切换开关是有效答复，宿主缺失该字段时不能默认代答。
    if (field.type === 'boolean') {
      if (!Object.hasOwn(content, key) || typeof value !== 'boolean') throw new WorkflowError(`${field.title}缺失或无效`);
      continue;
    }
    if (!Object.hasOwn(content, key) || typeof value !== 'string' || (field.minLength && !value.trim())
      || value.length > field.maxLength || value.includes('\0') || !value.isWellFormed() || (field.enum && !field.enum.includes(value))) {
      throw new WorkflowError(`${field.title}缺失或无效`);
    }
  }
}

/** 仅提取该操作允许的字段，返工不能携带批准选项，不能以文字伪造卡内删除凭据。 */
function answerFields(snapshot, kind, content, decision) {
  if (decision === 'REJECTED') {
    const feedback = content.feedback.trim();
    if (/删除「[^\n]*?」\[[^\]\n]+\]/u.test(feedback)) throw new WorkflowError('删除操作请在原卡核对后提交');
    return { feedback };
  }
  const { selectedId } = content;
  if (kind === 'monetization' && snapshot.languageOptions) {
    const languages = content.languages.split(/[,，、]/u).map(id => id.trim());
    const { defaultLanguage, allowLanguageSwitch } = content;
    const selectionDetails = languageSelection.normalize({ languages, defaultLanguage, allowLanguageSwitch,
      ...(snapshot.displayOptions && { orientation: content.orientation }) },
      { decision, selectedId, variant: snapshot });
    return { selectedId, selectionDetails };
  }
  return selectedId ? { selectedId } : {};
}

/** 以当前版本的审阅快照构造 MCP 原生表单，解析器只返回既有提交工具所需的决定参数。 */
export function chatReviewForm(snapshot, proposal) {
  const { intent, stageId, visualStage, title } = proposal;
  if (!['approve', 'revise'].includes(intent)) throw new WorkflowError('请明确选择确认或退回修改');
  const kind = snapshot.reviewKind ?? snapshot.kind ?? proposal.kind ?? (snapshot.conceptText ? 'concept' : undefined);
  const revise = intent === 'revise';
  const cardRequired = cardReason(snapshot, kind, revise, proposal.delegated);
  if (cardRequired) return { cardRequired };
  const decision = revise ? 'REJECTED' : 'APPROVED';
  const routes = kind === 'technical-plan' && snapshot.technicalRoutes ? savedRoutes(snapshot, decision) : undefined;
  const properties = inputFields(snapshot, kind, proposal);
  const recommendation = kind === 'global-style' && !revise ? styleRecommendation(snapshot, proposal) : undefined;
  if (proposal.delegated) {
    // 代理直接提交本次给出的字段，不模拟宿主勾选，也不把未提供的选项或推荐值当成答复。
    const content = {};
    for (const key of Object.keys(properties)) {
      const value = ['selectedId', 'feedback'].includes(key) ? proposal[key] : proposal.selectionDetails?.[key];
      content[key] = key === 'languages' && Array.isArray(value) ? value.join(', ') : value;
    }
    validateAnswer(content, properties, Object.keys(properties));
    const choices = snapshot.choiceGroups?.length ? { groups: snapshot.choiceGroups } : undefined;
    const { choiceAnswers } = checkedReviewChoices(choices, decision, proposal.choiceAnswers);
    return { delegatedSubmission: { decision, ...answerFields(snapshot, kind, content, decision),
      ...routes?.args, ...recommendation?.args, ...(choiceAnswers && { choiceAnswers }) } };
  }
  const action = routes?.action ?? (revise ? '退回修改' : recommendation ? '确认推荐方向' : kind === 'version-scope' ? '确认本版交付范围并结束内容扩展'
    : properties.selectedId ? '确认所选方案' : '确认本轮全部审阅内容');
  const subject = [STAGE_LABELS[stageId], visualStage, title ?? snapshot.reviewLabel, snapshot.title].filter(Boolean).map(display);
  const message = [
    `${action} · ${[...new Set(subject)].join(' · ')}`,
    kind === 'module-plan' && '本次涉及模块方案、所列批次和同卡实体。独立实体决定及删除影响须在专卡确认。',
    kind === 'release-candidate' && '仅审阅本地平台候选，本次不授权导出、上传或发布。',
    kind === 'global-style' && '本次只决定视觉方向，实际视觉稿须另行核对。',
    recommendation?.summary, routes?.summary, reviewSummary(snapshot, kind),
  ].filter(Boolean).join('\n');
  properties.confirm = { type: 'boolean', title: action, description: '请核对本轮内容和选择后勾选。', default: false };
  const required = Object.keys(properties);
  const form = { mode: 'form', message, requestedSchema: { type: 'object', properties, required } };
  /** 只有经过明确勾选且完整复核的表单答复能构成提交，令牌始终由上层绑定。 */
  function submission(content) {
    validateAnswer(content, properties, required);
    return { decision, ...answerFields(snapshot, kind, content, decision), ...routes?.args, ...recommendation?.args };
  }
  return { form, submission };
}
