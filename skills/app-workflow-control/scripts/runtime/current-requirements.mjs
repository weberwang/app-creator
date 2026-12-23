import { STAGES, GAME_STACKS } from './constants.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { assertProjectReady, currentProductReview } from './product-stage-gates.mjs';
import { productionIdentity } from './production-scope.mjs';
import { getWorkSource } from './work-source.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { modulePlan } from './module-production.mjs';
import { samePlanRef } from './module-plan.mjs';
import { isStandardFoundation } from './foundation-handoff.mjs';
import { currentDocuments } from './current-documents.mjs';
import { sameSharedBaseline } from './module-shared-data.mjs';
import { assertModuleGlobalData } from './foundation-data.mjs';

/** 独立增量也可明确绑定已完成的基础工程，不能按目录顺序猜测它使用哪一份。 */
function currentFoundation(repo, work, loadWork, verifyFoundation, dataSource) {
  let foundation;
  /** 同方案存在多个基础工程时，优先遵守本模块实际冻结的视觉来源。 */
  function verify(root, source) {
    if (work.foundationVisualRef && !samePlanRef(root, source.foundationVisualRef, work.foundationVisualRef)) {
      throw new WorkflowError('基础工程与当前模块的视觉冻结清单不匹配');
    }
    verifyFoundation(root, source);
    foundation = { path: getWorkSource(source), globalDataRef: source.globalDataRef, foundationVisualRef: source.foundationVisualRef };
  }
  assertProjectReady(repo, work, verify);
  if (!foundation && (work.foundationVisualRef || dataSource)) {
    const path = work.foundationVisualRef
      ? readJson(repo, productionIdentity(repo, work.foundationVisualRef, '基础视觉冻结清单')).foundationWorkItemPath : dataSource;
    const source = loadWork(repo, path);
    if (!isStandardFoundation(source) || source.globalState !== 'COMPLETE'
      || !sameSharedBaseline(repo, work, source)) throw new WorkflowError('基础视觉来源不属于当前项目的已完成基础工程');
    verify(repo, source);
  }
  return foundation;
}

/** 提案和轻量修复没有阶段 5 正式模块的批准链，不能成为当前版依据。 */
function formalModule(work) {
  return work.stageId === 'scene-production' && (work.moduleStage || work.visual?.stage)
    && work.workflowMode !== 'light' && work.visual?.designIntent !== 'proposal';
}

/** 冻结原稿保持只读，按实际生效的工作项和批次生成当前正文与可追溯的增补清单。 */
export function currentRequirements(repo, workItem, loadWork, verifyFoundation) {
  const work = loadWork(repo, workItem);
  if (!formalModule(work)) throw new WorkflowError('请指定阶段 5 正式模块工作项');
  let foundation = currentFoundation(repo, work, loadWork, verifyFoundation);
  const projectRef = work.productProjectRef ?? work.gameProjectRef;
  const project = projectRef && readJson(repo, projectRef.path, '项目原稿');
  const game = GAME_STACKS.includes(work.stack);
  const stages = project && STAGES.slice(0, 3).map((stage, index) => ({
    stage: index + 1, ref: game ? project.gameStageRefs[index + 1] : currentProductReview(project, stage)?.projectReviewRef,
  }));
  const sources = projectWorkItems(repo, work, ['MODULE', 'PAGE', 'DISPLAY_LAYER', 'SCENE']);
  const self = fileIdentityKey(repo, workItem);
  // 标准目录中的同一模块沿用登记路径，避免更换查询入口或路径写法导致正文换版。
  const current = sources.find(item => fileIdentityKey(repo, item.path) === self);
  if (current) current.work = work;
  else sources.push({ path: getWorkSource(work), work });
  sources.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const modules = [];
  const inputs = [];
  const documents = { [game ? 'GDD' : 'PRD']: [], dataDictionary: [], design: [], engineering: [] };
  // 不混合其他架构或把新批次的未验收提议当作有效范围。不同工作项的同名对象分别保留身份。
  for (const { path, work: candidate } of sources) {
    if (!formalModule(candidate) || !sameSharedBaseline(repo, work, candidate)
      || (!candidate.moduleChanges && !candidate.modulePlanDecisionRef && candidate !== work)) continue;
    const source = candidate === work ? work : loadWork(repo, path);
    const effective = (source.moduleChanges ?? []).filter(row => row.status === 'effective');
    // 新 V1 虽然可进入制作，增量仍须经 V4 验收，不能从新方案正文提前泄漏到当前版。
    const pending = (source.moduleChanges ?? []).filter(row => row.status === 'pending');
    const approved = source.modulePlanDecisionRef && !pending.some(row => row.phase === 'V1');
    if (!effective.length && !approved && source !== work) continue;
    const modulePlanRef = source.visual?.modulePlanRef ?? source.modulePlanRef;
    let plan;
    if (approved) {
      assertModuleDecision(repo, source, 'V1', 'module-plan', source.modulePlanDecisionRef);
      plan = modulePlan(repo, source, { historical: true });
      // 历史方案不用重跑当前布局规划，跨模块数据仍须复核实际提供方的批准与字段摘要。
      assertModuleGlobalData(repo, source, plan);
      if (source === work && !foundation && plan.dataLayer?.globalData) {
        foundation = currentFoundation(repo, work, loadWork, verifyFoundation, plan.dataLayer.globalData.foundationWorkItemPath);
      }
    }
    const identity = { workItemPath: path, workItemId: source.workItemId, batchId: source.productionBatchId };
    const summary = { ...identity, ...(approved && { modulePlanRef, decisionRef: source.modulePlanDecisionRef }), pending: pending.length };
    modules.push(summary);
    inputs.push({ summary, source, plan, effective });
    for (const row of effective) {
      const key = ['private-data', 'shared-add', 'shared-new'].includes(row.kind) ? 'dataDictionary'
        : row.phase === 'V2' ? 'design' : row.phase === 'V3' ? 'engineering' : game ? 'GDD' : 'PRD';
      documents[key].push({ ...identity, ...row });
    }
  }
  const baseline = { projectRef, stages, foundation };
  const markdown = currentDocuments(repo, work, baseline, inputs, documents);
  return { status: 'PASS', stage: work.stageId + '/' + work.globalState, changed: false, blocking: [], next: [],
    metadata: { workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, baseline, modules, documents, markdown } };
}
