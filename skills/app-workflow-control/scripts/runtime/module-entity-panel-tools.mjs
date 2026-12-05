import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { inspectEntityReview, recordEntityDecision, finalizeEntityReview } from './module-entity-review-store.mjs';
import { ENTITY_FILE_URI } from './app-workshop-tools.mjs';
import { createEntityPanelLink, openEntityPanel, readEntityPanelLink } from './module-entity-panel-links.mjs';
import { readFoundationData } from './foundation-data.mjs';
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
const ACTION = Object.freeze({ edit: 'edit_field', delete: 'delete_field', add: 'add_field', editEntity: 'edit_entity', deleteEntity: 'delete_entity', cancel: 'cancel_request', finalize: 'finalize' });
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
    annotations: { readOnlyHint: true },
    _meta: { ui: ENTITY_PANEL_UI },
  },
  {
    name: SHOW_ENTITY_TOOL, title: '展示 V1 数据实体',
    description: '在 Codex 展示模块全部 V1 数据实体的审阅卡片。指定 planPath 和 reviewPath，或使用已有 linkToken。',
    inputSchema: objectSchema({ planPath: string, reviewPath: string, key: string, linkToken: token }),
    annotations: { readOnlyHint: true },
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
      fieldId: string, description: string, requestId: string,
    }, ['token', 'planSha256', 'action']),
    _meta: appOnly,
  },
];

/** 确保令牌始终指向同一工作项和实体，面板拿到的是当前版本。 */
function panelEntity(state, binding) {
  if (state.workItemId !== binding.workItemId || state.objectId !== binding.objectId) {
    throw new Error('审阅链接所指的模块已变更，请从当前方案重新生成链接');
  }
  const entity = state.entities.find(({ key }) => key === binding.key);
  if (!entity) throw new Error('审阅链接所指的数据实体已不存在');
  return entity;
}

/** 只返回当前实体的定义以及封存所需的全局进度。 */
function panelState(state, binding) {
  const reviewScope = state.reviewScope;
  const frozen = reviewScope === 'global' && Boolean(loadWork(binding.repo, binding.target.workItemPath).globalDataRef);
  if (!binding.key) {
    if (state.workItemId !== binding.workItemId || state.objectId !== binding.objectId) {
      throw new Error('审阅链接所指的模块已变更，请从当前方案重新生成链接');
    }
    return {
      entities: state.entities, planSha256: state.planSha256, finalizedAt: state.finalizedAt,
      scopeName: reviewScope === 'global' ? '阶段 4 全局数据' : state.objectId,
      ...(reviewScope && { reviewScope, noDataReason: state.noDataReason, checkedFlows: state.checkedFlows, frozen }),
      projectPath: binding.repo, pendingCount: state.pendingRequests.length,
      canFinalize: !frozen && !state.finalizedAt && (state.entities.length > 0 || state.hasReview)
        && !state.pendingRequests.length,
    };
  }
  const entity = panelEntity(state, binding);
  return {
    entity, planSha256: state.planSha256, finalizedAt: state.finalizedAt, scopeName: state.objectId, projectPath: binding.repo,
    pendingCount: state.pendingRequests.filter(({ key }) => key === entity.key).length,
    canFinalize: !state.finalizedAt && !state.pendingRequests.length && state.entities.length === 1,
  };
}

/** 将界面按钮的实际动作转为原有证据格式，只有修改和新增需要自然语言说明。 */
function panelDecision(args, entity) {
  const { action, planSha256, sha256, fieldId, description } = args;
  const base = { planSha256, sha256, key: entity.key };
  if (action === ACTION.cancel) return { ...base, cancelRequest: args.requestId };
  if (action === ACTION.editEntity) return { ...base, description, editEntity: true };
  if (action === ACTION.deleteEntity) return { ...base, deleteEntity: true };
  if (action === ACTION.delete) return { ...base, fieldChange: { action: 'delete', fieldId } };
  if (action === ACTION.edit) return { ...base, fieldChange: { action: 'edit', fieldId, description } };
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
  const decisionRef = `codex-panel:${randomUUID()}`;
  if (args.action === ACTION.finalize) {
    if (binding.key && current.entity.sha256 !== args.sha256) throw new Error('实体定义已变更，请刷新审阅面板后重新提交');
    if (!current.canFinalize) throw new Error('仍有待确认的实体或待回写请求');
    return panelState(await finalizeEntityReview(repo, target, { planSha256: args.planSha256, decisionRef, confirmAll: true }, { signal }), binding);
  }
  // 模块令牌按请求中的实体操作，单实体令牌始终限制在原绑定范围。
  if (binding.key && args.key && args.key !== binding.key) throw new Error('链接仅可操作绑定的实体');
  const entity = binding.key ? current.entity : current.entities.find(({ key }) => key === args.key);
  if (!entity || entity.sha256 !== args.sha256) throw new Error('实体定义已变更，请刷新审阅面板后重新提交');
  const updated = await recordEntityDecision(repo, target, panelDecision(args, entity), decisionRef, { signal });
  return panelState(updated.state, binding);
}

/** 从已有令牌或指定实体生成首屏快照，两个入口都沿用原审阅流程。 */
function showEntityPanel(repo, { planPath, reviewPath, key, linkToken }) {
  if (linkToken) {
    if (planPath || reviewPath || key) throw new Error('审阅令牌不可与方案路径或实体标识混用');
    const binding = readEntityPanelLink(linkToken);
    return { token: linkToken, ...panelState(inspectEntityReview(binding.repo, binding.target), binding) };
  }
  if (!planPath || !reviewPath) throw new Error('请提供方案路径和审阅路径，或提供实体审阅令牌');
  const { token, binding, state } = openEntityPanel(repo, { planPath, reviewPath }, key);
  return { token, ...panelState(state, binding) };
}

/** 阶段 4 只开放当前工作项的清单，令牌记住所属工作项与证据轮次。 */
function showGlobalEntities(repo, { projectPath, workItemPath }) {
  const root = realpathSync(projectPath ?? repo);
  const work = loadWork(root, workItemPath);
  const { path: planPath, reviewPath } = readFoundationData(root, work);
  const { token, binding, state } = openEntityPanel(root, { planPath, reviewPath, workItemPath });
  return { token, ...panelState(state, binding) };
}

/** 处理聊天展示、文件链接与用户点击提交的工具调用。 */
export async function callEntityPanelTool(repo, name, args, signal) {
  if (name === SHOW_GLOBAL_ENTITIES_TOOL) return showGlobalEntities(repo, args);
  if (name === SHOW_ENTITY_TOOL) return showEntityPanel(repo, args);
  if (name === PANEL.link) {
    const { planPath, reviewPath, key } = args;
    return createEntityPanelLink(repo, { planPath, reviewPath }, key);
  }
  const binding = await readEntityPanelLink(args.token);
  if (name === PANEL.submit) return submitPanel(binding, args, signal);
  return panelState(inspectEntityReview(binding.repo, binding.target), binding);
}
