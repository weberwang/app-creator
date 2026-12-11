import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { STAGE3_REVIEW_VIEW } from './stage3-review-tools.mjs';
import { ORCA_SESSION_ID_PATTERN } from './workshop-orca-handoff.mjs';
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
const styleViews = ['stage4-style-review.html', 'stage4-app-style-review.html'];
const resetPreview = 'preview_app_workshop_review_reset';
const resetApply = 'apply_app_workshop_review_reset';
const stageResetPreview = 'preview_app_workshop_reset';
const stageResetApply = 'apply_app_workshop_reset';
const reviewActions = {
  [ENTITY]: ['read_v1_entity_panel', 'submit_v1_entity_panel'],
  'stage1-concept-review.html': ['submit_stage1_concept_review'],
  'stage2-review.html': ['submit_stage2_review'],
  [STAGE3_REVIEW_VIEW]: ['submit_stage3_review', 'read_stage3_entity_deletions', 'approve_stage3_entity_deletion'],
  'stage4-style-review.html': ['submit_stage4_style_review'],
  'stage4-app-style-review.html': ['submit_stage4_app_style_review'],
  [SKETCH]: ['submit_v2_sketch_review'],
  'stage5-review.html': ['submit_stage5_review', 'read_stage5_review_image'],
  'v3-review.html': ['submit_stage5_review', 'read_stage5_review_image'],
  'v4-asset-review.html': ['submit_stage5_review', 'read_stage5_review_image', 'read_stage5_review_model'],
  'v4-frame-animation.html': ['submit_stage5_review', 'read_v4_animation_frame', 'export_v4_animation_atlas'],
};
const projectActions = ['read_app_workshop', 'read_app_workshop_stage', resetPreview, resetApply, stageResetPreview, stageResetApply,
  'save_platform_release', 'request_platform_release_action', 'read_platform_materials_archive', 'read_workshop_images', 'request_workshop_image'];

/** Orca 卡片沿用各阶段工具，只增加逐次调用的聊天绑定，并由右侧面板承载。 */
export function withOrcaPanelTool(definition) {
  if (!definition._meta?.ui?.resourceUri) return definition;
  const { _meta: { ui, ...meta }, inputSchema, ...tool } = definition;
  return {
    ...tool,
    ...(Object.keys(meta).length && { _meta: meta }),
    description: `${tool.description} 从当前 Orca 对话的 shell 读取 ORCA_AGENT_SESSION_ID 并作为 orcaSessionId 传入，右侧工坊审阅会绑定该对话。`,
    inputSchema: {
      ...inputSchema,
      required: [...(inputSchema.required ?? []), 'orcaSessionId'],
      properties: {
        ...inputSchema.properties,
        orcaSessionId: { type: 'string', pattern: ORCA_SESSION_ID_PATTERN, description: '发起送审的 Orca 对话的 ORCA_AGENT_SESSION_ID。' },
      },
    },
  };
}

/** Codex 预览卡通过应用专用入口打开编辑器并轮询回传。 */
export const workshopEditorTools = [
  {
    name: 'open_workshop_editor', title: '打开工坊编辑器', description: '由工坊预览卡打开已绑定的本机编辑器。',
    inputSchema: {
      type: 'object', required: ['editorId'], additionalProperties: false, properties: {
        editorId: ID,
        selection: {
          type: 'object', required: ['stageId'], additionalProperties: false, properties: {
            stageId: { type: 'string' }, workItemPath: { type: 'string' },
            visualStage: { type: 'string', pattern: '^V[1-5]$' }, reviewId: { type: 'string', maxLength: 100 },
            openReview: { type: 'boolean' },
            resetMode: { type: 'string', enum: ['stage', 'review'] },
          },
        },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'read_workshop_editor_handoff', title: '接收工坊编辑器结果', description: '接收独立编辑器的保存结果及交接请求。',
    inputSchema: {
      type: 'object', properties: { editorId: ID, ackId: ID, knownRevision: { type: 'integer', minimum: 0 } },
      required: ['editorId'], additionalProperties: false,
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
  // Orca 侧栏也展示已确认或退回的阶段稿件，这些快照没有提交令牌。
  if (allowReadOnly && Object.hasOwn(reviewActions, view) && ['APPROVED', 'REJECTED'].includes(snapshot?.decision)
    && typeof snapshot.decisionRef?.path === 'string') return { view, readOnly: true };
  return null;
}

/** 将同一项目中的明确重置目标交给浏览器，阶段加载后仍须重新核对。 */
export function setWorkshopEditorSelection(session, selection) {
  if (session.scope.view !== PROJECT || !selection || !session.snapshot.stages.some(({ id }) => id === selection.stageId)) return;
  const { stageId, workItemPath, visualStage, reviewId, resetMode } = selection;
  const item = session.snapshot.workItems.find(({ path, projectId }) =>
    path === workItemPath && projectId === session.snapshot.current?.projectId);
  const module = stageId === 'scene-production' && item?.stageId === stageId ? item : null;
  const visual = module?.visualStage && /^V[1-5]$/.test(visualStage ?? '') ? visualStage : null;
  const review = typeof reviewId === 'string' && reviewId.length <= 100 ? reviewId : null;
  const matchesStage = resetMode === 'stage' && (stageId !== 'scene-production' || module)
    && item?.resetTargets?.some(({ id }) => id === (visual || stageId));
  const matchesReview = resetMode === 'review' && review && item && (stageId !== 'scene-production' || module);
  session.snapshot = { ...session.snapshot, editorSelection: {
    stageId, ...(module && { workItemPath }),
    ...(visual && { visualStage: visual }),
    ...(review && { reviewId: review }),
    ...((matchesStage || matchesReview) && { resetMode, resetWorkItemPath: item.path }),
  } };
}

/** 重置确认仅接受此会话预览的令牌，阶段重置和单卡重置的令牌不能混用。 */
function authorizeProject(scope, name, args) {
  if (!projectActions.includes(name) || args.projectPath !== scope.projectPath) return false;
  return (name !== resetApply && name !== stageResetApply) || scope.resetTokens.get(args.token) === name;
}

/** 浏览器只可调用原卡需要的控制器方法，审阅令牌不能用于打开别的审阅。 */
export async function callScopedWorkshopEditor(dispatch, name, args, session) {
  const { scope } = session;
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
    'ack_workshop_continuation_opened'].includes(name)) {
    const identity = name === 'ack_workshop_continuation_opened' ? oldReceipt : bound;
    if (!identity || identity.requestId !== args.requestId || identity.projectPath !== args.projectPath
      || identity.workItemPath !== args.workItemPath || (oldReceipt === identity && identity.receiptId !== args.receiptId)) {
      throw new WorkflowError('续作请求超出当前工坊编辑器的范围');
    }
    return dispatch(name, args);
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
  if ((name === resetPreview || name === stageResetPreview) && typeof value?.token === 'string') {
    scope.resetTokens.clear();
    scope.resetTokens.set(value.token, name === resetPreview ? resetApply : stageResetApply);
  } else if ((name === resetApply || name === stageResetApply) && value?.reset) {
    session.revision = (session.revision ?? 0) + 1;
  } else if (value && (name === 'read_v1_entity_panel' || name.startsWith('submit_') || name === 'save_workshop_review_tab'
    || name === 'read_stage3_entity_deletions' || name === 'approve_stage3_entity_deletion')) {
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
      && instruction === '请按「卡片按需联网」查找当前状态所需的参考，并核对当前草图版本后更新同一方案与重新展示。请保留用户确认，等待审阅，不自动出稿。';
    const local = action === 'v2-use-local-reference' && snapshot.decision === 'NOT_REQUIRED'
      && instruction === '用户选择使用本地参考继续，请核对当前草图版本并执行出稿门禁。';
    return (online || local) && isDeepStrictEqual(binding, snapshot.researchContext);
  }
  if (!styleViews.includes(view) || snapshot.decision !== 'PENDING') return false;
  const game = view === styleViews[0];
  const showTool = game ? 'show_stage4_style_review' : 'show_stage4_app_style_review';
  // 两类卡共用续作动作，游戏卡可一次比较多套色板，App 继续追加单套。
  const paletteCount = game ? '两到三套' : '一套';
  const online = context.action === 'stage4-online-reference'
    && instruction === '请按「卡片按需联网」处理 stage4-online-reference，只查当前方案缺口和相关参考，将结果更新后重新展示同阶段审阅卡，不自动确认或出稿。';
  const palette = context.action === undefined
    && instruction === `请遵守阶段 4 风格审阅文档，基于当前项目和选中风格新增${paletteCount} AI 配色，保留已有候选，更新方案后调用 ${showTool} 在当前对话重新打开卡片。`;
  const fields = ['action', 'projectPath', 'workItemPath', 'proposalPath', 'proposalSha256',
    'styleId', 'presentationId', 'paletteId', 'customDirection'];
  return (online || palette) && context.projectPath === snapshot.projectPath && context.workItemPath === snapshot.workItemPath
    && context.proposalPath === snapshot.reviewRef?.path && context.proposalSha256 === snapshot.reviewRef?.sha256
    && Object.entries(context).every(([key, value]) => fields.includes(key) && typeof value === 'string');
}

/** 验证浏览器交接来自本会话的真实结果，原 Codex 卡片据此继续。 */
export function allowWorkshopEditorHandoff(text, { scope: { view, projectPath }, snapshot }) {
  if (snapshot.feedbackOnly === true) return text === workshopReviewText(snapshot);
  if (view === PROJECT) {
    // 原生面板和本机编辑器只允许交接此项目已登记的请求。
    const dashboard = readAppWorkshop(projectPath, { workItemPath: snapshot.current?.path });
    return allowPlatformReleaseHandoff(projectPath, platformReleaseContext(dashboard), text)
      || allowWorkshopImageHandoff(projectPath, text, dashboard);
  }
  if (snapshot.decisionRef && ['APPROVED', 'REJECTED'].includes(snapshot.decision)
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
    'stage4-app-style-review.html': HANDOFF_STYLE,
    'stage5-review.html': '请读取当前审阅决定并继续处理。审阅记录 ',
    'v3-review.html': '请读取 V3 审阅决定并继续处理。审阅记录 ',
    'v4-asset-review.html': '请读取当前审阅决定并继续处理。审阅记录 ',
    'v4-frame-animation.html': '请读取 V4 帧动画审阅结果并继续处理。审阅记录 ',
  };
  return Boolean(leads[view] && snapshot.decisionRef?.path
    && instruction === `${leads[view]}${snapshot.decisionRef.path}`);
}
