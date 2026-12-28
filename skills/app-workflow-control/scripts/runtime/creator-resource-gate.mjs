import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { pathMatch, WorkflowError } from './io.mjs';

/** 同步工程门仅在 Creator 工作项调用栈内审计。按栈安装时其他引擎不依赖 Creator 的脚本或解析器。 */
export function assertCreatorResources(repo, work, pack, stage) {
  if (work.stack !== 'cocos') return;
  const coverage = pack.systemCoverage;
  const request = {
    repo, stage, units: pack.executionUnits.map(({ unitId, paths }) => ({ unitId, paths })),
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

/** 工作项范围取自真实实施包。全项目仍被扫描，旧项目无关目录的问题不扩大到本批。 */
async function check({ repo, stage, units, requirements, modules }) {
  const { auditCreatorResources, resourceErrors } = await import('../../../cocos-game-asset-integration/scripts/creator-resource-audit.mjs');
  const planned = units.flatMap(unit => unit.paths);
  /** 目录和文件授权沿用控制器通用匹配器，.meta 视作同一资源。 */
  const matches = (file, path) => pathMatch(file, path) || pathMatch(file + '.meta', path);
  const scope = file => typeof file === 'string' && planned.some(path => matches(file, path));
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
