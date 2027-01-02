import { projectReviewImpact } from './impact-plan.mjs';
import { inspectStageHistory } from './app-workshop-state.mjs';
import { recordKey, decisionKey } from './reference-keys.mjs';
import { prepareRecheck } from './workshop-recheck.mjs';
import { recordWorkshopHistory } from './workshop-history.mjs';
import { guardExistingChatDecision, isReviewDecisionIdentity, newReviewDecisionIdentity, reviewDecisionSource } from './workshop-review-decision.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { issueProjectReviewToken, readWorkshopReviewToken } from './workshop-review-tokens.mjs';
import { checkedInlineText, consumedDecisions, FOUNDATION_STYLE_REVIEW_DIRECTORY, inlineReviewRef, projectReviewKey, readReviewSlot, reviewLocation, saveReviewSlot } from './project-review-storage.mjs';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { STAGES, STAGE2_MONETIZATION_OPTIONS, VERSION } from './constants.mjs';
import { isGameProject } from './game-project.mjs';
import { assertIdeaSelection } from './product-expansion-record.mjs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, requireFile, withInspectionPaths, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { markReviewPhase, scheduleReviewCleanup } from './review-submission.mjs';
import { progressCleanup } from './workflow-cleanup.mjs';
import { markdownReviewSections, renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { approvedPrototypeRef, gamePlaytestHtml } from './game-playtest-prototype.mjs';
import { gameCameraExemption, GDD_FINAL_REVIEW, PRD_FINAL_REVIEW, PRODUCT_REVIEW_TITLES, productFinalSections, productReviewSource } from './product-spec-review.mjs';
import { readGameCamera } from './game-camera.mjs';
import { assertProjectReviewDiagram, readProjectReviewDiagram } from './project-review-diagram.mjs';
import { currentProductReview, inspectProductStage, productConceptApprovals } from './product-stage-gates.mjs';
import { assertProjectGrilling } from './project-grilling.mjs';
import { checkedLanguageDecision, languagePanel, scopeReviewTitle } from './stage2-languages.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { projectInheritanceSource, planProjectInheritance, projectReviewSourceSlot, restoreUnchangedReviews } from './project-review-inheritance.mjs';
import { DECISIONS, isProjectDecision, MAX_FEEDBACK_LENGTH, TOKEN } from './project-review-schema.mjs';
import { checkedReviewChoices, projectReviewChoices } from './project-review-choices.mjs';
import { canApplyRouteSelection, createRouteDraft, prepareRouteConfirmation, routeReviewPanel, routeSyncScope, updateRouteDraft } from './stage3-route-review.mjs';
import { assertTechnicalRouteApproval } from './stage3-technical-routes.mjs';
import { commitReviewWrites } from './workshop-review-transaction.mjs';

export { projectReviewTools } from './project-review-schema.mjs';

const MAX_TEXT_BYTES = 64 * 1024;

/** 项目审阅槽的实际目录及对应的工作流阶段。 */
const PROJECT_REVIEW_SLOTS = [
  { stage: 1, directory: 'stage1-concept-reviews', prefix: '', title: '立项构想', kind: undefined },
  { stage: 1, directory: 'stage1-concept-reviews', prefix: 'critical-decisions-', title: '立项关键决定', kind: 'critical-decisions' },
  { stage: 2, directory: 'stage2-reviews', prefix: 'monetization-', kind: 'monetization' },
  // 投影按前置顺序构造，视角只在游戏定位与玩法分组之间参与核验。
  ...Object.entries(PRODUCT_REVIEW_TITLES).flatMap(([kind, title]) => [
    { stage: 2, directory: 'stage2-reviews', prefix: `${kind}-`, title, kind },
    ...(kind === 'gdd-positioning' ? [{ stage: 2, directory: 'stage2-reviews', prefix: 'game-camera-', title: '游戏视角', kind: 'game-camera' }] : []),
  ]),
  { stage: 2, directory: 'stage2-reviews', prefix: 'core-loop-', title: '核心循环试玩', kind: 'core-loop' },
  { stage: 3, directory: 'stage3-reviews', prefix: 'technical-plan-', title: '技术方案', kind: 'technical-plan' },
  { stage: 4, directory: FOUNDATION_STYLE_REVIEW_DIRECTORY, prefix: 'global-style-', title: '全局视觉方向', kind: 'global-style' },
];

/** 末项只使用同一份产品文档中仍有效且已通过的逐项决定。 */
export function productSectionDecisionRefs(results, finalKind, path) {
  const entries = Object.keys(productFinalSections(finalKind)).map((kind) => {
    const row = results.find((item) => item.kind === kind && item.productPath === path && item.decision === 'APPROVED' && item.productCurrent);
    return [kind, row?.reviewRef];
  });
  if (entries.every(([, ref]) => ref)) return Object.fromEntries(entries);
}

/** 试玩以版本范围、成长与验收整卡确认的 GDD 定稿为唯一依据。 */
export function currentGddDecisionRef(results) {
  return results.find((row) => row.kind === GDD_FINAL_REVIEW && row.productCurrent && row.decision === 'APPROVED')?.reviewRef;
}

/** 从单个证据轮次只读投影真实审阅槽。 */
function projectReviewResultsAtRoot(repo, workItemPath, work, phase) {
  if (!work?.evidenceRoot || !['PROJECT', 'FOUNDATION'].includes(work.workItemType)) return [];
  const root = projectRoot(repo);
  const source = repoPath(root, workItemPath, '工作项路径').relative;
  const evidenceRoot = repoPath(root, projectReviewRoot(work, work.workItemType === 'FOUNDATION' ? 4 : 0), '证据目录').relative;
  const workKey = projectReviewKey(root, source);
  const revision = projectReviewRevision(work);
  const results = [];
  const cache = new Map();
  const documents = new Map();
  for (const item of PROJECT_REVIEW_SLOTS) {
    // 阶段内需要一起核对同一轮的前置决定，浏览时无需打开其他阶段的槽位。
    if (phase && STAGES[item.stage - 1] !== phase) continue;
    if ((item.stage === 4) !== (work.workItemType === 'FOUNDATION')) continue;
    // 产品改为固定平面并明确豁免后，旧视角只保留历史，避免重新出现不可操作的待审项。
    if (item.kind === 'game-camera' && results.some(row => row.kind === 'gdd-positioning'
      && row.cameraExemption && !row.sourceChanged && row.decision === 'APPROVED')) continue;
    const location = reviewLocation(`${evidenceRoot}/${item.directory}`, workKey, item.stage, item.kind);
    const path = location.path + (location.key ? '#' + location.key : '');
    try {
      const slot = readReviewSlot(root, location, cache);
      if (!slot) continue;
      if (slot.schemaVersion !== VERSION || slot.workItemId !== work.workItemId || slot.projectId !== work.projectId
        || slot.stack !== work.stack || typeof slot.generation !== 'string') continue;
      const phaseId = STAGES[item.stage - 1];
      // 已重置的阶段可能仍保留原卡文件，不能据此显示旧决定或拼装新一轮 PRD。
      const reset = work.transitionHistory?.findLast((row) => !row.recheckStage && row.resetProductStages?.includes(phaseId));
      if (reset && !(slot.revision >= reset.revision)) continue;
      const active = work.stageId === phaseId && work.globalState !== 'COMPLETE'
        && (item.stage === 4 || slot.revision === revision);
      let decision = 'PENDING';
      let record;
      if (slot.decisionRef) {
        const file = reviewFile(root, slot.decisionRef.path, '审阅结果');
        record = JSON.parse(file.bytes);
        const targetRef = slot.prototypeRef ?? slot.conceptRef ?? slot.reviewRef;
        const reviewRef = slot.prototypeRef ? slot.reviewRef : undefined;
        if (record.schemaVersion !== VERSION || record.stage !== item.stage || record.kind !== item.kind
          || record.workItemId !== work.workItemId || record.projectId !== work.projectId || record.stack !== work.stack
          || record.generation !== slot.generation || !isProjectDecision(record)
          || !sameRef(record.targetRef, targetRef) || !sameRef(record.reviewRef, reviewRef)
          || !sameBasis(record.basis, slot.basis)
          || !isReviewDecisionIdentity(record)) continue;
        decision = record.decision;
        if (item.kind === 'monetization') checkedLanguageDecision(record);
      }
      // 重新审阅保留原稿供新一轮读取，原决定不能用来推进新一轮。仅保留本阶段未变化的盈利选择。
      const renewal = work.transitionHistory?.findLast((row) => row.recheckStage && row.resetProductStages?.includes(phaseId));
      const priorRound = renewal && slot.revision < renewal.revision;
      const retainChoice = priorRound && renewal.recheckStage === phaseId && item.kind === 'monetization' && decision === 'APPROVED';
      let sourceChanged = false;
      let unavailable = false;
      let technicalText;
      let cameraExemption;
      const currentRefs = [];
      // 已批准的卡和待复核的联动候选只保留历史展示引用，候选正式沿用前仍须回查原决定。
      const approved = item.stage <= 3 && (decision === 'APPROVED' || Boolean(slot.inheritanceCandidate));
      if (approved && slot.prototypeRef) approvedPrototypeRef(slot.prototypeRef);
      for (const ref of [slot.conceptRef, slot.reviewRef, !approved && slot.prototypeRef, slot.basis?.globalDataDraftRef, slot.basis?.technicalRoutesRef].filter(Boolean)) {
        try {
          if (ref.inline) {
            checkedInlineText(ref, record ? record.inlineText : slot.inlineText);
            continue;
          }
          // 附带的 HTML 原型独立按文件路径校验，不参与文档章节提取。
          const camera = item.kind === 'game-camera' && ref === slot.reviewRef;
          const current = readReviewSource(root, ref.path, '审阅来源', ref === slot.prototypeRef ? undefined : item.kind, camera, documents);
          currentRefs.push(current.ref);
          if (camera) {
            // 候选清单仍须有效，只有未确认的视角需要读取图像文件。
            const { cameraRefs } = readGameCamera(root, current.text, { preview: false, approvedRefs: approved ? slot.basis?.cameraRefs : undefined });
            currentRefs.push(cameraRefs);
            if (!isDeepStrictEqual(slot.basis?.cameraRefs, cameraRefs)) sourceChanged = true;
          }
          if (!sameRef(current.ref, ref)) sourceChanged = true;
          else if (item.kind === 'gdd-positioning') cameraExemption = gameCameraExemption(current.text);
          else if (item.stage === 3 && ref === slot.reviewRef && record?.decision === 'APPROVED') technicalText = current.bytes.toString('utf8');
        } catch { unavailable = sourceChanged = true; }
      }
      // 可读的候选换版仍可从总览重审，不能因不再匹配旧决定就误报材料丢失。
      if (technicalText && !sourceChanged) {
        try { assertTechnicalRouteApproval(root, record, technicalText); }
        catch { sourceChanged = true; }
      }
      try { if (!approved) assertProjectReviewDiagram(root, slot.basis?.reviewDiagram); }
      catch {
        sourceChanged = true;
        // 图件变化后按当前章节重新解析引用，区分可重新送审与图件缺失。
        try {
          // 立项与关键决定的原稿登记在 conceptRef，其余阶段使用 reviewRef。
          const current = readReviewSource(root, (slot.conceptRef ?? slot.reviewRef).path, '审阅来源', item.kind, true, documents);
          currentRefs.push(readProjectReviewDiagram(root, current.ref.path, current.text, item.kind)?.refs);
        } catch { unavailable = true; }
      }
      const materialChanged = sourceChanged;
      const positioning = results.find(row => row.kind === 'gdd-positioning');
      if (active && item.kind === 'game-camera' && (!positioning?.productCurrent || positioning.cameraExemption
        || positioning.decision !== 'APPROVED' || !sameRef(slot.basis?.positioningRef, positioning.reviewRef))) sourceChanged = true;
      if (active && item.kind === 'gdd-game-loop') {
        const camera = results.find(row => row.kind === 'game-camera' && row.currentDecision && row.decision === 'APPROVED');
        if (!positioning?.productCurrent || positioning.decision !== 'APPROVED' || positioning.productPath !== slot.reviewRef?.path
          || !sameRef(slot.basis?.positioningRef, positioning.reviewRef)
          || (positioning.cameraExemption ? slot.basis?.cameraDecisionRef
            : !camera || !sameRef(slot.basis?.cameraDecisionRef, camera.reviewRef))) sourceChanged = true;
      }
      // 上游重审期间保留后续确认供回看。进入该阶段仍须核对当前轮次、材料和完整前置决定。
      const held = STAGES.indexOf(work.stageId) < item.stage - 1 && decision === 'APPROVED';
      if (priorRound && !retainChoice && !held) sourceChanged = true;
      if (active && Object.hasOwn(PRODUCT_REVIEW_TITLES, item.kind)) {
        // 盈利选择与章节一起冻结，不能把上一版章节带入新方案。
        const choice = results.find((row) => row.kind === 'monetization' && row.monetizationCurrent);
        if (!choice || !sameRef(choice.reviewRef, slot.basis?.monetizationRef)) sourceChanged = true;
      }
      if (active && productFinalSections(item.kind)
        && !sameBasis(slot.basis?.sectionDecisions, productSectionDecisionRefs(results, item.kind, slot.reviewRef?.path))) sourceChanged = true;
      if (active && item.kind === 'core-loop'
        && (!slot.basis?.gddDecisionRef || !sameRef(slot.basis.gddDecisionRef, currentGddDecisionRef(results)))) sourceChanged = true;
      // 走查结果绑定初次构想的真实决定。即使稿件相同，也不能拼接其他轮次的确认。
      const waiting = active && item.kind === 'critical-decisions' && !results.some(row =>
        row.phaseId === STAGES[0] && !row.kind && row.currentDecision && row.decision === 'APPROVED'
        && sameRef(row.reviewRef, slot.basis?.initialDecisionRef));
      if (waiting) sourceChanged = true;
      const consumed = !active || (item.stage === 4 && (work.globalVisualBaselineRef || work.foundationVisualRef)) || sourceChanged;
      const resettable = Boolean(slot.decisionRef) && !consumed;
      const title = item.kind === 'monetization' ? scopeReviewTitle(work.stack) : item.title;
      results.push({ id: `project:${recordKey(path)}`, title, phaseId, decision, ...(item.kind && { kind: item.kind }),
        // 已决后仍保留送审代次，供并发提交辨别同轮重试与替换后的新稿。
        reviewVersion: slot.generation, ...(slot.routeDraft && { routeDraftVersion: slot.routeDraft.version }),
        ...(slot.inheritanceCandidate && { inheritanceCandidate: true }),
        // 仅内部重开逻辑使用来源和代次，展示接口不向客户端返回文件路径或内联原文。
        ...(sourceChanged && { sourceChanged }),
        recheckSource: {
          path: (slot.conceptRef ?? slot.reviewRef)?.path, prototypePath: slot.prototypeRef?.path,
          unavailable, materialChanged, currentRefs,
        },
        ...(active && !waiting && !sourceChanged && !slot.decisionRef && { pendingSource: {
          generation: slot.generation, path: (slot.conceptRef ?? slot.reviewRef)?.path, prototypePath: slot.prototypeRef?.path,
        } }),
        ...(item.stage <= 3 && { currentDecision: active && !sourceChanged && Boolean(slot.decisionRef) }),
        // 仅产品其他部分返工时，原盈利选择仍可作为新章节的依据。
        ...(item.kind === 'monetization' && { monetizationCurrent: decision === 'APPROVED' && !sourceChanged
          && STAGE2_MONETIZATION_OPTIONS.some(({ id }) => id === record.selectedId)
          && (active || Boolean((retainChoice || work.gameReturnReason) && work.stageId === phaseId)) }),
        ...(Object.hasOwn(PRODUCT_REVIEW_TITLES, item.kind) && { productPath: slot.reviewRef?.path, productCurrent: active && !sourceChanged }),
        ...(['gdd-positioning', 'prd-positioning'].includes(item.kind) && { positionRef: slot.reviewRef }),
        ...(record?.userText ? { summary: record.userText } : {}),
        ...(record?.decision === 'REJECTED' ? { feedback: record.userText } : {}),
        ...(record?.selectedId ? { selectedId: record.selectedId } : {}),
        ...(record?.choiceAnswers && { choiceAnswers: record.choiceAnswers }),
        ...(cameraExemption && { cameraExemption }),
        ...((item.stage === 3 || item.kind === 'monetization' || item.kind === 'game-camera') && record?.selectionDetails && { selectionDetails: record.selectionDetails }),
        ...(slot.decisionRef && { reviewRef: slot.decisionRef, userMessageRef: record.userMessageRef,
          decisionSource: reviewDecisionSource(record.userMessageRef),
          ...(record.inheritedFrom && { approvalSource: 'inherited' }) }), resettable,
        ...(!resettable && { reason: waiting ? '请先重新确认立项构想。' : sourceChanged ? '审阅来源已发生变化。'
          : slot.decisionRef ? '该审阅已进入冻结或其他工作项的依据。' : '当前审阅尚无决定。' }),
        decisionKey: decisionKey(slot) });
    } catch { /* 损坏或无法核验的记录不投影为真实审阅。 */ }
  }
  const candidates = results.filter((row) => row.resettable);
  const used = consumedDecisions(root, source, new Set(candidates.map((row) => row.reviewRef.path)));
  for (const row of candidates) {
    if (!used.has(row.reviewRef.path)) continue;
    row.resettable = false;
    row.reason = '该审阅已进入冻结或其他工作项的依据。';
  }
  return results;
}

/** 工坊只读取当前有效轮次，数据返工时仍保留有效的原风格审阅。 */
export function listProjectWorkshopReviewResults(repo, workItemPath, work, phase) {
  return projectReviewResultsAtRoot(repo, workItemPath, work, phase);
}

/** 计划前仅接纳本工作项阶段 4 生成的普通审阅槽和决定文件。 */
export function assertPlanningStyleReviewFiles(repo, workItemPath, work, evidenceRoot) {
  const spec = PROJECT_REVIEW_SLOTS.find(({ stage }) => stage === 4);
  const directory = `${evidenceRoot}/${spec.directory}`;
  const source = repoPath(repo, workItemPath).relative;
  const slotName = `active-${spec.prefix}${projectReviewKey(repo, source)}.json`;
  const rejected = () => new WorkflowError(`拒绝复用身份未确认的阶段 4 风格审阅目录：${directory}`, 'ALREADY_EXISTS');
  if (fileIdentityKey(repo, evidenceRoot) !== fileIdentityKey(repo, projectReviewRoot(work, 4))
    || !projectReviewResultsAtRoot(repo, source, work).length) throw rejected();
  for (const entry of readdirSync(repoPath(repo, directory).absolute, { withFileTypes: true })) {
    if (!entry.isFile() || (entry.name !== slotName && !/^decision-[a-f0-9-]{36}\.json$/.test(entry.name))) throw rejected();
    if (entry.name === slotName) continue;
    const decision = readJson(repo, `${directory}/${entry.name}`, '阶段 4 风格决定');
    if (decision?.schemaVersion !== VERSION || decision.workItemId !== work.workItemId || decision.projectId !== work.projectId
      || decision.stack !== work.stack || decision.stage !== 4 || decision.kind !== spec.kind
      || !DECISIONS.includes(decision.decision) || !isReviewDecisionIdentity(decision)) throw rejected();
  }
}

/** 汇总每份活动表的最终内容，避免同一阶段的多张审阅先后覆盖彼此。 */
export function planProjectSlotWrites(repo, workItemPath, work, rows, affected, resumed, selected) {
  const root = projectRoot(repo);
  const workKey = projectReviewKey(root, workItemPath);
  const tables = new Map();
  for (const row of rows) {
    const reset = affected.has(row.id);
    const resume = resumed?.stageId === row.phaseId && (reset || !row.sourceChanged);
    if (!reset && !resume) continue;
    // 同一阶段内按固定类别定位，显示标题会随项目是否有界面变化。
    const spec = PROJECT_REVIEW_SLOTS.find((item) => STAGES[item.stage - 1] === row.phaseId && item.kind === row.kind);
    if (!spec) throw new WorkflowError('当前审阅不属于项目卡片');
    const directory = `${repoPath(root, projectReviewRoot(work, spec.stage)).relative}/${spec.directory}`;
    const location = reviewLocation(directory, workKey, spec.stage, spec.kind);
    const slot = readReviewSlot(root, location, tables);
    if (!slot || decisionKey(slot) !== row.decisionKey) throw new WorkflowError('审阅结果已变化，请重新预览');
    // 回到已通过阶段时，保留无依赖且来源未变的同组原决定，只重新绑定活动轮次。
    if (resume) slot.revision = resumed.revision;
    if (!reset) continue;
    const ref = slot.conceptRef ?? slot.reviewRef;
    if (ref?.inline) slot.inlineText = currentInlineText(root, slot, ref);
    planProjectInheritance(slot, row, selected, resumed ?? work);
    // 预览与实际重置从同一计数推导，防止反复重置时嵌套保存整条历史。
    slot.resetCount = (slot.resetCount ?? 0) + 1;
    slot.resetOrigin ??= slot.generation;
    slot.generation = recordKey('reset', slot.resetOrigin, slot.resetCount);
    slot.reviewReset = true;
    if (row.kind === 'monetization' && row.selectionDetails && !slot.inheritanceCandidate) {
      // 只给主动重置的卡改预选。联动候选保留原签署依据，实际选择由原决定回读。
      slot.basis = { ...slot.basis, languageDefaults: row.selectionDetails };
    }
    // 重置只保留可编辑的选择，原票及“已沿用”状态均不能作为新一轮确认。
    if (slot.routeDraft) {
      slot.routeDraft.version = 0;
      slot.routeDraft.retainedRouteIds = [];
    }
    delete slot.decisionRef;
  }
  return projectTableWrites(tables);
}

/** 重置和继承共用表大小限制，避免整张活动表失去可读性。 */
function projectTableWrites(tables) {
  return [...tables].map(([path, value]) => {
    if (Buffer.byteLength(JSON.stringify(value, null, 2)) + 1 > 1024 * 1024) throw new WorkflowError('审阅状态超过大小上限');
    return { path, value };
  });
}

/** 工作项锁内仅重新开启所选审阅槽，保留其原决定文件与其他审阅。 */
export async function resetProjectWorkshopReview(repo, workItemPath, work, row) {
  const current = listProjectWorkshopReviewResults(repo, workItemPath, work).find(({ id }) => id === row?.id);
  if (!current || current.decisionKey !== row.decisionKey) throw new WorkflowError('审阅结果已变化，请重新预览');
  if (!current.resettable) throw new WorkflowError(current.reason || '当前审阅不能重置');
  const [{ path, value }] = planProjectSlotWrites(repo, workItemPath, work, [current], new Set([current.id]));
  await atomicWriteJson(repo, path, value);
  return { reset: true, id: current.id };
}

/** 用普通目录建立项目根身份，后续所有工件路径均限制在根内。 */
function projectRoot(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !existsSync(path) || !lstatSync(path).isDirectory()) {
    throw new WorkflowError('项目路径必须为存在的绝对目录');
  }
  return realpathSync(path);
}

/** 原文和原型引用都来自同一次文件读取，只有需要在卡片展示的文本受字数限制。 */
function reviewFile(root, file, label, asText = false) {
  const { absolute, relative: path } = repoPath(root, file, label);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new WorkflowError(`${label}不存在：${file}`, 'NOT_FOUND');
  if (asText && stat.size > MAX_TEXT_BYTES) throw new WorkflowError(`${label}须小于或等于 64 KiB`);
  const bytes = readFileSync(absolute);
  if (!bytes.length) throw new WorkflowError(`${label}不能为空`);
  const ref = { path };
  if (!asText) return { ref, bytes };
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new WorkflowError(`${label}必须使用 UTF-8 文本`);
  }
  if (!text.trim() || text.includes('\0') || bytes.length > MAX_TEXT_BYTES) {
    throw new WorkflowError(`${label}必须为非空 UTF-8 文本，且不超过 64 KiB`);
  }
  return { ref, text, bytes };
}

/** 按审阅类别读取全文或章节，保证发卡与证据失效判断使用同一来源。 */
function readReviewSource(root, path, label, kind, asText = false, documents) {
  if (!Object.hasOwn(PRODUCT_REVIEW_TITLES, kind)) return reviewFile(root, path, label, asText);
  // 同一次投影的分组使用同一份文档字节，各章节独立提取正文。
  const { ref, text } = documents?.get(path) ?? reviewFile(root, path, label, true);
  documents?.set(path, { ref, text });
  return productReviewSource(kind, text, ref);
}

/** 比较文件引用的规范化路径，缺失引用只与缺失匹配。 */
function sameRef(left, right) {
  return left?.inline === right?.inline && left?.path === right?.path && left?.text === right?.text;
}

/** 提交后从决定恢复正文，不让活动表和令牌各保留一个副本。 */
function currentInlineText(root, slot, ref) {
  if (!slot.decisionRef) return checkedInlineText(ref, slot.inlineText);
  const file = reviewFile(root, slot.decisionRef.path, '审阅决定');
  if (!sameRef(file.ref, slot.decisionRef)) throw new WorkflowError('卡片审阅决定已变化');
  return checkedInlineText(ref, JSON.parse(file.bytes).inlineText);
}

/** 核对各阶段登记的固定依据，避免复用旧基线上的审阅。 */
function sameBasis(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** 前置选择和正式方案共用项目类型、阶段与完成状态检查。 */
function reviewWork(config, root, workItemPath, work = loadWork(root, workItemPath)) {
  // 已完成的基础工程仍需为下游证明原风格决定。只读请求不能签发令牌或改写审阅槽。
  if (!(config.acceptsWork ?? isGameProject)(work) || work.stageId !== STAGES[config.stage - 1]
    || (work.globalState === 'COMPLETE' && !(config.stage === 4 && config.readOnly))) {
    throw new WorkflowError(config.stageError);
  }
  return work;
}

/** 仅同稿已签署的卡片可回读历史展示引用，新稿、显式重审和待审提交仍须加载实物。 */
function approvedSource(root, location, work, config, layout, ref, args, mode) {
  if (config.stage > 3 || mode === 'fresh') return;
  const slot = projectReviewSourceSlot(readReviewSlot(root, location), mode === 'inherit');
  if (!slot?.decisionRef || slot.schemaVersion !== VERSION || slot.workItemId !== work.workItemId
    || slot.projectId !== work.projectId || slot.stack !== work.stack || !sameRef(slot[config.refField], ref)
    || (mode !== 'inherit' && slot.revision !== projectReviewRevision(work))
    || slot.prototypeRef?.path !== args.prototypePath) return;
  const record = storedProjectDecision(root, slot);
  if (record.schemaVersion === VERSION && record.stage === config.stage && record.kind === layout.kind
    && record.decision === 'APPROVED') return record;
}

/** 只有实际方案才进入版本与审阅记录校验。 */
function loadTarget(config, root, workItemPath, args, restore = false, mode) {
  const work = reviewWork(config, root, workItemPath);
  const layout = config.variant(args, { root, work });
  const directory = `${repoPath(root, projectReviewRoot(work, config.stage)).relative}/${config.directory}`;
  const location = reviewLocation(directory, projectReviewKey(root, workItemPath), config.stage, layout.kind);
  const path = args[config.fileField];
  let body = config.textField && args[config.textField];
  // 读取和提交可按当前轮次恢复正文，展示新稿必须显式提供内容。
  if (restore && config.textField && path === undefined && body === undefined) {
    const slot = readReviewSlot(root, location);
    if (slot?.[config.refField]?.inline) body = currentInlineText(root, slot, slot[config.refField]);
  }
  if (body !== undefined && (path !== undefined || Object.hasOwn(PRODUCT_REVIEW_TITLES, layout.kind))) {
    throw new WorkflowError('正文与文件路径只能提供一个，GDD／PRD 章节须提供正式文档路径');
  }
  const { ref, text, bytes } = body === undefined ? readReviewSource(root, path, layout.label, layout.kind, true)
    : { ref: inlineReviewRef(body), text: body };
  const approved = approvedSource(root, location, work, config, layout, ref, args, mode);
  const variant = { ...layout, ...config.prepare?.({ root, workItemPath, work, kind: layout.kind, text, ref, bytes, basis: layout.basis, approved,
    readText: (path, label) => reviewFile(root, path, label, true) }) };
  if (layout.client && layout.kind === 'monetization') {
    // 重开与提交只凭轮次恢复候选。换稿时可带入已签署的选择，但新卡仍须人工确认。
    const prior = readReviewSlot(root, location);
    const sameProject = prior?.workItemId === work.workItemId && prior.projectId === work.projectId && prior.stack === work.stack;
    const sameDraft = sameProject && sameRef(prior.reviewRef, ref);
    // 先补齐未勾选的开关，避免同稿回传缺省值时误开新一轮审阅。
    let defaults = args.languageDefaults === undefined ? undefined : languagePanel(args.languageDefaults, work.stack).languageDefaults;
    if (sameProject && defaults === undefined) {
      const previous = sameDraft ? undefined : storedProjectDecision(root, prior);
      defaults = previous?.selectionDetails ?? prior.basis?.languageDefaults;
    } else if (sameDraft && prior.revision === projectReviewRevision(work) && !isDeepStrictEqual(defaults, prior.basis?.languageDefaults)) {
      // 同稿回传已确认的语言时仍按原预选核验签署依据，避免改选被误判为新一轮送审。
      const decision = storedProjectDecision(root, prior);
      if (decision?.decision === 'APPROVED' && isDeepStrictEqual(defaults, checkedLanguageDecision(decision))) {
        defaults = prior.basis?.languageDefaults;
      }
    }
    Object.assign(variant, languagePanel(defaults, work.stack));
    variant.basis = { languageDefaults: variant.languageDefaults };
  }
  const diagram = approved ? undefined : readProjectReviewDiagram(root, ref.path, text, layout.kind);
  const reviewDiagram = approved?.basis?.reviewDiagram ?? diagram?.refs;
  if (reviewDiagram) variant.basis = { ...variant.basis, reviewDiagram };
  const prototype = variant.prototype ? (approved ? { ref: approvedPrototypeRef(approved.targetRef) } : readPlaytestHtml(root, args.prototypePath)) : undefined;
  // 从这一组实际显示的章节提取，不能要求用户在当前卡回答其他分组的问题。
  if (config.stage <= 3) variant.choices = projectReviewChoices(variant.reviewText ?? text, variant);
  const revision = config.reviewRevision?.(work) ?? projectReviewRevision(work);
  const target = { root, workItemPath, stage: config.stage, title: work.objective, text: variant.reviewText ?? text, ref, prototypeRef: prototype?.ref, prototypeHtml: prototype?.html, variant, refField: config.refField,
    workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, revision, directory, reviewDiagram: diagram?.preview,
    location, impactWork: work, previousRoot: work.returnRecord?.evidenceRoot };
  // 上游决定或路线变化会产生新卡，不能拿旧卡的展示引用直接签发待审令牌。
  if (approved && mode !== 'inherit' && !readSlot(target)) return loadTarget(config, root, workItemPath, args, restore, 'fresh');
  return target;
}

/** 从原型路径读取当前 HTML 并生成实际可玩的卡片内容。 */
function readPlaytestHtml(root, file) {
  const path = requireFile(root, file, '可玩 HTML 原型');
  const bytes = readFileSync(repoPath(root, path).absolute);
  return { ref: { path }, html: gamePlaytestHtml(path, bytes) };
}

/** 阶段 4 风格审阅与全局数据使用独立决定，数据返工保留原审批目录。 */
function projectReviewRoot(work, stage) {
  return (stage === 4 && work.foundationStyleReviewRoot) || work.evidenceRoot;
}

/** 校验当前稿件、适用的原型或模板，以及工作项修订号。 */
function readSlot(target) {
  const slot = readReviewSlot(target.root, target.location);
  if (slot === undefined) return null;
  if (slot?.schemaVersion !== VERSION || typeof slot.generation !== 'string') throw new WorkflowError('审阅状态无效');
  // 路线草稿依赖当前选项及受影响章节。显式刷新时由原卡迁移仍然有效的选择。
  const plan = target.variant.routePlan;
  const draft = slot.routeDraft;
  if (plan && (!isDeepStrictEqual(draft?.bindings, plan.bindings)
    || draft?.blockText !== plan.previousBlock)) return null;
  return slot.workItemId === target.workItemId && slot.projectId === target.projectId && slot.stack === target.stack
    && slot.revision === target.revision && sameRef(slot[target.refField], target.ref)
    && sameRef(slot.prototypeRef, target.prototypeRef) && sameBasis(slot.basis, target.variant.basis) ? slot : null;
}

/** 将令牌保存在本机用户目录，项目中的状态只保存轮次标识。 */
function tokenFile(config, token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new WorkflowError('审阅令牌格式无效');
  const configured = process.env[config.tokenEnv];
  const directory = configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', config.tokenDirectory);
  if (!isAbsolute(directory)) throw new WorkflowError('审阅令牌目录必须为绝对路径');
  const root = configured === undefined ? homedir() : dirname(resolve(directory));
  const path = relative(root, join(directory, `${token}.json`)).replaceAll('\\', '/');
  return { root, path: repoPath(root, path, '审阅令牌').relative };
}

/** 真实选择决定确认文本。视角的首项是主视角，其他选中项及其参数来自逐项核对后的详情。 */
function choiceText(variant, decision, selectedId, detailText) {
  if (variant.options && decision === 'APPROVED') {
    const option = variant.options.find(({ id }) => id === selectedId);
    const label = variant.optionLabel ?? '盈利模式';
    if (!option) throw new WorkflowError(`请先选择有效的${label}`);
    return [`确认${label}：${option.label}`, detailText].filter(Boolean).join('\n');
  }
  if (selectedId !== undefined) throw new WorkflowError(`此决定不接受${variant.optionLabel ?? '盈利模式'}选项`);
  if (variant.routePlan && detailText) {
    const label = decision === 'ROUTES_SELECTED' ? '已选择技术路线，待同步方案' : variant.confirmText;
    return `${label}（${detailText}）`;
  }
  return variant.confirmText;
}

/** 在提交和回读使用同一套校验，确认补充内容只能随支持它的选项写入决定。 */
function readSelectionDetails(config, variant, source) {
  const { decision, selectedId, selectionDetails } = source;
  if (selectionDetails !== undefined && !config.selectionDetails) throw new WorkflowError('此审阅不接受补充选择内容');
  return config.selectionDetails?.normalize(selectionDetails, { decision, selectedId, variant });
}

/** 读取决定时复核路径及归属。换稿迁移选择不能信任活动槽中没有凭据的批准声明。 */
function storedProjectDecision(root, slot) {
  if (!slot?.decisionRef) return;
  const { path } = slot.decisionRef;
  const file = requireFile(root, path, '卡片审阅决定');
  const bytes = readFileSync(repoPath(root, file).absolute);
  const record = JSON.parse(bytes);
  if (record.generation !== slot.generation || record.workItemId !== slot.workItemId
    || record.projectId !== slot.projectId || record.stack !== slot.stack || !sameBasis(record.basis, slot.basis)
    || !sameRef(record.targetRef, slot.prototypeRef ?? slot.conceptRef ?? slot.reviewRef)
    || !sameRef(record.reviewRef, slot.prototypeRef ? slot.reviewRef : undefined)
    || !isProjectDecision(record) || !isReviewDecisionIdentity(record)) {
    throw new WorkflowError('卡片审阅决定与当前稿件或原型不匹配');
  }
  return record;
}

/** 返回与当前轮次及实际工件绑定的用户决定。 */
function panelState(config, target, slot, token, record = storedProjectDecision(target.root, slot)) {
  const routes = routeReviewPanel(target, slot, record);
  const choices = target.variant.choices;
  const text = choices?.displayText ?? routes?.reviewText ?? target.text;
  const globalFields = target.variant.globalFields;
  const sections = markdownReviewSections(text, globalFields);
  const reviewOverview = sections?.reviewOverview ?? text;
  const overviewEntities = globalFields && reviewOverview.includes(globalFields.linkText) ? globalFields.entities : undefined;
  const value = { title: target.title, ...config.present(target), ...routes, ...sections,
    ...(choices && { choiceGroups: choices.groups, reviewOverview }),
    projectPath: target.root, workItemPath: target.workItemPath,
    ...(target.reviewDiagram && { reviewDiagram: target.reviewDiagram }),
    ...(overviewEntities?.length && { globalEntities: overviewEntities }),
    reviewBodyHtml: sections?.reviewBodyHtml ?? renderWorkshopMarkdown(reviewOverview),
    decision: 'PENDING', ...(token ? { token, reviewVersion: slot?.generation } : {}) };
  const impact = projectReviewImpact(config.stage, slot, record, target.impactWork);
  if (impact) value.impactPlan = impact;
  if (!record) return value;
  if (target.ref.inline) checkedInlineText(target.ref, record.inlineText);
  const details = readSelectionDetails(config, target.variant, record);
  const { choiceAnswers, summary } = checkedReviewChoices(choices, record.decision, record.choiceAnswers);
  const detailText = details && config.selectionDetails.describe(details, target.variant.camera);
  const approvedText = [choiceText(target.variant, record.decision, record.selectedId, detailText), summary]
    .filter(Boolean).join('\n');
  if (record.schemaVersion !== VERSION || record.stage !== config.stage || record.kind !== target.variant.kind
    || !sameRef(record.targetRef, target.prototypeRef ?? target.ref)
    || !sameRef(record.reviewRef, target.prototypeRef ? target.ref : undefined)
    || (record.decision === 'REJECTED' ? !record.userText?.trim() : record.userText !== approvedText)) {
    throw new WorkflowError('卡片审阅决定与当前稿件或原型不匹配');
  }
  const { decision, targetRef, userMessageRef, userText, reviewRef, selectedId } = record;
  const decisionRef = slot.decisionRef;
  const decisionSource = reviewDecisionSource(userMessageRef);
  const approval = { decision, targetRef, userMessageRef, decisionSource, userText, cardDecisionRef: decisionRef,
    ...(target.variant.client && details && { selectionDetails: details }),
    ...(reviewRef ? { reviewRef } : {}), ...(selectedId ? { selectedId } : {}) };
  return { ...value, decision, userMessageRef, decisionSource, decisionRef, ...(selectedId ? { selectedId } : {}),
    ...(choiceAnswers && { choiceAnswers }),
    ...(record.inheritedFrom && { inheritedFrom: record.inheritedFrom }),
    ...(record.routeSelectionRef && { routeSelectionRef: record.routeSelectionRef }),
    ...(config.stage === 3 && record.deletionPlans?.length ? { deletionPlans: record.deletionPlans } : {}),
    ...(details ? { selectionDetails: details } : {}),
    ...(decision === 'APPROVED' ? { approval } : decision === 'REJECTED' ? { feedback: userText } : {}) };
}

/** 共用审阅卡仅绑定项目工作项，具体审阅类型由各阶段校验。 */
export function acceptsProjectReview(work) {
  return work?.workItemType === 'PROJECT';
}

/** 非游戏技术方案继续沿用负责人确认的完整 PRD 版本。 */
export function frozenPrdDecision(repo, work) {
  const ref = currentProductReview(work, STAGES[1])?.projectReviewRef;
  if (!ref) throw new WorkflowError('技术方案须以已确认的 PRD 为依据');
  // 阶段门统一核验签署身份、前置分组决定和当前正文，历史流程图不再参与技术方案准入。
  if (!inspectProductStage(repo, work, 2)) throw new WorkflowError('已确认的 PRD 或盈利模式依据已变化');
  const { ref: actual, text } = reviewFile(repo, ref.path, 'PRD 末项决定', true);
  if (!sameRef(ref, actual)) throw new WorkflowError('已确认的 PRD 决定已变化');
  const decision = JSON.parse(text);
  const prdRef = decision.reviewRef ?? decision.targetRef;
  if (!sameRef(prdRef, reviewFile(repo, prdRef?.path, '已确认的 PRD').ref)) {
    throw new WorkflowError('已确认的 PRD 内容已变化');
  }
  return ref;
}

/** 非游戏项目只凭当前轮次实际通过的整卡推进前三个阶段。 */
export async function advanceProjectReviewStage(repo, { workItemPath, decisionRef, grillingRef, grillingAfterUserMessageRef }, signal) {
  if (typeof decisionRef?.path !== 'string') {
    throw new WorkflowError('阶段推进须提供有效的审阅决定引用');
  }
  const root = projectRoot(repo);
  const source = repoPath(root, workItemPath, '工作项路径').relative;
  return withWorkLock(root, source, async () => {
    signal?.throwIfAborted();
    const work = loadWork(root, source);
    if (!acceptsProjectReview(work) || isGameProject(work)) throw new WorkflowError('该入口用于非游戏项目的产品与技术方案');
    const accepted = STAGES.slice(0, 3).some((stage) => sameRef(currentProductReview(work, stage)?.projectReviewRef, decisionRef));
    if (accepted) return { stageId: work.stageId, state: work.globalState, changed: false };
    const phase = STAGES.indexOf(work.stageId);
    if (phase < 0 || phase > 2 || !['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW'].includes(work.globalState)) {
      throw new WorkflowError('当前工作项尚不能推进产品阶段');
    }
    if (phase === 2) frozenPrdDecision(root, work);
    // 只复验已经登记的上游阶段，允许有明确阶段入口的既有项目直接进入。
    for (let index = 0; index < phase; index += 1) {
      if (currentProductReview(work, STAGES[index])
        && !inspectProductStage(root, work, index + 1)) throw new WorkflowError(`阶段 ${index + 1} 已确认的来源已变化，请重新确认`);
    }
    const kind = [undefined, PRD_FINAL_REVIEW, 'technical-plan'][phase];
    const decision = listProjectWorkshopReviewResults(root, source, work).find((row) => row.phaseId === work.stageId
      && (row.kind === kind || (phase === 0 && row.kind === 'critical-decisions')) && row.decision === 'APPROVED'
      && row.currentDecision && sameRef(row.reviewRef, decisionRef));
    if (!decision) throw new WorkflowError('缺少当前轮次已通过的审阅决定');
    // 用户可能在批准末组后重开创意，登记 PRD 时再核对一次当前选择。
    if (phase === 1) assertIdeaSelection(root, work, listProjectWorkshopReviewResults(root, source, work), decision.productPath);
    if (phase === 0) {
      const approvals = productConceptApprovals(root, work, decision.reviewRef);
      assertProjectGrilling(root, work, { grillingRef, grillingAfterUserMessageRef, ...approvals });
    }
    const from = work.globalState;
    const projectReviewStage = work.stageId;
    work.stageId = phase < 2 ? STAGES[phase + 1] : work.stageId;
    work.globalState = phase < 2 ? 'INTAKE' : 'COMPLETE';
    work.revision += 1;
    work.transitionHistory ??= [];
    work.transitionHistory.push({ from, to: work.globalState, revision: work.revision, projectReviewStage,
      projectReviewRef: decision.reviewRef, ...(phase === 0 && { grillingRef, grillingAfterUserMessageRef }) });
    // 先用待写入的完整迁移记录复核阶段 3，保证当前冻结与阶段 4 再次绑定使用同一门禁。
    if (phase === 2 && !inspectProductStage(root, work, 3)) {
      throw new WorkflowError('阶段 3 技术方案、技术路线或上游审阅依据不一致，不能冻结');
    }
    await atomicWriteJson(root, source, work);
    if (phase < 2) await reconcileReviewStage(root, source, work, signal);
    return { stageId: work.stageId, state: work.globalState, changed: true,
      ...progressCleanup(root, source, work, projectReviewStage) };
  }, { name: 'advanceProjectReviewStage', signal });
}

/** 同一份材料的多次查看共用代次，归档不依赖可能被后续清理的决定文件。 */
async function archiveProjectPanel(config, target, slot, panel, viewOnly = false, inheritedVersion) {
  const historyId = await recordWorkshopHistory(target.root, {
    workItemPath: target.workItemPath, kind: target.variant.kind ?? 'concept', title: target.variant.label,
    stageId: STAGES[config.stage - 1], version: slot.generation, snapshot: panel, viewOnly, inheritedVersion,
    changes: panel.technicalRoutes ? (panel.decision === 'PENDING' ? undefined
      : { ...panel.selectionDetails, ...(panel.deletionPlans && { deletionPlans: panel.deletionPlans }) })
      : panel.choiceAnswers ?? panel.selectionDetails ?? panel.deletionPlans,
  });
  return viewOnly ? { ...panel, historyId } : panel;
}

/** 当前稿件已获决定时直接显示结果，稿件变化后登记新的审阅轮次。 */
async function show(config, root, workItemPath, args, signal) {
  return withWorkLock(root, workItemPath, async () => {
    signal?.throwIfAborted();
    // 在工作项锁内复核入口及上游依赖。所有材料通过原送审校验后才允许写入回退。
    const recheck = args.recheck && prepareRecheck(root, workItemPath, loadWork(root, workItemPath),
      args.recheck, listProjectWorkshopReviewResults, config.show);
    if (recheck?.nextWork) {
      // 未改的同组决定先恢复轮次。后续材料、令牌或写入失败时连同工作项一起回滚。
      const work = loadWork(root, workItemPath);
      const retained = recheck.rows.filter(row => row.decision === 'APPROVED' && row.id !== args.recheck.id);
      const writes = planProjectSlotWrites(root, workItemPath, work, retained, new Set(), recheck.nextWork);
      writes.push({ path: workItemPath, value: recheck.nextWork });
      return commitReviewWrites(root, [{ writes }], () => presentLocked(config, root, workItemPath, recheck.args, signal, true));
    }
    return presentLocked(config, root, workItemPath, recheck?.args ?? args, signal, Boolean(recheck));
  }, { name: config.show, signal });
}

/** 由阶段提交与重审共用相同的锁内入口。自动复核只能沿用，不能签发待审令牌。 */
async function presentLocked(config, root, workItemPath, args, signal, recheck, reuseOnly = false) {
  // 项目卡的正文、图源和前置决定常共用证据目录。只复用同步读稿期间的路径，不跨越后续槽写入。
  const mode = recheck ? 'fresh' : reuseOnly ? 'inherit' : undefined;
  const target = withInspectionPaths(() => loadTarget(config, root, workItemPath, args, Boolean(args.reopenGeneration || recheck || reuseOnly), mode));
  let slot = recheck ? undefined : readSlot(target);
  if (reuseOnly && slot) return;
  // 退回后的下一次显式送审创建新轮次，旧提交令牌不能用于新稿。
  if (!args.reopenGeneration && slot?.decisionRef && storedProjectDecision(root, slot)?.decision === 'REJECTED') slot = undefined;
  // 只允许服务端用当前槽恢复，浏览器不能提交代次或据此创建新轮次。
  if (args.reopenGeneration && (slot?.generation !== args.reopenGeneration || slot.decisionRef)) {
    throw new WorkflowError('待审材料已经变化，请刷新工坊');
  }
  if (!slot) {
    const { workItemId, projectId, stack, revision, ref, prototypeRef, variant } = target;
    const previous = readReviewSlot(root, target.location);
    slot = { schemaVersion: VERSION, workItemId, projectId, stack, revision, [config.refField]: ref,
      ...(prototypeRef ? { prototypeRef } : {}), ...(variant.basis ? { basis: variant.basis } : {}),
      ...(previous?.reviewReset ? { reviewReset: true } : {}), generation: randomUUID() };
    if (ref.inline) slot.inlineText = target.text;
    if (config.stage === 3) {
      // 先验完候选与上次确定的实现，再替换活动槽，失败时仍可回原卡继续同步。
      const prior = previous?.workItemId === workItemId && previous.projectId === projectId && previous.stack === stack
        && previous.routeDraft ? previous : undefined;
      const selection = storedProjectDecision(root, prior);
      const draft = createRouteDraft(target, prior, selection);
      if (draft) {
        slot.routeDraft = draft;
        const preview = routeReviewPanel(target, slot);
        // 只允许原确认授权的同步自动完成。撤回、显式重审和普通退回均无此授权。
        if (!reuseOnly && !recheck && !preview.routeSyncRequired.length && canApplyRouteSelection(target, prior, selection, draft)) {
          return applyRouteSelection(config, target, slot, args, prior.decisionRef, selection, signal);
        }
      }
    }
    signal?.throwIfAborted();
    // 只在普通送审中尝试继承，用户从重审入口进入时始终展示待审卡。
    if (!recheck && (previous?.inheritanceCandidate || previous?.decisionRef)) {
      const record = inheritedProjectDecision(config, target, slot, previous);
      if (record) return applyProjectInheritance(config, target, slot, args, previous, record, signal);
    }
    if (reuseOnly) return;
    await saveReviewSlot(root, target.location, slot);
  }
  if (slot.decisionRef) return archiveProjectPanel(config, target, slot, panelState(config, target, slot), true);
  // 将已核验的输入绑定到令牌，提交入口不接受任何文件路径和确认原文。
  const binding = { root, workItemPath, generation: slot.generation,
    ...(!target.ref.inline && { [config.fileField]: target.ref.path }),
    ...(target.variant.kind ? { kind: target.variant.kind } : {}),
    ...(target.prototypeRef ? { prototypePath: target.prototypeRef.path } : {}) };
  const token = await issueProjectReviewToken(binding, (value) => tokenFile(config, value));
  const panel = panelState(config, target, slot, token);
  return args.reopenGeneration ? panel : archiveProjectPanel(config, target, slot, panel, true);
}

/** 调用方已持有工作项锁。个别依赖尚未满足时保留待处理状态，不阻碍其他独立分组。 */
export async function reconcileReviewStage(root, path, work, signal) {
  await restoreUnchangedReviews(root, path, work, listProjectWorkshopReviewResults(root, path, work),
    async (config, repo, workItemPath, args) => {
      try { await presentLocked(config, repo, workItemPath, args, signal, false, true); }
      catch (error) { if (!(error instanceof WorkflowError)) throw error; }
    }, signal);
}

/** 用原轮次回读真实批准，再按本次文档与路线复核；无效候选退回普通送审。 */
function inheritedProjectDecision(config, target, slot, previous) {
  try {
    const source = projectInheritanceSource(target, previous);
    if (!source) return;
    const record = storedProjectDecision(target.root, source);
    if (record?.decision !== 'APPROVED' || (config.stage === 3 && !isDeepStrictEqual(record.selectionDetails, slot.routeDraft?.selectionDetails))) return;
    const rebound = { ...record, targetRef: target.prototypeRef ?? target.ref, ...(target.prototypeRef && { reviewRef: target.ref }),
      generation: slot.generation, basis: slot.basis, inheritedFrom: source.decisionRef };
    panelState(config, target, slot, undefined, rebound);
    if (config.stage === 3) assertTechnicalRouteApproval(target.root, record, target.text);
    return rebound;
  } catch { return; }
}

/** 只替换决定与活动槽，不改写用户已确认的文档。回读期间任一上游变化均回滚本次批量写入。 */
async function applyProjectInheritance(config, target, slot, args, previous, record, signal) {
  const { root, location, workItemPath, directory } = target;
  const tables = new Map();
  /** 写入前的活动槽和写入后的材料任一变化，都应要求重新核对。 */
  const changed = () => new WorkflowError('审阅依据已变化，请重新打开卡片');
  if (!isDeepStrictEqual(previous, readReviewSlot(root, location, tables))) throw changed();
  // 未被撤回的决定在全部引用均相同时只恢复活动轮次，保留签署身份，避免下游因换票而失效。
  const keep = previous.decisionRef && previous.revision !== slot.revision && config.stage >= 2
    && sameRef(previous.reviewRef, target.ref) && sameBasis(previous.basis, slot.basis);
  const writes = [];
  if (keep) slot = { ...previous, revision: slot.revision };
  else {
    const path = `${directory}/decision-${randomUUID()}.json`;
    slot.decisionRef = { path };
    delete slot.inlineText;
    if (slot.routeDraft) slot.routeDraft.version = record.routeDraftVersion;
    writes.push({ path, value: record });
  }
  if (location.key) tables.get(location.path)[location.key] = slot;
  else tables.set(location.path, slot);
  writes.push(...projectTableWrites(tables));
  const panel = await commitReviewWrites(root, [{ writes }], () => {
    signal?.throwIfAborted();
    const current = loadTarget(config, root, workItemPath, args, true);
    const saved = readSlot(current);
    if (saved?.generation !== slot.generation || !sameRef(saved.decisionRef, slot.decisionRef)
      || !inheritedProjectDecision(config, current, saved, previous)) throw changed();
    return panelState(config, current, saved);
  });
  if (keep) return panel;
  return archiveProjectPanel(config, target, slot, panel, true, previous.inheritanceCandidate?.generation ?? previous.generation);
}

/** 保存决定和恢复标签都核对令牌绑定的同一轮次及全部源文件。 */
function boundProjectReview(config, root, binding) {
  const target = loadTarget(config, root, binding.workItemPath, binding, true);
  const slot = readSlot(target);
  if (!slot || slot.generation !== binding.generation) {
    const scope = target.variant.staleScope ?? (target.variant.basis ? '技术方案、固定模板或轮次' : '审阅稿件、原型或轮次');
    throw new WorkflowError(`${scope}已变化，请重新打开卡片`);
  }
  return { target, slot };
}

/** 只读核实原卡绑定的轮次、稿件和决定，不重新提交、创建令牌或写入历史。 */
export function readProjectReviewSubmission(config, token, { pendingOnly = false } = {}) {
  const file = tokenFile(config, token);
  // 标签恢复会探测其他类型的令牌，不能借此重新打开已结案的实体编辑入口。
  if (pendingOnly && !existsSync(repoPath(file.root, file.path).absolute)) return undefined;
  const binding = readWorkshopReviewToken(file.root, file.path, '卡片审阅令牌');
  const { target, slot } = boundProjectReview(config, projectRoot(binding.root), binding);
  if (pendingOnly && slot.decisionRef) throw new WorkflowError('这轮审阅已经提交，请打开当前版本');
  return panelState(config, target, slot, token);
}

/** 原卡恢复和保存共用令牌及绑定校验，只有更新才需要串行化。 */
async function routeDraft(config, args, signal) {
  const { token, routeDraftVersion, selectionDetails } = args;
  if (Object.keys(args).some((key) => !['token', 'routeDraftVersion', 'selectionDetails'].includes(key))) {
    throw new WorkflowError('技术路线草稿不接受额外参数');
  }
  const file = tokenFile(config, token);
  const binding = readWorkshopReviewToken(file.root, file.path, '卡片审阅令牌');
  const root = projectRoot(binding.root);
  /** 审阅槽原子替换。写入必须在取得锁后重新加载，不能沿用排队前的版本。 */
  function currentDraft() {
    signal?.throwIfAborted();
    const { target, slot } = boundProjectReview(config, root, binding);
    if (!target.variant.routePlan) throw new WorkflowError('当前技术方案没有技术路线草稿');
    return { target, slot };
  }
  if (routeDraftVersion === undefined && selectionDetails === undefined) {
    const { target, slot } = currentDraft();
    return panelState(config, target, slot, token);
  }
  return withWorkLock(root, binding.workItemPath, async () => {
    const { target, slot } = currentDraft();
    if (slot.decisionRef) throw new WorkflowError('这轮审阅已经提交，不能覆盖原选择');
    const changed = updateRouteDraft(target, slot, args);
    const panel = panelState(config, target, slot, token);
    if (changed) await saveReviewSlot(root, target.location, slot);
    return panel;
  }, { name: config.draftTool, signal });
}

/** 同步完成后沿用原始用户凭据，另存最终文件及原路线决定引用，不能再生成一次人工确认。 */
async function applyRouteSelection(config, target, slot, args, routeSelectionRef, selection, signal) {
  const { root, workItemPath, variant, directory, ref } = target;
  if (inspectStageHistory(root, loadWork(root, workItemPath)).staleStageIds?.length) {
    throw new WorkflowError('上游审阅依据已变化，请先重新确认上游阶段');
  }
  const { userMessageRef, decisionSource, schemaVersion, stage, kind, workItemId, projectId, stack } = selection;
  const { selectionDetails } = slot.routeDraft;
  const routeDraftVersion = slot.routeDraft.version;
  const preview = prepareRouteConfirmation(target, slot, selectionDetails, 'APPROVED', routeDraftVersion);
  if (preview.decision !== 'APPROVED') throw new WorkflowError('所选路线尚未全部同步');
  const record = { schemaVersion, stage, kind, workItemId, projectId, stack, generation: slot.generation,
    targetRef: preview.routePreviewRef, basis: variant.basis, routeSelectionRef, routeSourceRef: ref,
    routeDraftVersion, routeSyncRequired: [], selectionDetails, decision: 'APPROVED', userMessageRef, decisionSource,
    userText: choiceText(variant, 'APPROVED', undefined, config.selectionDetails.describe(selectionDetails)) };
  const path = `${directory}/decision-${randomUUID()}.json`;
  const current = await commitRouteApproval(config, target, slot, args, path, record, preview, signal);
  return archiveProjectPanel(config, current, slot, panelState(config, current, slot), true);
}

/** 将当前预览与确认记录一并提交。只签最终字节，避免先写决定再替换原稿。 */
async function commitRouteApproval(config, target, slot, binding, path, record, preview, signal) {
  const { root, ref, workItemPath, location } = target;
  const bytes = Buffer.from(target.variant.routePlan.bom + preview.reviewText);
  if (record.targetRef.path !== ref.path) {
    throw new WorkflowError('技术方案预览与本轮确认不匹配');
  }
  slot.reviewRef = record.targetRef;
  slot.routeDraft.blockText = preview.blockText;
  slot.decisionRef = { path };
  const writes = [{ path: ref.path, bytes, expectedBytes: target.variant.routePlan.originalBytes }, { path, value: record }, { path: location.path, value: slot }];
  return commitReviewWrites(root, [{ writes }], () => {
    signal?.throwIfAborted();
    const current = loadTarget(config, root, workItemPath, binding, true, 'fresh');
    const saved = readSlot(current);
    if (saved?.generation !== slot.generation || !sameRef(saved.decisionRef, slot.decisionRef) || !sameRef(current.ref, record.targetRef)) {
      throw new WorkflowError('技术方案、候选或相关依据已变化，请在原卡重新确认');
    }
    assertTechnicalRouteApproval(root, record, current.text);
    panelState(config, current, saved);
    return current;
  });
}

/** 轮次只结案一次，重复提交相同决定时返回已有记录。 */
async function submit(config, { token, decision, feedback, selectedId, selectionDetails, choiceAnswers, routeDraftVersion, deletionPlans }, signal) {
  if (!DECISIONS.includes(decision)) throw new WorkflowError('审阅决定无效');
  if (feedback !== undefined && (typeof feedback !== 'string' || feedback.length > MAX_FEEDBACK_LENGTH)) {
    throw new WorkflowError('修改意见须为最多 4000 字的文本');
  }
  const note = feedback?.trim();
  if (decision === 'REJECTED' && !note) throw new WorkflowError('请填写修改意见');
  if (decision === 'APPROVED' && note) throw new WorkflowError('请提交修改意见，或清空后确认');
  const file = tokenFile(config, token);
  const binding = readWorkshopReviewToken(file.root, file.path, '卡片审阅令牌');
  const root = projectRoot(binding.root);
  return withWorkLock(root, binding.workItemPath, async () => {
    signal?.throwIfAborted();
    const { target, slot } = boundProjectReview(config, root, binding);
    const details = readSelectionDetails(config, target.variant, { decision, selectedId, selectionDetails });
    const routes = config.stage === 3 && prepareRouteConfirmation(target, slot, details, decision, routeDraftVersion);
    if (routes) decision = routes.decision;
    const answers = checkedReviewChoices(target.variant.choices, decision, choiceAnswers);
    const detailText = details && config.selectionDetails.describe(details, target.variant.camera);
    const approvedText = [choiceText(target.variant, decision, selectedId, detailText), answers.summary]
      .filter(Boolean).join('\n');
    if (slot.decisionRef) {
      guardExistingChatDecision();
      const existing = panelState(config, target, slot, token);
      // 对象字段的传输顺序不改变选择，语言列表、技术路线等数组仍按用户提交顺序核对。
      if (existing.decision !== decision || existing.feedback !== (note || undefined) || existing.selectedId !== selectedId
        || !isDeepStrictEqual(existing.selectionDetails, details) || !isDeepStrictEqual(existing.choiceAnswers, answers.choiceAnswers)) {
        throw new WorkflowError('此轮已有审阅决定，与本次提交不一致。请返回阶段详情核对原决定。', 'REVIEW_DECIDED');
      }
      return archiveProjectPanel(config, target, slot, existing);
    }
    // 只校验新提交，已绑定的历史决定继续按其实际记录回读。
    if (decision !== 'REJECTED' && (config.stage === 2 || config.stage === 3)) {
      // 阅读期间上游文件也可能变化，旧卡不能在上一版依据上新增确认。
      const work = loadWork(root, binding.workItemPath);
      if (inspectStageHistory(root, work).staleStageIds?.length) {
        throw new WorkflowError('上游审阅依据已变化，请先重新确认上游阶段');
      }
    }
    config.validateSubmission?.({ decision, selectedId, selectionDetails: details, variant: target.variant });
    const { workItemId, projectId, stack, variant, ref, prototypeRef } = target;
    const approveRoutes = routes && decision === 'APPROVED';
    const record = { schemaVersion: VERSION, stage: config.stage, ...(variant.kind ? { kind: variant.kind } : {}),
      workItemId, projectId, stack, generation: slot.generation, targetRef: approveRoutes ? routes.routePreviewRef : prototypeRef ?? ref,
      ...(ref.inline && { inlineText: target.text }),
      ...(prototypeRef ? { reviewRef: ref } : {}), ...(variant.basis ? { basis: variant.basis } : {}), ...(selectedId ? { selectedId } : {}),
      ...(details ? { selectionDetails: details } : {}),
      ...(answers.choiceAnswers && { choiceAnswers: answers.choiceAnswers }),
      ...(routes && { routeSourceRef: ref, routeDraftVersion, routeSyncRequired: routes.routeSyncRequired }),
      ...(decision === 'ROUTES_SELECTED' && { routeSyncScope: routeSyncScope(variant.routePlan) }),
      ...(config.stage === 3 && decision === 'REJECTED' && deletionPlans?.length ? { deletionPlans } : {}),
      decision, ...newReviewDecisionIdentity(), userText: decision === 'REJECTED' ? note : approvedText };
    markReviewPhase('validateMs');
    const path = `${target.directory}/decision-${randomUUID()}.json`;
    let current;
    if (approveRoutes) {
      current = await commitRouteApproval(config, target, slot, binding, path, record, routes, signal);
    } else {
      await atomicWriteJson(root, path, record);
      signal?.throwIfAborted();
      // 绑定决定前再次读取所有审阅依据，避免保存期间被替换的文件沿用旧确认。
      current = loadTarget(config, root, binding.workItemPath, binding, true);
      if (!sameRef(current.ref, target.ref) || readSlot(current)?.generation !== slot.generation) throw new WorkflowError('审阅依据已变化，请重新打开卡片');
      slot.decisionRef = { path };
      delete slot.inlineText;
      await saveReviewSlot(root, target.location, slot);
    }
    markReviewPhase('saveMs');
    const state = await archiveProjectPanel(config, current, slot, panelState(config, current, slot, token));
    if (decision === 'APPROVED' && (config.stage === 2 || (config.stage === 1 && !variant.kind))) {
      await reconcileReviewStage(root, binding.workItemPath, loadWork(root, binding.workItemPath), signal);
    }
    markReviewPhase('historyMs');
    // 先登记历史再交付，跨目录的引用检查不占用本轮提交的工作项锁。
    if (decision === 'APPROVED') scheduleReviewCleanup({ family: 'project', repo: root, workItemPath: binding.workItemPath,
      currentRef: slot.decisionRef, location: target.location, previousRoot: current.previousRoot,
      stage: config.stage, kind: variant.kind, workItemId, projectId, stack });
    return state;
  }, { name: config.submit, signal });
}

/** 按配置调用阶段工具，读取路径不创建锁、令牌或审阅文件。 */
export function callProjectReviewTool(config, repo, name, args, signal) {
  if (config.draftTool && name === config.draftTool) return routeDraft(config, args, signal);
  if (name === config.submit) return submit(config, args, signal);
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, '工作项路径').relative;
  if (name === config.show && config.beforeProposal && !args.recheck && args[config.fileField] === undefined) {
    reviewWork(config, root, workItemPath);
    return config.beforeProposal(root, workItemPath);
  }
  if (name === config.show) return show(config, root, workItemPath, args, signal);
  if (name === config.read) {
    const target = loadTarget({ ...config, readOnly: true }, root, workItemPath, args, true);
    return panelState(config, target, readSlot(target));
  }
  throw new WorkflowError('未知项目审阅工具');
}
