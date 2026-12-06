import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { STAGES } from './constants.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { loadWork } from './workflow.mjs';
import { advanceProjectReviewStage } from './project-review-card.mjs';
import { readPlatformRelease } from './platform-release-state.mjs';
import {
  ackWorkshopContinuationOpened, beginWorkshopContinuationDelivery, claimWorkshopContinuation, finishWorkshopContinuationDelivery,
  readWorkshopContinuation, readWorkshopContinuationForSource, recordWorkshopContinuation, registerWorkshopContinuation, workshopContinuationTools,
} from './workshop-continuation.mjs';

/** 既有工具继续是决定和任务处理的权威入口，交接只传递其身份。 */
const TASKS = {
  request_workshop_image: 'read_workshop_image_request',
  request_platform_release_action: 'read_platform_release_request',
};
const REVIEWS = {
  submit_stage1_concept_review: 'concept', submit_stage2_review: 'requirements', submit_stage3_review: 'technical-plan',
  submit_stage4_style_review: 'global-style', submit_v1_entity_panel: 'entities',
  submit_v2_sketch_review: 'sketch', submit_stage5_review: 'module-review',
};
const SHOW_FALLBACK = {
  show_stage1_concept_review: 'concept', show_stage2_review: 'requirements', show_stage3_review: 'technical-plan',
  show_stage4_style_review: 'global-style', show_stage4_app_style_review: 'global-style',
  show_stage4_global_entities: 'entities', show_v1_entity: 'entities', show_v2_sketch_review: 'sketch',
};
const UI_FUNCTIONS = {
  read_workshop_continuation: readWorkshopContinuation,
  begin_workshop_continuation_delivery: beginWorkshopContinuationDelivery,
  finish_workshop_continuation_delivery: finishWorkshopContinuationDelivery,
  claim_workshop_continuation: claimWorkshopContinuation,
};
const ADVANCE_PRODUCT = 'advance_workshop_project_review';
const CONTINUATION_NAMES = new Set([...workshopContinuationTools.map(({ name }) => name), ADVANCE_PRODUCT]);

/** 非游戏项目同样提交真实决定并推进到下一产品阶段。 */
export const advanceWorkshopProjectTool = {
  name: ADVANCE_PRODUCT, title: '登记非游戏项目阶段确认', description: '读回当前批准的非游戏立项、需求或技术方案决定并推进该项目工作项。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['projectPath', 'workItemPath', 'decisionRef'], properties: {
    projectPath: { type: 'string' }, workItemPath: { type: 'string' }, decisionRef: { type: 'object', additionalProperties: false,
      required: ['path', 'sha256'], properties: { path: { type: 'string' }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } } },
  } },
};

/** 特殊工作项用既有卡片交接指令，先用原快照校验再登记。 */
export const prepareWorkshopContinuationTool = {
  name: 'prepare_workshop_continuation', title: '登记卡片专项续作', description: '在当前审阅卡范围内登记参考、配色或其他已发起的操作。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['editorId', 'message'], properties: {
    editorId: { type: 'string' }, message: { type: 'string', maxLength: 4000 },
  } }, _meta: { ui: { visibility: ['app'] } },
};

/** 只对真的审阅视图附加续作参数，总览和文件预览保持只读入口。 */
export function withWorkshopContinuationTarget(tool) {
  const { name, inputSchema } = tool;
  if (!tool._meta?.ui?.resourceUri || !name.startsWith('show_')) return tool;
  return { ...tool, inputSchema: { ...inputSchema, properties: { ...inputSchema.properties,
    previousReview: { type: 'object', additionalProperties: false, required: ['workItemPath', 'requestId', 'claimId'],
      description: '推进工坊交接时返回的原工作项、请求标识及领取凭据。', properties: {
        workItemPath: { type: 'string' }, requestId: { type: 'string' }, claimId: { type: 'string' },
      } },
  } } };
}

/** 所有标识使用同一项目工作项和受控审阅类别。 */
function reviewNode(work, value, fallback) {
  return [work.stageId, value.stage?.match?.(/^V[1-5]$/u)?.[0] ?? work.visual?.stage ?? '',
    value.kind ?? value.reviewKind ?? fallback].join('/');
}

/** 可变的请求账本用不可变的任务凭据发起交接，执行时仍回读原账本。 */
async function requestReference(repo, key, record) {
  const id = createHash('sha256').update(JSON.stringify(key)).digest('hex');
  const path = `.workflow-control/workshop-continuations/inputs/${id}.json`;
  await atomicWriteJson(repo, path, record);
  return { path, sha256: createHash('sha256').update(readFileSync(repoPath(repo, path).absolute)).digest('hex') };
}

/** 只保存原卡已核验的动作，刷新后的重复提交仍指向同一工作。 */
export async function prepareWorkshopContinuation(session, text, authorize) {
  if (typeof text !== 'string' || text.length > 4000 || !authorize(text, session)) {
    throw new WorkflowError('当前审阅尚不能登记此续作');
  }
  const { snapshot, scope } = session;
  const projectPath = snapshot.projectPath ?? snapshot.project?.path ?? snapshot.researchContext?.projectPath;
  const workItemPath = snapshot.workItemPath ?? snapshot.researchContext?.workItemPath ?? snapshot.current?.path;
  if (!projectPath || !workItemPath) throw new WorkflowError('无法确认专项续作所对应的工作项');
  const work = loadWork(projectPath, workItemPath);
  const kind = scope.view.startsWith('stage4-') ? 'global-style' : scope.view === 'v2-sketch-review.html' ? 'sketch'
    : scope.view === 'entity-file.html' ? 'entities' : scope.view.startsWith('stage3-') ? 'technical-plan' : 'project-task';
  const intent = text.includes('v2-use-local-reference') ? 'advance' : 'task';
  const node = reviewNode(work, snapshot, kind);
  // 方案摘要和操作参数共同标识这次处理，重复点击不会创建新的交接。
  const source = await requestReference(projectPath, [workItemPath, node, text, snapshot.planSha256, snapshot.pendingCount],
    { workItemPath, node, text });
  const record = await registerWorkshopContinuation(projectPath, { workItemPath, node, intent, source, instruction: text });
  scope.continuations ??= new Map();
  scope.continuations.set(record.requestId, record);
  return record;
}

/** 在真实用户操作已落盘后生成跨窗口共用的续作请求。 */
export async function attachWorkshopContinuation(name, args, output, signal) {
  const value = output.structuredContent;
  const task = Object.hasOwn(TASKS, name) && value?.requestId && value?.message;
  const review = Object.hasOwn(REVIEWS, name) && value?.decisionRef;
  const entities = name === 'submit_v1_entity_panel' && value?.workItemPath && value.finalizedAt && args.action === 'finalize';
  if ((!task && !review && !entities) || output.isError) return output;
  const projectPath = value.projectPath ?? args.projectPath;
  const workItemPath = value.workItemPath ?? value.imageGeneration?.workItemPath ?? args.workItemPath;
  if (!projectPath || !workItemPath) return output;
  const work = loadWork(projectPath, workItemPath);
  const node = reviewNode(work, value, task ? name : REVIEWS[name]);
  const taskArgs = task ? { projectPath, workItemPath, requestId: value.requestId,
    ...(args.platformId && { platformId: args.platformId }), ...(args.stageId && { stageId: args.stageId }),
    ...(args.visualStage && { visualStage: args.visualStage }) } : null;
  const source = review ? value.decisionRef : await requestReference(projectPath,
    [workItemPath, node, value.requestId ?? value.finalizedAt], taskArgs ?? { workItemPath, finalizedAt: value.finalizedAt });
  const intent = task ? 'task' : value.decision === 'REJECTED' ? 'revise' : 'advance';
  const instruction = task ? `用 ${JSON.stringify(taskArgs)} 调用 ${TASKS[name]} 读取原请求，执行并回填实际结果，再打开对应的下一审阅。`
    : entities ? `用原审阅令牌 ${args.token} 调用 list_v1_entities，核对全局或模块实体的真实最终确认并继续。`
      : `读回 ${source.path} 对应的真实决定。${intent === 'revise' ? '按意见修订并重新送审受影响的同一节点。' : '完成控制器许可的实际工作，再打开下一张符合依赖的审阅卡。'}`;
  const workshopContinuation = await registerWorkshopContinuation(projectPath, { workItemPath, node, intent, source, instruction }, signal);
  return { ...output, structuredContent: { ...value, workshopContinuation } };
}

/** 历史确认仍可查看原交接状态，重开卡片不会另发一个请求。 */
export function restoreWorkshopContinuation(name, output) {
  const value = output.structuredContent;
  if (output.isError || !name.startsWith('show_') || !value?.decisionRef || !value.workItemPath || !value.projectPath) return output;
  const work = loadWork(value.projectPath, value.workItemPath);
  const node = reviewNode(work, value, SHOW_FALLBACK[name] ?? name);
  const workshopContinuation = readWorkshopContinuationForSource(value.projectPath, {
    workItemPath: value.workItemPath, node, intent: value.decision === 'REJECTED' ? 'revise' : 'advance', source: value.decisionRef,
  });
  return workshopContinuation ? { ...output, structuredContent: { ...value, workshopContinuation } } : output;
}

/** 保留可并行的同阶段工作，只拦截跳过现有门禁和越相位的关联。 */
function canAdvance(entry, candidate, sameWork, visualRoute) {
  const [fromPhase, fromVisual, fromKind] = entry.node.split('/');
  const [toPhase, toVisual, toKind] = candidate.split('/');
  if (entry.intent === 'revise') return sameWork && entry.node === candidate;
  const phaseStep = STAGES.indexOf(toPhase) - STAGES.indexOf(fromPhase);
  if (phaseStep < 0 || phaseStep > 1) return false;
  if (entry.intent === 'advance') {
    if (fromKind === 'decomposition') return sameWork && toVisual === 'V3' && toKind === 'layout';
    if (fromKind === 'global-style') return sameWork && toKind === 'global-visual-baseline';
    if (fromKind === 'sketch') return sameWork && toVisual === 'V2' && toKind === 'formal-design';
  }
  if (sameWork && visualRoute && fromVisual && toVisual) return Number(toVisual[1]) - Number(fromVisual[1]) <= 1
    && Number(toVisual[1]) >= Number(fromVisual[1]) && (entry.node !== candidate || entry.intent === 'task');
  return !sameWork || entry.node !== candidate || entry.intent === 'task';
}

/** 平台准备的下一节点是对应平台的实际回填结果，导出则走独立候选审阅。 */
async function attachPlatformResultReceipt(root, previous, output, signal) {
  const value = output.structuredContent;
  const workItemPath = repoPath(root, previous.workItemPath).relative;
  if (value.current?.path !== workItemPath) throw new WorkflowError('平台结果必须返回发起请求的工作项');
  const scope = { ...previous, workItemPath };
  const claim = await claimWorkshopContinuation(root, scope, signal);
  if (!claim.claimed || claim.intent !== 'task' || !claim.node.endsWith('/request_platform_release_action')) {
    throw new WorkflowError('只有已领取的平台准备任务可回到总览结果节点');
  }
  const request = readJson(root, claim.source.path, '平台交接依据');
  const work = loadWork(root, workItemPath);
  const platform = readPlatformRelease(root, { workItemPath, stack: work.stack, projectId: work.projectId })
    .platforms.find(({ id }) => id === request.platformId);
  const completed = platform?.requests.find(({ id, status }) => id === request.requestId && status === 'completed');
  if (!completed || completed.action === 'export') throw new WorkflowError('须先回填有效的平台准备结果，构建导出请另送候选卡');
  const candidate = { receiptId: randomUUID(), workItemPath, node: `release//platform-result/${platform.id}/${completed.id}`,
    uri: output._meta.ui.resourceUri, title: `${platform.label}准备结果` };
  const state = await recordWorkshopContinuation(root, { ...scope, status: 'review-ready', receipt: candidate }, {
    verifyReceipt: ({ entry }) => entry.source.path === claim.source.path && entry.source.sha256 === claim.source.sha256,
  }, signal);
  return { ...output, structuredContent: { ...value,
    editorSelection: { stageId: 'release', platformId: platform.id, platformRequestId: completed.id },
    continuationReceipt: { projectPath: root, workItemPath, requestId: previous.requestId, receiptId: state.receipt.receiptId },
  } };
}

/** 只有本次真实展示返回待审快照时，才签发新卡的打开回执。 */
export async function attachWorkshopContinuationReceipt(repo, name, args, previous, output, signal) {
  if (!previous) return output;
  const value = output.structuredContent;
  const uri = output._meta?.ui?.resourceUri;
  if (name === 'show_app_workshop' && uri && value?.project && !output.isError) {
    return attachPlatformResultReceipt(realpathSync(value.project.path), previous, output, signal);
  }
  if (!uri || output.isError || !value?.token || ['APPROVED', 'REJECTED'].includes(value.decision) || value.finalizedAt) {
    throw new WorkflowError('续作目标须是本次打开的待审卡');
  }
  const root = realpathSync(value.projectPath ?? value.researchContext?.projectPath ?? args.projectPath ?? repo);
  const targetPath = repoPath(root, value.workItemPath ?? value.researchContext?.workItemPath ?? args.workItemPath).relative;
  const sourcePath = repoPath(root, previous.workItemPath).relative;
  const target = loadWork(root, targetPath);
  const node = reviewNode(target, value, SHOW_FALLBACK[name] ?? name);
  const candidate = { receiptId: randomUUID(), workItemPath: targetPath, node, uri, title: value.title ?? value.scopeName ?? '下一审阅' };
  const state = await recordWorkshopContinuation(root, { ...previous, workItemPath: sourcePath, status: 'review-ready', receipt: candidate }, {
    verifyReceipt: ({ current, entry }) => current.work.projectId === target.projectId && current.work.stack === target.stack
      && canAdvance(entry, node, sourcePath === targetPath, Boolean(target.visual)),
  }, signal);
  if (state.receipt?.node !== node || state.receipt.workItemPath !== targetPath) throw new WorkflowError('此续作已绑定另一张审阅卡');
  const continuationReceipt = { projectPath: root, workItemPath: sourcePath, requestId: previous.requestId, receiptId: state.receipt.receiptId };
  return { ...output, structuredContent: { ...value, continuationReceipt } };
}

/** 新卡初始化才能记录已打开，模型只能记录有控制器依据的完成或阻塞。 */
export function callWorkshopContinuation(name, args, signal) {
  const { projectPath } = args;
  if (name === ADVANCE_PRODUCT) return advanceProjectReviewStage(projectPath, args, signal);
  if (Object.hasOwn(UI_FUNCTIONS, name)) return UI_FUNCTIONS[name](projectPath, args, signal);
  if (name === 'ack_workshop_continuation_opened') {
    return ackWorkshopContinuationOpened(projectPath, args, { verifyOpened: ({ receipt, receiptId }) => receipt?.receiptId === receiptId }, signal);
  }
  return recordWorkshopContinuation(projectPath, args, { verifyReceipt: ({ current, status }) => status === 'completed'
    && current.work.globalState === 'COMPLETE' && ['release', 'global-integration-validation'].includes(current.work.stageId) }, signal);
}

/** 工具分发只匹配已注册的交接方法。 */
export function isWorkshopContinuationTool(name) {
  return CONTINUATION_NAMES.has(name);
}
