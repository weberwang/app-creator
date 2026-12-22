import { STAGES, GAME_STACKS } from './constants.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { assertProjectReady, currentProductReview } from './product-stage-gates.mjs';
import { productionIdentity } from './production-scope.mjs';
import { getWorkSource } from './work-source.mjs';

/** 只汇总同一批准版本。项目引用是决定链的身份，不能当成工作项文件的字节摘要。 */
function sameProject(repo, work, candidate) {
  const source = work.productProjectRef ?? work.gameProjectRef;
  const ref = candidate.productProjectRef ?? candidate.gameProjectRef;
  if (!source || !ref) return !source && !ref;
  return ref.sha256 === source.sha256 && fileIdentityKey(repo, ref.path) === fileIdentityKey(repo, source.path);
}

/** 冻结原稿保持只读，按实际生效的工作项和批次生成可追溯的文档增补清单。 */
export function currentRequirements(repo, workItem, loadWork, verifyFoundation) {
  const work = loadWork(repo, workItem);
  if (work.stageId !== 'scene-production' || !(work.moduleStage || work.visual?.stage)
    || work.workflowMode === 'light' || work.visual?.designIntent === 'proposal') throw new WorkflowError('请指定阶段 5 正式模块工作项');
  let foundation;
  assertProjectReady(repo, work, (root, source) => {
    verifyFoundation(root, source);
    foundation = { path: getWorkSource(source), globalDataRef: source.globalDataRef, foundationVisualRef: source.foundationVisualRef };
  });
  const projectRef = work.productProjectRef ?? work.gameProjectRef;
  const project = projectRef && readJson(repo, projectRef.path, '项目原稿');
  const game = GAME_STACKS.includes(work.stack);
  const stages = project && STAGES.slice(0, 3).map((stage, index) => ({
    stage: index + 1, ref: game ? project.gameStageRefs[index + 1] : currentProductReview(project, stage)?.projectReviewRef,
  }));
  const sources = projectWorkItems(repo, work, ['MODULE', 'PAGE', 'DISPLAY_LAYER', 'SCENE']);
  const self = fileIdentityKey(repo, workItem);
  const modules = [];
  const documents = { [game ? 'GDD' : 'PRD']: [], dataDictionary: [], design: [], engineering: [] };
  // 不混合其他架构或把新批次的未验收提议当作有效范围。不同工作项的同名对象分别保留身份。
  for (const { path, work: candidate } of [{ path: workItem, work }, ...sources.filter(item => fileIdentityKey(repo, item.path) !== self)]) {
    if (!sameProject(repo, work, candidate) || (!candidate.moduleChanges && candidate !== work)) continue;
    const source = candidate === work ? work : loadWork(repo, path);
    const effective = (source.moduleChanges ?? []).filter(row => row.status === 'effective');
    if (!effective.length && source !== work) continue;
    const modulePlanRef = source.visual?.modulePlanRef ?? source.modulePlanRef;
    if (modulePlanRef && source.modulePlanDecisionRef) productionIdentity(repo, modulePlanRef, '已确认模块方案');
    const identity = { workItemPath: path, workItemId: source.workItemId, batchId: source.productionBatchId };
    modules.push({ ...identity, ...(source.modulePlanDecisionRef && { modulePlanRef, decisionRef: source.modulePlanDecisionRef }),
      pending: source.moduleChanges?.filter(row => row.status === 'pending').length ?? 0 });
    for (const row of effective) {
      const key = ['private-data', 'shared-add'].includes(row.kind) ? 'dataDictionary'
        : row.phase === 'V2' ? 'design' : row.phase === 'V3' ? 'engineering' : game ? 'GDD' : 'PRD';
      documents[key].push({ ...identity, ...row });
    }
  }
  return { status: 'PASS', stage: work.stageId + '/' + work.globalState, changed: false, blocking: [], next: [],
    metadata: { projectId: work.projectId, stack: work.stack,
    baseline: { projectRef, stages, foundation }, modules, documents } };
}
