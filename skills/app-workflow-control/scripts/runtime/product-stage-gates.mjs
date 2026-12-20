import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { projectWorkItems, registeredProjects } from './project-presence.mjs';
import { bindMonetizationSource, bindWorkSource } from './work-source.mjs';
import { isStandardFoundation } from './foundation-handoff.mjs';
import { checkedInlineText } from './project-review-storage.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { assertProjectGrilling } from './project-grilling.mjs';
import { GAME_STACKS, STAGES, STAGE2_MONETIZATION_OPTIONS, VERSION } from './constants.mjs';
import { fileIdentityKey, repoPath, WorkflowError } from './io.mjs';
import { assertProjectReviewDiagram } from './project-review-diagram.mjs';
import { PRD_FINAL_REVIEW, productFinalSections, productMonetizationScope, productReviewSource } from './product-spec-review.mjs';
import { assertGameProjectReady } from './game-project.mjs';
import { assertTechnicalRouteApproval } from './stage3-technical-routes.mjs';
import { checkedLanguageDecision } from './stage2-languages.mjs';

/** 读取并核验正式决定或文档的原始字节。 */
function checkedFile(repo, ref) {
  if (!ref || typeof ref.path !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError('阶段依据缺少有效摘要');
  const file = repoPath(repo, ref.path, '阶段依据').absolute;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024) throw new WorkflowError('阶段依据不是有效文件');
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== ref.sha256) throw new WorkflowError('阶段依据已变化');
  return bytes.toString('utf8');
}

/** 决定须绑定同一个项目及用户实际确认的轮次。 */
function checkedDecision(repo, work, ref, stage, kind) {
  const decision = JSON.parse(checkedFile(repo, ref));
  // 非游戏最终立项可能采用修订整卡，只有双章节决定能替代初稿作为下游依据。
  const merged = stage === 1 && kind === undefined && decision.kind === 'critical-decisions' && decision.basis?.revisedConcept === true;
  if (decision.schemaVersion !== VERSION || decision.stage !== stage || (decision.kind !== kind && !merged)
    || decision.workItemId !== work.workItemId || decision.projectId !== work.projectId || decision.stack !== work.stack
    || decision.decision !== 'APPROVED' || !isReviewDecisionIdentity(decision)) {
    throw new WorkflowError('阶段确认不属于当前项目');
  }
  return decision;
}

/** 复核最终构想绑定的初次决定，Grilling 仍指向最初的确认，不能由终卡代替真实答复。 */
export function productConceptApprovals(repo, work, ref, record = checkedDecision(repo, work, ref, 1)) {
  if (!record.kind) return { approval: { ...record, cardDecisionRef: ref } };
  const initialRef = record.basis.initialDecisionRef;
  const initial = checkedDecision(repo, work, initialRef, 1);
  if (initial.kind) throw new WorkflowError('立项变更复核必须绑定初次构想决定');
  if (initial.targetRef?.inline) checkedInlineText(initial.targetRef, initial.inlineText);
  else checkedFile(repo, initial.targetRef);
  assertProjectReviewDiagram(repo, initial.basis?.reviewDiagram);
  return { approval: { ...initial, cardDecisionRef: initialRef }, finalApproval: { ...record, cardDecisionRef: ref } };
}

/** 只取最近一次阶段重置之后的决定，历史记录保留在工作项中供追溯。 */
export function currentProductReview(work, stage) {
  const last = work.transitionHistory?.findLast((row) => row.projectReviewStage === stage || row.resetProductStages?.includes(stage));
  return last?.projectReviewStage === stage ? last : undefined;
}

/** 核验已提交的阶段决定以及其完整来源，缺失或失效时返回假。 */
export function inspectProductStage(repo, work, number) {
  return inspectStage(repo, work, number, new Map());
}

/** 同一次检查复用前序阶段结论，避免重复读取相同证据。 */
function inspectStage(repo, work, number, cache) {
  if (cache.has(number)) return cache.get(number);
  const valid = inspectStageUnchecked(repo, work, number, cache);
  cache.set(number, valid);
  return valid;
}

/** 按决定链验证指定阶段。 */
function inspectStageUnchecked(repo, work, number, cache) {
  try {
    const stage = STAGES[number - 1];
    const ref = currentProductReview(work, stage)?.projectReviewRef;
    if (!ref || ![1, 2, 3].includes(number)) return false;
    const kind = [undefined, PRD_FINAL_REVIEW, 'technical-plan'][number - 1];
    const record = checkedDecision(repo, work, ref, number, kind);
    if (number === 1) assertProjectGrilling(repo, work, { ...currentProductReview(work, stage), ...productConceptApprovals(repo, work, ref, record) });
    // 选用交互原型时决定同时引用原型与 PRD，任一内容变化都使最终确认失效。
    const productRef = number === 2 && record.reviewRef ? record.reviewRef : record.targetRef;
    if (number === 2 && record.reviewRef) checkedFile(repo, record.targetRef);
    const text = number === 1 && record.targetRef?.inline
      ? checkedInlineText(record.targetRef, record.inlineText) : checkedFile(repo, productRef);
    assertProjectReviewDiagram(repo, record.basis?.reviewDiagram);
    if (record.basis?.globalDataDraftRef) checkedFile(repo, record.basis.globalDataDraftRef);
    if (number === 2) {
      // 盈利说明与 PRD 可独立修改，冻结后仍需核对原始方案及各章节所依据的同一次选择。
      const choiceRef = record.basis?.monetizationRef;
      const choice = checkedDecision(repo, work, choiceRef, 2, 'monetization');
      assertProjectReviewDiagram(repo, choice.basis?.reviewDiagram);
      if (!STAGE2_MONETIZATION_OPTIONS.some(({ id }) => id === choice.selectedId)) return false;
      const selectionDetails = checkedLanguageDecision(choice);
      if (choice.targetRef?.inline) checkedInlineText(choice.targetRef, choice.inlineText);
      else checkedFile(repo, choice.targetRef);
      // 前两组绑定各自章节，末组绑定整份定稿和前置决定。
      for (const sectionKind of Object.keys(productFinalSections(PRD_FINAL_REVIEW))) {
        const section = checkedDecision(repo, work, record.basis?.sectionDecisions?.[sectionKind], 2, sectionKind);
        const basis = section.basis?.monetizationRef;
        if (basis?.path !== choiceRef.path || basis?.sha256 !== choiceRef.sha256) return false;
        const actual = productReviewSource(sectionKind, text, productRef).ref;
        if (section.targetRef?.path !== actual.path || section.targetRef?.sha256 !== actual.sha256) return false;
        assertProjectReviewDiagram(repo, section.basis?.reviewDiagram);
      }
      // 仅在整份 PRD 与前置分组都匹配后，交给本次模块初始化使用。
      cache.set('channels', productMonetizationScope(PRD_FINAL_REVIEW, text, choice.selectedId));
      cache.set('monetization', choice.selectedId);
      cache.set('languages', selectionDetails?.languages ?? []);
    }
    if (number === 3) {
      assertTechnicalRouteApproval(repo, record, text);
      const prd = currentProductReview(work, STAGES[1])?.projectReviewRef;
      if (!prd || record.basis?.prdDecisionRef?.path !== prd.path || record.basis?.prdDecisionRef?.sha256 !== prd.sha256
        || !inspectStage(repo, work, 2, cache)) return false;
    }
    return true;
  } catch { return false; }
}

/** 区分已确认与来源失效的阶段，缺少记录的阶段由入口规则决定。 */
function inspectStages(repo, work, cache) {
  const completedStageIds = [];
  const staleStageIds = [];
  for (let number = 1; number <= 3; number += 1) {
    const stage = STAGES[number - 1];
    if (!currentProductReview(work, stage)) {
      // 允许直接从中间阶段进入，但 COMPLETE 必须能证明最终技术方案已经通过。
      if (number === 3 && work.globalState === 'COMPLETE' && work.stageId === stage) staleStageIds.push(stage);
      continue;
    }
    // 前序阶段失效后，下游即使保留原决定也必须重新核对。
    if (staleStageIds.length || !inspectStage(repo, work, number, cache)) staleStageIds.push(stage);
    else completedStageIds.push(stage);
  }
  return { completedStageIds, staleStageIds, monetizationId: cache.get('monetization') };
}

/** 状态查询只返回卡片必要的摘要，不允许调用方预置检查结果或跨项目共用缓存。 */
export function inspectProductProject(repo, work) {
  return inspectStages(repo, work, new Map());
}

/** 从控制器目录定位唯一匹配项目，忽略旁支损坏文件。 */
function productProjects(repo, work) {
  const projects = registeredProjects(repo, work).map(({ path, work: project }) => ({ path, project }));
  if (projects.length > 1) throw new WorkflowError('同项目同技术栈存在多个 PROJECT，请先明确唯一项目');
  return projects;
}

/** 阶段决定和 Grilling 决定共同标识产品基线，状态变化不会覆盖原始引用。 */
function productDigest(project) {
  const first = currentProductReview(project, STAGES[0]);
  const basis = STAGES.slice(0, 3).map((stage) => currentProductReview(project, stage)?.projectReviewRef ?? null);
  return createHash('sha256').update(JSON.stringify([basis, first?.grillingRef ?? null,
    first?.grillingAfterUserMessageRef ?? null])).digest('hex');
}

/** 绑定之前和使用时均复核已完成项目的真实材料。 */
function assertCurrentProject(repo, project) {
  const cache = new Map();
  const { completedStageIds, staleStageIds, monetizationId } = inspectStages(repo, project, cache);
  if (project.stageId !== STAGES[2] || project.globalState !== 'COMPLETE') {
    throw new WorkflowError('当前项目的产品与技术方案尚未完成或确认依据已变化');
  }
  if (staleStageIds.length) throw new WorkflowError(`当前项目阶段 ${STAGES.indexOf(staleStageIds[0]) + 1} 的确认依据已变化`);
  if (!completedStageIds.includes(STAGES[2])) throw new WorkflowError('当前项目缺少已经确认的技术方案');
  return { monetizationId, channels: cache.get('channels'), languages: cache.get('languages') };
}

/** 初始化生产工作项时冻结本项目的产品基线。 */
export function bindProductProject(repo, work) {
  if (GAME_STACKS.includes(work.stack) || work.workItemType === 'PROJECT') return;
  const found = productProjects(repo, work)[0];
  if (!found) return;
  const { monetizationId, channels, languages } = assertCurrentProject(repo, found.project);
  work.productProjectRef = { path: found.path, sha256: productDigest(found.project) };
  bindMonetizationSource(work.productProjectRef, monetizationId, channels, languages);
}

/** 已登记项目的后续工作须绑定且持续复验同一产品基线。 */
export function assertProductProjectReady(repo, work) {
  if (GAME_STACKS.includes(work.stack) || work.workItemType === 'PROJECT') return;
  if (work.workItemType === 'RELEASE' && work.releaseIntent === 'prepare') return;
  const found = productProjects(repo, work)[0];
  if (!found) {
    if (work.productProjectRef) throw new WorkflowError('已绑定的产品项目不存在');
    return;
  }
  const { monetizationId, channels, languages } = assertCurrentProject(repo, found.project);
  const ref = work.productProjectRef;
  if (!ref?.path || fileIdentityKey(repo, ref.path) !== fileIdentityKey(repo, found.path)
    || ref.sha256 !== productDigest(found.project)) {
    throw new WorkflowError('当前工作项未绑定有效的产品与技术方案基线，请用 rebind-upstream 重新绑定', 'UPSTREAM_CHANGED');
  }
  bindMonetizationSource(ref, monetizationId, channels, languages);
}

/** 按技术栈统一核验生产工作项所依赖的项目基线。 */
export function assertProjectReady(repo, work, verifyFoundation) {
  if (GAME_STACKS.includes(work.stack)) return assertGameProjectReady(repo, work, verifyFoundation);
  assertProductProjectReady(repo, work);
  // 立项后的正式模块须由同一版基础工程交接。独立增量、设计提案和本地轻量修复不增加生产依赖。
  if (!work.productProjectRef || work.stageId !== 'scene-production' || work.workflowMode === 'light'
    || work.visual?.designIntent === 'proposal') return;
  const candidates = projectWorkItems(repo, work, ['FOUNDATION']).filter(({ work: source }) =>
    isStandardFoundation(source) && source.globalState === 'COMPLETE'
    && source.productProjectRef?.sha256 === work.productProjectRef.sha256
    && fileIdentityKey(repo, source.productProjectRef.path) === fileIdentityKey(repo, work.productProjectRef.path));
  if (!candidates.length) throw new WorkflowError('先完成同一产品与技术方案的阶段 4 基础工程');
  if (typeof verifyFoundation !== 'function') throw new WorkflowError('阶段 4 缺少基础工程复验能力');
  let failure;
  for (const { path, work: source } of candidates) {
    try { verifyFoundation(repo, bindWorkSource(source, path)); return; }
    catch (error) { failure = error; }
  }
  throw failure;
}
