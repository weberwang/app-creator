#!/usr/bin/env node
import { createWorkshopRefresh, refreshReader, workshopTurn } from './runtime/workshop-refresh.mjs';
import { workshopScoreNotice } from './runtime/workshop-quality-overview.mjs';
import { takeWorkshopQuality, bindReviewQuality, reassessReviewQuality } from './runtime/workshop-review-quality.mjs';
import { saveOutputQuality, rateOutputQuality } from './runtime/workshop-output-quality.mjs';
import { markReviewPhase, withReviewSubmission } from './runtime/review-submission.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { repoPath } from './runtime/io.mjs';
import { finishCancellation, receive, send } from './runtime/workshop-rpc.mjs';
import {
  inspectEntityReview,
  inspectEntityReviewForFinalization,
  recordEntityDecision,
  prepareEntityDeletion,
  resolveEntityDecision,
  finalizeEntityReview,
} from './runtime/module-entity-review-store.mjs';
import { formatEntityGrid } from './runtime/module-entity-review-grid.mjs';
import { entityPanelTools, callEntityPanelTool, recordEntityHistory, ENTITY_PANEL_UI, SHOW_ENTITY_TOOL, SHOW_GLOBAL_ENTITIES_TOOL } from './runtime/module-entity-panel-tools.mjs';
import {
  appWorkshopTools, appWorkshopResources, readAppWorkshopResource, callAppWorkshopTool,
  PROJECT_WORKSHOP_UI, READ_WORKSHOP_STAGE, SHOW_APP_WORKSHOP,
} from './runtime/app-workshop-tools.mjs';
import { readEntityPanelLink } from './runtime/module-entity-panel-links.mjs';
import { callStage1ConceptReviewTool, readStage1Submission, SHOW_STAGE1_CONCEPT_REVIEW, stage1ConceptReviewTools, STAGE1_CONCEPT_REVIEW_UI } from './runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool, readStage2Submission, SHOW_STAGE2_REVIEW, stage2ReviewTools, STAGE2_REVIEW_UI } from './runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool, readStage3Submission, SHOW_STAGE3_REVIEW, stage3ReviewTools, STAGE3_REVIEW_UI } from './runtime/stage3-review-tools.mjs';
import { callStage4StyleReviewTool, readStage4Submission, SHOW_STAGE4_APP_STYLE_REVIEW, SHOW_STAGE4_STYLE_REVIEW, stage4StyleReviewResource,
  stage4StyleReviewTools, STAGE4_STYLE_REVIEW_UI, STAGE4_APP_STYLE_REVIEW_UI } from './runtime/stage4-style-review-tools.mjs';
import { callV2SketchReviewTool, SHOW_V2_SKETCH_REVIEW, v2SketchReviewTools, V2_SKETCH_REVIEW_UI } from './runtime/v2-sketch-review-tools.mjs';
import { callStage5ReviewTool, readStage5Submission, stage5ReviewResource, stage5ReviewTools } from './runtime/stage5-review-tools.mjs';
import { canReuseProductionApproval } from './runtime/workshop-approval-reuse.mjs';
import { attachWorkshopReviewTabs, callStage3DeletionTool, saveWorkshopReviewTab, stage3DeletionTools,
  withWorkshopTabSubmission, workshopReviewTabTools } from './runtime/workshop-review-tabs.mjs';
import { entityDeletionImpactInput } from './runtime/module-entity-deletion.mjs';
import { createWorkshopCardSessions } from './runtime/workshop-card-sessions.mjs';
import { GAME_BALANCE_UI, openGameBalance, OPEN_GAME_BALANCE, PREVIEW_GAME_BALANCE, EXPORT_GAME_BALANCE,
  SAVE_GAME_BALANCE_MODEL, SUGGEST_GAME_BALANCE_MODEL } from './runtime/game-balance-tools.mjs';
import { createReviewIndex, projectRoundId, workshopCatalog } from './runtime/workshop-entry.mjs';
import { SHOW_V0_REVIEW, SUBMIT_V0_REVIEW, V0_REVIEW_UI, submitV0Review } from './runtime/v0-review.mjs';
import { pendingReviewSnapshot } from './runtime/workshop-pending-review.mjs';
import { previousWorkshopReview } from './runtime/workshop-review-results.mjs';
import { callWorkshopChat, chatReviewTools } from './runtime/workshop-chat-review.mjs';
import { currentReviewDecisionSource } from './runtime/workshop-review-decision.mjs';
import { checkProjectContinuation, resumeInheritedProject, resumeRouteContinuation, workshopContinuationTools } from './runtime/workshop-continuation.mjs';
import { advanceWorkshopProjectTool, attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation,
  isWorkshopContinuationTool, prepareWorkshopContinuation, prepareWorkshopContinuationTool,
  restoreWorkshopContinuation, withWorkshopContinuationTarget } from './runtime/workshop-continuation-routing.mjs';
import {
  allowWorkshopEditorHandoff, callScopedWorkshopEditor,
  workshopEditorScope, workshopEditorTools,
} from './runtime/workshop-editor-tools.mjs';

/** 可被 MCP 客户端调用的数据实体审阅操作。 */
const TOOL = Object.freeze({
  list: 'list_v1_entities',
  decide: 'request_v1_entity_decision',
  prepareDeletion: 'prepare_v1_entity_deletion',
  resolve: 'resolve_v1_entity_decision',
  finalize: 'finalize_v1_entity_review',
});

/** 一项用户决定对应一次原生表单，避免由模型填写用户意见。 */
const ACTION = Object.freeze({
  review: 'review', confirm: 'confirm', editEntity: 'edit_entity', addEntity: 'add_entity',
  editField: 'edit_field', deleteField: 'delete_field', addField: 'add_field',
});

/** 原生审阅表单的操作选项由用户从实体的当前快照中选择。 */
const REVIEW_OPERATIONS = new Map([
  ['新增属性', ACTION.addField],
  ['修改数据项', ACTION.editField],
  ['删除数据项', ACTION.deleteField],
  ['确认当前实体', ACTION.confirm],
]);
const NO_FIELD = '无需选择数据项';

const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-11-25']);
const repo = process.cwd();
const serverVersion = workshopVersion();
const pendingRequests = new Map();
const activeCalls = new Map();
let clientCapabilities = {};
let initialized = false;

/** 安装包和源码运行均读取插件清单，避免宿主得到过期的服务版本。 */
function workshopVersion() {
  const candidates = ['../../../plugin.json', '../../../packages/codex-plugin/plugin.json'];
  for (const path of candidates) {
    const manifest = new URL(path, import.meta.url);
    if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, 'utf8')).version;
  }
  return '0.0.0';
}

const workshopEditor = createWorkshopCardSessions();

/** 直接向 Codex 总览返回打包界面和审阅快照，子会话沿用原审阅范围。 */
async function openInlineReview({ editorId, workItemPath, reviewId, recheckKey, modelPath, gddPath }, signal) {
  const owner = workshopEditor.getSession(editorId);
  const selection = { projectPath: owner.scope.projectPath, ...(workItemPath !== '@project' && { workItemPath }) };
  const dashboard = callAppWorkshopTool('read_app_workshop', selection);
  const registered = recheckKey === undefined ? reviewIndex.lookup(owner, dashboard, workItemPath, reviewId) : undefined;
  // 数值工作台没有工作项，直接从本地制作源重建，普通审阅从项目的待审记录重建。
  const balance = !registered && workItemPath === '@project' && modelPath
    ? { uri: GAME_BALANCE_UI.resourceUri, snapshot: openGameBalance(selection.projectPath, { modelPath, gddPath }) } : null;
  const { uri, snapshot } = registered ?? balance ?? await pendingReviewSnapshot(owner, { ...selection, workItemPath, reviewId, recheckKey }, signal, dispatchTool);
  await bindReviewQuality(snapshot);
  const scope = workshopEditorScope(uri, snapshot);
  if (!scope) throw new Error('当前审阅无法打开，请刷新工坊');
  const { contents: [{ text: html }] } = await readAppWorkshopResource(uri, { sharedCardClient: true });
  signal.throwIfAborted();
  const childId = registered?.id ?? workshopEditor.register({ uri, snapshot, scope: { ...scope, inlineReview: true } });
  // 表单按项目、材料版本和审阅项复用，重启后更换连接编号不影响原稿。
  const version = uri === GAME_BALANCE_UI.resourceUri
    ? [snapshot.sourceLabel, snapshot.modelRevision, snapshot.exportRevision, snapshot.gdd]
    : snapshot.reviewVersion ?? snapshot.reviewRef ?? snapshot.planRef ?? dashboard.current?.reviewRound;
  // 总览按原记录返回，自动重连按代次读取。两条路径只在同一稿件上共享草稿，不能重放重审操作。
  const resumeReviewId = reviewId.startsWith('project:') && snapshot.reviewVersion
    ? projectRoundId(selection.projectPath, workItemPath, snapshot.reviewVersion) : reviewId;
  // 仅在同项目、同代次开卡成功后绑定窗口身份。占用上报不能自行指定项目或工作项。
  Object.assign(workshopEditor.getSession(childId), { projectPath: dashboard.project.path,
    workItemPath: snapshot.workItemPath ?? dashboard.current?.path ?? workItemPath, reviewId: resumeReviewId });
  const identity = [selection.projectPath, uri, workItemPath, resumeReviewId, version, snapshot.kind, snapshot.reviewId];
  const reconnectKey = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  let previousReview;
  try {
    if (workItemPath !== '@project') previousReview = previousWorkshopReview(selection.projectPath, dashboard.current, reviewId, snapshot);
  } catch { /* 历史缺失或已损坏时仍允许打开当前卡片。 */ }
  return result({ html, ...(previousReview && { previousReview }), ...(recheckKey && { resumeReviewId }),
    snapshot: { ...snapshot, editorSession: childId, reconnectKey } }, '已准备卡内审阅');
}

/** 项目审阅的读取器由服务端开卡资源决定，浏览器不能指定阶段、项目或稿件路径。 */
const projectSubmissionReaders = new Map([
  [STAGE1_CONCEPT_REVIEW_UI.resourceUri, readStage1Submission],
  [STAGE2_REVIEW_UI.resourceUri, readStage2Submission],
  [STAGE3_REVIEW_UI.resourceUri, readStage3Submission],
  [STAGE4_STYLE_REVIEW_UI.resourceUri, readStage4Submission],
  [STAGE4_APP_STYLE_REVIEW_UI.resourceUri, readStage4Submission],
]);

/** 超时不等于提交结束。先等待原操作完成，再按磁盘上的真实决定核对本窗口持有的续作。 */
async function readInlineSubmission(session, name, args, signal) {
  const { scope, uri } = session;
  const project = name === 'read_project_review_submission';
  const read = project ? projectSubmissionReaders.get(uri) : scope.view === 'stage5-review.html' && readStage5Submission;
  if (!read || !scope.token || args.token !== scope.token || Object.keys(args).length !== 1) {
    throw new Error('审阅回读超出当前卡片的范围');
  }
  if (session.submissions?.size) await Promise.allSettled(session.submissions);
  signal.throwIfAborted();
  const { snapshot } = session;
  const panel = read(scope.token, uri);
  if (project && (panel.reviewVersion !== snapshot.reviewVersion || panel.projectPath !== snapshot.projectPath
    || panel.workItemPath !== snapshot.workItemPath)) throw new Error('审阅轮次已变化，请返回阶段详情核对。');
  if (project && panel.decision === 'PENDING' && !snapshot.decisionRef) {
    // 未提交只告知状态。重试必须由用户再次点击，不把待审快照当作回执。
    const { token, reviewVersion, decision } = panel;
    return result({ token, reviewVersion, decision }, '本轮尚无审阅决定');
  }
  const continuation = scope.continuations?.get(snapshot.workshopContinuation?.requestId);
  if (!continuation || !panel.decisionRef || panel.decisionRef.path !== snapshot.decisionRef?.path
    || panel.decisionRef.sha256 !== snapshot.decisionRef.sha256 || (project && panel.decisionSource !== 'panel')) {
    throw new Error('尚未核实本次审阅的保存结果，请刷新工坊核对。');
  }
  return result({ ...panel, workshopContinuation: continuation }, '已核实本次审阅决定');
}

/** 子卡只可使用其审阅允许的工具，续作也须绑定同一个子会话。 */
async function callInlineReview({ editorId, name, arguments: args }, signal) {
  // 只有尚未进入业务处理器的请求可以明确告知父卡“未执行”，超时和提交异常不能如此处理。
  if (!workshopEditor.has(editorId)) {
    return { isError: true, structuredContent: { inlineSessionMissing: true },
      content: [{ type: 'text', text: '审阅连接已中断，本次操作未执行。' }] };
  }
  const session = workshopEditor.getSession(editorId);
  if (!session.scope.inlineReview) throw new Error('当前会话未绑定卡内审阅');
  // 其他窗口归档后，旧卡不能沿用原令牌继续提交或发起续作。
  if (session.workItemPath && session.workItemPath !== '@project'
    && !existsSync(repoPath(session.projectPath, session.workItemPath).absolute)) {
    throw new Error('工作项已移除，请返回工坊刷新。');
  }
  if (name === 'read_project_review_submission' || name === 'read_stage5_submission') {
    return readInlineSubmission(session, name, args, signal);
  }
  // 仅允许真实子卡会话核对并提交选择，不把 V0 的用户确认操作发布为模型工具。
  if (name === SUBMIT_V0_REVIEW) {
    const saved = await submitV0Review(session, args);
    refreshRegistry.notify(callAppWorkshopTool('read_app_workshop', { projectPath: session.projectPath, workItemPath: session.workItemPath }));
    return result(saved, '已保存 V0 建议选择');
  }
  // 评分仅属于卡内会话，在作用域处理器中独立校验，不发布为模型工具。
  if (name !== 'workshop_quality_action') validateArguments(name, args);
  if (name === 'prepare_workshop_continuation') {
    if (args.editorId !== editorId) throw new Error('续作请求超出当前卡内审阅的范围');
    return prepareScopedHandoff(session, args.message);
  }
  const operation = callScopedWorkshopEditor((tool, input) => callTool(tool, input, signal), name, args, session);
  if (!name.startsWith('submit_') || !projectSubmissionReaders.has(session.uri)) return operation;
  // 只追踪当前窗口正在执行的写入，完成后不缓存提交参数或附件。
  session.submissions ??= new Set();
  session.submissions.add(operation);
  try { return await operation; }
  finally { session.submissions.delete(operation); }
}

/** 聊天卡片可直接保存本机状态，登记续作前读回当前待办而非依赖开卡快照。 */
async function prepareScopedHandoff(session, text) {
  const { scope, snapshot } = session;
  if (typeof text !== 'string') throw new Error('续作消息无效');
  let current = snapshot;
  if (scope.view === 'entity-file.html' && text.includes('待回写请求')) {
    current = { ...snapshot, ...await callEntityPanelTool(repo, 'read_v1_entity_panel', { token: scope.token }) };
  }
  if (scope.view === 'stage3-review-entities.html' && text.includes('删除影响方案')) {
    const { edits } = await callStage3DeletionTool('read_stage3_entity_deletions', { token: scope.token });
    current = { ...snapshot, tabReview: { ...snapshot.tabReview, edits } };
  }
  return result(await prepareWorkshopContinuation({ ...session, snapshot: current }, text, allowWorkshopEditorHandoff));
}

/** 工具参数只接受相对项目路径，路径边界由存储层再次检查。 */
const paths = {
  planPath: { type: 'string', description: '项目内 V1 模块方案的相对路径。' },
  reviewPath: { type: 'string', description: '项目内当前轮审阅记录的相对路径。' },
};
const commonRequired = ['planPath', 'reviewPath'];
const linkToken = { type: 'string', pattern: '^[A-Za-z0-9_-]{32}$', description: 'Codex 内嵌审阅面板提供的实体链接令牌。' };

/** 构造明确且不允许额外字段的 MCP 输入合同。 */
function schema(properties, required, { supportsLink = false } = {}) {
  return {
    type: 'object', properties: { ...paths, ...(supportsLink && { linkToken }), ...properties },
    required: supportsLink ? required : [...commonRequired, ...required], additionalProperties: false,
  };
}

/** 列表展示及后续按钮使用同一组实际工具，不提供自行写入确认的入口。 */
const toolDefinitions = [
  {
    name: TOOL.list,
    title: '查看 V1 数据实体',
    description: '用项目绝对目录及项目内方案、审阅路径读取模块，或用 linkToken 读取面板所指实体及待回写请求。',
    inputSchema: schema({ projectPath: { type: 'string', description: '项目绝对目录，省略时使用当前工作目录。' } }, [], { supportsLink: true }),
    annotations: { readOnlyHint: true },
  },
  {
    name: TOOL.decide,
    title: '确认或修改数据实体',
    description: '打开包含新增、逐项修改、删除和确认的 Codex 原生表单。常规审阅使用 review 动作。',
    inputSchema: schema({
      action: { type: 'string', enum: Object.values(ACTION) },
      planSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      key: { type: 'string', description: '当前实体的稳定标识。' },
      sha256: { type: 'string', pattern: '^[a-f0-9]{64}$', description: '用户看到的实体版本摘要。' },
      fieldId: { type: 'string', description: '修改或删除时的属性标识。' },
    }, ['action', 'planSha256']),
  },
  {
    name: TOOL.prepareDeletion,
    title: '登记删除实体的影响方案',
    description: '只登记待删除实体的影响范围及功能接手方案，等待用户在原卡确认。处理前保留原实体和功能。',
    inputSchema: schema({
      projectPath: { type: 'string' }, requestId: { type: 'string' }, planSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      ...entityDeletionImpactInput,
    }, ['requestId', 'planSha256', 'impacts'], { supportsLink: true }),
  },
  {
    name: TOOL.resolve,
    title: '登记数据实体反馈的回写结果',
    description: '按数据反馈重新调整模块设计和受影响内容后，用方案路径和审阅路径或 linkToken 登记回写。随后交用户重新审阅。新增属性还须提供新增字段标识。',
    inputSchema: schema({
      requestId: { type: 'string' },
      keys: { type: 'array', items: { type: 'string' }, minItems: 1 },
      fieldIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
    }, ['requestId', 'keys'], { supportsLink: true }),
  },
  {
    name: TOOL.finalize,
    title: '冻结已确认的数据实体',
    description: '核对所有实体和修改请求，并在 Codex 原生表单取得最终确认后封存。',
    inputSchema: schema({}, []),
  },
  ...appWorkshopTools,
  ...chatReviewTools,
  ...workshopEditorTools, refreshReader,
  ...workshopContinuationTools, prepareWorkshopContinuationTool, advanceWorkshopProjectTool,
  ...entityPanelTools,
  ...workshopReviewTabTools,
  ...stage3DeletionTools,
  ...stage1ConceptReviewTools,
  ...stage2ReviewTools,
  ...stage3ReviewTools,
  ...stage4StyleReviewTools,
  ...v2SketchReviewTools,
  ...stage5ReviewTools,
];
const allTools = toolDefinitions.map(withWorkshopContinuationTarget);

// 先合并只读查询，再将所有展示用途投影到唯一的工坊入口。
const compact = process.argv.includes('--compact-tools');
const queryNames = new Set([
  'read_workshop_chat',
  'read_stage1_concept_review', 'read_stage2_review', 'read_stage3_review',
  'read_stage4_style_review', 'read_stage4_app_style_review', 'read_stage5_review',
  'read_workflow_evidence_review', 'read_workshop_image_request', 'read_platform_release_request', 'read_stage3_entity_deletions',
]);
/** 只接纳已向模型公开的只读操作，禁止转发卡片提交和其他写入。 */
function isQuery(tool) {
  return queryNames.has(tool.name) && tool.annotations?.readOnlyHint === true && !tool._meta?.ui;
}
const queries = allTools.filter(isQuery);
/** 外层合并公共参数，实际执行仍按所选查询原有的必填项、枚举和参数范围校验。 */
function queryEntry() {
  const properties = Object.assign({}, ...queries.map((tool) => tool.inputSchema.properties));
  properties.kind = { type: 'string', enum: [...new Set(queries.flatMap((tool) => tool.inputSchema.properties.kind?.enum ?? []))] };
  properties.query = { type: 'string', enum: queries.map((tool) => tool.name), description: '工坊文档或交接指定的原查询名。' };
  return {
    name: 'read_workshop', title: '查询工坊审阅与请求', annotations: { readOnlyHint: true },
    description: '查询各阶段审阅、工程证据、图片和平台请求。聊天中确认、修改或继续前用 read_workshop_chat 定位。修改已确认内容先传 purpose=revise。query 传原 read_* 名，其余参数按原查询平铺传入。' +
      queries.map((tool) => tool.name + ' 必填 ' + tool.inputSchema.required.join('、')).join('。'),
    inputSchema: { type: 'object', additionalProperties: false, required: ['query'], properties },
  };
}
// 原卡片需要直接查询删除影响，保留卡片专用调用方式和原有令牌验证。
const tools = compact ? [...allTools.map((tool) => isQuery(tool)
  ? { ...tool, _meta: { ...tool._meta, ui: { visibility: ['app'] } } } : tool), queryEntry()] : allTools;

// 只有内部路由可以选择具体子组件，模型和宿主共用同一个项目卡片。
const publicTools = workshopCatalog(tools);
const reviewIndex = createReviewIndex();
const refreshRegistry = createWorkshopRefresh();

/** 将存储层状态同时交给客户端和模型，便于继续对照实际定义。 */
function result(value, text = JSON.stringify(value)) {
  const structuredContent = value && typeof value === 'object' && !Array.isArray(value) ? value : { value };
  return { content: [{ type: 'text', text }], structuredContent };
}

/** 展示实际属性的固定网格，原生表单使用纯文本。 */
function entityText(entity) {
  const details = (entity.attributes ?? []).map(({ name, value }) => `${name}：${typeof value === 'string' ? value : JSON.stringify(value)}`);
  return [`实体：${entity.name}`, `说明：${entity.description}`, ...details, '', formatEntityGrid(entity)].join('\n');
}

/** 对话以等宽文本呈现网格，工具数据仍提供全部实体的结构化状态。 */
function stateText(state) {
  if (state.entityRemoved) return '审阅链接所指的数据实体已移除。';
  const stateLabels = { confirmed: '已确认', pending: '待确认', 'change-requested': '等待回写' };
  const sections = state.entities.map((entity) =>
    `${entity.name}（${stateLabels[entity.status] ?? entity.status}）\n${entity.description}\n\n\`\`\`text\n${formatEntityGrid(entity)}\n\`\`\``);
  return sections.length ? sections.join('\n\n') : '当前模块没有数据实体。';
}

/** 限制模型输入为所声明的参数，防止伪造用户表单字段。 */
function validateArguments(name, args) {
  const definition = tools.find((tool) => tool.name === name);
  if (!definition) throw new Error(`未知工具：${name}`);
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具参数必须为对象');
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(definition.inputSchema.properties, key)) throw new Error(`不支持的参数：${key}`);
  }
  for (const key of definition.inputSchema.required ?? []) {
    if (!(key in args)) throw new Error(`缺少参数：${key}`);
  }
  for (const [key, value] of Object.entries(args)) {
    const property = definition.inputSchema.properties[key];
    if (property.type === 'string' && (typeof value !== 'string' || !value.trim())) throw new Error(`${key} 必须是非空文本`);
    if (property.type === 'array') {
      if (!Array.isArray(value) || value.length < (property.minItems ?? 0)) throw new Error(`${key} 必须是有效数组`);
      if (property.items?.type === 'string' && value.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new Error(`${key} 必须是非空文本数组`);
      }
    }
    if (property.pattern && !new RegExp(property.pattern).test(value)) throw new Error(`${key} 格式无效`);
    if (property.enum && !property.enum.includes(value)) throw new Error(`${key} 不受支持`);
  }
}

/** 面板所在聊天可能没有项目工作路径，允许用实际链接恢复该实体的授权范围。 */
async function toolTarget(args) {
  if (args.linkToken) {
    if (args.projectPath || args.planPath || args.reviewPath) throw new Error('链接令牌不可与项目或方案路径混用');
    const binding = await readEntityPanelLink(args.linkToken);
    return { workspace: binding.repo, target: binding.target, binding };
  }
  if (!args.planPath || !args.reviewPath) throw new Error('请提供方案路径和审阅路径，或提供已生成的实体链接令牌');
  if (args.projectPath !== undefined && !isAbsolute(args.projectPath)) throw new Error('请提供当前项目的绝对目录');
  return { workspace: args.projectPath ?? repo, target: { planPath: args.planPath, reviewPath: args.reviewPath } };
}

/** 链接授权的查看和回写只覆盖对应实体，普通工作流继续按模块处理。 */
function restrictLinkedState(state, binding) {
  if (!binding) return state;
  if (state.workItemId !== binding.workItemId || state.objectId !== binding.objectId) {
    throw new Error('模块身份已变化，请重新生成审阅链接');
  }
  if (!binding.key) return state;
  // 删除回写后链接仍能结清原实体的请求，但不会扩展到模块的其他实体。
  const entities = state.entities.filter(({ key }) => key === binding.key);
  const pendingRequests = state.pendingRequests.filter(({ key }) => key === binding.key);
  return { ...state, entities, pendingRequests, pendingAdditions: 0, pendingModifications: pendingRequests.length,
    ...(!entities.length && { entityRemoved: true }) };
}

/** 发起 MCP 客户端请求，客户端取消时同步撤销尚未返回的原生表单。 */
function askClient(method, params, signal) {
  if (signal.aborted) return Promise.reject(new Error('请求已取消'));
  // 重启后旧表单仍可能送达，不能让递增序号在新线程中重新命中。
  const id = `entity-review-${randomUUID()}`;
  return new Promise((resolve, reject) => {
    const abort = () => {
      if (!pendingRequests.delete(id)) return;
      send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: '调用已取消' } });
      reject(new Error('请求已取消'));
    };
    const finish = (fn, value) => {
      signal.removeEventListener('abort', abort);
      fn(value);
    };
    pendingRequests.set(id, {
      resolve: (value) => finish(resolve, value),
      reject: (error) => finish(reject, error),
    });
    signal.addEventListener('abort', abort, { once: true });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

/** 根据决策类型检查实体和字段，避免同名对象或过期目标被误操作。 */
function decisionContext(state, args) {
  if (state.planSha256 !== args.planSha256) throw new Error('模块方案已变化，请重新查看实体');
  if (args.action === ACTION.addEntity) {
    if (args.key || args.sha256 || args.fieldId) throw new Error('新增实体不能指定已有实体或属性');
    return {};
  }
  if (!args.key || !args.sha256) throw new Error('该操作需要实体标识及其版本摘要');
  const entity = state.entities.find((item) => item.key === args.key);
  if (!entity || entity.sha256 !== args.sha256) throw new Error('数据实体已变化，请重新查看实体');
  if ([ACTION.editField, ACTION.deleteField].includes(args.action)) {
    if (!args.fieldId) throw new Error('该操作需要属性标识');
    const field = entity.fields.find((item) => item.id === args.fieldId);
    if (!field) throw new Error('属性不存在，请重新查看实体');
    return { entity, field };
  }
  if (args.fieldId) throw new Error('该操作不接受属性标识');
  return { entity };
}

/** 用可读字段名和稳定标识生成数据项选项，重名属性也能分别操作。 */
function fieldChoices(entity) {
  // 行号保证选项唯一，字段名和标识中包含括号时也不会拼出相同的键。
  return new Map(entity.fields.map(({ id, name }, index) => [`${index + 1}. ${name || id}（${id}）`, id]));
}

/** 同一张原生表单提供新增输入、数据项操作和本实体确认。 */
function entityReviewForm(entity) {
  const choices = fieldChoices(entity);
  const operations = [...REVIEW_OPERATIONS.keys()].filter((name) => choices.size
    || ![ACTION.editField, ACTION.deleteField].includes(REVIEW_OPERATIONS.get(name)));
  return {
    mode: 'form',
    message: `请选择操作。新增属性时填写说明；修改或删除时选择数据项。\n\n${entityText(entity)}`,
    requestedSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', title: '操作', enum: operations },
        ...(choices.size && { field: { type: 'string', title: '数据项', enum: [NO_FIELD, ...choices.keys()], default: NO_FIELD } }),
        description: { type: 'string', title: '新增或修改说明', description: '新增或修改属性时填写自然语言。' },
      },
      required: ['operation'],
    },
  };
}

/** 将菜单提交转成既有单项决定，操作目标来自真实表单答复。 */
function selectedReviewAction(args, response, entity) {
  const content = acceptedContent(response);
  if (!content) return null;
  const action = REVIEW_OPERATIONS.get(content.operation);
  if (!action) throw new Error('请选择有效的审阅操作');
  const fieldId = fieldChoices(entity).get(content.field);
  const usesField = [ACTION.editField, ACTION.deleteField].includes(action);
  if (usesField && !fieldId) throw new Error('请选择要操作的数据项');
  if (!usesField && fieldId) throw new Error('请选择「无需选择数据项」后提交');
  // 用户已经输入的说明不能因误选确认或删除而被悄悄丢弃。
  if ([ACTION.confirm, ACTION.deleteField].includes(action) && typeof content.description === 'string' && content.description.trim()) {
    throw new Error('请用新增或修改操作提交已填写的说明');
  }
  return {
    args: { ...args, action, ...(usesField && { fieldId }) },
    response: { action: response.action, content: { description: content.description, confirm: true } },
  };
}

/** 按操作生成简单原生表单，实际名称、类型和说明来自当前实体版本。 */
function decisionForm(args, context) {
  const { entity, field } = context;
  if (args.action === ACTION.review) return entityReviewForm(entity);
  const descriptions = {
    [ACTION.confirm]: '请确认以下数据实体。',
    [ACTION.editEntity]: '请填写修改后的实体说明。',
    [ACTION.addEntity]: '请用自然语言说明要新增的数据实体。',
    [ACTION.editField]: `请修改属性「${field?.name ?? ''}」的说明。可以在说明中提出类型、名称或约束的调整。`,
    [ACTION.deleteField]: `请确认删除属性「${field?.name ?? ''}」。`,
    [ACTION.addField]: '请用自然语言说明要新增的属性。',
  };
  const confirmation = args.action === ACTION.confirm || args.action === ACTION.deleteField;
  const properties = confirmation
    ? { confirm: { type: 'boolean', title: '确认', description: '勾选后提交本次决定。', default: false } }
    : { description: {
      type: 'string', title: '说明', description: '使用自然语言填写。', minLength: 1,
      ...((args.action === ACTION.editEntity || args.action === ACTION.editField)
        && { default: args.action === ACTION.editEntity ? entity.description : field.meaning }),
    } };
  return {
    mode: 'form',
    message: `${descriptions[args.action]}${entity ? `\n\n${entityText(entity)}` : ''}`,
    requestedSchema: { type: 'object', properties, required: [confirmation ? 'confirm' : 'description'] },
  };
}

/** 只接受来自宿主的有效表单返回，取消和拒绝保持当前审阅状态。 */
function acceptedContent(response) {
  if (!response || !['accept', 'decline', 'cancel'].includes(response.action)) throw new Error('用户表单响应无效');
  if (response.action !== 'accept') return null;
  const content = response.content;
  if (!content || typeof content !== 'object' || Array.isArray(content)) throw new Error('用户表单内容无效');
  return content;
}

/** 将真实表单响应转换为存储层接受的用户决定，拒绝无效或隐式确认。 */
function decisionInput(args, response, context) {
  const content = acceptedContent(response);
  if (!content) return null;
  const confirmation = args.action === ACTION.confirm || args.action === ACTION.deleteField;
  if (confirmation && content.confirm !== true) throw new Error('用户尚未勾选确认');
  if (!confirmation && (typeof content.description !== 'string' || !content.description.trim())) throw new Error('用户说明不能为空');
  if (args.action === ACTION.editEntity
    && content.description.replace(/\r\n?/g, '\n') === context.entity.description.replace(/\r\n?/g, '\n')) {
    throw new Error('实体说明尚未修改');
  }
  const common = { planSha256: args.planSha256 };
  if (args.action === ACTION.addEntity) return { ...common, description: content.description };
  const base = { ...common, key: args.key, sha256: args.sha256 };
  if (args.action === ACTION.confirm) return { ...base, description: context.entity.description };
  if (args.action === ACTION.editEntity) return { ...base, description: content.description };
  if (args.action === ACTION.editField) return { ...base, fieldChange: { action: 'edit', fieldId: args.fieldId, description: content.description } };
  if (args.action === ACTION.deleteField) return { ...base, fieldChange: { action: 'delete', fieldId: args.fieldId } };
  return { ...base, fieldChange: { action: 'add', description: content.description } };
}

/** 旧协议用空对象声明表单能力，新协议只声明 URL 模式时不能向客户端发起表单。 */
function supportsNativeForm() {
  const capability = clientCapabilities?.elicitation;
  return Boolean(capability && typeof capability === 'object' && !Array.isArray(capability)
    && (!Object.keys(capability).length || (capability.form && typeof capability.form === 'object' && !Array.isArray(capability.form))));
}

/** 同一能力检查用于逐项审阅和最终确认。 */
function requireNativeForm() {
  if (!supportsNativeForm()) {
    throw new Error('MCP_CLIENT_ELICITATION_UNAVAILABLE：当前 Codex 客户端未提供原生表单');
  }
}

/** 先核对当前快照，再等待用户通过宿主原生表单作出真实决定。 */
async function requestDecision(workspace, target, args, signal) {
  requireNativeForm();
  const state = await inspectEntityReview(workspace, target);
  const context = decisionContext(state, args);
  const form = decisionForm(args, context);
  // 原生表单可能从未打开过面板，先按本次实际送审稿建立历史，再等用户决定。
  await recordEntityHistory(workspace, target, state);
  const response = await askClient('elicitation/create', form, signal);
  if (signal.aborted) throw new Error('请求已取消');
  const selected = args.action === ACTION.review ? selectedReviewAction(args, response, context.entity) : { args, response };
  const input = selected && decisionInput(selected.args, selected.response, context);
  if (!input) return result({ decision: response.action, recorded: false }, '用户取消或拒绝了本次操作。');
  // 实际记录前重新核对版本，表单展示后发生修改时由用户重新审阅。
  const current = await inspectEntityReview(workspace, target);
  decisionContext(current, args);
  if (signal.aborted) throw new Error('请求已取消');
  const reference = `codex-elicitation:${randomUUID()}`;
  const updated = await recordEntityDecision(workspace, target, input, reference, { signal });
  await recordEntityHistory(workspace, target, updated.state, updated.operation, input, reference);
  return result(updated);
}

/** 全部数据项就绪后显示独立的最终确认表单，真实提交后才封存。 */
async function requestFinalization(workspace, target, signal) {
  requireNativeForm();
  const state = await inspectEntityReviewForFinalization(workspace, target);
  await recordEntityHistory(workspace, target, state);
  const response = await askClient('elicitation/create', {
    mode: 'form',
    message: state.reviewScope === 'global'
      ? `阶段 4 的 ${state.entities.length} 个全局数据实体已审阅。请统一确认。`
      : `当前模块的 ${state.entities.length} 个数据实体已审阅。请最终确认并封存 V1。`,
    requestedSchema: {
      type: 'object',
      properties: { confirm: { type: 'boolean', title: '最终确认', description: '勾选后提交，封存当前方案。', default: false } },
      required: ['confirm'],
    },
  }, signal);
  if (signal.aborted) throw new Error('请求已取消');
  const content = acceptedContent(response);
  if (!content) return result({ decision: response.action, recorded: false }, '当前方案保持待最终确认。');
  if (content.confirm !== true) throw new Error('请勾选最终确认后提交');
  const reference = `codex-elicitation:${randomUUID()}`;
  const sealed = await finalizeEntityReview(workspace, target, { planSha256: state.planSha256, decisionRef: reference }, { signal });
  await recordEntityHistory(workspace, target, sealed, 'finalize', {}, reference);
  return result(sealed);
}

/** 工具入口将原生表单和存储层组合，不改变既有工作流的阶段门。 */
async function callTool(name, args, signal) {
  validateArguments(name, args);
  return runTool(name, args, signal);
}

/** 整卡提交在同一个草稿事务中核对和保存决定。 */
async function runTool(name, args, signal, grading) {
  if (chatReviewTools.some((tool) => tool.name === name)) {
    // 聊天复用内部提交调用，只有内层真实决定登记交接，纯反馈不二次生成交接消息。
    const ask = supportsNativeForm() ? async (form, pending) => acceptedContent(await askClient('elicitation/create', form, pending)) : null;
    return result(await callWorkshopChat(name, args, { ask, submit: callTool, dispatch: dispatchTool,
      isEditing: workshopEditor.hasEditing, notify: refreshRegistry.notify }, signal));
  }
  // 卡内转发和聊天确认都会进入真实的提交工具，外层转发不重复计时。
  if (name.startsWith('submit_')) return withReviewSubmission(name, () => completeTool(name, args, signal));
  return completeTool(name, args, signal, grading);
}

/** 草稿事务与续作登记分开计时，便于区分保存前耗时和决定已写入后的延迟。 */
async function completeTool(name, args, signal, grading) {
  // 游戏阶段 4 只提交整套决定，早期保存的配色标签草稿不参与本次确认。
  // 集中提交在控制器里按工作项路径排序获取全部草稿锁，避免从两张不同主卡同时提交时互等。
  const grouped = name === 'submit_stage5_review' && args.deliveryDecisions !== undefined;
  const output = await (!grouped && name !== 'submit_stage3_review' && name !== 'submit_stage4_style_review' && name.startsWith('submit_')
    ? withWorkshopTabSubmission(args, () => dispatchTool(name, args, signal)) : dispatchTool(name, args, signal, grading));
  const committed = name.startsWith('submit_') && !output.isError && output.structuredContent?.decisionRef;
  if (committed && output.structuredContent.decisionSource === 'chat' && currentReviewDecisionSource() === 'panel') {
    // 另一窗口已在聊天中确认。旧卡即使提交相同决定，也不能再次代发该交接。
    return { isError: true, structuredContent: { stale: true },
      content: [{ type: 'text', text: '该稿件已在聊天中完成审阅，请返回阶段详情查看原决定。' }] };
  }
  // 正式决定已落盘，客户端此时断开不能使其丢失续作编号。未提交的操作继续响应取消。
  markReviewPhase('dispatchMs');
  try { return await attachWorkshopContinuation(name, args, output, committed ? undefined : signal); }
  finally { markReviewPhase('continuationMs'); }
}

/** 分发已校验的工具，整卡提交由调用入口绑定当前稿件。 */
async function dispatchTool(name, args, signal, grading) {
  if (name === 'rate_workshop_output') return result(await rateOutputQuality(workshopEditor.getSession(args.editorId), args));
  if (name === 'set_workshop_review_editing') return result(workshopEditor.setEditing(args.editorId, args.editing, args.draftId));
  if (name === 'prepare_workshop_continuation') return prepareScopedHandoff(workshopEditor.getSession(args.editorId), args.message);
  if (isWorkshopContinuationTool(name)) return result(await callWorkshopContinuation(name, args, signal));
  if (name === 'open_workshop_inline_review') return openInlineReview(args, signal);
  if (name === 'call_workshop_inline_review') return callInlineReview(args, signal);
  if (workshopReviewTabTools.some((tool) => tool.name === name)) return result(await saveWorkshopReviewTab(args, signal));
  if (stage3DeletionTools.some((tool) => tool.name === name)) return result(await callStage3DeletionTool(name, args, signal));
  if (stage1ConceptReviewTools.some((tool) => tool.name === name)) {
    const value = await callStage1ConceptReviewTool(repo, name, args, signal);
    if (name === SHOW_STAGE1_CONCEPT_REVIEW) return reviewTabResult(name, args, value, STAGE1_CONCEPT_REVIEW_UI);
    return result(value);
  }
  if (stage2ReviewTools.some((tool) => tool.name === name)) {
    const value = await callStage2ReviewTool(repo, name, args, signal);
    if (name === SHOW_STAGE2_REVIEW) return reviewTabResult(name, args, value, STAGE2_REVIEW_UI);
    return result(value, value.reviewDiagram ? value.title : undefined);
  }
  if (stage3ReviewTools.some((tool) => tool.name === name)) {
    const value = await callStage3ReviewTool(repo, name, args, signal);
    if (name === SHOW_STAGE3_REVIEW) return reviewTabResult(name, args, value, STAGE3_REVIEW_UI);
    return result(value, value.reviewDiagram ? value.title : undefined);
  }
  if (stage4StyleReviewTools.some((tool) => tool.name === name)) {
    const value = await callStage4StyleReviewTool(repo, name, args, signal);
    const ui = stage4StyleReviewResource(name);
    if (ui) return name === SHOW_STAGE4_STYLE_REVIEW
      ? { ...result(value, value.title), _meta: { ui } } : reviewTabResult(name, args, value, ui);
    return result(value);
  }
  if (stage5ReviewTools.some((tool) => tool.name === name)) {
    const value = await callStage5ReviewTool(repo, name, args, signal, grading);
    const resource = stage5ReviewResource(name);
    if (resource) return reviewTabResult(name, args, value, resource);
    // 卡片按需读取图片，原始字节单独通过 MCP 图片内容返回。
    if (name === 'read_stage5_review_image' || name === 'read_production_animation_frame') return { content: [{ type: 'image', ...value }] };
    if (name === 'read_stage5_review_media') return result(value, '已读取音视频预览');
    if (name === 'read_stage5_review_model') return result(value, '已读取正式模型预览');
    return result(value);
  }
  if (v2SketchReviewTools.some((tool) => tool.name === name)) {
    const value = await callV2SketchReviewTool(repo, name, args, signal);
    if (name === SHOW_V2_SKETCH_REVIEW) return reviewTabResult(name, args, value, V2_SKETCH_REVIEW_UI);
    return result(value);
  }
  if (appWorkshopTools.some((tool) => tool.name === name)) {
    const raw = await callAppWorkshopTool(name, args, signal, {
      isEditing: workshopEditor.hasEditing, notify: refreshRegistry.notify,
    });
    const value = name === SHOW_APP_WORKSHOP || name === 'read_app_workshop' ? reviewIndex.decorate(raw) : raw;
    if (name === SHOW_V0_REVIEW) return { ...result(value, value.title), _meta: { ui: V0_REVIEW_UI } };
    if (name === OPEN_GAME_BALANCE) return { ...result(value, value.title), _meta: { ui: GAME_BALANCE_UI } };
    if (name === SAVE_GAME_BALANCE_MODEL) return result(value, '已保存数值模型。');
    if (name === SUGGEST_GAME_BALANCE_MODEL) return result(value, '已生成数值配置和曲线建议。');
    if (name === PREVIEW_GAME_BALANCE || name === EXPORT_GAME_BALANCE) {
      return result(value, name === PREVIEW_GAME_BALANCE ? '已更新数值预览。' : `已导出 ${value.exportPath}。`);
    }
    if (name === SHOW_APP_WORKSHOP) {
      return { ...result(value, `已打开 ${value.project.name} 的工作流，共 ${value.workItems.length} 个工作项。`),
        _meta: { ui: PROJECT_WORKSHOP_UI } };
    }
    // 预览由面板从结构化结果读取，避免在聊天文本中重复传输设计稿。
    if (name === 'read_workshop_history') return result(value, '已读取审阅历史。');
    if (name === 'read_platform_materials_archive') return result(value, '已读取平台物料 ZIP。');
    return result(value, name === READ_WORKSHOP_STAGE ? '已读取阶段预览。' : undefined);
  }
  if (entityPanelTools.some((tool) => tool.name === name)) {
    const value = await callEntityPanelTool(repo, name, args, signal);
    if (name === SHOW_ENTITY_TOOL || name === SHOW_GLOBAL_ENTITIES_TOOL) {
      // 界面资源随成功结果返回，宿主重新打开工具结果时仍能定位审阅资源。
      return { ...result(value, value.entity?.name ?? `${value.scopeName} 数据实体审阅`), _meta: { ui: ENTITY_PANEL_UI } };
    }
    if (value.url) {
      const label = value.label.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]/g, ' ');
      return result(value, `[${label}](<${value.url}>)`);
    }
    return result(value);
  }
  const { workspace, target, binding } = await toolTarget(args);
  if (name === TOOL.list) {
    const state = restrictLinkedState(await inspectEntityReview(workspace, target), binding);
    return result(state, stateText(state));
  }
  if (name === TOOL.decide) return requestDecision(workspace, target, args, signal);
  if (name === TOOL.prepareDeletion) return result(restrictLinkedState(await prepareEntityDeletion(workspace, target, args, { binding, signal }), binding),
    '已登记删除影响和功能接手方案，请从原实体审阅卡确认。');
  if (name === TOOL.resolve) {
    if (binding?.key) {
      const state = restrictLinkedState(await inspectEntityReview(workspace, target), binding);
      if (!state.pendingRequests.some(({ id }) => id === args.requestId) || args.keys.some((key) => key !== binding.key)) {
        throw new Error('链接仅可结清该实体自己的回写请求');
      }
    }
    return result(restrictLinkedState(await resolveEntityDecision(workspace, target, {
      requestId: args.requestId, keys: args.keys, fieldIds: args.fieldIds,
    }, { binding }), binding));
  }
  return requestFinalization(workspace, target, signal);
}

/** 标签草稿绑定实际工作区、审阅入口与源稿快照。 */
async function reviewTabResult(name, args, value, ui) {
  const target = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'reopenGeneration').sort(([left], [right]) => left.localeCompare(right)));
  // 项目审阅可由内联原文或已登记的槽恢复。使用已核验的项目和工作项，避免同一令牌因重开参数不同丢失草稿。
  const identity = value.projectPath && value.workItemPath && value.reviewVersion
    ? [value.projectPath, name, value.workItemPath] : [repo, name, target];
  const snapshot = await attachWorkshopReviewTabs(value, identity);
  // 先关联当前源稿和已有草稿，再向拆解卡发送原图这一项材料。
  const card = name === 'show_production_decomposition_review'
    ? { ...snapshot, items: snapshot.items.filter(({ id }) => id === 'approved-v2-source') } : snapshot;
  return { ...result(card, value.title), _meta: { ui } };
}

/** 只有真实预览快照才能派生编辑器会话，文件打开入口在首次读到实体后补齐。 */
function attachWorkshopEditor(name, args, response) {
  const entityRead = name === 'read_v1_entity_panel';
  const uri = entityRead ? ENTITY_PANEL_UI.resourceUri : response._meta?.ui?.resourceUri;
  const value = response.structuredContent;
  if (!uri || !value || response.isError) return response;
  const snapshot = entityRead ? { ...value, token: args.token } : value;
  const scope = workshopEditorScope(uri, snapshot, { allowReadOnly: true });
  if (!scope) return response;
  const editorSession = workshopEditor.register({ uri, snapshot, scope });
  return { ...response, structuredContent: { ...value, editorSession } };
}

/** 总览编号只用于消息路由。断线后按页面携带的本地项目路径恢复，无需旧进程的记录。 */
function resumeDashboard({ editorId, projectPath, workItemPath }, meta) {
  // 没有窗口编号时直接使用本地项目路由。同名工作项也不能读到另一个目录的快照。
  const localId = 'local:' + JSON.stringify([projectPath ?? repo, workItemPath]);
  if (editorId && workshopEditor.has(editorId)) {
    const { scope } = workshopEditor.getSession(editorId);
    if (scope.view === 'project-workshop.html' && (!projectPath || scope.projectPath === projectPath)) return editorId;
    editorId = undefined;
  }
  editorId ??= localId;
  if (workshopEditor.has(editorId)) return editorId;
  projectPath ??= repo;
  const target = { projectPath, ...(workItemPath && workItemPath !== '@project' && { workItemPath }) };
  const card = callAppWorkshopTool('read_app_workshop', target);
  const uri = PROJECT_WORKSHOP_UI.resourceUri;
  const scope = workshopEditorScope(uri, card);
  if (!scope) throw new Error('无法读取本地工坊，请检查项目目录。');
  workshopEditor.register({ uri, snapshot: card, scope }, editorId);
  refreshRegistry.resume(workshopTurn(meta, card), editorId);
  return editorId;
}

/** 聊天参数只用于入口路由，审阅草稿和项目存储接收原有业务参数。 */
async function callChatTool(name, inputArgs, signal, meta) {
  const silent = name === 'refresh_app_workshop';
  if (silent) name = SHOW_APP_WORKSHOP;
  const displaying = name === SHOW_APP_WORKSHOP;
  const grading = displaying && takeWorkshopQuality(inputArgs);
  if (grading) inputArgs = grading.args;
  const options = { silent, reopen: false };
  if (displaying && Object.hasOwn(inputArgs ?? {}, 'reopen')) {
    const { reopen, ...rest } = inputArgs;
    if (silent || typeof reopen !== 'boolean') throw new Error('仅展示工具支持布尔参数 reopen');
    options.reopen = reopen;
    inputArgs = rest;
  }
  const unified = name === SHOW_APP_WORKSHOP && Object.hasOwn(inputArgs ?? {}, 'review');
  if (unified) {
    const { review, ...params } = inputArgs;
    if (typeof review !== 'string' || !publicTools.find((tool) => tool.name === SHOW_APP_WORKSHOP)
      .inputSchema.properties.review.enum.includes(review)) throw new Error('未知工坊审阅类型');
    name = 'show_' + review;
    inputArgs = params;
  }
  if (!unified && typeof name === 'string' && name.startsWith('show_') && name !== SHOW_APP_WORKSHOP) throw new Error('请使用 show_app_workshop 选择审阅类型');
  validateArguments(name, inputArgs);
  if (name === refreshReader.name || name === 'open_workshop_inline_review') {
    inputArgs = { ...inputArgs, editorId: resumeDashboard(inputArgs, meta) };
  }
  if (name === refreshReader.name) return result(await refreshRegistry.read(inputArgs, signal), '已检查刷新序号。');
  if (compact && name === 'read_workshop') {
    const { query, ...params } = inputArgs;
    if (!queries.some((tool) => tool.name === query)) throw new Error('不支持的工坊查询');
    return callChatTool(query, params, signal);
  }
  const { previousReview, ...args } = inputArgs;
  signal.throwIfAborted();
  // 先核对刷新目标再处理送审，未开卡的静默调用不得签发令牌或登记一轮空审阅。
  if (silent) {
    const projectPath = args.linkToken ? readEntityPanelLink(args.linkToken).repo : args.projectPath ?? repo;
    const dashboard = callAppWorkshopTool('read_app_workshop', { projectPath, workItemPath: args.workItemPath });
    if (!refreshRegistry.has(workshopTurn(meta, dashboard))) throw new Error('当前对话尚未打开该项目的工坊');
  }
  if (previousReview && [SHOW_STAGE2_REVIEW, SHOW_STAGE3_REVIEW].includes(name)) {
    checkProjectContinuation(args.projectPath ?? repo, args.workItemPath, previousReview);
  }
  if (grading && !unified) {
    // 先按原入口确认项目归属，不能在展示失败前向进程默认目录写入评分。
    const owner = callAppWorkshopTool('read_app_workshop', args);
    // 同稿复评只重写评分附件，不能再次执行送审、重签或切换审批状态。
    const saved = grading.reviewReassessment
      ? await reassessReviewQuality(owner.project.path, args.workItemPath, grading.input)
      : await saveOutputQuality(owner.project.path, args.workItemPath, grading.sources, grading.input);
    options.qualityChange = workshopScoreNotice(saved, args.workItemPath);
  }
  const value = await runTool(name, args, signal, grading?.input);
  signal.throwIfAborted();
  const panel = value.structuredContent;
  if (unified && !value.isError && panel?.historyId) {
    await bindReviewQuality(panel, grading?.input);
    if (grading) options.qualityChange = workshopScoreNotice(panel, panel.workItemPath ?? args.workItemPath);
  }
  // 只沿用各送审入口核验过的当前决定。联动确认和路线同步单独验证领取来源，普通交接仍须真实待审卡。
  const inherited = [SHOW_STAGE1_CONCEPT_REVIEW, SHOW_STAGE2_REVIEW, SHOW_STAGE3_REVIEW].includes(name) && panel?.inheritedFrom;
  const synced = name === SHOW_STAGE3_REVIEW && panel?.routeSelectionRef;
  if (unified && !options.reopen && !value.isError && (!previousReview || synced || inherited)
    && panel?.decision === 'APPROVED' && panel.decisionRef && !panel.feedbackOnly
    && (projectSubmissionReaders.has(value._meta?.ui?.resourceUri) || name === SHOW_V2_SKETCH_REVIEW
      || (stage5ReviewResource(name) && canReuseProductionApproval(panel)))) {
    const next = previousReview && await (inherited ? resumeInheritedProject : resumeRouteContinuation)(panel, previousReview, signal);
    const { projectPath, workItemPath, decision, decisionRef, decisionSource, reviewRef, approval, manifestRef,
      reviewId, historyId, selectedId, userMessageRef, exportRef, entityReview, routeSelectionRef } = panel;
    // 原决定只通知总览，不返回子卡令牌、消息或新的打开回执。
    refreshRegistry.notify(callAppWorkshopTool('read_app_workshop', { projectPath, workItemPath }));
    return result({ reused: true, approvalSource: 'inherited', projectPath, workItemPath, decision, decisionRef,
      decisionSource, reviewRef, approval, manifestRef, reviewId, historyId, selectedId, userMessageRef, exportRef,
      entityReview, routeSelectionRef, ...(panel.choiceAnswers && { choiceAnswers: panel.choiceAnswers }),
      ...(panel.inheritedFrom && { inheritedFrom: panel.inheritedFrom }),
      ...(next && { requestId: next.requestId, instruction: next.instruction }) }, '已沿用确认结果，无需再次审阅。');
  }
  const linked = previousReview ? await attachWorkshopContinuationReceipt(repo, name, args, previousReview, value, signal)
    : restoreWorkshopContinuation(name, value);
  if (!displaying || linked.isError) return attachWorkshopEditor(name, args, linked);
  // 子审阅保留自己的令牌与权限；外层项目会话只在首次展示或明确重开时创建。
  const response = unified ? attachWorkshopEditor(name, args, linked) : linked;
  if (unified && !response.isError) {
    const detail = response.structuredContent;
    const session = workshopEditor.getSession(detail.editorSession);
    session.id = detail.editorSession;
    session.scope.inlineReview = true;
    // 使用经原处理器核验的工作项身份，实体链接不能由外层参数重新绑定。
    const target = { projectPath: detail.projectPath ?? args.projectPath ?? repo,
      ...(args.workItemPath && { workItemPath: args.workItemPath }) };
    let dashboard = callAppWorkshopTool('read_app_workshop', target);
    // 由实体链接解析出的工作项可能位于同目录下的另一个项目，不能沿用最近活动项。
    if (!args.workItemPath && dashboard.workItems.some((item) => item.path === detail.workItemPath)) {
      target.workItemPath = detail.workItemPath;
      dashboard = callAppWorkshopTool('read_app_workshop', target);
    }
    const focus = reviewIndex.register(name, args, session, dashboard);
    const card = reviewIndex.decorate(dashboard, focus);
    if (name === SHOW_ENTITY_TOOL || name === SHOW_GLOBAL_ENTITIES_TOOL) card.entityLinkToken = detail.token;
    return displayWorkshop({ ...result(card, detail.title ?? '已在工坊打开审阅'),
      _meta: { ui: PROJECT_WORKSHOP_UI } }, target, meta, options);
  }
  return displayWorkshop(response, args, meta, options);
}

/** 同轮只发一次 UI 结果，后续仅通知原卡读取最新项目状态，不重放原快照或编辑权限。 */
function displayWorkshop(response, target, meta, options) {
  const card = response.structuredContent;
  const { focusReviewId, continuationReceipt, editorSelection, entityLinkToken } = card;
  let opened;
  const turn = workshopTurn(meta, card);
  const reused = refreshRegistry.publish(turn, options, () => {
    opened = attachWorkshopEditor(SHOW_APP_WORKSHOP, target, {
      ...response, structuredContent: { ...card, refreshRevision: 0 },
    });
    return opened.structuredContent.editorSession;
  }, { workItemPath: target.workItemPath, focusReviewId, continuationReceipt, editorSelection,
    ...(options.qualityChange && { qualityChange: options.qualityChange }) });
  if (!reused) return opened;
  // 静默工具没有挂载资源，宿主未必会将结果转发给原卡。登记成功与本人已看到新稿分开表述。
  const { editorId, revision } = refreshRegistry.current(turn);
  const chatNotice = (focusReviewId ? '工坊有新审阅。' : '工坊内容已更新。') + '请切回原卡查看，若未显示请点击「刷新」。';
  return result({ reused, focusReviewId, entityLinkToken, refreshEditorId: editorId, refreshRevision: revision, chatNotice, ...(options.qualityChange && { qualityChange: options.qualityChange }) },
    '请在聊天中告知用户「' + chatNotice + '」');
}

/** 处理客户端请求及其取消通知，用户表单响应可与其他消息并发到达。 */
async function dispatch(message) {
  if (message?.jsonrpc !== '2.0' || typeof message !== 'object') return;
  if (!message.method && message.id !== undefined) {
    const pending = pendingRequests.get(message.id);
    if (!pending) return;
    pendingRequests.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message || '客户端表单请求失败'));
    else pending.resolve(message.result);
    return;
  }
  if (message.method === 'notifications/cancelled') {
    activeCalls.get(message.params?.requestId)?.abort();
    return;
  }
  if (message.id === undefined) return;
  const id = message.id;
  try {
    if (message.method === 'initialize') {
      if (initialized) throw new Error('MCP 连接已初始化');
      clientCapabilities = message.params?.capabilities ?? {};
      initialized = true;
      const requested = message.params?.protocolVersion;
      send({ jsonrpc: '2.0', id, result: {
        protocolVersion: SUPPORTED_PROTOCOLS.has(requested) ? requested : '2025-06-18',
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
        serverInfo: { name: 'app-creator-workshop', version: serverVersion },
        instructions: '需要展示时每轮只调用一次 show_app_workshop。已有卡需更新或继续送审只调用一次 refresh_app_workshop，普通回复和状态查询不开卡。仅用户明确要求再开时用 show_app_workshop 并传 reopen:true。查看项目传 projectPath，送审传 review 及相应用途的平铺参数。阶段 1 用 stage1_concept_review 传 conceptText，阶段 2 用 stage2_review 分组确认，游戏最后送可玩原型。阶段 3 用 stage3_review，未决技术路线在正文引用 [技术路线](./technical-routes.json) 后直接同卡选择。ROUTES_SELECTED 时按选择同步受影响章节，带 previousReview 刷新原卡，校验一致自动 APPROVED 后沿用原领取凭据推进，只有新待决问题才再次审阅。阶段 4 全局实体用 stage4_global_entities，视觉稿用 art_review。阶段 5 的 V0 待决建议用 v0_review 和正式模块 workItemPath 送审，卡内确认自动保存。V1–V3 使用持续模式，V1 方案须人工确认。V2.1 新设计稿与必要差异图用 stage5_review 整批送审，用户确认后再拆解，原样复用已确认稿免重审。V4 停止自主推进并送审。工程、集成、验收和本地候选用 workflow_evidence_review。签名、发布需单独授权。'
          + ' 已确定的联动修订自行同步和复验，送审返回 approvalSource=inherited 和 APPROVED 时按原引用继续，不重复开卡或通知。单独的 reused 只表示复用窗口。用户明确重置的本项、新取舍与人工验收仍由本人决定。'
          + ' 聊天审阅先查 read_workshop_chat（紧凑模式用 read_workshop 的 query）。聊天明确改变已确认内容，即使未说重审，修改前也须传 purpose=revise，按原阶段和批次定位已决定的 targetId，多目标有歧义先澄清。调用 request_workshop_chat_review 传 intent=revise 和 feedback，由本人确认影响范围。收到 reset 后按 resubmit 修订并重新送审，不带旧 previousReview，等待新确认。讨论、继续、暂停或跳过不代表批准。'
          + ' 收到工坊交接后，先生成并私下保存独立的随机 UUIDv4 作为 claimId，带 requestId 和 claimId 调用 claim_workshop_continuation，响应丢失时原样重试。读回实际决定或请求并执行当前允许的工作。游戏和非游戏立项确认后均先完成 Grilling。非游戏项目用 advance_workshop_project_review 登记各阶段最终决定，立项附 grillingRef 和 grillingAfterUserMessageRef。阶段 2 使用 PRD 用户问题与产品价值的决定。后续送审沿用原工坊，在刷新工具中传入 previousReview 的 workItemPath、requestId、claimId。修改意见修订后刷新同一节点同一批次的新版本。实际阻塞或终点完成用 record_workshop_continuation 登记。以卡片实际展示和控制器证据推进。',
      } });
      return;
    }
    if (!initialized) throw new Error('MCP 连接尚未初始化');
    if (message.method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (message.method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: publicTools } });
    if (message.method === 'resources/list') return send({ jsonrpc: '2.0', id, result: { resources: appWorkshopResources } });
    if (message.method === 'resources/templates/list') return send({ jsonrpc: '2.0', id, result: { resourceTemplates: [] } });
    if (message.method === 'resources/read') {
      return send({ jsonrpc: '2.0', id, result: await readAppWorkshopResource(message.params?.uri, { codexPreview: true }) });
    }
    if (message.method !== 'tools/call') return send({ jsonrpc: '2.0', id, error: { code: -32601, message: '方法不存在' } });
    if (activeCalls.has(id)) throw new Error('请求标识正在使用');
    const controller = new AbortController();
    activeCalls.set(id, controller);
    try {
      const { name, arguments: args = {} } = message.params ?? {};
      const displayed = await callChatTool(name, args, controller.signal, message.params?._meta);
      if (!controller.signal.aborted) send({ jsonrpc: '2.0', id, result: displayed });
    } catch (error) {
      if (!controller.signal.aborted) send({ jsonrpc: '2.0', id, result: { isError: true,
        ...(error.code === 'REVIEW_DECIDED' && { structuredContent: { stale: true } }),
        content: [{ type: 'text', text: error.message }] } });
    } finally {
      activeCalls.delete(id);
      if (controller.signal.aborted) finishCancellation(id);
    }
  } catch (error) {
    send({ jsonrpc: '2.0', id, error: { code: -32600, message: error.message } });
  }
}

// 关闭只释放本轮窗口，审阅材料由原有存储层管理。
receive(dispatch, () => { void workshopEditor.close().catch(() => {}); });
