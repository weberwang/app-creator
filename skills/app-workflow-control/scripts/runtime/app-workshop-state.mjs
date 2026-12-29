import { recordKey } from './reference-keys.mjs';
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { STAGES, STAGE_LABELS } from './constants.mjs';
import { workshopStageFiles, workshopStageStamp } from './workshop-stage-files.mjs';
import { assertActiveWorkPath } from './work-source.mjs';
import { repoPath, withInspectionPaths, WorkflowError } from './io.mjs';
import { workflowStateLabel } from './responses.mjs';
import { targetReviewProgress } from './target-review.mjs';
import { isStandardFoundation } from './foundation-handoff.mjs';
import { inspectGameProject, isGameProject } from './game-project.mjs';
import { inspectProductProject } from './product-stage-gates.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { resetTargets } from './workshop-reset-state.mjs';
import { inspectUniTask } from '../../../app-skill-runtime/unity-sdk-async.mjs';

/** 工作流八阶段的成果说明，与控制器的阶段顺序保持一致。 */
const STAGE_SUMMARIES = Object.freeze([
  '明确目标、产品方向和立项范围。',
  '梳理产品需求、核心流程与交付范围。',
  '确定技术路线、模块关系和实现方案。',
  '建立基础工程、架构与全局视觉基线。',
  '详细设计模块，完成实现与体验整合。',
  '验证模块之间的接口、状态和协作。',
  '验收完整功能及整体交付。',
  '逐平台准备发布材料、核对 SDK 和导出候选。',
]);

/** 阶段 5 的展示顺序。V0 是前置分析视图，不改变控制器 V1 至 V4 的推进与重置规则。 */
const VISUAL_DETAILS = Object.freeze({
  V0: ['生产分析', '查看需求流程，确认盈利建议并核对功能覆盖。'],
  V1: ['模块方案', '确认功能、流程、交互和验收目标。'],
  V2: ['设计与生产', '新增或修改显示物体时，先确认设计稿，再按组件组制作。'],
  V3: ['实现与验证', 'AI 集成功能、运行检查并修复失败项。'],
  V4: ['审阅与定稿', '体验实际结果，提出修改意见或确认完成。'],
});

/** 与推进共用材料校验。只标记已提交的阶段，合法中途进入的项目不补造历史。 */
export function inspectStageHistory(repo, work) {
  if (work.workItemType !== 'PROJECT') return { completedStageIds: [] };
  if (!isGameProject(work)) return inspectProductProject(repo, work);
  const count = work.globalState === 'COMPLETE' ? 3 : STAGES.indexOf(work.stageId);
  const { completedStageIds } = inspectGameProject(repo, work);
  const staleStageIds = STAGES.slice(completedStageIds.length, count);
  return { completedStageIds, ...(staleStageIds.length && { staleStageIds }) };
}

/** 只接受原卡在服务端已验证的目录；自定义工作项每次都要重新检查路径边界。 */
export function readWorkshopStageStamp(dashboard) {
  const repo = dashboard.project.path;
  const selectedPath = dashboard.selection === 'selected' ? repoPath(repo, dashboard.current.path, '工作项路径').relative : null;
  return withInspectionPaths(() => workshopStageStamp(repo, workshopStageFiles(repo, selectedPath, [], true)));
}

/** 只解析已交稿工作项的收据。总览不解码图片，提交仍须通过整批文件核验。 */
function designReviewState(repo, work) {
  if (work.visual?.stage !== 'V2' || !work.visual.targetProgressRef || !['PROPOSAL', 'REVIEW'].includes(work.globalState)) return;
  try {
    return targetReviewProgress(repo, work)?.decision;
  } catch {
    return 'INVALID';
  }
}

/** 阶段目录只排工作项，当前页和全局进度再核对相应的 V2.1 回执。 */
export function workshopDesignStatus(repo, work) {
  const decision = designReviewState(repo, work);
  const label = { PENDING: '设计稿待确认', REJECTED: '设计稿待修改', INVALID: '设计稿依据待核对' }[decision];
  return { label, pending: decision === 'PENDING' };
}

// 工作项原文仅在同次总览生成入口时复用，不写入给浏览器的快照。
const directorySources = new WeakMap();

/** 限制原文复用在当前条目对象内，不能按客户端传回的 ID 查询目录缓存。 */
export function workshopDirectorySource(item) {
  return directorySources.get(item);
}

/** 显式路径也走控制器相同的项目边界检查。 */
function itemSnapshot(repo, path, { file, work }, directory) {
  const target = repoPath(repo, path, '工作项路径');
  if (!target.relative.toLowerCase().endsWith('.json')) throw new WorkflowError('工作项路径必须指向 JSON 文件');
  if (!file || file.isSymbolicLink() || !file.isFile()) throw new WorkflowError('工作项不是普通文件');
  if (!work) throw new WorkflowError('工作项无法读取或格式不符合控制器规范');
  // 项目重置后可能仍停留在同一阶段和状态。入口沿用送审时的版本，其他工作项按证据目录区分轮次。
  const basis = work.workItemType === 'PROJECT' ? projectReviewRevision(work) : work.evidenceRoot;
  const reviewRound = recordKey(work.workItemId, basis);
  // 回退后下游原决定仍待复核，直到重新进入对应阶段。它们不再是已完成的上游阻塞项。
  const waiting = STAGES.slice(STAGES.indexOf(work.stageId) + 1, 3).filter((stage) => {
    const reset = work.transitionHistory?.findLast(row => row.resetProductStages?.includes(stage));
    return reset?.recheckStage && !reset.retainedReviewStages?.includes(stage);
  });
  const blockedReason = work.globalState === 'BLOCKED' ? work.blockedRecord?.reason : null;
  const design = directory ? {} : workshopDesignStatus(repo, work);
  return {
    path: target.relative, id: work.workItemId, projectId: work.projectId, stack: work.stack,
    title: work.objective, type: work.workItemType, stageId: work.stageId, stageLabel: STAGE_LABELS[work.stageId],
    visualStage: work.visual?.stage ?? work.moduleStage ?? null, state: work.globalState,
    // V2.1 是真实的整批确认节点，其他生产步骤的 REVIEW 仍为内部检查点。
    stateLabel: design.label ?? (work.globalState === 'REVIEW' && ['V2', 'V3'].includes(work.visual?.stage ?? work.moduleStage)
      ? '自主推进' : workflowStateLabel(work.globalState)),
    ...(design.pending && { pendingDesignReview: true }),
    updatedAt: file.mtimeMs, reviewRound,
    ...(work.moduleChanges?.length && { hasModuleChanges: true }),
    ...(!directory || STAGES.slice(0, 3).includes(directory) ? inspectStageHistory(repo, work) : {}), ...(waiting.length && { waitingRecheckStages: waiting }), resetTargets: resetTargets(work),
    ...(typeof blockedReason === 'string' && blockedReason && { blocking: [blockedReason] }),
  };
}

/** 总览与阶段详情必须选中同一基础工程，其他轮次只能从历史查看。 */
export function currentFoundation(items, current) {
  const foundations = items.filter((item) => item.projectId === current?.projectId
    && item.stageId === 'foundation-engineering' && item.type === 'FOUNDATION');
  return foundations.find(({ path }) => path === current?.path)
    ?? foundations.find(({ state }) => state !== 'COMPLETE') ?? foundations[0];
}

/** 阶段 8 沿用当前选中的项目身份，优先取同项目 RELEASE 工作项作为导出依据。 */
export function platformReleaseContext(dashboard) {
  const current = dashboard.current;
  const projects = dashboard.workItems.filter(item => item.type === 'PROJECT'
    && item.projectId === current?.projectId && item.stack === current?.stack);
  const release = current?.type === 'RELEASE' ? current : dashboard.workItems.find((item) =>
    item.type === 'RELEASE' && item.projectId === current?.projectId && item.stack === current?.stack);
  return { projectId: current?.projectId, stack: current?.stack, workItemPath: current?.path,
    releaseWorkItemPath: release?.path, ...(projects.length === 1 && { projectWorkPath: projects[0].path }) };
}

/** 同时间戳按路径排序，跨平台重复读取保持稳定。 */
function sortSnapshots(items) {
  return items.sort((left, right) => right.updatedAt - left.updatedAt || left.path.localeCompare(right.path, 'en'));
}

/** 从已登记的同项目工作项聚合阶段，不由阶段顺序推断前序完成。 */
function stageStatus(stageId, current, items) {
  if (items.some((item) => item.staleStageIds?.includes(stageId) || item.waitingRecheckStages?.includes(stageId))) return 'stale';
  if (stageId === current?.stageId) return 'current';
  const inStage = items.filter((item) => item.stageId === stageId);
  if (inStage.some((item) => item.state === 'BLOCKED' || item.diagnosticStatus === 'BLOCKED')) return 'blocked';
  if (inStage.some((item) => item.state !== 'COMPLETE')) return 'active';
  return inStage.length || items.some((item) => item.completedStageIds?.includes(stageId)) ? 'completed' : 'pending';
}

/** 读取指定项目的实际工作项和诊断，不修改任何工作流记录。 */
export function readAppWorkshop(projectRoot, { workItemPath } = {}, preferredPath) {
  // 总览内同一目录会被多批材料反复引用。只在本次同步读取中复用真实路径，每次仍复查文件身份。
  return withInspectionPaths(() => dashboardFor(projectRoot, workItemPath, { preferredPath }));
}

/** 送审定位与子卡验证只需目标工作项。无明确路径时仍按完整目录选择当前项目。 */
export function readWorkshopReviewTarget(projectRoot, { workItemPath } = {}) {
  return withInspectionPaths(() => dashboardFor(projectRoot, workItemPath, { reviewTarget: true }));
}

/** 阶段浏览只索引工作项，避免为读取某个模块打开其他阶段的设计、运行和验收依据。 */
export function readStageDirectory(projectRoot, { workItemPath, stageId, moduleOverview, historyFilter } = {}) {
  const directory = stageId === 'scene-production' && !moduleOverview ? 'module-detail' : stageId || 'index';
  return withInspectionPaths(() => dashboardFor(projectRoot, workItemPath, { directory, historyFilter }));
}

/** 共享选择、排序和边界检查，按工作项生成版本以支持局部刷新。 */
function dashboardFor(projectRoot, workItemPath, { directory, historyFilter, reviewTarget, preferredPath }) {
  const repo = realpathSync(projectRoot);
  const warnings = [];
  // 自定义路径必须显式选择，并由控制器校验边界和内容。
  const selectedPath = workItemPath === undefined ? null : repoPath(repo, workItemPath, '工作项路径').relative;
  if (selectedPath) assertActiveWorkPath(selectedPath);
  // 直接开审阅也必须校验上游历史和当前设计稿，只省掉无关工作项与全局刷新摘要。
  const files = workshopStageFiles(repo, selectedPath, warnings, directory === 'module-detail' || reviewTarget ? 'selected' : true);
  const versions = new Map();
  // 单阶段请求不扫描其余阶段的审阅槽。历史只核对命中条件的工作项，跨阶段的产品记录仍共用一个索引。
  const stageStamp = !directory && !reviewTarget ? workshopStageStamp(repo, files, versions) : undefined;
  if (historyFilter) {
    const { workItemId, stageId, visualStage, status } = historyFilter;
    const project = files.get(selectedPath)?.work?.projectId;
    if (!['RESET', 'SUPERSEDED'].includes(status)) {
      for (const [path, entry] of files) {
        const work = entry.work;
        if (!work || work.projectId !== project || (workItemId && work.workItemId !== workItemId)
          || (visualStage && work.stageId !== 'scene-production')
          || (stageId && work.stageId !== stageId && !(work.workItemType === 'PROJECT' && STAGES.slice(0, 3).includes(stageId)))) continue;
        workshopStageStamp(repo, new Map([[path, entry]]), versions);
      }
    }
  }
  const items = [];
  for (const [path, entry] of files) {
    try {
      const item = itemSnapshot(repo, path, entry, directory);
      if (versions.has(path)) item.changeStamp = versions.get(path);
      if (!directory) directorySources.set(item, entry.work);
      items.push(item);
    } catch (error) {
      if (path === selectedPath) throw error;
      warnings.push(`无法读取工作项 ${path}：${error.message}`);
    }
  }
  sortSnapshots(items);
  // 实体链接解析出的路径只在已发现的有效条目中定位，不能借此扩展目录或选择未登记的工作项。
  const selected = items.find((item) => item.path === (selectedPath ?? preferredPath));
  if (selectedPath && !selected) throw new WorkflowError('指定工作项不存在或无法读取');
  const active = items.find((item) => item.state !== 'COMPLETE');
  const current = selected ?? active ?? items[0] ?? null;
  if (!directory && !reviewTarget && current?.stack === 'unity') {
    const { warning } = inspectUniTask(repo);
    if (warning) warnings.push(warning);
  }
  const selection = selected ? 'selected' : active ? 'latest-active' : current ? 'latest-record' : null;
  const sameProject = current ? items.filter((item) => item.projectId === current.projectId) : [];
  // 原卡仍需绑定基础工程以便回查决定，但阶段进度跟随同项目同栈的真实模块。未建模块时只标记工程完成。
  const closedFoundation = current?.state === 'COMPLETE' && isStandardFoundation(files.get(current.path)?.work);
  const progressItem = closedFoundation
    ? sameProject.find((item) => item.stack === current.stack && item.stageId === 'scene-production' && item.state !== 'COMPLETE')
    : current;
  const stale = sameProject.find((item) => item.staleStageIds?.length);
  if (stale) warnings.push(`「${STAGE_LABELS[stale.staleStageIds[0]]}」的审阅依据已变化或缺失，请核对材料并重新确认。`);
  const stages = STAGES.map((id, index) => ({
    id, number: index + 1, label: STAGE_LABELS[id], summary: STAGE_SUMMARIES[index],
    status: stageStatus(id, progressItem, sameProject),
  }));
  const visualStages = Object.entries(VISUAL_DETAILS).map(([id, [label, summary]]) => ({ id, label, summary }));
  return {
    project: { name: basename(repo), path: repo }, stages, visualStages, workItems: items, current, selection, warnings, stageStamp,
  };
}
