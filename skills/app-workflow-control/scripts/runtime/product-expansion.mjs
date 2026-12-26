import { lstatSync, realpathSync } from 'node:fs';
import { loadWork } from './workflow.mjs';
import { inspectGameProject, isGameProject } from './game-project.mjs';
import { inspectProductStage } from './product-stage-gates.mjs';
import { withWorkLock } from './work-lock.mjs';
import { expansionBytes } from './product-expansion-contract.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { advanceExpansion, expansionRecord, expansionSource, expansionState, expansionStep, readExpansion } from './product-expansion-record.mjs';

/** 每次写入在锁内核对阶段 2 来源，旧窗口不能把意见登记到别的项目。 */
function project(repo, path, projectId) {
  const work = loadWork(repo, path);
  if (work.workItemType !== 'PROJECT' || work.stageId !== 'global-baseline' || ['COMPLETE', 'BLOCKED'].includes(work.globalState)
    || (projectId !== undefined && work.projectId !== projectId)) throw new WorkflowError('阶段 2.5 须使用已完成产品确认、待做技术方案的当前项目');
  const valid = isGameProject(work) ? inspectGameProject(repo, work).status === 'PASS' : inspectProductStage(repo, work, 2);
  if (!valid) throw new WorkflowError('阶段 2 的产品定义、原型或批准依据已变化，请先核对原稿');
  return work;
}

/** 工坊只接收当前可操作内容。文字和目标已经存在项目内，消息无需携带创意数据。 */
function panel(repo, path, result, card) {
  if (!card) return { ...result, instruction: expansionStep(result) };
  const { version, sourceId, status, game, ideas, groups, request, skipped } = result;
  const purpose = status === 'confirmed' ? '按阶段 2 和已确认的创意范围继续阶段 3'
    : request ? '读取当前待处理的创意拓展请求，追加创意并刷新工坊，等待我勾选确认'
    : '打开创意拓展，等待我的输入';
  return { version, sourceId, status, game, groups, ideas, request, skipped,
    instruction: '请在项目「' + repo + '」用 expand-product --work-item "' + path + '" ' + purpose + '。' };
}

/** 只接收项目内的单次操作文件，限制单批字节数而非创意数。 */
function readBatch(repo, spec) {
  const file = repoPath(repo, spec, '创意操作').absolute;
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) throw new WorkflowError('创意操作须为不超过 4 MiB 的项目文件');
  return readJson(repo, spec, '阶段 2.5 创意操作');
}

/** 工坊登记请求，AI 通过控制器追加结果。取消、重试和人工编辑均核对同一版本。 */
export async function productExpansion({ repo, workItem, projectId, input, spec, card = false }) {
  repo = realpathSync(repo);
  const path = repoPath(repo, workItem, '产品工作项').relative;
  const row = spec === undefined ? input : readBatch(repo, spec);
  if (row === undefined) return panel(repo, path, readExpansion(repo, project(repo, path, projectId)), card);
  return withWorkLock(repo, path, async () => {
    const work = project(repo, path, projectId);
    const source = expansionSource(work);
    if (card && !['request', 'draft', 'confirm', 'skip'].includes(row?.action)) throw new WorkflowError('工坊不能代替 AI 提交生成结果');
    const operation = card && ['confirm', 'skip'].includes(row.action)
      ? { ...row, userMessageRef: '工坊阶段 2.5 ' + (row.action === 'skip' ? '跳过' : '确认') + ' ' + row.version } : row;
    const record = advanceExpansion(source, expansionRecord(repo, source), operation);
    const result = expansionState(source, record);
    await atomicWriteJson(repo, source.path, record, { maxBytes: expansionBytes, label: '阶段 2.5 创意清单' });
    // 上游重新确认过且原技术方案依据仍成立时才可恢复已经批准的阶段。
    if (result.status === 'confirmed' && work.transitionHistory?.some(item => item.recheckStage)) {
      const { reconcileReviewStage } = await import('./project-review-card.mjs');
      await reconcileReviewStage(repo, path, work);
    }
    return panel(repo, path, result, card);
  });
}

/** 工坊的四个入口只接受项目定位和对应操作字段。 */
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
  additions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title'],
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
  tool('read_product_expansion', '读取阶段 2.5 创意拓展'),
  tool('request_product_expansion', '提交或取消创意拓展请求', { request }, ['request']),
  tool('save_product_expansion_draft', '保存创意选择和修改', { draft }, ['draft']),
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
    : { action: args.skip ? 'skip' : 'confirm', version };
  return productExpansion({ ...base, input });
}
