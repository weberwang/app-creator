import { newReviewDecisionIdentity, reviewDecisionSource } from './workshop-review-decision.mjs';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { inspectEntityReview, recordEntityDecision, finalizeEntityReview } from './module-entity-review-store.mjs';
import { entityReviewDesignSha256 } from './module-entity-review.mjs';
import { ENTITY_FILE_URI } from './workshop-ui.mjs';
import { createEntityPanelLink, openEntityPanel, readEntityPanelLink } from './module-entity-panel-links.mjs';
import { readFoundationData } from './foundation-data.mjs';
import { fileIdentityKey, repoPath } from './io.mjs';
import { recordWorkshopHistory } from './workshop-history.mjs';
import { historyDigest } from './workshop-history-store.mjs';
import { loadWork } from './workflow.mjs';

/** 实体链接、面板载入及点击提交均通过本机 MCP 连接传输。 */
const PANEL = Object.freeze({
  link: 'create_v1_entity_review_link',
  read: 'read_v1_entity_panel', submit: 'submit_v1_entity_panel',
});

/** 宿主按展示工具声明挂载实体审阅卡片。 */
export const SHOW_ENTITY_TOOL = 'show_v1_entity';
export const SHOW_GLOBAL_ENTITIES_TOOL = 'show_stage4_global_entities';
export const ENTITY_PANEL_UI = { resourceUri: ENTITY_FILE_URI };

/** 面板操作对应已存在的 V1 审阅和回写流程。 */
const ACTION = Object.freeze({ edit: 'edit_field', delete: 'delete_field', add: 'add_field',
  deleteEntity: 'delete_entity', approveDeletion: 'approve_entity_deletion', cancel: 'cancel_request', finalize: 'finalize' });
const token = { type: 'string', pattern: '^[A-Za-z0-9_-]{32}$' };
const sha = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const string = { type: 'string' };
const appOnly = { ui: { visibility: ['app'] } };

/** 每个工具只接收它实际使用的属性。 */
function objectSchema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

/** 展示工具可从聊天调用，实际回写请求由审阅按钮发出。 */
export const entityPanelTools = [
  {
    name: SHOW_GLOBAL_ENTITIES_TOOL, title: '展示阶段 4 全局数据实体',
    description: '展示当前基础工程的全局数据清单，并以同一张卡统一审阅全部实体。',
    inputSchema: objectSchema({ projectPath: string, workItemPath: string }, ['workItemPath']),
    _meta: { ui: ENTITY_PANEL_UI },
  },
  {
    name: SHOW_ENTITY_TOOL, title: '展示 V1 数据实体',
    description: '展示模块 V1 数据实体的审阅卡片。指定项目绝对路径 projectPath、planPath 和 reviewPath，或使用已有 linkToken。',
    inputSchema: objectSchema({ projectPath: string, planPath: string, reviewPath: string, key: string, linkToken: token }),
    _meta: { ui: ENTITY_PANEL_UI },
  },
  {
    name: PANEL.link, title: '创建数据实体审阅链接',
    description: '为当前方案的具体实体创建链接，在 Codex 对话中把实体名称显示为该链接。',
    inputSchema: objectSchema({ planPath: string, reviewPath: string, key: string }, ['planPath', 'reviewPath', 'key']),
  },
  {
    name: PANEL.read, title: '读取面板中的数据实体',
    description: '按实体链接令牌读取实际属性表和审阅进度。',
    inputSchema: objectSchema({ token }, ['token']), annotations: { readOnlyHint: true }, _meta: appOnly,
  },
  {
    name: PANEL.submit, title: '提交面板中的数据实体决定',
    description: '保存用户点击提交的实体或属性变更、撤销请求和整卡统一确认。',
    inputSchema: objectSchema({
      token, planSha256: sha, sha256: sha, key: string, action: { type: 'string', enum: Object.values(ACTION) },
      fieldId: string, description: string, requestId: string, planVersion: string,
      cancelImpactIds: { type: 'array', items: string, uniqueItems: true },
    }, ['token', 'planSha256', 'action']),
    _meta: appOnly,
  },
];

/** 普通模块链接由方案绑定对象，续作时用同身份的标准工作项定位原阶段。 */
function entityWorkItemPath(binding) {
  if (binding.target.workItemPath) return binding.target.workItemPath;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(binding.workItemId)) return undefined;
  const path = `.workflow-control/work-items/${binding.workItemId}.json`;
  if (!existsSync(join(binding.repo, path))) return undefined;
  const work = loadWork(binding.repo, path);
  return work.workItemId === binding.workItemId && work.visual?.objectId === binding.objectId ? path : undefined;
}

/** 把仍需回写的请求汇总为意见，删除操作没有自由文本，也要保留实际目标。 */
function pendingFeedback(state) {
  return state.pendingRequests.map(({ key, operation, description, fieldChange }) => {
    const entity = state.entities.find((item) => item.key === key);
    const name = entity?.name ?? key;
    if (operation === 'add') return `新增实体 ${description}`;
    if (operation === 'delete') return `删除实体 ${name}`;
    if (!fieldChange) return `${name} · ${description}`;
    if (fieldChange.action === 'add') return `${name} · 新增属性 ${fieldChange.description}`;
    const field = entity?.fields.find((item) => item.id === fieldChange.fieldId)?.name ?? fieldChange.fieldId;
    return fieldChange.action === 'delete' ? `${name} · 删除属性 ${field}` : `${name} · ${field} · ${fieldChange.description}`;
  }).join('\n') || undefined;
}

/** 仅保存已经验证的操作与用户所见影响，面板令牌和原始审阅凭据不进历史。 */
function entityChanges(state, operation, input) {
  const { key, fieldChange, description, cancelRequest, requestId, cancelImpactIds } = input;
  const changes = { operation, key, fieldChange, description, requestId: cancelRequest ?? requestId };
  if (operation === 'approve-deletion') {
    const plan = state.pendingRequests.find((request) => request.id === requestId)?.deletionPlan;
    Object.assign(changes, { impacts: plan?.impacts, noImpactReason: plan?.noImpactReason, cancelImpactIds });
  }
  return changes;
}

/** 整卡、单实体链接和原生表单共享同一份完整清单；未绑定工作项时只写插件数据区。 */
export async function recordEntityHistory(repo, target, state, operation, input = {}, decisionRef) {
  const { workItemId, objectId, reviewScope, entities, checkedFlows, noDataReason, finalizedAt } = state;
  const global = reviewScope === 'global';
  const workItemPath = entityWorkItemPath({ repo, target, workItemId, objectId }) ?? '@project';
  const batchId = historyDigest([workItemId, objectId, fileIdentityKey(repo, target.planPath), fileIdentityKey(repo, target.reviewPath)]);
  // 封存写入、重置后首次修改移除审阅元数据，业务方案没有变化；新轮次由历史中的重置事件区分。
  const source = readFileSync(repoPath(repo, target.planPath, '实体方案').absolute, 'utf8');
  // 实体存储接受带 UTF-8 BOM 的方案，计算业务摘要时保持相同的解码方式。
  const version = entityReviewDesignSha256(JSON.parse(source.replace(/^\uFEFF/, '')));
  const decision = finalizedAt ? 'APPROVED' : state.pendingRequests.length ? 'REJECTED'
    : !entities.length && !state.hasReview ? 'NOT_REQUIRED' : 'PENDING';
  return recordWorkshopHistory(repo, {
    workItemPath, batchId, version, decision, viewOnly: !operation, decisionSource: reviewDecisionSource(decisionRef),
    stageId: global ? 'foundation-engineering' : 'scene-production', visualStage: global ? undefined : 'V1',
    kind: global ? 'foundation-data' : 'entity-review', title: global ? '全局数据实体审阅' : '数据实体审阅',
    snapshot: { scopeName: global ? '阶段 4 全局数据' : objectId, entities, checkedFlows, noDataReason },
    feedback: pendingFeedback(state), changes: operation ? entityChanges(state, operation, input) : undefined,
  });
}

/** 令牌保持原工作项范围，单实体回写删除后仍可读回状态。 */
function panelState(state, binding) {
  if (state.workItemId !== binding.workItemId || state.objectId !== binding.objectId) {
    throw new Error('审阅链接所指的模块已变更，请从当前方案重新生成链接');
  }
  const reviewScope = state.reviewScope;
  const workItemPath = entityWorkItemPath(binding);
  // 单实体和整份方案都取链接核验过的模块 ID。全局数据属于阶段 4，不展示基础工程编号。
  const identity = reviewScope === 'global' ? {} : { workItemId: state.workItemId };
  const frozen = reviewScope === 'global' && Boolean(loadWork(binding.repo, binding.target.workItemPath).globalDataRef);
  if (!binding.key) {
    return {
      ...identity, entities: state.entities, planSha256: state.planSha256, finalizedAt: state.finalizedAt,
      scopeName: reviewScope === 'global' ? '阶段 4 全局数据' : state.objectId,
      ...(reviewScope && { reviewScope, noDataReason: state.noDataReason, checkedFlows: state.checkedFlows, frozen }),
      projectPath: binding.repo, workItemPath, pendingCount: state.pendingRequests.length,
      canFinalize: !frozen && !state.finalizedAt && (state.entities.length > 0 || state.hasReview)
        && !state.pendingRequests.length,
    };
  }
  const entity = state.entities.find(({ key }) => key === binding.key);
  const canConfirmScope = entity ? state.entities.length === 1 : state.entities.length === 0 && state.hasReview;
  return {
    ...(entity ? { entity } : { entities: [], entityRemoved: true }),
    planSha256: state.planSha256, finalizedAt: state.finalizedAt, scopeName: state.objectId, projectPath: binding.repo,
    ...identity, workItemPath,
    pendingCount: state.pendingRequests.filter(({ key }) => key === binding.key).length,
    canFinalize: !state.finalizedAt && !state.pendingRequests.length && canConfirmScope,
  };
}

/** 将卡片动作转为审阅记录，整实体删除和字段删除分别绑定其目标。 */
function panelDecision(args, entity) {
  const { action, planSha256, sha256, fieldId, description } = args;
  const base = { planSha256, sha256, key: entity.key };
  if (action === ACTION.cancel) return { ...base, cancelRequest: args.requestId };
  if (action === ACTION.deleteEntity) return { ...base, deleteEntity: true };
  if (action === ACTION.approveDeletion) return { ...base, approveDeletion: true, requestId: args.requestId,
    planVersion: args.planVersion, cancelImpactIds: args.cancelImpactIds ?? [] };
  if (action === ACTION.delete) return { ...base, fieldChange: { action: 'delete', fieldId } };
  if (action === ACTION.edit) return { ...base, fieldChange: { action: 'edit', fieldId, description } };
  // 新属性由回写环节从自然语言建模，此处只绑定目标实体和原始说明。
  if (action === ACTION.add) return { ...base, fieldChange: { action: 'add', description } };
  throw new Error('不支持的数据实体审阅操作');
}

/** 取得当前面板快照后复核所见摘要，提交过程由原审阅存储加锁。 */
async function submitPanel(binding, args, signal) {
  const { repo, target } = binding;
  const state = inspectEntityReview(repo, target);
  const current = panelState(state, binding);
  if (current.planSha256 !== args.planSha256) {
    throw new Error('实体定义已变更，请刷新审阅面板后重新提交');
  }
  const { userMessageRef: decisionRef } = newReviewDecisionIdentity();
  if (args.action === ACTION.finalize) {
    if (binding.key && current.entity?.sha256 !== args.sha256) throw new Error('实体定义已变更，请刷新审阅面板后重新提交');
    if (!current.canFinalize) throw new Error('仍有待确认的实体或待回写请求');
    const sealed = await finalizeEntityReview(repo, target, { planSha256: args.planSha256, decisionRef, confirmAll: true }, { signal });
    await recordEntityHistory(repo, target, sealed, ACTION.finalize, {}, decisionRef);
    return panelState(sealed, binding);
  }
  // 模块令牌按请求中的实体操作，单实体令牌始终限制在原绑定范围。
  if (binding.key && args.key && args.key !== binding.key) throw new Error('链接仅可操作绑定的实体');
  const entity = binding.key ? current.entity : current.entities.find(({ key }) => key === args.key);
  if (!entity || entity.sha256 !== args.sha256) throw new Error('实体定义已变更，请刷新审阅面板后重新提交');
  const input = panelDecision(args, entity);
  const updated = await recordEntityDecision(repo, target, input, decisionRef, { signal });
  await recordEntityHistory(repo, target, updated.state, updated.operation, input, decisionRef);
  return panelState(updated.state, binding);
}

/** 首次送审才归档；纯读取入口不调用本方法。 */
async function showEntityState({ token, binding, state }) {
  const panel = panelState(state, binding);
  const historyId = await recordEntityHistory(binding.repo, binding.target, state);
  return { token, ...panel, historyId };
}

/** 从已有令牌或指定实体生成首屏快照，两个入口都沿用原审阅流程。 */
function showEntityPanel(repo, { projectPath, planPath, reviewPath, key, linkToken }) {
  if (linkToken) {
    if (projectPath || planPath || reviewPath || key) throw new Error('审阅令牌不可与项目、方案路径或实体标识混用');
    const binding = readEntityPanelLink(linkToken);
    return showEntityState({ token: linkToken, binding, state: inspectEntityReview(binding.repo, binding.target) });
  }
  if (!planPath || !reviewPath) throw new Error('请提供方案路径和审阅路径，或提供实体审阅令牌');
  // 工坊服务的启动目录不一定是聊天项目，显式目录须为绝对路径。
  if (projectPath !== undefined && !isAbsolute(projectPath)) throw new Error('请提供当前项目的绝对目录');
  return showEntityState(openEntityPanel(projectPath ?? repo, { planPath, reviewPath }, key));
}

/** 阶段 4 只开放当前工作项的清单，令牌记住所属工作项与证据轮次。 */
function showGlobalEntities(repo, { projectPath, workItemPath }) {
  const root = realpathSync(projectPath ?? repo);
  const work = loadWork(root, workItemPath);
  const { path: planPath, reviewPath } = readFoundationData(root, work);
  return showEntityState(openEntityPanel(root, { planPath, reviewPath, workItemPath }));
}

/** 处理聊天展示、文件链接与用户点击提交的工具调用。 */
export async function callEntityPanelTool(repo, name, args, signal) {
  if (name === SHOW_GLOBAL_ENTITIES_TOOL) return showGlobalEntities(repo, args);
  if (name === SHOW_ENTITY_TOOL) return showEntityPanel(repo, args);
  if (name === PANEL.link) {
    const { planPath, reviewPath, key } = args;
    const target = { planPath, reviewPath };
    const link = createEntityPanelLink(repo, target, key);
    await recordEntityHistory(repo, target, inspectEntityReview(repo, target));
    return link;
  }
  const binding = await readEntityPanelLink(args.token);
  if (name === PANEL.submit) return submitPanel(binding, args, signal);
  return panelState(inspectEntityReview(binding.repo, binding.target), binding);
}
