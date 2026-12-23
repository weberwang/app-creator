import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const commonAreas = ['flow', 'state-data', 'failure-recovery', 'persistence', 'platform'];
const gameAreas = ['combat', 'economy', 'progression', 'content', 'player-feedback', 'advertising'];
const appAreas = ['identity-access', 'business-rules', 'content', 'integration'];
const gameStacks = new Set(['unity', 'cocos', 'phaser', 'threejs', 'roblox']);

/** 为指定工作项构造独立的合成需求、设计和逐单元覆盖关系。 */
export function createSystemCoverage(repo, work, executionUnits) {
  const base = `test-fixtures/system-coverage/${work.workItemId}`;
  const source = Buffer.from(`仅供测试的需求与设计：${work.workItemId}\n`);
  const path = `${base}/scope.md`;
  mkdirSync(join(repo, base), { recursive: true });
  writeFileSync(join(repo, path), source);
  const ref = { path, sha256: createHash('sha256').update(source).digest('hex') };
  const requirements = [];
  const modules = [];
  for (const [index, unit] of executionUnits.entries()) {
    const moduleId = `fixture-module-${index + 1}`;
    requirements.push({ requirementId: `fixture-requirement-${index + 1}`, description: '测试工作项的合成需求', scope: 'current', reason: '覆盖当前测试单元', moduleIds: [moduleId] });
    modules.push({
      moduleId, status: 'implement', reason: '当前单元实现并验证测试模块', dependsOn: [],
      designRefs: [ref], implementationUnitIds: [unit.unitId],
      verifications: [{ unitId: unit.unitId, command: unit.acceptanceCommands?.[0] ?? 'node --version' }], evidenceRefs: [],
    });
  }
  const areas = [...commonAreas, ...(gameStacks.has(work.stack) ? gameAreas : appAreas)]
    .map((areaId) => ({ areaId, reason: '测试已检查该领域与当前合成需求的关系', moduleIds: areaId === 'flow' ? modules.map((module) => module.moduleId) : [] }));
  // 来源包可能只有栈和 ID，缺少类型时按完整六项构造显示样本，修订则沿用已确定的判断。
  const assessment = work.moduleRevision?.assessment;
  const impact = { directModuleIds: modules.map((module) => module.moduleId) };
  const visual = !work.workItemType || work.visual || [work.workItemType, ...executionUnits.map((unit) => unit.type)]
    .some((type) => ['PAGE', 'SCENE', 'DISPLAY_LAYER'].includes(type));
  if (assessment?.noDisplayReason || (!assessment && !visual)) {
    impact.noDisplayReason = assessment?.noDisplayReason ?? '仅验证合成模块的数据处理，不改变宿主、显示或交互接口';
  } else impact.display = structuredClone(assessment?.display ?? {
    adjust: [], verify: ['layout', 'size', 'position', 'input', 'adaptation', 'appearance'],
    reason: '合成测试沿用原容器和交互范围，复验各状态的布局、命中区域和窄屏表现',
  });
  return { requirementsRef: ref, requirements, modules, areas, impact };
}
