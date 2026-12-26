import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { qualityAction } from './workshop-review-quality.mjs';
import { STAGE3_REVIEW_VIEW } from './stage3-review-tools.mjs';
import { platformReleaseContext, readAppWorkshop } from './app-workshop-state.mjs';
import { allowPlatformReleaseHandoff } from './platform-release-state.mjs';
import { allowWorkshopImageHandoff } from './workshop-image-generation.mjs';
import { workshopReviewText } from './workshop-handoff-text.mjs';
import { GAME_BALANCE_UI, PREVIEW_GAME_BALANCE, EXPORT_GAME_BALANCE,
  SAVE_GAME_BALANCE_MODEL, SUGGEST_GAME_BALANCE_MODEL } from './game-balance-tools.mjs';

const PROJECT = 'project-workshop.html';
const ENTITY = 'entity-file.html';
const SKETCH = 'v2-sketch-review.html';
const GAME_BALANCE = GAME_BALANCE_UI.resourceUri.split('/').at(-1);
const ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{32,64}$' };
const HANDOFF_STYLE = '请读取阶段 4 全局风格审阅决定并继续处理。审阅记录 ';
const HANDOFF_PREFIX = '$app-creator-workshop:';
const styleViews = ['stage4-style-review.html', 'stage4-app-recommendation.html'];
const resetPreview = 'preview_app_workshop_review_reset';
const resetApply = 'apply_app_workshop_review_reset';
const draftReset = 'prepare_workshop_draft_reset';
const prepareRepair = 'prepare_workshop_repair';
const stageResetPreview = 'preview_app_workshop_reset';
const stageResetApply = 'apply_app_workshop_reset';
/** 本机总览只接受本会话最后一次预览签发、且用途对应的令牌。 */
const deletePreview = 'preview_workshop_item_deletion';
const deleteApply = 'apply_workshop_item_deletion';
const previewActions = new Map([[resetPreview, resetApply], [stageResetPreview, stageResetApply], [deletePreview, deleteApply]]);
const reviewActions = {
  'v0-review.html': ['submit_v0_review'],
  [ENTITY]: ['read_v1_entity_panel', 'submit_v1_entity_panel'],
  'stage1-concept-review.html': ['submit_stage1_concept_review'],
  'stage2-review.html': ['submit_stage2_review'],
  [STAGE3_REVIEW_VIEW]: ['submit_stage3_review', 'save_stage3_route_draft', 'read_stage3_entity_deletions', 'approve_stage3_entity_deletion'],
  'stage4-style-review.html': ['submit_stage4_style_review'],
  'stage4-app-recommendation.html': ['submit_stage4_app_style_review'],
  [SKETCH]: ['submit_production_sketch_review'],
  'stage5-review.html': ['submit_stage5_review', 'read_stage5_review_image', 'save_stage5_visual_tuning'],
  'v3-review.html': ['submit_stage5_review', 'read_stage5_review_image'],
  'v4-asset-review.html': ['submit_stage5_review', 'read_stage5_review_image', 'read_stage5_review_model', 'read_stage5_review_media', 'save_stage5_visual_tuning'],
  'v4-frame-animation.html': ['submit_stage5_review', 'read_production_animation_frame', 'export_production_animation_atlas'],
};
/** 项目总览允许的确认动作仅从预览与确认的对应表生成。 */
const confirmations = [...previewActions.values()];
const projectActions = ['read_workshop_history', 'read_workshop_tracking', 'save_workshop_tracking', 'read_app_workshop', 'read_app_workshop_stage',
  'read_workshop_designs', 'save_workshop_design', 'read_product_expansion', 'request_product_expansion', 'reopen_product_expansion', 'save_product_expansion_draft', 'confirm_product_expansion',
  ...previewActions.keys(), ...confirmations, draftReset,
  prepareRepair, 'save_platform_release', 'request_platform_release_action', 'read_platform_materials_archive', 'read_workshop_images', 'request_workshop_image'];

/** 聊天确认复用卡片自己的提交入口。实体审阅需要逐项核验，不能作为整卡决定提交。 */
export function reviewSubmitTool(uri) {
  const view = uri?.split('/').at(-1);
  if (view === ENTITY || !Object.hasOwn(reviewActions, view)) return;
  return reviewActions[view].find((name) => name.startsWith('submit_'));
}

/** Codex 总览通过应用专用工具加载卡片，并按子会话范围执行审阅操作。 */
export const workshopEditorTools = [
  {
    name: 'rate_workshop_output', title: '补充产出人工评分', description: '只填写当前工作项已登记的待人工评价维度。',
    inputSchema: { type: 'object', additionalProperties: false, required: ['editorId', 'workItemPath', 'key', 'id', 'ratings'],
      properties: { editorId: ID, workItemPath: { type: 'string' }, key: { type: 'string', pattern: '^[a-f0-9]{64}$' },
        id: { type: 'string' }, ratings: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'object',
          required: ['index', 'score', 'reason'], additionalProperties: false, properties: {
            index: { type: 'integer', minimum: 0, maximum: 5 }, score: { type: 'number', minimum: 0, maximum: 2 },
            reason: { type: 'string', maxLength: 500 } } } } } },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'set_workshop_review_editing', title: '记录审阅窗口编辑状态', description: '仅标记当前审阅窗口是否有未提交输入。',
    inputSchema: {
      type: 'object', required: ['editorId', 'editing', 'draftId'], additionalProperties: false,
      properties: { editorId: ID, editing: { type: 'boolean' }, draftId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'open_workshop_inline_review', title: '在工坊内打开待审卡', description: '重新核对待审身份并返回当前工坊可直接显示的审阅卡。',
    inputSchema: {
      type: 'object', required: ['workItemPath', 'reviewId'], additionalProperties: false, properties: {
        editorId: { type: 'string', minLength: 1 }, projectPath: { type: 'string' },
        modelPath: { type: 'string' }, gddPath: { type: 'string' },
        workItemPath: { type: 'string' }, reviewId: { type: 'string', maxLength: 100 },
        recheckKey: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'call_workshop_inline_review', title: '处理卡内审阅操作', description: '执行当前卡内审阅会话允许的工具。',
    inputSchema: {
      type: 'object', required: ['editorId', 'name', 'arguments'], additionalProperties: false,
      properties: { editorId: ID, name: { type: 'string' }, arguments: { type: 'object' } },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

/** 保留打开时绑定的项目或审阅凭据，后续的浏览器数据不能重绑会话。 */
export function workshopEditorScope(uri, snapshot, { allowReadOnly = false } = {}) {
  const view = uri?.split('/').at(-1);
  if (view === GAME_BALANCE && typeof snapshot?.token === 'string') return { view, token: snapshot.token };
  if (view === PROJECT && typeof snapshot?.project?.path === 'string') {
    return { view, projectPath: snapshot.project.path, resetTokens: new Map() };
  }
  if (Object.hasOwn(reviewActions, view) && typeof snapshot?.token === 'string') {
    return { view, token: snapshot.token };
  }
  // 允许只读展示已确认或退回的阶段稿件，这些快照没有提交令牌。
  if (allowReadOnly && Object.hasOwn(reviewActions, view) && ['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(snapshot?.decision)
    && typeof snapshot.decisionRef?.path === 'string') return { view, readOnly: true };
  return null;
}

/** 阶段重置、单卡重置和删除工作项不能混用预览。 */
function authorizeProject(scope, name, args) {
  if (!projectActions.includes(name) || args.projectPath !== scope.projectPath) return false;
  return !confirmations.includes(name) || scope.resetTokens.get(args.token) === name;
}

/** 浏览器只可调用原卡需要的控制器方法，审阅令牌不能用于打开别的审阅。 */
export async function callScopedWorkshopEditor(dispatch, name, args, session) {
  const { scope } = session;
  if (name === 'workshop_quality_action') return qualityAction(session, args);
  if (scope.view === GAME_BALANCE) {
    if (args.token !== scope.token
      || ![PREVIEW_GAME_BALANCE, EXPORT_GAME_BALANCE, SAVE_GAME_BALANCE_MODEL, SUGGEST_GAME_BALANCE_MODEL].includes(name)) {
      throw new WorkflowError('此操作超出当前数值工作台的范围');
    }
    const output = await dispatch(name, args);
    if ([EXPORT_GAME_BALANCE, SAVE_GAME_BALANCE_MODEL].includes(name) && output.structuredContent && !output.isError) {
      // 刷新本机卡片时恢复最后一次显式保存或导出的草稿和相应修订。
      session.snapshot = { ...session.snapshot, staleExport: false, ...output.structuredContent, model: args.model };
    }
    return output;
  }
  const oldReceipt = session.snapshot?.continuationReceipt;
  const bound = scope.continuations?.get(args.requestId);
  if (['read_workshop_continuation', 'begin_workshop_continuation_delivery', 'finish_workshop_continuation_delivery',
    'reconcile_workshop_continuation_delivery', 'ack_workshop_continuation_opened'].includes(name)) {
    const identity = name === 'ack_workshop_continuation_opened' ? oldReceipt : bound;
    if (!identity || identity.requestId !== args.requestId || identity.projectPath !== args.projectPath
      || identity.workItemPath !== args.workItemPath || (oldReceipt === identity && identity.receiptId !== args.receiptId)) {
      throw new WorkflowError('续作请求超出当前工坊编辑器的范围');
    }
    return dispatch(name, args);
  }
  // 设计清单只能从当前工坊已列出的同项目工作项打开，不能通过请求替换来源。
  if (['read_workshop_designs', 'save_workshop_design', 'read_product_expansion', 'request_product_expansion', 'reopen_product_expansion', 'save_product_expansion_draft', 'confirm_product_expansion'].includes(name) && (args.projectId !== session.snapshot?.current?.projectId
    || !session.snapshot?.workItems?.some(row => row.path === args.workItemPath && row.projectId === args.projectId))) {
    throw new WorkflowError('设计操作超出当前项目范围');
  }
  // 跟踪记录可以在同项目模块间切换，不允许另一个项目复用当前卡片的写入范围。
  if (['read_workshop_tracking', 'save_workshop_tracking'].includes(name) && session.snapshot?.current
    && args.projectId !== session.snapshot.current.projectId) throw new WorkflowError('跟踪操作超出当前项目范围');
  // 草稿可来自同一项目的其他模块，但不能借同一目录中的其他项目登记通知。
  const projectDraft = name === draftReset && args.workItemPath === '@project' && !session.snapshot?.current
    && session.snapshot?.reviewEntries?.some(row => row.id === args.reviewId && row.workItemPath === '@project');
  if ((name === prepareRepair || (name === draftReset && !projectDraft) || (name === 'read_workshop_history' && args.workItemPath !== '@project'))
    && !session.snapshot?.workItems?.some((item) => item.path === args.workItemPath
      && item.projectId === session.snapshot.current?.projectId)) {
    throw new WorkflowError(name === prepareRepair ? '返修操作超出当前项目范围'
      : name === draftReset ? '草稿操作超出当前项目范围' : '审阅历史超出当前项目范围');
  }
  if (name === deletePreview && (args.projectId !== session.snapshot?.current?.projectId
    || !session.snapshot?.workItems?.some(item => item.path === args.workItemPath && item.projectId === args.projectId))) {
    throw new WorkflowError('删除操作超出当前项目范围，请刷新后重试');
  }
  const supported = scope.view === PROJECT ? authorizeProject(scope, name, args)
    : !scope.readOnly && args.token === scope.token && (reviewActions[scope.view].includes(name)
      || (scope.view !== ENTITY && name === 'save_workshop_review_tab'));
  if (!supported) throw new WorkflowError('此操作超出当前工坊编辑器的范围');
  const output = await dispatch(name, args);
  if (output.isError) return output;
  const value = output.structuredContent;
  if (value?.workshopContinuation) {
    scope.continuations ??= new Map();
    scope.continuations.set(value.workshopContinuation.requestId, value.workshopContinuation);
  }
  if (previewActions.has(name) && typeof value?.token === 'string') {
    scope.resetTokens.clear();
    scope.resetTokens.set(value.token, previewActions.get(name));
  } else if (((name === resetApply || name === stageResetApply) && value?.reset) || (name === deleteApply && value?.deletedPath)) {
    session.revision = (session.revision ?? 0) + 1;
  } else if (value && (name === 'read_v1_entity_panel' || name.startsWith('submit_') || name === 'save_workshop_review_tab'
    || name === 'save_stage3_route_draft' || name === 'read_stage3_entity_deletions' || name === 'approve_stage3_entity_deletion')) {
    // 保留审阅身份，实体回读不会返回令牌，标签保存也只返回所改项目。
    const next = Array.isArray(value.edits)
      ? { ...session.snapshot, tabReview: { ...session.snapshot.tabReview, edits: value.edits } }
      : { ...session.snapshot, ...value };
    if (name === 'submit_stage5_review' && value.feedbackOnly !== true) delete next.feedbackOnly;
    // 同一决定的重复提交继续使用原修订号，避免再次通知聊天。
    if (!isDeepStrictEqual(next, session.snapshot)) {
      session.snapshot = next;
      session.revision = (session.revision ?? 0) + 1;
    }
  }
  return output;
}

/** 只接受可由当前实体真实状态产生的两种既有交接消息。 */
function canHandoffEntity(text, snapshot) {
  const prefix = `${HANDOFF_PREFIX}app-creator-workflow `;
  if (snapshot.reviewScope === 'global') {
    const finalization = '阶段 4 全局数据实体已完成统一确认。请使用 list_v1_entities 和 linkToken 读取全局实体审阅结果，继续阶段 4 基础工程。';
    const revise = '请按阶段 4 全局数据实体审阅流程处理待回写请求。用 list_v1_entities 及 linkToken 读取当前请求。';
    return (snapshot.finalizedAt && text === `${prefix}${finalization}令牌 ${snapshot.token}`)
      || (snapshot.pendingCount > 0 && text === `${prefix}${revise}令牌 ${snapshot.token}`);
  }
  const finalization = 'V1 数据实体已完成最终确认。请使用 list_v1_entities 和 linkToken 读取审阅记录并核对当前模块全部实体与真实确认，然后继续既有 V1 流程。';
  const revise = '请按 V1 数据实体审阅流程处理卡片中的待回写请求。用 list_v1_entities 及 linkToken 读取当前请求。';
  return (snapshot.finalizedAt && text === `${prefix}${finalization}令牌 ${snapshot.token}`)
    || (snapshot.pendingCount > 0 && text === `${prefix}${revise}令牌 ${snapshot.token}`);
}

/** 专项续作只接受当前卡片生成、仍绑定同一项目和方案版本的结构化上下文。 */
function canHandoffResearch(view, instruction, context, snapshot) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return false;
  if (view === SKETCH) {
    if (!snapshot.researchContext) return false;
    const { action, state, ...binding } = context;
    const online = action === 'v2-online-reference' && typeof state === 'string'
      && ['PENDING', 'NOT_REQUIRED'].includes(snapshot.decision)
      && instruction === '请按「卡片按需联网」查找当前状态所需的文字规则，只更新参考说明。草图布局只从冻结的 V1 模块方案推导，不得按参考图调整。核对版本后重新展示。请保留用户确认，等待审阅，不自动出稿。';
    const local = action === 'v2-use-local-reference' && snapshot.decision === 'NOT_REQUIRED'
      && instruction === '用户选择使用本地参考继续，请核对当前草图版本并执行出稿门禁。';
    return (online || local) && isDeepStrictEqual(binding, snapshot.researchContext);
  }
  if (!styleViews.includes(view) || snapshot.decision !== 'PENDING') return false;
  // 前置卡尚无方案摘要，只接收本工作项的一行关键词。空字符串表示明确选择文档推理。
  if (snapshot.styleSourceChoice) {
    return view === 'stage4-style-review.html' && instruction === '请按用户选择确定游戏画面风格。'
      && context.action === 'stage4-style-source' && context.projectPath === snapshot.projectPath
      && context.workItemPath === snapshot.workItemPath && Object.keys(context).length === 4
      && typeof context.keywords === 'string' && context.keywords.length <= 120
      && context.keywords.trim() === context.keywords && !/[\r\n]/u.test(context.keywords);
  }
  const online = context.action === 'stage4-online-reference'
    && instruction === '请按「卡片按需联网」处理 stage4-online-reference，只查当前方案缺口和相关参考，将结果更新后重新展示同阶段审阅卡，不自动确认或出稿。';
  // 联网只补充本轮推荐的参考，卡片传回的字段不能换掉方案或自定义原文。
  const fields = ['action', 'projectPath', 'workItemPath', 'proposalPath', 'proposalSha256',
    'styleId', 'customDirection'];
  return online && context.projectPath === snapshot.projectPath && context.workItemPath === snapshot.workItemPath
    && context.styleId === snapshot.recommendedId
    && context.customDirection === (snapshot.recommendedId === 'custom' ? snapshot.customDirectionDraft : undefined)
    && context.proposalPath === snapshot.reviewRef?.path && context.proposalSha256 === snapshot.reviewRef?.sha256
    && Object.entries(context).every(([key, value]) => fields.includes(key) && typeof value === 'string');
}

/** 验证浏览器交接来自本会话的真实结果，原 Codex 卡片据此继续。 */
export function allowWorkshopEditorHandoff(text, { scope: { view, projectPath }, snapshot }) {
  if (snapshot.feedbackOnly === true) return text === workshopReviewText(snapshot);
  if (view === PROJECT) {
    // 总览只允许交接此项目已登记的请求。
    const dashboard = readAppWorkshop(projectPath, { workItemPath: snapshot.current?.path });
    return allowPlatformReleaseHandoff(projectPath, platformReleaseContext(dashboard), text)
      || allowWorkshopImageHandoff(projectPath, text, dashboard);
  }
  if (snapshot.decisionRef && ['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(snapshot.decision)
    && text === workshopReviewText(snapshot)) return true;
  if (view === ENTITY) return Boolean(canHandoffEntity(text, snapshot));
  const prefix = `${HANDOFF_PREFIX}app-workflow-control `;
  if (typeof text !== 'string' || !text.startsWith(prefix)) return false;
  const instruction = text.slice(prefix.length);
  if (view === STAGE3_REVIEW_VIEW && snapshot.decision === 'PENDING'
    && instruction === `请准备阶段 3 实体删除影响方案，保留原实体和功能。调用 read_stage3_entity_deletions 和 prepare_stage3_entity_deletion，等待用户在原卡确认。审阅令牌 ${snapshot.token}`) {
    return Boolean(snapshot.tabReview?.edits?.some(({ id, operation, deletionPlan }) =>
      id.startsWith('global-entity:') && operation === 'delete' && !deletionPlan));
  }
  if (instruction.includes('当前选择 {')) {
    const marker = instruction.indexOf('当前选择 {');
    try {
      return canHandoffResearch(view, instruction.slice(0, marker), JSON.parse(instruction.slice(marker + '当前选择 '.length)), snapshot);
    } catch {
      return false;
    }
  }
  if (view === SKETCH) {
    if (snapshot.decision === 'REJECTED') return Boolean(snapshot.decisionRef?.path)
      && instruction === `请读取 V2 草图审阅决定并继续处理。审阅记录 ${snapshot.decisionRef.path}`;
    return snapshot.decision === 'APPROVED' && Boolean(snapshot.continuation)
      && instruction === `请读取已登记的 V2 草图确认，按出稿门禁继续。当前确认 ${JSON.stringify(snapshot.continuation)}`;
  }
  const leads = {
    'stage1-concept-review.html': '请读取阶段 1 立项构想审阅决定并继续处理。审阅记录 ',
    'stage2-review.html': '请读取阶段 2 产品定义审阅决定并继续处理。审阅记录 ',
    [STAGE3_REVIEW_VIEW]: '请读取阶段 3 技术方案审阅决定并继续处理。审阅记录 ',
    'stage4-style-review.html': HANDOFF_STYLE,
    'stage4-app-recommendation.html': HANDOFF_STYLE,
    'stage5-review.html': '请读取当前审阅决定并继续处理。审阅记录 ',
    'v3-review.html': '请读取 V2 审阅决定并继续处理。审阅记录 ',
    'v4-asset-review.html': '请读取当前审阅决定并继续处理。审阅记录 ',
    'v4-frame-animation.html': '请读取 V2 帧动画审阅结果并继续处理。审阅记录 ',
  };
  return Boolean(leads[view] && snapshot.decisionRef?.path
    && instruction === `${leads[view]}${snapshot.decisionRef.path}`);
}
