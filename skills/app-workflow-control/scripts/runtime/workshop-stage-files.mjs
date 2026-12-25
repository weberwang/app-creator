import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { TRANSITIONS, VERSION, VISUAL_STAGES, WORK_ITEM_TYPES, WORK_STAGES } from './constants.mjs';
import { foundationDataPaths } from './foundation-data.mjs';
import { fileIdentityKey, readJson, repoPath } from './io.mjs';
import { readReviewSlot, reviewLocation } from './project-review-storage.mjs';
import { historyDigest } from './workshop-history-store.mjs';
import { outputQualityTargets } from './workshop-output-quality.mjs';

/** 仅发现控制器默认目录下的直接工作项，不进入链接和隐藏文件。 */
function findWorkItems(repo, warnings) {
  const control = resolve(repo, '.workflow-control');
  const directory = resolve(control, 'work-items');
  try {
    for (const path of [control, directory]) {
      if (!existsSync(path)) return [];
      const info = lstatSync(path);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        warnings.push('工作项目录不是普通目录，未自动扫描。');
        return [];
      }
    }
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.json'))
      .map((entry) => `.workflow-control/work-items/${entry.name}`);
  } catch (error) {
    warnings.push(`工作项目录无法读取：${error.message}`);
    return [];
  }
}

// 仅缓存只读目录投影的输入。执行、重置和审批仍使用各自的原件校验。
const directoryFiles = new Map();
const directoryBudget = 32 * 1024 * 1024;
let directoryBytes = 0;

/** 工作项换版或原子替换即淘汰，仅供只读目录使用。 */
function directoryWork(repo, path, file) {
  const key = JSON.stringify([repo, path]);
  const stamp = [file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs].join('/');
  const entry = directoryFiles.get(key);
  if (entry?.stamp === stamp) return entry.work;
  const work = readJson(repo, path, '工作项');
  if (entry) { directoryBytes -= entry.bytes; directoryFiles.delete(key); }
  if (file.size <= directoryBudget) {
    while (directoryFiles.size >= 2048 || directoryBytes + file.size > directoryBudget) {
      const oldest = directoryFiles.keys().next().value;
      directoryBytes -= directoryFiles.get(oldest).bytes;
      directoryFiles.delete(oldest);
    }
    directoryFiles.set(key, { stamp, work, bytes: file.size });
    directoryBytes += file.size;
  }
  return work;
}

/** 只允许通过总览身份检查的工作项提供审阅路径，单次总览复用同一份工作项。 */
export function workshopStageFiles(repo, selectedPath, warnings = [], directory = false) {
  // 直接打开已绑定模块时只需校验这一条路径，不必枚举整个工作项目录。
  const paths = directory === 'selected' && selectedPath ? [] : findWorkItems(repo, warnings);
  if (selectedPath && !paths.includes(selectedPath)) paths.push(selectedPath);
  const files = new Map();
  for (const path of paths.sort()) {
    const entry = {};
    files.set(path, entry);
    try {
      entry.file = lstatSync(repoPath(repo, path, '工作项路径').absolute);
      if (!entry.file.isFile() || !path.toLowerCase().endsWith('.json')) continue;
      const work = directory ? directoryWork(repo, path, entry.file) : readJson(repo, path, '工作项');
      if (work?.schemaVersion !== VERSION || !WORK_ITEM_TYPES.includes(work.workItemType)
        || !WORK_STAGES.includes(work.stageId) || !Object.hasOwn(TRANSITIONS, work.globalState)
        || [work.workItemId, work.projectId, work.objective].some((field) => typeof field !== 'string' || !field.trim())
        || (work.visual && (!VISUAL_STAGES.includes(work.visual.stage)
          || work.visual.stageModel !== 'module-four-phase-v1'))
        || (work.workItemType === 'MODULE' && work.workflowMode === 'standard' && !VISUAL_STAGES.includes(work.moduleStage))) continue;
      entry.work = work;
    } catch { /* 文件移除或损坏时仍保留其身份，错误投影不得暴露 JSON 正文。 */ }
  }
  return files;
}

/** 文件通知与版本摘要共用同一组受限目标，只追踪活动槽、工作项历史索引和明确绑定的专项审阅。 */
export function workshopReviewTargets(repo, files) {
  const targets = new Map();
  /** 审阅材料目录可能存在图片、旧决定和临时文件，只有正式槽位变化才影响版本。 */
  function include(path, slots = false, rebind = false) {
    if (typeof path !== 'string' || !path || targets.has(path)) return;
    try {
      const target = repoPath(repo, path, '审阅状态');
      const directories = target.relative.split('/');
      const name = slots ? undefined : directories.pop();
      const matches = slots ? (file) => /^[a-f0-9]{64}\.json$/.test(file)
        : (file) => process.platform === 'win32' ? file.toLowerCase() === name.toLowerCase() : file === name;
      targets.set(path, { ...target, directories, name, matches, rebind });
    } catch { /* 越界、链接或失效路径不参与监听，不能阻塞同项目其他工作项。 */ }
  }
  for (const [path, { work }] of files) {
    if (!work) continue;
    // 自定义实体请求等不一定改写工作项，但正常送审、回写和重置都会更新该工作项的历史索引。
    const dir = `.workflow-control/review-history/${historyDigest(work.projectId)}`;
    include(`${dir}/indexes/${historyDigest([path, work.workItemId])}.json`);
    // 换稿可能改变来源清单，评分记录更新后需重挂监听，来源本身只触发刷新。
    const [output, ...sources] = outputQualityTargets({ repo, dir, workItemPath: path, work });
    include(output, false, true);
    for (const source of sources) include(source);
    if (typeof work.evidenceRoot !== 'string' || !work.evidenceRoot) continue;
    if (work.workItemType === 'PROJECT' || work.workItemType === 'FOUNDATION') {
      let key;
      try { key = createHash('sha256').update(fileIdentityKey(repo, path)).digest('hex'); }
      catch { continue; } // 正在替换的目录不能影响其他工作项。
      if (work.workItemType === 'PROJECT') {
        include(reviewLocation(`${work.evidenceRoot}/stage1-concept-reviews`, key, 1).path);
        const camera = reviewLocation(`${work.evidenceRoot}/stage2-reviews`, key, 2, 'game-camera');
        include(camera.path, false, true);
        // 设计稿或示意图可独立更新。换稿时重新订阅本轮引用，旧图不能继续显示有效评分。
        try {
          const slot = readReviewSlot(repo, camera);
          include(slot?.reviewRef?.path);
          for (const image of slot?.basis?.cameraRefs ?? []) include(image.path);
        } catch { /* 损坏活动表由审阅读取端报告，继续监听活动表本身。 */ }
        include(reviewLocation(`${work.evidenceRoot}/stage3-reviews`, key, 3, 'technical-plan').path);
      } else {
        const root = work.foundationStyleReviewRoot || work.evidenceRoot;
        include(reviewLocation(`${root}/stage4-style-reviews`, key, 4, 'global-style').path);
        if (typeof (work.globalDataRef?.path ?? work.evidenceRoot) === 'string') {
          for (const source of foundationDataPaths(work)) include(source);
        }
      }
    }
    // 不同视觉阶段可以各自保留有效轮次。按目录去重，避免多个阶段重复订阅同一个槽。
    const stages = [...VISUAL_STAGES, '4', '6', '7', '8'];
    for (const root of [work.evidenceRoot, ...stages.map((stage) => work.reviewStageRoots?.[stage])]) {
      if (typeof root === 'string' && root) include(`${root}/stage5-card-reviews`, true);
    }
    // 生产分组、运行快照与人工决定可以在两个工作项更新之间换版。
    for (const ref of [work.modulePlanRef, work.modulePlanDecisionRef, work.productionGroupsRef, work.moduleRunRef, work.moduleAcceptanceRef]) {
      include(ref?.path);
    }
    const visual = work.visual;
    if (!visual) continue;
    for (const ref of [visual.modulePlanRef, visual.displayPlanDraftRef, visual.displayPlanReviewRef, visual.moduleDesignReviewRef]) {
      include(ref?.path);
    }
  }
  return targets.values();
}

/** 以文件身份识别原子替换，只取审阅记录元数据，不读取材料正文、历史快照或媒体。 */
export function workshopStageStamp(repo, files, versions) {
  const hash = createHash('sha256');
  // 总览与通知使用相同的摘要算法，每个工作项保留自己的失效范围。
  for (const [path, entry] of files) {
    const stamp = itemStamp(repo, new Map([[path, entry]]));
    versions?.set(path, stamp);
    hash.update(stamp);
  }
  return hash.digest('hex');
}

/** 只采集本工作项依赖的文件元数据，不读取图片、日志和历史正文。 */
function itemStamp(repo, files) {
  const hash = createHash('sha256');
  /** 路径参与哈希以区分不同文件的增删，不向客户端公开候选路径。 */
  function record(path, file) {
    hash.update(JSON.stringify([path, file?.ino, file?.size, file?.mtimeMs, file?.ctimeMs]));
  }
  for (const [path, { file }] of files) record(path, file);
  for (const target of workshopReviewTargets(repo, files)) {
    try {
      const entry = lstatSync(target.absolute, { throwIfNoEntry: false });
      if (target.name) {
        if (entry?.isFile()) record(target.relative, entry);
        continue;
      }
      if (!entry?.isDirectory()) continue;
      // 与阶段 5 结果读取保持相同的单目录上限。忽略旧回执与尚未完成的临时写入。
      for (const name of readdirSync(target.absolute).filter(target.matches).slice(0, 500).sort()) {
        const file = lstatSync(resolve(target.absolute, name), { throwIfNoEntry: false });
        if (file?.isFile()) record(target.relative + '/' + name, file);
      }
    } catch { /* 目录刚被替换或暂时不可读时，保留其他轮次的摘要。 */ }
  }
  return hash.digest('hex');
}
