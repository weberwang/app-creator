import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { STAGES, STAGE_LABELS, TRANSITIONS, VERSION, VISUAL_STAGES, WORK_ITEM_TYPES, WORK_STAGES } from './constants.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { workflowStateLabel } from './responses.mjs';
import { resetTargets } from './workshop-reset-state.mjs';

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

/** V1 至 V5 是显示对象在模块阶段的工作步骤。 */
const VISUAL_DETAILS = Object.freeze({
  V1: ['确认模块方案', '设计模块和技术方案，审阅数据实体后统一确认。'],
  V2: ['制作并确认模块稿', '根据模块方案和全局视觉基线确认设计稿。'],
  V3: ['拆解与布局', '拆解确认稿，明确素材、结构和布局。'],
  V4: ['实施准备', '准备资源、共享组件、接口和验证。'],
  V5: ['完整实现与验收', '完成模块实现并验收本轮功能与体验。'],
});

/** 仅发现控制器默认目录下的直接工作项，不进入链接和隐藏文件。 */
function findWorkItems(repo, warnings) {
  const control = resolve(repo, '.workflow-control');
  const directory = resolve(control, 'work-items');
  for (const path of [control, directory]) {
    if (!existsSync(path)) return [];
    const info = lstatSync(path);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      warnings.push('工作项目录不是普通目录，未自动扫描。');
      return [];
    }
  }
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.json'))
      .map((entry) => `.workflow-control/work-items/${entry.name}`);
  } catch (error) {
    warnings.push(`工作项目录无法读取：${error.message}`);
    return [];
  }
}

/** 只将与当前游戏项目匹配的冻结阶段记录归为已完成。 */
function hasGameStageRecord(repo, work, number) {
  const ref = work.gameStageRefs?.[number];
  if (!ref?.path || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) return false;
  try {
    const { absolute } = repoPath(repo, ref.path, '游戏阶段记录');
    const stat = lstatSync(absolute);
    if (!stat.isFile() || stat.size > 256 * 1024) return false;
    const bytes = readFileSync(absolute);
    if (createHash('sha256').update(bytes).digest('hex') !== ref.sha256) return false;
    const record = JSON.parse(bytes);
    return record?.schemaVersion === VERSION && record.stage === number
      && record.workItemId === work.workItemId && record.projectId === work.projectId && record.stack === work.stack;
  } catch {
    return false;
  }
}

/** 非游戏产品阶段用工作项迁移历史绑定当前项目的实际卡片决定。 */
function hasProductStageRecord(repo, work, number) {
  const stage = STAGES[number - 1];
  return work.transitionHistory?.some(({ projectReviewStage, projectReviewRef }) => {
    if (projectReviewStage !== stage || !projectReviewRef || !/^[a-f0-9]{64}$/.test(projectReviewRef.sha256 ?? '')) return false;
    try {
      const { absolute } = repoPath(repo, projectReviewRef.path, '产品阶段审阅');
      const info = lstatSync(absolute);
      if (!info.isFile() || info.size > 256 * 1024) return false;
      const bytes = readFileSync(absolute);
      const decision = JSON.parse(bytes);
      return createHash('sha256').update(bytes).digest('hex') === projectReviewRef.sha256
        && decision?.stage === number && decision?.decision === 'APPROVED'
        && decision.workItemId === work.workItemId && decision.projectId === work.projectId && decision.stack === work.stack;
    } catch { return false; }
  });
}

/** 显式路径也走控制器相同的项目边界检查。 */
function itemSnapshot(repo, path) {
  const target = repoPath(repo, path, '工作项路径');
  if (!target.relative.toLowerCase().endsWith('.json')) throw new WorkflowError('工作项路径必须指向 JSON 文件');
  const file = lstatSync(target.absolute);
  if (file.isSymbolicLink() || !file.isFile()) throw new WorkflowError('工作项不是普通文件');
  let work;
  try {
    work = readJson(repo, target.relative, '工作项');
    if (work?.schemaVersion !== VERSION || !WORK_ITEM_TYPES.includes(work.workItemType)
      || !WORK_STAGES.includes(work.stageId) || !Object.hasOwn(TRANSITIONS, work.globalState)
      || [work.workItemId, work.projectId, work.objective].some((field) => typeof field !== 'string' || !field.trim())
      || (work.visual && !VISUAL_STAGES.includes(work.visual.stage))) throw new WorkflowError('工作项身份或状态无效');
  } catch {
    // 避免手填非工作项 JSON 时将解析错误中的文件片段回显给界面。
    throw new WorkflowError('工作项无法读取或格式不符合控制器规范');
  }
  const completedStageIds = work.workItemType === 'PROJECT'
    ? STAGES.slice(0, 3).filter((_, index) => hasGameStageRecord(repo, work, index + 1) || hasProductStageRecord(repo, work, index + 1)) : [];
  const blockedReason = work.globalState === 'BLOCKED' ? work.blockedRecord?.reason : null;
  return {
    path: target.relative, id: work.workItemId, projectId: work.projectId, stack: work.stack,
    title: work.objective, type: work.workItemType, stageId: work.stageId, stageLabel: STAGE_LABELS[work.stageId],
    visualStage: work.visual?.stage ?? null, state: work.globalState,
    stateLabel: workflowStateLabel(work.globalState),
    updatedAt: file.mtimeMs,
    completedStageIds, resetTargets: resetTargets(work),
    ...(typeof blockedReason === 'string' && blockedReason && { blocking: [blockedReason] }),
  };
}

/** 阶段 8 沿用当前选中的项目身份，优先取同项目 RELEASE 工作项作为导出依据。 */
export function platformReleaseContext(dashboard) {
  const current = dashboard.current;
  const release = current?.type === 'RELEASE' ? current : dashboard.workItems.find((item) =>
    item.type === 'RELEASE' && item.projectId === current?.projectId && item.stack === current?.stack);
  return { projectId: current?.projectId, stack: current?.stack, workItemPath: current?.path,
    releaseWorkItemPath: release?.path };
}

/** 同时间戳按路径排序，跨平台重复读取保持稳定。 */
function sortSnapshots(items) {
  return items.sort((left, right) => right.updatedAt - left.updatedAt || left.path.localeCompare(right.path, 'en'));
}

/** 从已登记的同项目工作项聚合阶段，不由阶段顺序推断前序完成。 */
function stageStatus(stageId, current, items) {
  if (stageId === current?.stageId) return 'current';
  const inStage = items.filter((item) => item.stageId === stageId);
  if (inStage.some((item) => item.state === 'BLOCKED' || item.diagnosticStatus === 'BLOCKED')) return 'blocked';
  if (inStage.some((item) => item.state !== 'COMPLETE')) return 'active';
  return inStage.length || items.some((item) => item.completedStageIds?.includes(stageId)) ? 'completed' : 'pending';
}

/** 读取指定项目的实际工作项和诊断，不修改任何工作流记录。 */
export function readAppWorkshop(projectRoot, { workItemPath } = {}) {
  const repo = realpathSync(projectRoot);
  const warnings = [];
  const paths = findWorkItems(repo, warnings);
  // 自定义路径必须显式选择，并由控制器校验边界和内容。
  const selectedPath = workItemPath === undefined ? null : repoPath(repo, workItemPath, '工作项路径').relative;
  if (selectedPath && !paths.includes(selectedPath)) paths.push(selectedPath);
  const items = [];
  for (const path of paths) {
    try {
      items.push(itemSnapshot(repo, path));
    } catch (error) {
      if (path === selectedPath) throw error;
      warnings.push(`无法读取工作项 ${path}：${error.message}`);
    }
  }
  sortSnapshots(items);
  const selected = selectedPath ? items.find((item) => item.path === selectedPath) : null;
  if (selectedPath && !selected) throw new WorkflowError('指定工作项不存在或无法读取');
  const active = items.find((item) => item.state !== 'COMPLETE');
  const current = selected ?? active ?? items[0] ?? null;
  const selection = selected ? 'selected' : active ? 'latest-active' : current ? 'latest-record' : null;
  const sameProject = current ? items.filter((item) => item.projectId === current.projectId) : [];
  const stages = STAGES.map((id, index) => ({
    id, number: index + 1, label: STAGE_LABELS[id], summary: STAGE_SUMMARIES[index],
    status: stageStatus(id, current, sameProject),
  }));
  const visualStages = VISUAL_STAGES.map((id) => ({ id, label: VISUAL_DETAILS[id][0], summary: VISUAL_DETAILS[id][1] }));
  return {
    project: { name: basename(repo), path: repo }, stages, visualStages, workItems: items, current, selection, warnings,
  };
}
