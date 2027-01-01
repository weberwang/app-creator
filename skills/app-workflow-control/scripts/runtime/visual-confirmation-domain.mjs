import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readJson, WorkflowError } from './io.mjs';

const SKILLS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** 从受保护的用户决定记录加载可信确认，不接受清单内自填的权威对象。 */
export async function loadDomainConfirmationAuthority(repo, work, manifest, source) {
  const regions = manifest?.coverage_audit?.regions ?? [];
  if (!Array.isArray(regions) || !regions.some((region) => Number.isInteger(region?.annotation_number) && region.annotation_number > 0)) return undefined;
  const loader = await import(pathToFileURL(resolve(SKILLS_ROOT, `${work.stack}-domain-contracts/scripts/visual-confirmation-authority.mjs`)).href);
  const context = {
    workItemId: work.workItemId,
    visualConfirmationAuthorityRefs: source?.visualConfirmationAuthorityRefs,
    visualConfirmationPrerequisiteFiles: source?.visualConfirmationPrerequisiteFiles,
  };
  let implementationPackage = null;
  if (work.implementationPackageRef?.path) {
    // 未进入实施的独立视觉检查不加载工程覆盖模块，保留按栈安装的最小依赖。
    const { readUnitDelivery } = await import('./system-coverage.mjs');
    const pack = readJson(repo, work.implementationPackageRef.path, '当前实施包');
    // 原生检查器通过 ownedPaths 保护签署材料。即使未预报或归属未确认，实际变化也不能覆盖确认原件。
    const executionUnits = (pack.executionUnits ?? []).map(unit => {
      const result = readUnitDelivery(repo, work, unit, { optional: true });
      const ownedPaths = [...(unit.paths ?? []), ...(result?.files ?? []), ...(result?.deletedFiles ?? [])];
      return { ...unit, ownedPaths };
    });
    implementationPackage = { ...pack, executionUnits };
  }
  const result = loader.loadVisualConfirmationAuthority(context, { projectRoot: repo, manifest, checkFiles: true, implementationPackage });
  if (result.errors.length) throw new WorkflowError(`视觉确认权威加载失败：${result.errors.join('；')}`);
  return result.authority;
}
