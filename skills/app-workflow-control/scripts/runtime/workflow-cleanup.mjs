import { existsSync, lstatSync } from 'node:fs';
import { posix } from 'node:path';
import { readJson, repoPath } from './io.mjs';
import { removeUnreferenced, reviewRoots } from './project-review-cleanup.mjs';
import { retiredDrafts } from './workshop-reset-files.mjs';

/** 只接受本工作项在控制器标准目录中产生的轮次，避免把自定义工程目录当作缓存。 */
function evidenceRoots(work) {
  const base = '.workflow-control/evidence/' + work.workItemId;
  return reviewRoots(work).filter((root) => root.startsWith(base)
    && /^(?:-V[23]-r\d+|-return-\d+|-function-r\d+)*$/.test(root.slice(base.length)));
}

/** 仅回收已撤销且仍对应原冻结版本的自动快照，业务方案、素材与验收原件均不按路径推断。 */
function expiredSnapshots(repo, work, roots) {
  const files = [];
  for (const { path } of work.invalidatedRefs ?? []) {
    if (!roots.includes(posix.dirname(path))) continue;
    const name = posix.basename(path);
    if (!/^(?:module-plan|module-runtime|function-baseline)-r\d+\.json$/.test(name)) continue;
    const target = repoPath(repo, path);
    if (target.relative !== path || !existsSync(target.absolute)) continue;
    const stat = lstatSync(target.absolute);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024) continue;
    const record = readJson(repo, path);
    if (record?.schemaVersion !== '1.0' || record.workItemId !== work.workItemId) continue;
    if (name.startsWith('module-runtime-')) {
      if (!record.planRef?.path || !Array.isArray(record.evidence)) continue;
    } else if (record.objectId !== work.visual?.objectId || record.projectId !== work.projectId) continue;
    files.push({ path, fileState: { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs } });
  }
  return files;
}

/** 只在推进成功落盘后调用。重置和失败重试保留原文件，正式离开阶段才回收该阶段临时稿。 */
export function progressCleanup(repo, workItemPath, work, finishedStage) {
  try {
    const roots = evidenceRoots(work);
    const files = expiredSnapshots(repo, work, roots);
    const manifests = new Map();
    const warnings = [];
    // 返工只处理明确作废的旧路径，同阶段仍可编辑的其他稿件留到该阶段结束。
    if (finishedStage || work.invalidatedRefs?.length) {
      for (const root of roots) {
        if (!existsSync(repoPath(repo, root + '/stage-reset-cleanup.json').absolute)) continue;
        const batch = retiredDrafts(repo, workItemPath, work, root, finishedStage);
        if (!batch) continue;
        warnings.push(...batch.warnings);
        files.push(...batch.drafts);
        manifests.set(batch.manifestPath, batch);
      }
    }
  const candidates = files.map(({ path, fileState }) => ({
    path, fileState, identities: [posix.basename(path).toLowerCase()],
    }));
    const cleanup = removeUnreferenced(repo, candidates, workItemPath, manifests);
    cleanup.warnings.push(...warnings);
    return cleanup.removed.length || cleanup.warnings.length ? { cleanup } : {};
  } catch (error) {
    // 状态已经提交，不能让附带的清理错误导致执行者重复推进。
    return { cleanup: { removed: [], warnings: ['失效文件清理未完成：' + error.message] } };
  }
}
