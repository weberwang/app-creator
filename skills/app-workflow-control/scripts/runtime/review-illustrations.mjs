import { fileIdentityKey, pathMatch, readJson } from './io.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { approvedPlanIllustrations } from './stage5-review-validation.mjs';
import { collectSystemCoverageReferences } from './system-coverage.mjs';
import { loadProfile } from './validation.mjs';
import { groupSourcePaths } from './change-groups.mjs';

/** 从当前项目的正式批准追溯当时展示的图件，不根据目录名、文件名或正文中新添的链接推定用途。 */
function projectIllustrations(repo, work) {
  const ref = work.gameProjectRef ?? work.productProjectRef;
  if (!ref?.path) return [];
  const project = readJson(repo, ref.path, '已绑定项目');
  if (project.workItemType !== 'PROJECT' || project.projectId !== work.projectId || project.stack !== work.stack) return [];
  const paths = [];
  for (const row of listProjectWorkshopReviewResults(repo, ref.path, project)) {
    if (row.decision !== 'APPROVED' || !row.reviewRef?.path || row.sourceChanged) continue;
    const record = readJson(repo, row.reviewRef.path, '原卡批准');
    const diagram = record.basis?.reviewDiagram;
    if (diagram) paths.push(diagram.sourceRef?.path, diagram.previewRef?.path);
    if (record.kind === 'game-camera') for (const image of record.basis?.cameraRefs ?? []) paths.push(image.path);
    if (record.reviewRef && ['core-loop', 'prd-release-scope'].includes(record.kind)) paths.push(record.targetRef?.path);
  }
  return paths;
}

/** 只从实际工程差异中排除已完成展示用途的辅助文件，正式资源、验收依据及明确交付的文件始终保留。 */
export function omitReviewIllustrations(repo, work, pack, changes) {
  if (!changes.size || !(work.modulePlanDecisionRef || work.gameProjectRef || work.productProjectRef)) return;
  const candidates = [...changes.keys()].filter(path => /\.(?:drawio|png|jpe?g|webp|gif|html?)$/i.test(path));
  if (!candidates.length) return;
  const roots = loadProfile(repo, work.stack).runtimeRoots.filter(root => root !== 'docs');
  /** 路径归一化与工程快照一致，不能用文件名相同代替实际绑定。 */
  const key = path => process.platform === 'win32' ? path.toLowerCase() : path;
  const protectedPaths = [...roots, ...collectSystemCoverageReferences(pack),
    ...pack.executionUnits.flatMap(unit => [...(unit.paths ?? []), ...(unit.foundationChanges ?? []).flatMap(row => [row.path, row.replacement])])]
    .filter(Boolean).map(key);
  const eligible = candidates.filter(path => !protectedPaths.some(root => pathMatch(key(path), root)));
  if (!eligible.length) return;
  const approved = new Set();
  try {
    for (const path of [...approvedPlanIllustrations(repo, work), ...projectIllustrations(repo, work)]) {
      if (path) approved.add(fileIdentityKey(repo, path));
    }
    // 生产组也能显式使用自定义目录下的素材。双重用途按正式交付处理，不能只凭所在目录判断。
    if (approved.size && work.productionGroupsRef?.path) {
      const data = readJson(repo, work.productionGroupsRef.path, '生产分组');
      for (const group of data.groups) {
        for (const path of groupSourcePaths(group)) approved.delete(fileIdentityKey(repo, path));
      }
    }
  } catch {
    // 无法证明归属就不排除。审批是否合法仍由各阶段独立校验，预览不创建或修复任何签署。
    return;
  }
  for (const path of eligible) if (approved.has(key(path))) changes.delete(path);
}
