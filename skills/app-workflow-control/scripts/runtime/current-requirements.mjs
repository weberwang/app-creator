import { STAGES, GAME_STACKS } from './constants.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { assertProjectReady, currentProductReview } from './product-stage-gates.mjs';
import { productionIdentity } from './production-scope.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { modulePlan } from './module-production.mjs';
import { samePlanRef } from './module-plan.mjs';
import { isStandardFoundation } from './foundation-handoff.mjs';
import { currentDocuments } from './current-documents.mjs';
import { sameSharedBaseline } from './module-shared-data.mjs';
import { assertModuleGlobalData } from './foundation-data.mjs';
import { currentDocumentSources, readCoverageSource } from './system-coverage.mjs';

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

/** 本轮可能多次改写同一对象。沿最早待验证行回看登记前快照，不能误用中间草案。 */
export function deliverySource(repo, source) {
  let previous = source;
  while (true) {
    let first = previous.moduleChanges?.find(row => row.status === 'pending');
    // 整批撤回时本轮 V1 引用可能已清除，按最后一次显式撤回回看登记前的交付。
    if (!first && previous.transitionHistory?.at(-1)?.moduleChangeRef && !previous.modulePlanDecisionRef && !previous.moduleIncrementRef) {
      first = previous.moduleChanges?.findLast(row => row.status === 'rejected' && row.phase === 'V1');
    }
    if (!first) return previous;
    const archive = readJson(repo, productionIdentity(repo, first.archiveRef, '模块增量归档'));
    if (archive.work?.workItemId !== source.workItemId || archive.work.revision !== first.revision - 1
      || first.revision > previous.revision) throw new WorkflowError('模块增量归档未绑定登记前版本');
    previous = bindWorkSource(archive.work, getWorkSource(source));
  }
}

/** 自动登记的方案与人工批准分开核验，只有实际登记的引用可以进入模块正文。 */
function readPlan(repo, source) {
  if (!source.modulePlanDecisionRef && !source.moduleIncrementRef) return;
  assertModuleDecision(repo, source, 'V1', 'module-plan', source.modulePlanDecisionRef);
  if (source.moduleVerificationRef) assertModuleDecision(repo, source, 'V4', 'runtime-acceptance');
  const plan = modulePlan(repo, source, { historical: true });
  // 历史方案不重跑当前布局规划，数据契约仍须核对实际提供方与字段定义。
  assertModuleGlobalData(repo, source, plan, { historical: true });
  return plan;
}

/** 工作版只保留每个对象的最后一条有效或待验证规则，撤回后自然回到交付条款。 */
function moduleInput(source, plan, rows, pending, planSource = source) {
  const identity = { workItemPath: getWorkSource(source), workItemId: source.workItemId, batchId: source.productionBatchId };
  const summary = { ...identity, pending };
  if (plan) {
    summary.modulePlanRef = planSource.visual?.modulePlanRef ?? planSource.modulePlanRef;
    if (planSource.moduleIncrementRef) summary.moduleIncrementRef = planSource.moduleIncrementRef;
    else summary.decisionRef = planSource.modulePlanDecisionRef;
  }
  if (pending && source.globalState === 'BLOCKED') summary.failure = source.blockedRecord?.reason;
  if (pending && Object.values(source.gateStatus).includes('FAIL')) summary.failure ??= source.returnRecord?.reason ?? '工程检查未通过';
  const effective = [...new Map(rows.map(row => [row.object, row])).values()];
  return { identity, summary, source, planSource, plan, effective, designSource: source };
}

/** 上游章节按明示的决定归属同步，不能只按复验发生的工程阶段分类。 */
function documentRows(product, inputs) {
  const documents = { [product]: [], dataDictionary: [], design: [], engineering: [] };
  for (const { identity, effective, summary } of inputs) {
    for (const row of effective) {
      const key = ['private-data', 'shared-add', 'shared-new', 'global-data'].includes(row.kind) ? 'dataDictionary'
        : ['product', 'goal', 'feature', 'decision', 'new-module', 'content'].includes(row.kind) ? product
        : ['architecture', 'foundation'].includes(row.kind) ? 'engineering'
        : row.phase === 'V2' ? 'design' : row.phase === 'V3' ? 'engineering' : product;
      documents[key].push({ ...identity, ...row, ...(row.status === 'pending' && summary.failure && { failure: summary.failure }) });
    }
  }
  return documents;
}

/** 冻结原稿保持只读，同一次查询从相同的项目、工作项和变更归档投影两版正文。 */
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
  const inputs = [];
  const working = [];
  const product = game ? 'GDD' : 'PRD';
  // 不混合其他架构，不同工作项的同名对象分别保留身份。
  for (const { path, work: candidate } of sources) {
    if (!formalModule(candidate) || !sameSharedBaseline(repo, work, candidate)
      || (!candidate.moduleChanges && !candidate.modulePlanDecisionRef && !candidate.moduleIncrementRef && candidate !== work)) continue;
    const source = candidate === work ? work : loadWork(repo, path);
    const rows = (source.moduleChanges ?? []).filter(row => ['pending', 'effective'].includes(row.status));
    const pending = rows.filter(row => row.status === 'pending').length;
    const previous = deliverySource(repo, source);
    const plan = readPlan(repo, previous);
    const delivered = moduleInput(previous, plan, rows.filter(row => row.status === 'effective'), 0);
    if (plan || delivered.effective.length || source === work) inputs.push(delivered);
    const nextPlan = pending && readPlan(repo, source);
    const current = pending ? moduleInput(source, nextPlan ?? plan, rows, pending, nextPlan ? source : previous) : delivered;
    // 续作尚未冻结新计划时仍能定位上一批的日常规则，不将可编辑正文复制进交付证据。
    const packPath = source.implementationPackageRef?.path ?? previous.implementationPackageRef?.path;
    if (packPath) {
      const pack = readJson(repo, packPath, '当前需求的实施包');
      if (pack.workItemId !== source.workItemId) throw new WorkflowError('当前需求的实施包不属于该工作项');
      const documents = currentDocumentSources(repo, pack.systemCoverage);
      for (const { path } of documents) readCoverageSource(repo, { path }, '当前规则文档');
      if (documents.length) current.summary.documents = documents;
    }
    // 业务变更不撤销原版视觉，差异仅以文字列示，未验收分组不得冒充定稿。
    current.designSource = previous;
    if (current.plan || rows.length || source === work) working.push(current);
    const global = plan?.dataLayer?.globalData ?? current.plan?.dataLayer?.globalData;
    if (source === work && !foundation && global) {
      foundation = currentFoundation(repo, work, loadWork, verifyFoundation, global.foundationWorkItemPath);
    }
  }
  const baseline = { projectRef, stages, foundation };
  const modules = working.map(input => input.summary);
  const documents = documentRows(product, inputs);
  const markdown = currentDocuments(repo, work, baseline, inputs, documents);
  const workingDocuments = documentRows(product, working);
  const workingMarkdown = modules.some(module => module.pending)
    ? currentDocuments(repo, work, baseline, working, workingDocuments, { working: true }) : markdown;
  return { status: 'PASS', stage: work.stageId + '/' + work.globalState, changed: false, blocking: [], next: [],
    metadata: { workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, baseline, modules,
      documents, markdown, workingDocuments, workingMarkdown } };
}
