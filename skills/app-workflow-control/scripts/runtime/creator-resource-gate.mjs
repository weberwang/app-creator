import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lstatSync, readFileSync } from 'node:fs';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { pathMatch, repoPath, WorkflowError } from './io.mjs';
import { readUnitDelivery } from './system-coverage.mjs';

/** 同步工程门仅在 Creator 工作项调用栈内审计。按栈安装时其他引擎不依赖 Creator 的脚本或解析器。 */
export function assertCreatorResources(repo, work, pack, stage) {
  if (work.stack !== 'cocos') return;
  const coverage = pack.systemCoverage;
  const units = pack.executionUnits.map(unit => {
    if (stage === 'plan') return { unitId: unit.unitId, paths: unit.paths ?? [] };
    // 删除、未确认归属的变化也会使已有引用失效，审计范围不能只取准备提交的文件。
    const result = readUnitDelivery(repo, work, unit);
    return { unitId: unit.unitId, paths: [...result.files, ...(result.deletedFiles ?? [])] };
  });
  const request = {
    repo, stage, units,
    requirements: coverage?.requirementsRef,
    modules: (coverage?.modules ?? []).map(({ implementationUnitIds, designRefs }) => ({ implementationUnitIds, designRefs })),
  };
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    encoding: 'utf8', input: JSON.stringify(request), timeout: 120000, windowsHide: true, maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0 || result.error) {
    throw new WorkflowError('Cocos 资源审计未通过：' + (result.error?.message || result.stderr.trim() || '复核资源决策和工程引用'), 'CREATOR_RESOURCE_AUDIT');
  }
}

/** 计划阶段提前检查已知资源，验收阶段按实际文件反查导入和消费关系。 */
async function check({ repo, stage, units, requirements, modules }) {
  const { auditCreatorResources, resourceErrors } = await import('../../../cocos-game-asset-integration/scripts/creator-resource-audit.mjs');
  const paths = units.flatMap(unit => unit.paths);
  // 目录 .meta 只代表目录自身，不能把整棵 resources 或已经删除的文件当作新的动态加载入口。
  const planned = stage === 'plan' ? paths : paths.filter(path =>
    lstatSync(repoPath(repo, path.replace(/\.meta$/iu, '')).absolute, { throwIfNoEntry: false })?.isFile());
  /** 仅计划提示允许目录匹配，实际变化按文件和旁文件精确配对。 */
  const matches = (file, path) => stage === 'plan' ? pathMatch(file, path) || pathMatch(file + '.meta', path)
    : file.replace(/\.meta$/iu, '') === path.replace(/\.meta$/iu, '');
  /** 旧项目其他目录的历史问题不扩大到本批。 */
  const scope = file => typeof file === 'string' && paths.some(path => matches(file, path));
  const refs = [requirements, ...modules.flatMap(row => row.designRefs ?? [])].filter(Boolean);
  /** 决策及依据必须属于消费代码或入口文件的负责模块，不能只挂在其他模块名下。 */
  function moduleRefs(group) {
    const paths = [group.consumer, ...group.entries.map(entry => entry.file)];
    const ids = units.filter(unit => unit.paths.some(path => paths.some(file => matches(file, path)))).map(unit => unit.unitId);
    return modules.filter(row => row.implementationUnitIds?.some(id => ids.includes(id)))
      .map(row => [requirements, ...(row.designRefs ?? [])].filter(Boolean));
  }
  const errors = resourceErrors(auditCreatorResources(repo, { scope, refs, moduleRefs, planned, stage }));
  if (errors.length) throw new Error(errors.slice(0, 30).join('；') + (errors.length > 30 ? '，详见全项目资源审计' : ''));
}

// 只接受父进程提供的已解析实施范围，不执行任何项目脚本。
if (isDirectEntry(import.meta.url)) {
  check(JSON.parse(readFileSync(0, 'utf8'))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
