import { workshopResourceUri } from './workshop-ui.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { buildSketchLabels, needsSketchReview } from './v2-sketch-labels.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readDisplayPlanForReview } from './display-plan-review.mjs';
import { reviewStageRoot } from './stage5-review-records.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { pruneWorkshopReviewTokens, readWorkshopReviewToken, readMemoryReviewToken, saveMemoryReviewToken } from './workshop-review-tokens.mjs';
import { assertFrozenModulePlan } from './module-stages.mjs';
import { samePlanRef } from './module-plan.mjs';
import { productionIdentity } from './production-scope.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { recordWorkshopHistory } from './workshop-history.mjs';
import { historyDigest, historyRows, historyScope } from './workshop-history-store.mjs';
import { guardExistingChatDecision, isReviewDecisionIdentity, newReviewDecisionIdentity, reviewDecisionSource } from './workshop-review-decision.mjs';
import { markReviewPhase, scheduleReviewCleanup } from './review-submission.mjs';
import { reviewRoots } from './project-review-cleanup.mjs';

export const SHOW_V2_SKETCH_REVIEW = 'show_production_sketch_review';
export const V2_SKETCH_REVIEW_UI = { resourceUri: workshopResourceUri('v2-sketch-review.html') };
const SUBMIT = 'submit_production_sketch_review';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** 展示工具登记待审草图，决定工具只由卡片的用户操作触发。 */
export const v2SketchReviewTools = [
  {
    name: SHOW_V2_SKETCH_REVIEW,
    title: '展示 V2 草图审阅',
    description: '只从冻结的 V1 模块方案推导 V2 状态草图，禁止设计稿输入。AI 默认按布局分组，主状态绑定 stateId，共用状态写入 variants（stateId、state、difference）。仅在用户希望编辑时打开，不阻断生产。',
    inputSchema: {
      type: 'object', required: ['workItemPath', 'planPath'], additionalProperties: false,
      properties: {
        projectPath: { type: 'string', description: '项目绝对路径，缺省使用当前工作目录。' },
        workItemPath: { type: 'string', description: '项目内 Work Item 的相对路径。' },
        planPath: { type: 'string', description: '项目内包含草图的 V2 设计方案相对路径。' },
      },
    },
    _meta: { ui: V2_SKETCH_REVIEW_UI },
  },
  {
    name: SUBMIT,
    title: '提交 V2 草图审阅决定',
    description: '记录用户在草图卡片中实际提交的确认或修改意见。',
    inputSchema: {
      type: 'object', required: ['token', 'decision'], additionalProperties: false,
      properties: {
        token: { type: 'string', pattern: '^[A-Za-z0-9_-]{32}$' },
        decision: { type: 'string', enum: ['APPROVED', 'REJECTED'] },
        feedback: { type: 'string', maxLength: 4000 },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

/** 令牌文件及其祖先必须是本机目录，防止目录重解析改变绑定范围。 */
function assertNoSymlinks(path) {
  let cursor = resolve(path);
  while (true) {
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) {
      throw new WorkflowError('草图审阅令牌目录不能经过符号链接');
    }
    const parent = dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}

/** 持久令牌跨 MCP 连接使用，测试进程可指定独立的绝对目录。 */
function tokenDirectory(create = false) {
  const configured = process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
  if (configured !== undefined && (!configured.trim() || !isAbsolute(configured))) {
    throw new WorkflowError('草图审阅令牌目录必须为绝对路径');
  }
  const path = resolve(configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'v2-sketch-review', 'tokens'));
  assertNoSymlinks(path);
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
  assertNoSymlinks(path);
  if (!existsSync(path) || !lstatSync(path).isDirectory()) throw new WorkflowError('草图审阅令牌目录不存在');
  return path;
}

/** 只从存在的绝对项目目录建立绑定，后续项目内路径仍由控制器核对。 */
function projectRoot(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !existsSync(path) || !lstatSync(path).isDirectory()) {
    throw new WorkflowError('项目路径必须是存在的绝对目录');
  }
  return realpathSync(path);
}

/** 限定正式视觉模块的 V2 审阅阶段。 */
function requireReviewWork(repo, path) {
  const work = loadWork(repo, path);
  if (!['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType)
    || isDesignProposal(work) || work.visual?.designIntent === 'proposal'
    || work.visual?.stage !== 'V2' || !['PROPOSAL', 'REVIEW'].includes(work.globalState)) {
    throw new WorkflowError('当前工作项不处于可审阅草图的正式 V2 阶段');
  }
  // 开卡、重开和提交都先核对已冻结的方案，避免改绑工作项后沿用错误的草图。
  assertFrozenModulePlan(repo, work);
  return work;
}

/** 固定输出当前轮次、工作项和草图的摘要，杜绝使用客户端指定的证据路径。 */
function bindingDigest(binding) {
  return createHash('sha256').update(JSON.stringify({
    repo: binding.repo, workItemPath: binding.workItemPath, workItemId: binding.workItemId,
    objectId: binding.objectId, evidenceRoot: binding.evidenceRoot, planRef: binding.planRef, draftRevision: binding.draftRevision,
  })).digest('hex');
}

/** 复核已保存的本轮人工决定及其文件摘要，未绑定记录视为待审。 */
function activeDecision(repo, work, binding) {
  const reviewRef = work.visual.displayPlanReviewRef;
  if (!reviewRef) return null;
  const path = productionIdentity(repo, reviewRef, 'V2 草图审阅记录');
  const expectedPrefix = `${binding.evidenceRoot}/v2-sketch-review/${bindingDigest(binding)}-`;
  if (!path.startsWith(expectedPrefix)) throw new WorkflowError('V2 草图审阅记录不属于当前轮次');
  const review = readJson(repo, path, 'V2 草图审阅记录');
  if (review.schemaVersion !== '1.0' || review.workItemId !== binding.workItemId
    || review.objectId !== binding.objectId || review.stage !== 'V2' || review.purpose !== 'display-plan'
    || !['APPROVED', 'REJECTED'].includes(review.decision)
    || !isReviewDecisionIdentity(review)
    || !samePlanRef(repo, { path: review.targetRef, sha256: review.targetSha256 }, binding.planRef)) {
    throw new WorkflowError('V2 草图审阅记录与当前草图不匹配');
  }
  return review;
}

/** 草图确认后的交接绑定实际项目和工作项中的已保存审阅。 */
function panelState(token, work, plan, review, binding) {
  const needsReview = needsSketchReview(plan);
  return {
    token, title: work.objective, designSummary: plan.designSummary, designSummaryHtml: renderWorkshopMarkdown(plan.designSummary),
    projectPath: binding.repo, workItemPath: binding.workItemPath, workItemId: work.workItemId,
    sketches: plan.sketches, sketchLabels: buildSketchLabels(plan.sketches), reviewVersion: work.visual.displayPlanDraftRevision,
    referenceResearch: { entries: (plan.referenceNotes ?? []).map((entry) => ({
      ...entry, summaryHtml: renderWorkshopMarkdown(entry.summary),
    })) },
    researchContext: { projectPath: binding.repo, workItemPath: binding.workItemPath,
      planRef: binding.planRef, reviewVersion: binding.draftRevision },
    decision: review?.decision ?? (needsReview ? 'PENDING' : 'NOT_REQUIRED'),
    ...(review?.feedback ? { feedback: review.feedback } : {}),
    ...(review && { decisionRef: work.visual.displayPlanReviewRef, decisionSource: reviewDecisionSource(review.userMessageRef) }),
    ...(needsReview && review?.decision === 'APPROVED' && {
      continuation: { projectPath: binding.repo, workItemPath: binding.workItemPath, decisionRef: work.visual.displayPlanReviewRef },
    }),
  };
}

/** 送审与决定共用证据轮次和草图代次，重发令牌不会新增记录或改变原稿。 */
function recordSketchHistory(panel, plan, binding) {
  const { title, designSummary, sketches, sketchLabels, referenceResearch, reviewVersion, decision, feedback } = panel;
  return recordWorkshopHistory(binding.repo, {
    workItemPath: binding.workItemPath, kind: 'display-plan', visualStage: 'V2',
    title: needsSketchReview(plan) ? '多状态草图审阅' : '单状态草图审阅',
    version: bindingDigest(binding), decision, feedback, decisionSource: panel.decisionSource,
    // 只归档审阅内容。操作令牌、续作信息和实时工作项引用不属于历史稿。
    snapshot: { title, designSummary, sketches, sketchLabels, referenceResearch, reviewVersion, entities: plan.entities },
  });
}

/** 令牌文件只允许符合格式的随机名称，并使用原子写入创建。 */
async function saveBinding(binding) {
  const directory = tokenDirectory(true);
  pruneWorkshopReviewTokens(directory, 'token.json');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = randomBytes(24).toString('base64url');
    const path = `${token}.json`;
    if (existsSync(join(directory, path))) continue;
    await atomicWriteJson(directory, path, binding);
    return token;
  }
  throw new WorkflowError('草图审阅令牌创建冲突，请重试');
}

/** 从本机令牌恢复固定项目、工作项、审阅轮次和目标草图。 */
function readBinding(token) {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) throw new WorkflowError('草图审阅令牌格式无效');
  const binding = readMemoryReviewToken(token) ?? readWorkshopReviewToken(tokenDirectory(), `${token}.json`, '草图审阅令牌');
  if (binding?.schemaVersion !== '1.0' || typeof binding.repo !== 'string' || !isAbsolute(binding.repo)
    || typeof binding.workItemPath !== 'string' || typeof binding.workItemId !== 'string'
    || typeof binding.objectId !== 'string' || typeof binding.evidenceRoot !== 'string' || !Number.isSafeInteger(binding.draftRevision)
    || typeof binding.planRef?.path !== 'string' || !/^[a-f0-9]{64}$/.test(binding.planRef?.sha256 ?? '')) {
    throw new WorkflowError('草图审阅令牌记录无效');
  }
  return binding;
}

/** 仅从工作项中已登记的草图恢复当前审阅，避免开卡时创建令牌或更改轮次。 */
export function reopenV2SketchReview(repo, workItemPath) {
  const root = projectRoot(repo);
  const path = repoPath(root, workItemPath, '工作项路径').relative;
  const work = requireReviewWork(root, path);
  const draftRef = work.visual.displayPlanDraftRef;
  if (!draftRef || !Number.isSafeInteger(work.visual.displayPlanDraftRevision)) throw new WorkflowError('当前草图尚未送审');
  const { ref, plan } = readDisplayPlanForReview(root, work, draftRef.path);
  if (!samePlanRef(root, ref, draftRef)) throw new WorkflowError('草图已变化，请重新送审');
  const binding = { schemaVersion: '1.0', repo: root, workItemPath: path, workItemId: work.workItemId,
    objectId: work.visual.objectId, evidenceRoot: repoPath(root, reviewStageRoot(work, 'V2')).relative, planRef: ref,
    draftRevision: work.visual.displayPlanDraftRevision };
  if (activeDecision(root, work, binding)) throw new WorkflowError('草图已有审阅决定，请刷新工坊');
  const panel = panelState(saveMemoryReviewToken(binding), work, plan, null, binding);
  if (panel.decision !== 'PENDING') throw new WorkflowError('当前草图无需审阅');
  // 草图的可见序号只在本轮内唯一。重连时按原始绑定摘要查回评分，不能跨轮借用同序号的历史稿。
  const revision = historyDigest(bindingDigest(binding));
  const saved = historyRows(historyScope(root, path)).find(row => row.current && row.kind === 'display-plan'
    && row.status === 'PENDING' && row.revision === revision && row.qualityRef);
  if (saved) panel.historyId = saved.id;
  return panel;
}

/** 草图切换时原确认立即失效，直到用户审阅新版本。 */
async function show(repo, args, signal) {
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, 'Work Item 路径').relative;
  return withWorkLock(root, workItemPath, async () => {
    signal?.throwIfAborted();
    const work = requireReviewWork(root, workItemPath);
    const { ref, plan } = readDisplayPlanForReview(root, work, args.planPath);
    const sameDraft = samePlanRef(root, ref, work.visual.displayPlanDraftRef)
      && Number.isSafeInteger(work.visual.displayPlanDraftRevision);
    const binding = {
      schemaVersion: '1.0', repo: root, workItemPath, workItemId: work.workItemId,
      objectId: work.visual.objectId, evidenceRoot: repoPath(root, reviewStageRoot(work, 'V2')).relative, planRef: ref,
      draftRevision: sameDraft ? work.visual.displayPlanDraftRevision : work.revision + 1,
    };
    // 返工改变 evidenceRoot 后，即使草图字节相同，也要开始新一轮审阅。
    const reviewPath = work.visual.displayPlanReviewRef?.path;
    const currentPrefix = `${binding.evidenceRoot}/v2-sketch-review/${bindingDigest(binding)}-`;
    const isCurrent = sameDraft && (!reviewPath || reviewPath.startsWith(currentPrefix));
    // 即使切回字节相同的旧稿，也要区分这次重新登记的卡片和先前已作废的卡片。
    if (!isCurrent) binding.draftRevision = work.revision + 1;
    const review = isCurrent ? activeDecision(root, work, binding) : null;
    const token = await saveBinding(binding);
    signal?.throwIfAborted();
    if (!isCurrent) {
      work.visual.displayPlanDraftRef = ref;
      work.visual.displayPlanDraftRevision = binding.draftRevision;
      delete work.visual.displayPlanReviewRef;
      work.revision += 1;
      await atomicWriteJson(root, workItemPath, work);
    }
    const panel = panelState(token, work, plan, review, binding);
    const historyId = await recordSketchHistory(panel, plan, binding);
    return { ...panel, historyId };
  });
}

/** 在工作项锁内校验实际按钮决定，先保存证据，再绑定工作项。 */
async function submit(args, signal) {
  const binding = readBinding(args.token);
  const root = projectRoot(binding.repo);
  const workItemPath = repoPath(root, binding.workItemPath, 'Work Item 路径').relative;
  if (!['APPROVED', 'REJECTED'].includes(args.decision)) throw new WorkflowError('草图审阅决定无效');
  if (args.feedback !== undefined && (typeof args.feedback !== 'string' || args.feedback.length > 4000)) {
    throw new WorkflowError('修改意见必须是最多 4000 字的文本');
  }
  const feedback = args.feedback?.trim();
  if (args.decision === 'REJECTED' && !feedback) throw new WorkflowError('请填写草图修改意见');
  if (args.decision === 'APPROVED' && feedback) throw new WorkflowError('请先提交修改，待新草图生成后确认');
  return withWorkLock(root, workItemPath, async () => {
    signal?.throwIfAborted();
    const work = requireReviewWork(root, workItemPath);
    if (work.workItemId !== binding.workItemId || work.visual.objectId !== binding.objectId
      || repoPath(root, reviewStageRoot(work, 'V2')).relative !== binding.evidenceRoot
      || work.visual.displayPlanDraftRevision !== binding.draftRevision
      || !samePlanRef(root, work.visual.displayPlanDraftRef, binding.planRef)) {
      throw new WorkflowError('草图审阅轮次或版本已变化，请重新展示当前草图');
    }
    const { ref, plan } = readDisplayPlanForReview(root, work, binding.planRef.path);
    // 单状态无需确认也可请求修改，但不能登记未经必要状态审阅的批准。
    if (!needsSketchReview(plan) && args.decision === 'APPROVED') {
      throw new WorkflowError('单状态显示对象无需审阅');
    }
    if (!samePlanRef(root, ref, binding.planRef)) throw new WorkflowError('草图已更新，请重新展示后审阅');
    const existing = activeDecision(root, work, binding);
    if (existing) {
      guardExistingChatDecision();
      if (existing.decision !== args.decision || (args.decision === 'REJECTED' && existing.feedback !== feedback)) {
        throw new WorkflowError('当前草图已有审阅决定，请调整方案并展示新版草图', 'REVIEW_DECIDED');
      }
      const panel = panelState(args.token, work, plan, existing, binding);
      await recordSketchHistory(panel, plan, binding);
      return panel;
    }
    const review = {
      schemaVersion: '1.0', workItemId: binding.workItemId, objectId: binding.objectId,
      stage: 'V2', purpose: 'display-plan', decision: args.decision,
      ...newReviewDecisionIdentity(), targetRef: ref.path, targetSha256: ref.sha256,
      ...(args.decision === 'REJECTED' ? { feedback } : {}),
    };
    const reviewPath = `${binding.evidenceRoot}/v2-sketch-review/${bindingDigest(binding)}-${randomUUID()}.json`;
    markReviewPhase('validateMs');
    await atomicWriteJson(root, reviewPath, review);
    signal?.throwIfAborted();
    const reviewBytes = readFileSync(repoPath(root, reviewPath).absolute);
    work.visual.displayPlanReviewRef = { path: reviewPath, sha256: createHash('sha256').update(reviewBytes).digest('hex') };
    work.revision += 1;
    await atomicWriteJson(root, workItemPath, work);
    const panel = panelState(args.token, work, plan, review, binding);
    markReviewPhase('saveMs');
    await recordSketchHistory(panel, plan, binding);
    markReviewPhase('historyMs');
    // 退回期间仍可查看上一轮；通过后由后台核对草图对象和当前收据。
    if (review.decision === 'APPROVED') scheduleReviewCleanup({ family: 'sketch', repo: root, workItemPath,
      currentRef: work.visual.displayPlanReviewRef, roots: reviewRoots(work), stage: 'V2', workItemId: work.workItemId,
      objectId: work.visual.objectId });
    return panel;
  });
}

/** 按宿主调用分派展示与真实用户提交，其他工具名均拒绝。 */
export function callV2SketchReviewTool(repo, name, args, signal) {
  if (name === SHOW_V2_SKETCH_REVIEW) return show(repo, args, signal);
  if (name === SUBMIT) return submit(args, signal);
  throw new WorkflowError('未知草图审阅工具');
}
