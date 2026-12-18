import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { repoPath, withInspectionPaths, WorkflowError } from './io.mjs';
import { inspectProductionDependencyHistory } from './workflow.mjs';

// 仅复用同一次同步检查链中的结果，返回后销毁，避免下一次操作沿用过期 PASS。
let activeInspection = null;

/** 同步列表中的多张卡可共享前置批次复核，退出或抛错后立即丢弃结果。 */
export function withProductionDependencyInspection(run) {
  if (activeInspection) return run();
  activeInspection = { checked: new Map(), visiting: new Set() };
  try { return run(); }
  finally { activeInspection = null; }
}

/** 复核实际历史完成材料，并限制依赖递归的重复检查和循环。 */
export function inspectProductionDependencySource(repo, source, sourcePath) {
  return withProductionDependencyInspection(() => {
    const absolute = repoPath(repo, sourcePath, '生产依赖来源').absolute;
    const key = realpathSync.native(absolute) + ':' + createHash('sha256').update(readFileSync(absolute)).digest('hex');
    if (activeInspection.visiting.has(key)) throw new WorkflowError('生产依赖来源检查存在循环');
    const prior = activeInspection.checked.get(key);
    if (prior) {
      // 另一张卡可能持有不同版本的来源对象，命中磁盘摘要后仍要核对传入内容。
      if (prior.source !== JSON.stringify(source)) throw new WorkflowError('生产依赖来源在检查期间变化或尚未完成');
      return prior.result;
    }
    activeInspection.visiting.add(key);
    try {
      const result = withInspectionPaths(() => inspectProductionDependencyHistory(repo, source, sourcePath));
      if (result.status === 'PASS') activeInspection.checked.set(key, { source: JSON.stringify(source), result });
      return result;
    } finally { activeInspection.visiting.delete(key); }
  });
}
