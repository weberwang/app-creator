import { lstatSync, realpathSync } from 'node:fs';
import { loadWork } from './workflow.mjs';
import { listProjectWorkshopReviewResults, reconcileReviewStage } from './project-review-card.mjs';
import { commitReviewWrites } from './workshop-review-transaction.mjs';
import { ideaDocumentWrite } from './product-idea-document.mjs';
import { withWorkLock } from './work-lock.mjs';
import { expansionBytes } from './product-expansion-contract.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { assertIdeaSelection, advanceExpansion, expansionRecord, expansionSource, expansionState, expansionStep, readExpansion } from './product-expansion-record.mjs';

/** 每次写入在锁内核对阶段 2 来源，旧窗口不能把意见登记到别的项目。 */
function project(repo, path, projectId) {
  const work = loadWork(repo, path);
  if (work.workItemType !== 'PROJECT' || work.stageId !== 'requirements-scope' || ['COMPLETE', 'BLOCKED'].includes(work.globalState)
    || (projectId !== undefined && work.projectId !== projectId)) throw new WorkflowError('创意拓展仅在阶段 2 的当前产品项目中开放');
  return work;
}

/** 产品定位必须是本轮同一份文档的有效批准，不能以候选正文或历史卡替代。 */
export function currentIdeas(repo, path, work) {
  if (!path || work.stageId !== 'requirements-scope' || work.workItemType !== 'PROJECT') return;
  const rows = listProjectWorkshopReviewResults(repo, path, work, 'requirements-scope');
  return readExpansion(repo, work, rows);
}

/** 游戏提交阶段 2 记录时仍须检查是否有尚未确认的补充创意。 */
export function assertCurrentIdeas(repo, path, work) {
  return assertIdeaSelection(repo, work, listProjectWorkshopReviewResults(repo, path, work, 'requirements-scope'));
}

/** 工坊只接收当前可操作内容。文字和目标已经存在项目内，消息无需携带创意数据。 */
function panel(repo, path, result, card) {
  if (!result) {
    if (card) return { status: 'inactive' };
    throw new WorkflowError('请先确认阶段 2 的产品定位，再拓展创意');
  }
  if (!card) return { ...result, instruction: expansionStep(result) };
  const { version, sourceId, status, game, ideas, groups, request, skipped } = result;
  const purpose = status === 'confirmed' ? '按已确认的产品定位和创意继续阶段 2，' + (game ? '按需选择游戏视角，再设计核心玩法与流程' : '设计用户流程与功能') + '。将核心机制融入主流程，原型只验证代表性内容'
    : request ? '读取当前待处理的创意拓展请求，追加创意并刷新工坊，等待我勾选确认'
    : '打开创意拓展，等待我的输入';
  return { version, sourceId, status, game, groups, ideas, request, skipped, replacing: result.replacing,
    instruction: '请在项目「' + repo + '」用 expand-product --work-item "' + path + '" ' + purpose + '。' };
}

/** 只接收项目内的单次操作文件，限制单批字节数而非创意数。 */
function readBatch(repo, spec) {
  const file = repoPath(repo, spec, '创意操作').absolute;
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) throw new WorkflowError('创意操作须为不超过 4 MiB 的项目文件');
  return readJson(repo, spec, '阶段 2 创意操作');
}

/** 工坊登记请求，AI 通过控制器追加结果。取消、重试和人工编辑均核对同一版本。 */
export async function productExpansion({ repo, workItem, projectId, input, spec, card = false }) {
  repo = realpathSync(repo);
  const path = repoPath(repo, workItem, '产品工作项').relative;
  const row = spec === undefined ? input : readBatch(repo, spec);
  if (row === undefined) return panel(repo, path, currentIdeas(repo, path, project(repo, path, projectId)), card);
  return withWorkLock(repo, path, async () => {
    const work = project(repo, path, projectId);
    const source = expansionSource(work, listProjectWorkshopReviewResults(repo, path, work, 'requirements-scope'));
    if (!source) throw new WorkflowError('请先确认阶段 2 的产品定位，再拓展创意');
    if (card && !['request', 'draft', 'confirm', 'skip', 'reopen'].includes(row?.action)) throw new WorkflowError('工坊不能代替 AI 提交生成结果');
    const operation = card && ['confirm', 'skip'].includes(row.action)
      ? { ...row, userMessageRef: '工坊阶段 2 ' + (row.action === 'skip' ? '跳过' : '确认') + ' ' + row.version } : row;
    const record = advanceExpansion(source, expansionRecord(repo, source), operation);
    const result = expansionState(source, record);
    if (result.status === 'confirmed') {
      // 正式需求与选择同时提交。文档写入失败或并发修改时回滚，不能只留下通过标记。
      if (Buffer.byteLength(JSON.stringify(record, null, 2) + '\n') > expansionBytes) throw new WorkflowError('创意记录超过大小上限');
      const document = ideaDocumentWrite(repo, source.product, result.scope.ideas, record.previousSection);
      const writes = [...(document ? [document] : []), { path: source.path, value: record }];
      await commitReviewWrites(repo, [{ writes }], () => assertCurrentIdeas(repo, path, work));
      // 直接修订定位也会暂缓视角等后续审批的复用，不一定产生显式的阶段回退记录。
      await reconcileReviewStage(repo, path, work);
    } else {
      await atomicWriteJson(repo, source.path, record, { maxBytes: expansionBytes, label: '阶段 2 创意清单' });
    }
    return panel(repo, path, result, card);
  });
}

/** 工坊入口只接受项目定位和对应操作字段。 */
const identity = { projectPath: { type: 'string' }, workItemPath: { type: 'string' }, projectId: { type: 'string' } };
const id = { type: 'string', maxLength: 80 };
const title = { type: 'string', maxLength: 60 };
const description = { type: 'string', maxLength: 160 };
const request = { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['mode'],
  properties: { mode: { type: 'string', enum: ['input', 'free', 'more', 'idea', 'group'] }, targetId: id,
    text: { type: 'string', maxLength: 4000 } } }] };
const draft = { type: 'object', additionalProperties: false, required: ['edits'], properties: {
  edits: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id'],
    properties: { id, title, description, selected: { type: 'boolean' }, deleted: { type: 'boolean', const: true } } } },
  additions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'groupId'],
    properties: { groupId: id, title, description } } },
} };

/** 写操作统一绑定项目和读取版本，跳过由用户显式传入。 */
function tool(name, caption, payload, required = []) {
  const read = !payload;
  const properties = read ? identity : { ...identity, version: { type: 'string', pattern: '^[a-f0-9]{64}$' }, ...payload };
  return { name, title: caption, description: caption, _meta: { ui: { visibility: ['app'] } },
    ...(read && { annotations: { readOnlyHint: true } }),
    inputSchema: { type: 'object', additionalProperties: false, properties,
      required: [...Object.keys(identity), ...(read ? [] : ['version']), ...required] } };
}

/** 生成入口只对控制器开放，用户交互不会直接改写审批依据。 */
export const expansionTools = [
  tool('read_product_expansion', '读取阶段 2 创意拓展'),
  tool('request_product_expansion', '提交或取消创意拓展请求', { request }, ['request']),
  tool('save_product_expansion_draft', '保存创意选择和修改', { draft }, ['draft']),
  tool('reopen_product_expansion', '补充阶段 2 创意', {}),
  tool('confirm_product_expansion', '确认已选创意或跳过', { skip: { type: 'boolean' } }),
];

/** 独立编辑器可能不执行 MCP Schema 校验，必须再次限制工具名和入参。 */
export function callExpansionTool(repo, name, args) {
  const schema = expansionTools.find(entry => entry.name === name)?.inputSchema;
  // 工坊入口已提取并校验 projectPath，传入的 repo 就是该目录的真实路径。
  if (!schema || schema.required.some(key => key !== 'projectPath' && !Object.hasOwn(args, key))
    || Object.keys(args).some(key => !Object.hasOwn(schema.properties, key))
    || !args.projectId || typeof args.projectId !== 'string'
    || (args.skip !== undefined && typeof args.skip !== 'boolean')) throw new WorkflowError('创意操作参数或项目定位无效');
  const { projectId, workItemPath, version } = args;
  const base = { repo, projectId, workItem: workItemPath, card: true };
  if (name === 'read_product_expansion') return productExpansion(base);
  const input = name === 'request_product_expansion' ? { action: 'request', version, request: args.request }
    : name === 'save_product_expansion_draft' ? { action: 'draft', version, draft: args.draft }
    : name === 'reopen_product_expansion' ? { action: 'reopen', version }
    : { action: args.skip ? 'skip' : 'confirm', version };
  return productExpansion({ ...base, input });
}
