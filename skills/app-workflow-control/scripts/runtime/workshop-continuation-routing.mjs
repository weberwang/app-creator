import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { STAGES, STAGE_LABELS } from './constants.mjs';
import { fileIdentityKey, repoPath, WorkflowError } from './io.mjs';
import { inspectFunctionSource, inspectWork, loadWork } from './workflow.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';
import { validateIntegrationScope } from './final-integration.mjs';
import { EVIDENCE_STAGES } from './stage5-review-validation.mjs';
import { verifyModuleRepair } from './app-workshop-module-overview.mjs';
import { advanceProjectReviewStage } from './project-review-card.mjs';
import { readPlatformRelease } from './platform-release-state.mjs';
import { workshopReviewText } from './workshop-handoff-text.mjs';
import { readReferenced } from './stage5-review-records.mjs';
import { assertPendingContinuationTarget, isDesignRevision } from './workshop-continuation-review.mjs';
import { needsVisualTarget, readTargetJson, readTargetSteps } from './target-records.mjs';
import { isContentDesign, isTargetReview, readTargetReview } from './target-review.mjs';
import {
  ackWorkshopContinuationOpened, beginWorkshopContinuationDelivery, claimWorkshopContinuation, finishWorkshopContinuationDelivery,
  readWorkshopContinuation, readWorkshopContinuationForSource, reconcileHostDelivery, recordWorkshopContinuation, registerWorkshopContinuation, workshopContinuationTools,
} from './workshop-continuation.mjs';

/** 既有工具继续是决定和任务处理的权威入口，交接只传递其身份。 */
const TASKS = {
  request_workshop_image: 'read_workshop_image_request',
  request_platform_release_action: 'read_platform_release_request',
};
const REVIEWS = {
  submit_stage1_concept_review: 'concept', submit_stage2_review: 'requirements', submit_stage3_review: 'technical-plan',
  submit_stage4_style_review: 'global-style', submit_stage4_app_style_review: 'global-style', submit_v1_entity_panel: 'entities',
  submit_production_sketch_review: 'sketch', submit_stage5_review: 'module-review',
};
const SHOW_FALLBACK = {
  show_stage1_concept_review: 'concept', show_stage2_review: 'requirements', show_stage3_review: 'technical-plan',
  show_stage4_style_review: 'global-style', show_stage4_app_style_review: 'global-style',
  show_stage4_global_entities: 'entities', show_v1_entity: 'entities', show_production_sketch_review: 'sketch',
};

/** 机器动作可在对话里说明目的，真实参数仅在领取后交给执行工具。 */
const PLATFORM_ACTION_TEXT = {
  'run-packaging': '按审阅卡的请求范围执行缺少记录的清理或压缩，保留原件',
  'generate-icon': '生成平台图标', 'generate-startup': '生成并替换启动页', 'generate-image': '生成平台图片',
  'check-sdk': '检查平台 SDK', 'check-app-store-preflight': '运行 App Store 提审预检', export: '导出平台候选', 'export-materials': '整理并导出平台物料',
};
const VIEW_REVIEW = {
  'stage1-concept-review.html': 'concept', 'stage2-review.html': 'requirements', 'stage3-review-entities.html': 'technical-plan',
  'stage4-style-review.html': 'global-style', 'stage4-app-recommendation.html': 'global-style', 'entity-file.html': 'entities',
  'v2-sketch-review.html': 'sketch', 'stage5-review.html': 'module-review', 'v3-review.html': 'module-review',
  'v4-asset-review.html': 'module-review', 'v4-frame-animation.html': 'module-review',
};
const UI_FUNCTIONS = {
  read_workshop_continuation: readWorkshopContinuation,
  begin_workshop_continuation_delivery: beginWorkshopContinuationDelivery,
  finish_workshop_continuation_delivery: finishWorkshopContinuationDelivery,
  reconcile_workshop_continuation_delivery: reconcileHostDelivery,
  claim_workshop_continuation: claimWorkshopContinuation,
};
const ADVANCE_PRODUCT = 'advance_workshop_project_review';
const CONTINUATION_NAMES = new Set([...workshopContinuationTools.map(({ name }) => name), ADVANCE_PRODUCT]);
const ENTITY_ADVANCE = '用 payload.linkToken 调用 list_v1_entities，核对全局或模块实体的真实最终确认并继续。';

/** 非游戏项目同样提交真实决定并推进到下一产品阶段。 */
export const advanceWorkshopProjectTool = {
  name: ADVANCE_PRODUCT, title: '登记非游戏项目阶段确认', description: '读回已批准的非游戏决定并推进。阶段 1 先完成 Grilling，必传 grillingRef 和本次立项确认的 grillingAfterUserMessageRef。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['projectPath', 'workItemPath', 'decisionRef'], properties: {
    grillingAfterUserMessageRef: { type: 'string', minLength: 1 },
    grillingRef: { type: 'object', additionalProperties: false, required: ['path', 'sha256'],
      properties: { path: { type: 'string' }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } } },
    projectPath: { type: 'string' }, workItemPath: { type: 'string' }, decisionRef: { type: 'object', additionalProperties: false,
      required: ['path', 'sha256'], properties: { path: { type: 'string' }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } } },
  } },
};

/** 特殊工作项用既有卡片交接指令，先用原快照校验再登记。 */
export const prepareWorkshopContinuationTool = {
  name: 'prepare_workshop_continuation', title: '登记卡片专项续作', description: '在当前审阅卡范围内登记参考或其他已发起的操作。',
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
  return [work.stageId, value.stage?.match?.(/^V[0-4]$/u)?.[0] ?? work.visual?.stage ?? work.moduleStage ?? '',
    value.kind ?? value.reviewKind ?? fallback].join('/');
}

/** 专项操作可能携带内部参数，聊天只展示它将执行的工作。 */
function specializedSummary(text, work) {
  const subject = work.objective || work.workItemId;
  const actions = [
    ['stage4-style-source', '按所选参考来源准备画面风格方案'],
    ['v2-use-local-reference', '沿用当前本地参考并继续出稿'],
    ['online-reference', '补充当前方案需要的参考后重新送审'],
    ['删除影响方案', '准备数据实体删除的影响方案'],
    ['待回写请求', '按已保存的意见更新数据实体'],
  ];
  const action = actions.find(([marker]) => text.includes(marker))?.[1];
  return action ? `请为《${subject}》${action}。` : `请继续处理《${subject}》中已登记的操作。`;
}

/** 卡片回传与重登记对同一份正式决定始终使用相同续作指令。 */
function reviewInstruction(intent, snapshot) {
  if (snapshot.deliveryResults?.length) {
    return '核对 source 的 deliveryMembers，在各工作项分别回读当前审阅决定及修改意见。逐项按依赖推进，退修时关联复验。未展示、未确认或换版的项不可放行。';
  }
  if (snapshot.decision === 'ROUTES_SELECTED') {
    return '核对 source 中的技术路线选择，按 routeSyncRequired 同步相关章节并刷新原卡，仅有新问题时再等待审阅。';
  }
  if (snapshot.selectionDetails?.technicalRoutes && intent === 'advance') return '沿用已确认的技术路线与最终方案摘要推进，不重复送审。';
  const next = intent === 'revise' ? '按意见修订并重新送审受影响的同一节点。核对实际依赖，保留无关任务的进度、确认和绑定。' : '完成控制器许可的实际工作，再打开下一张符合依赖的审阅卡。';
  return `核对 source 引用的真实决定。${next}`;
}

/** 从已核验的卡片动作提取执行参数，交接话术不进入续作账本。 */
function specializedRegistration(text, snapshot, view) {
  const actionMarker = '当前选择 ';
  const marker = text.indexOf(actionMarker + '{');
  if (marker !== -1) {
    const { action, planRef, reviewVersion, state, proposalPath, proposalSha256,
      styleId, customDirection, keywords } = JSON.parse(text.slice(marker + actionMarker.length));
    if (action === 'stage4-style-source') return { payload: { action, context: { keywords } } };
    const sketch = action.startsWith('v2-');
    const context = sketch ? { planRef, reviewVersion, state } : { proposalPath, proposalSha256, styleId, customDirection };
    return { payload: { action, context: Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined)) } };
  }
  if (view === 'stage3-review-entities.html') {
    return { payload: { action: 'stage3-entity-deletion', context: { token: snapshot.token } } };
  }
  if (VIEW_REVIEW[view] === 'entities') {
    const entities = snapshot.entities ?? (snapshot.entity ? [snapshot.entity] : []);
    const pending = entities.map(({ key, pendingFieldChanges, pendingEntityChange }) => [key, pendingFieldChanges, pendingEntityChange]);
    const dedupeKey = createHash('sha256').update(JSON.stringify([snapshot.token, snapshot.planSha256, pending])).digest('hex');
    return { dedupeKey, payload: { action: 'entity-revision', context: { linkToken: snapshot.token } } };
  }
  const task = Object.entries(TASKS).find(([, reader]) => text.includes(` 调用 ${reader}`));
  if (!task) throw new WorkflowError('此专项续作缺少已验证的执行参数');
  const { requestId, platformId, stageId, visualStage } = JSON.parse(text.slice(text.indexOf('{'), text.indexOf(` 调用 ${task[1]}`)));
  return { task: task[0], dedupeKey: requestId, payload: { requestId, ...(platformId && { platformId }),
    ...(stageId && { stageId }), ...(visualStage && { visualStage }) } };
}

/** 只保存原卡已核验的动作，刷新后的重复提交仍指向同一工作。 */
export async function prepareWorkshopContinuation(session, text, authorize) {
  if (session.snapshot.feedbackOnly === true || typeof text !== 'string' || text.length > 4000 || !authorize(text, session)) {
    throw new WorkflowError('当前审阅尚不能登记此续作');
  }
  const { snapshot, scope } = session;
  const projectPath = snapshot.projectPath ?? snapshot.project?.path ?? snapshot.researchContext?.projectPath;
  const workItemPath = snapshot.workItemPath ?? snapshot.researchContext?.workItemPath ?? snapshot.current?.path;
  if (!projectPath || !workItemPath) throw new WorkflowError('无法确认专项续作所对应的工作项');
  const work = loadWork(projectPath, workItemPath);
  const kind = VIEW_REVIEW[scope.view] ?? 'project-task';
  const review = snapshot.decisionRef && ['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(snapshot.decision);
  const entityAdvance = kind === 'entities' && snapshot.finalizedAt && !text.includes('待回写请求');
  const intent = review ? (snapshot.decision === 'APPROVED' ? 'advance' : 'revise')
    : entityAdvance || (scope.view === 'v2-sketch-review.html' && text.includes('v2-use-local-reference')) ? 'advance' : 'task';
  // 专项只有活动请求需要内部参数，已落盘的决定继续引用原始审阅记录。
  const registration = review ? { source: snapshot.decisionRef } : entityAdvance
    ? { payload: { linkToken: snapshot.token }, dedupeKey: snapshot.finalizedAt }
    : specializedRegistration(text, snapshot, scope.view);
  const { task, ...request } = registration;
  const node = reviewNode(work, snapshot, task ?? kind);
  if (!review && !request.dedupeKey) {
    request.dedupeKey = createHash('sha256').update(JSON.stringify([request.payload, snapshot.planSha256, snapshot.pendingCount])).digest('hex');
  }
  const record = await registerWorkshopContinuation(projectPath, { workItemPath, node, intent,
    ...request,
    summary: review || entityAdvance ? workshopReviewText(snapshot) : specializedSummary(text, work),
    instruction: review ? reviewInstruction(intent, snapshot) : entityAdvance ? ENTITY_ADVANCE : '按已登记的专项动作继续执行。',
  });
  scope.continuations ??= new Map();
  scope.continuations.set(record.requestId, record);
  return record;
}

/** 只从已核实的操作结果组织正文。草稿和用户自行改稿只通知，不授权模型接手修改。 */
function resetHandoff(name, args, value) {
  if (name === 'prepare_workshop_draft_reset') {
    const discard = value.action === 'discard';
    return { node: 'draft', intent: 'notice', dedupeKey: args.operationId,
      payload: { action: discard ? 'draft-discard' : 'draft-reset', context: { reviewId: value.reviewId } },
      summary: `已${discard ? '放弃' : '重置'}「${value.title}」的审阅草稿。已保存的决定和工程文件不变。请等待用户后续操作，无需返工或推进。` };
  }
  if (name === 'apply_app_workshop_reset') {
    const { stageId, targetStage, visualStage, revision, reason } = value;
    const title = STAGE_LABELS[targetStage] || '阶段 5 · ' + targetStage;
    const actual = visualStage && visualStage !== targetStage ? '实际从 ' + visualStage + ' 恢复。' : '';
    return { node: [stageId, visualStage ?? '', 'stage-reset'].join('/'), intent: 'task', dedupeKey: args.token,
      payload: { action: 'stage-reset', context: { targetStage, revision: String(revision) } },
      summary: [`已重置阶段「${title}」。${actual}`, `重置原因「${reason}」`,
        '请回读当前工作项，按原因修订受影响内容并重新送审。不要重复重置或代替用户确认。'].join('\n') };
  }
  const { reviewId, reason, review: { stageId, visualStage, kind, title, batchId } } = value;
  // 专项卡在审阅列表和送审入口使用不同名称，回执按送审入口的节点核对。
  const targetKind = kind === 'display-plan' ? 'sketch' : ['entity-review', 'foundation-data'].includes(kind) ? 'entities' : kind;
  const node = [stageId, visualStage ?? '', targetKind].join('/');
  const context = { reviewId, ...(batchId && { batchId }) };
  return { node, intent: value.reopenOnly ? 'notice' : 'task', dedupeKey: args.token,
    payload: { action: value.reopenOnly ? 'review-reopen' : 'review-reset', context },
    summary: [value.reopenOnly ? `已回退到上一步审阅「${title}」。` : `已重置审阅「${title}」。`, `重置原因「${reason}」`,
      `本次涉及 ${value.affectedReviews.length} 项审阅。` + (value.reopenOnly
        ? '请等待用户在原卡修改并提交，不要自动返工、送审或推进。' : '请按原因修订并重新送审本项。按实际依赖核对后续内容，未受影响的阶段和任务保持原进度、确认和绑定。')].join('\n') };
}

/** 落盘操作按确认令牌去重，本地草稿按一次确认的操作编号去重。 */
async function attachReset(name, args, output) {
  const value = output.structuredContent;
  try {
    const handoff = resetHandoff(name, args, value);
    const workshopContinuation = await registerWorkshopContinuation(args.projectPath, {
      workItemPath: value.workItemPath, ...handoff, instruction: handoff.intent === 'notice' ? '等待用户操作。' : '按重置原因修订并重新送审本项，仅在实际依赖改变时调整后续任务。',
    });
    return { ...output, structuredContent: { ...value, workshopContinuation } };
  } catch {
    // 重置事务已结束。续作登记失败不能让用户再次撤销，也不能把未登记的消息直接交给宿主。
    return { ...output, structuredContent: { ...value, warnings: [...(value.warnings ?? []), '未能登记 Codex 续作。'] } };
  }
}

/** 在真实用户操作已落盘后生成跨窗口共用的续作请求。 */
export async function attachWorkshopContinuation(name, args, output, signal) {
  const value = output.structuredContent;
  if (!output.isError && (name === 'prepare_workshop_draft_reset' ||
    (['apply_app_workshop_review_reset', 'apply_app_workshop_reset'].includes(name) && value?.reset === true))) {
    return attachReset(name, args, output);
  }
  if (!output.isError && value?.feedbackOnly === true) {
    return { ...output, structuredContent: { ...value, handoffText: workshopReviewText(value) } };
  }
  const task = Object.hasOwn(TASKS, name) && value?.requestId && value?.message;
  const review = Object.hasOwn(REVIEWS, name) && value?.decisionRef;
  const entities = name === 'submit_v1_entity_panel' && value?.workItemPath && value.finalizedAt && args.action === 'finalize';
  if ((!task && !review && !entities) || output.isError) return output;
  const projectPath = value.projectPath ?? args.projectPath;
  const workItemPath = value.workItemPath ?? value.imageGeneration?.workItemPath ?? value.platformRelease?.workItemPath ?? args.workItemPath;
  if (!projectPath || !workItemPath) return output;
  const work = loadWork(projectPath, workItemPath);
  const node = reviewNode(work, value, task ? name : REVIEWS[name]);
  const taskArgs = task ? { requestId: value.requestId,
    ...(args.platformId && { platformId: args.platformId }), ...(args.stageId && { stageId: args.stageId }),
    ...(args.visualStage && { visualStage: args.visualStage }) } : null;
  const intent = task ? 'task' : ['REJECTED', 'ROUTES_SELECTED'].includes(value.decision) ? 'revise' : 'advance';
  const instruction = task ? `结合已领取的项目、工作项和 payload，调用 ${TASKS[name]} 读取原请求，执行并回填实际结果，再打开对应的下一审阅。`
    : entities ? ENTITY_ADVANCE
      : reviewInstruction(intent, value);
  const handoffText = task ? `请${PLATFORM_ACTION_TEXT[args.action] ?? '生成当前审阅需要的图片'}，完成后回填实际结果。` : workshopReviewText(value);
  const workshopContinuation = await registerWorkshopContinuation(projectPath, { workItemPath, node, intent,
    ...(review ? { source: value.decisionRef } : { payload: taskArgs ?? { linkToken: args.token }, dedupeKey: value.requestId ?? value.finalizedAt }),
    instruction, summary: handoffText,
  }, signal);
  return { ...output, structuredContent: { ...value, ...(task && { message: workshopContinuation.message }), handoffText, workshopContinuation } };
}

/** 历史确认仍可查看原交接状态，重开卡片不会另发一个请求。 */
export function restoreWorkshopContinuation(name, output) {
  const value = output.structuredContent;
  if (output.isError || !name.startsWith('show_') || !value?.decisionRef || !value.workItemPath || !value.projectPath) return output;
  const work = loadWork(value.projectPath, value.workItemPath);
  const node = reviewNode(work, value, SHOW_FALLBACK[name] ?? name);
  const workshopContinuation = readWorkshopContinuationForSource(value.projectPath, {
    workItemPath: value.workItemPath, node, intent: ['REJECTED', 'ROUTES_SELECTED'].includes(value.decision) ? 'revise' : 'advance', source: value.decisionRef,
  });
  return { ...output, structuredContent: { ...value, handoffText: workshopReviewText(value),
    ...(workshopContinuation && { workshopContinuation }) } };
}

/** 仅专项卡明确批准的提前制作需求会增加角色卡，是否有角色不影响正常定稿路线。 */
function followsFoundationArt(repo, source, fromKind, toKind) {
  if (fromKind === 'global-style-sketches') return toKind === 'global-art-boards';
  if (fromKind === 'global-character-design') return toKind === 'global-visual-baseline';
  if (fromKind === 'global-visual-baseline') return ['loading-design', 'entities', 'foundation-review'].includes(toKind);
  const decision = JSON.parse(readReferenced(repo, source, '全局美术决定', 1024 * 1024).bytes);
  const manifest = JSON.parse(readReferenced(repo, decision.manifestRef, '全局美术清单', 1024 * 1024).bytes);
  if (decision.decision !== 'APPROVED' || manifest.kind !== fromKind) return false;
  // 有 UI 的专项选择只能交接到独立规范。提前角色是可选分支，仍从原专项读取用途。
  if (fromKind === 'global-art-boards' && !manifest.uiOmittedReason) return toKind === 'global-ui-standards';
  const board = fromKind === 'global-ui-standards'
    ? JSON.parse(readReferenced(repo, JSON.parse(readReferenced(repo, manifest.artDecisionRef, '专项决定', 1024 * 1024).bytes)
      .manifestRef, '已确认专项', 1024 * 1024).bytes) : manifest;
  return toKind === (board.earlyCharacterReason ? 'global-character-design' : 'global-visual-baseline');
}

/** 阶段 6 可以只做工程核验。用最终集成的正式校验追溯直接和间接来源，不为交接额外创建人工卡。 */
function followsIntegratedModule(repo, entry, source, target, decision, receipt) {
  if (entry.intent !== 'advance' || !['scene-production/V4/runtime-acceptance', 'scene-production/V4/version-scope'].includes(entry.node)
    || decision?.decision !== 'APPROVED' || !decision.slotKey || decision.workItemId !== source.workItemId
    || decision.stage !== 'V4' || decision.kind !== entry.node.split('/')[2] || source.globalState !== 'COMPLETE'
    || target.workItemType !== 'INTEGRATION' || target.integrationPurpose !== 'final'
    || !['VALIDATING', 'PASSED'].includes(target.globalState) || !receipt?.reviewId || !receipt.reviewVersion) return false;
  const expected = fileIdentityKey(repo, entry.workItemPath);
  let included = false;
  validateIntegrationScope(repo, target, {
    // 复用冻结范围的遍历，保留历史批次、游戏跨模块覆盖和实际工程的全部检查。
    inspectSource(root, work, options) {
      if (work.workItemId === source.workItemId && fileIdentityKey(root, getWorkSource(work)) === expected) included = true;
      return inspectFunctionSource(root, work, options);
    },
  });
  return included;
}

/** 保留可并行的同阶段工作，只拦截跳过现有门禁和越相位的关联。 */
export function canAdvance(entry, candidate, sameWork, target, repo, source, { sourceDecision, receipt } = {}) {
  const [fromPhase, fromVisual, fromKind] = entry.node.split('/');
  const [toPhase, toVisual, toKind] = candidate.split('/');
  if (entry.payload?.action === 'review-reset') return sameWork && entry.node === candidate;
  if (['stage-reset', 'module-repair'].includes(entry.payload?.action) && (!sameWork || fromPhase !== toPhase)) return false;
  if (entry.intent === 'revise') return sameWork && (entry.node === candidate || isDesignRevision(entry, candidate, target));
  if (entry.payload?.action === 'stage4-style-source') return sameWork && toKind === 'global-style';
  const phaseStep = STAGES.indexOf(toPhase) - STAGES.indexOf(fromPhase);
  if (!sameWork && fromPhase === 'scene-production' && candidate === 'global-integration-validation//final-acceptance') {
    return followsIntegratedModule(repo, entry, source, target, sourceDecision, receipt);
  }
  if (phaseStep < 0 || phaseStep > 1) return false;
  // 跨工作项的回执须以仍有效的基础工程为依据。卡片确认本身不能代替工程放行。
  if (fromPhase === 'foundation-engineering' && toPhase === 'scene-production') {
    return !sameWork && source.globalState === 'COMPLETE' && inspectWork(repo, source).status === 'PASS';
  }
  if (entry.intent === 'advance') {
    // 阶段 6–8 同一工程可分批验收。原决定已在锁内核对，目标仍须通过当前待审槽及版本检查。
    if (sameWork && entry.node === candidate && ['6', '7', '8'].includes(sourceDecision?.stage)) {
      const stage = EVIDENCE_STAGES[sourceDecision.stage];
      return stage.stageId === fromPhase && stage.kinds.includes(fromKind) && sourceDecision.kind === fromKind
        && sourceDecision.decision === 'APPROVED' && !!sourceDecision.slotKey && !!sourceDecision.reviewId
        && !!receipt?.reviewId && receipt.reviewId !== sourceDecision.reviewId && !!receipt.reviewVersion;
    }
    // 两卡都叫 formal-design，只有母稿确认后才能接同工作项的新增对象图集，不能把同卡重开算成下一步。
    if (sameWork && entry.node === candidate && fromVisual === 'V2' && fromKind === 'formal-design') {
      return sourceDecision?.decision === 'APPROVED' && isTargetReview(sourceDecision)
        && isContentDesign({ stage: toVisual, kind: toKind, reviewId: receipt?.reviewId });
    }
    if (fromKind === 'global-style') {
      // 首卡只确定出稿方向，应用和游戏均须在同一工作项中选稿。
      return sameWork && toKind === 'global-style-sketches';
    }
    if (['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design', 'global-visual-baseline'].includes(fromKind)) {
      return sameWork && followsFoundationArt(repo, entry.source, fromKind, toKind);
    }

  }
  // 新制二维稿的下一张人工卡是 V2.1。只有无需出稿或沿用原确认的模块可以从 V1 直接接续 V4。
  if (sameWork && ['V1', 'V2'].includes(fromVisual) && toVisual === 'V4') {
    if (toKind !== 'runtime-acceptance' || (target.visual?.stage ?? target.moduleStage) !== 'V4') return false;
    if (!needsVisualTarget(target)) return true;
    const steps = readTargetSteps(repo, target);
    if (!steps.freeze) return false;
    const { briefRef } = steps.brief.result;
    const brief = readTargetJson(repo, briefRef, 'V2.1 审阅简报');
    const review = readTargetReview(repo, target, brief, briefRef, steps.master.result);
    if (review.decision !== 'APPROVED' || review.designDecisionRef.sha256 !== steps.layout.result.designDecisionRef?.sha256) return false;
    if (entry.intent === 'task' || (review.inherited && fromVisual === 'V1')) return true;
    // 图集和用户主动打开的中间材料可以是最后一张确认卡。它们只能接续本轮已冻结的母稿，不能替代母稿批准。
    if (fromVisual === 'V2' && entry.intent === 'advance' && sourceDecision?.stage === 'V2'
      && sourceDecision.kind === fromKind && sourceDecision.decision === 'APPROVED' && sourceDecision.slotKey
      && sourceDecision.workItemId === target.workItemId && (isContentDesign(sourceDecision) || fromKind !== 'formal-design')) return true;
    return fromKind === 'formal-design' && fromVisual === 'V2' && entry.source?.path === review.designDecisionRef.path
      && entry.source.sha256 === review.designDecisionRef.sha256;
  }
  if (sameWork && (target.visual || target.moduleStage) && fromVisual && toVisual) return Number(toVisual[1]) - Number(fromVisual[1]) <= 1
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
  const request = claim.payload;
  if (!request?.platformId || !request.requestId) throw new WorkflowError('平台交接缺少原请求身份');
  const work = loadWork(root, workItemPath);
  const platform = readPlatformRelease(root, { workItemPath, stack: work.stack, projectId: work.projectId })
    .platforms.find(({ id }) => id === request.platformId);
  // 打包前任务即使部分失败也要返回原卡，展示缺项并允许重试。打开回执不能放行导出。
  const result = platform?.requests.find(({ id, status, action }) => id === request.requestId
    && (status === 'completed' || (action === 'run-packaging' && status === 'failed')));
  if (!result || result.action === 'export') throw new WorkflowError('须先回填有效的平台准备结果，构建导出请另送候选卡');
  const candidate = { receiptId: randomUUID(), workItemPath, node: `release//platform-result/${platform.id}/${result.id}`,
    uri: output._meta.ui.resourceUri, title: `${platform.label}准备结果` };
  const state = await recordWorkshopContinuation(root, { ...scope, status: 'review-ready', receipt: candidate }, {
    verifyReceipt: ({ entry }) => entry.payload?.platformId === request.platformId && entry.payload?.requestId === request.requestId,
  }, signal);
  return { ...output, structuredContent: { ...value,
    editorSelection: { stageId: 'release', platformId: platform.id, platformRequestId: result.id },
    continuationReceipt: { projectPath: root, workItemPath, requestId: previous.requestId, receiptId: state.receipt.receiptId },
  } };
}

/** 从“发送返修指令”恢复 V4 重画时，原批次是运行验收，新批次必须是同一工作项重画的母稿。 */
function resumesDesignRepair(current, entry, receipt) {
  const { work, workItemPath, repo } = current;
  if (entry.payload?.action !== 'module-repair' || entry.intent !== 'task'
    || entry.node !== 'scene-production/V4/module-repair' || receipt.node !== 'scene-production/V2/formal-design'
    || receipt.workItemPath !== workItemPath || receipt.reviewId !== 'visual-target' || !receipt.reviewVersion
    || work.visual?.stage !== 'V2' || work.moduleRevision?.scope !== 'production') return false;
  const before = readTargetJson(repo, work.moduleRevision.archiveRef, 'V4 设计返修归档').work;
  if (before?.workItemId !== work.workItemId || before.projectId !== work.projectId || before.stack !== work.stack
    || before.visual?.stage !== 'V4' || before.globalState !== 'VALIDATING') return false;
  // 请求的指纹包含原工作项版本和全部退回决定。不能凭相同批次名跨轮次接续。
  const { repairKey, batchId } = entry.payload.context;
  verifyModuleRepair(repo, workItemPath, bindWorkSource(before, workItemPath), repairKey, batchId, { historical: true });
  return true;
}

/** 只有本次真实展示返回待审快照时，才签发新卡的打开回执。 */
export async function attachWorkshopContinuationReceipt(repo, name, args, previous, output, signal) {
  if (!previous) return output;
  const value = output.structuredContent;
  const uri = output._meta?.ui?.resourceUri;
  if (name === 'show_app_workshop' && uri && value?.project && !output.isError) {
    return attachPlatformResultReceipt(realpathSync(value.project.path), previous, output, signal);
  }
  if (!uri || output.isError || !value?.token || ['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(value.decision) || value.finalizedAt) {
    throw new WorkflowError('续作目标须是本次打开的待审卡');
  }
  const root = realpathSync(value.projectPath ?? value.researchContext?.projectPath ?? args.projectPath ?? repo);
  const targetPath = repoPath(root, value.workItemPath ?? value.researchContext?.workItemPath ?? args.workItemPath).relative;
  const sourcePath = repoPath(root, previous.workItemPath).relative;
  const target = loadWork(root, targetPath);
  const node = reviewNode(target, value, SHOW_FALLBACK[name] ?? name);
  // 令牌可以随窗口重开而变化，只有批次和审阅版本可作为幂等重试身份。
  const candidate = { receiptId: randomUUID(), workItemPath: targetPath, node, uri, title: value.title ?? value.scopeName ?? '下一审阅',
    ...(value.reviewId && { reviewId: value.reviewId }), ...(value.reviewVersion !== undefined && { reviewVersion: value.reviewVersion }) };
  const state = await recordWorkshopContinuation(root, { ...previous, workItemPath: sourcePath, status: 'review-ready', receipt: candidate }, {
    verifyReceipt: ({ current, entry, sourceDecision, receipt }) => {
      const latest = sourcePath === targetPath ? current.work : loadWork(root, targetPath);
      if (current.work.projectId !== latest.projectId || current.work.stack !== latest.stack) return false;
      // 平台页可以从任一工作项发起导出。候选只能在 RELEASE 上审阅，以有效清单中的平台和导出请求辨别对应关系。
      if (entry.intent === 'task' && entry.node.endsWith('/request_platform_release_action')) {
        if (node !== 'release//release-candidate' || !candidate.reviewId || !candidate.reviewVersion) return false;
        const row = assertPendingContinuationTarget({ repo: root, workItemPath: targetPath, work: latest }, candidate);
        const { platformCandidate } = readTargetJson(root, row.manifestRef, '平台候选审阅清单');
        return platformCandidate.platformId === entry.payload.platformId && platformCandidate.requestId === entry.payload.requestId;
      }
      if (!resumesDesignRepair(current, entry, receipt)) {
        const batch = entry.payload?.context?.batchId;
        if (['review-reset', 'module-repair'].includes(entry.payload?.action) && batch && batch !== candidate.reviewId) return false;
        if (entry.payload?.action === 'stage4-style-source' && value.styleSourceChoice) return false;
        if (!canAdvance(entry, node, sourcePath === targetPath, latest, root, current.work, { sourceDecision, receipt })) return false;
      }
      if (entry.intent !== 'revise') assertPendingContinuationTarget({ repo: root, workItemPath: targetPath, work: latest }, candidate);
      return true;
    },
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
