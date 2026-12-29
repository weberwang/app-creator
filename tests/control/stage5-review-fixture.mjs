import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, prepareExploration, prepareFormalVisualFixture, put, putJson, putUnityDependencyFixture, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';

/** 通过工坊批准隔离项目的方案，后续卡片始终使用本轮冻结的原件与证据目录。 */
export async function prepareReviewV2(repo, workPath, preparePlan) {
  const work = await readWork(repo, workPath);
  if (work.stack === 'unity') await putUnityDependencyFixture(repo);
  const { plan, planPath } = await prepareFormalVisualFixture({ repo, workPath });
  if (preparePlan) await putJson(repo, planPath, await preparePlan(repo, plan));
  await approvePlan(repo, workPath);
  return readWork(repo, workPath);
}

/** 单项内容的合成运行输出与覆盖清单分开登记，验收只认同轮同批的原件。 */
async function addContentCoverage(repo, work, { scopeId, output, ...coverage }) {
  const { evidenceRoot, projectId, stack, workItemId, productionBatchId } = work;
  const evidenceRef = await frozenReview(repo, await putJson(repo, evidenceRoot + '/selection.json', output));
  const path = await putJson(repo, evidenceRoot + '/coverage.json', {
    schemaVersion: '1.0', status: 'PASS', scopeId, projectId, stack, workItemId, productionBatchId,
    implementationPackageRef: work.implementationPackageRef.path, cases: [{ ...coverage, transitions: [], evidenceRef }],
  });
  const manifest = await readWork(repo, work.evidenceRef.path);
  manifest.items.push({ category: 'production-coverage', path, status: 'PASS' },
    { category: 'production-output', path: evidenceRef.path, status: 'PASS' });
  await putJson(repo, work.evidenceRef.path, manifest);
}

/** 无显示模块的首次送审与退修复测共用 V3 合成观测，始终由控制器冻结新的验收轮次。 */
export async function prepareModuleReviewV4(repo, workPath, coverage) {
  const work = await readWork(repo, workPath);
  if (work.moduleStage === 'V1') await prepareImplementation(repo, workPath);
  const validating = await runEngineeringStage({ repo, workPath }, 'V3');
  if (coverage) await addContentCoverage(repo, validating, coverage);
  await advanceVisual({ repo, workItem: workPath, to: 'V4' });
  return readWork(repo, workPath);
}

/** 使用隔离的项目与令牌目录，所有审阅决定落在本测试的临时工作项。 */
export async function setup(t, { type = 'PAGE', stack, designRoute, designImageMethod, explore = true, stage = 'V1', preparePlan, beforeEngineering } = {}) {
  const world = stage === 'V2' && designRoute === 'world-3d';
  const { repo, workPath } = world
    ? await (await import('./world3d-completed-fixture.mjs')).prepareWorld3DStage(t, 'V2', { stack, beforeEngineering })
    : await createFixture({ type, designRoute, designImageMethod, ...(stack && { stack }) });
  const savedTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const previousPreviews = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(repo, 'previews');
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previousPreviews === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previousPreviews;
    if (savedTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = savedTokens;
    if (!world) await rm(repo, { recursive: true, force: true });
  });
  // init 建立工作项后尚在接收状态，卡片测试从送审所处的方案状态开始。
  const work = stage === 'V2' && !world ? await prepareReviewV2(repo, workPath, preparePlan) : await readWork(repo, workPath);
  let plan = work.visual?.modulePlanRef;
  if (stage === 'V1') {
    work.globalState = 'PROPOSAL';
    plan = await frozenReview(repo, await putJson(repo, 'approval/feature.json', moduleCardPlanFixture('submit', '模块功能方案')));
    if (work.visual || work.moduleStage) (work.visual ?? work).modulePlanRef = plan;
    await putJson(repo, workPath, work);
    if (explore && (work.visual || work.moduleStage)) await prepareExploration(repo, workPath);
  }
  const manifestPath = 'approval/input.json';
  const { item: diagram, image, diagramPath } = await createModuleDiagramFixture(repo);
  const reportPath = await put(repo, 'approval/report.txt', '测试仅提供实际文件作为证据');
  const manifest = {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'module-plan',
    reviewId: 'module', title: '模块方案', mode: 'all',
    items: [{ ...diagram, artifacts: [...diagram.artifacts, await frozenReview(repo, reportPath), plan] }],
  };
  /** 同一组工具以项目当前工作目录解析路径。 */
  const call = (name, args = { workItemPath: workPath, manifestPath }) => callStage5ReviewTool(repo, name, args);
  /** 同一审阅标识可以对应不同送审版本。 */
  const save = (patch = {}, path = manifestPath) => putJson(repo, path, { ...manifest, ...patch });
  await save();
  return { repo, work, workPath, reportPath, manifestPath, manifest, image, diagramPath, call, save };
}

/** 构造 GLB 容器，供实际 MCP 预览路径检查类型和嵌入来源。 */
export function glb(data) {
  const json = JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [] }], ...data });
  // GLB 的 JSON 区按 UTF-8 字节对齐，中文名称的字符数不能用来计算末尾填充。
  const bytes = Buffer.alloc(Math.ceil(Buffer.byteLength(json) / 4) * 4, 0x20);
  bytes.write(json, 'utf8');
  const header = Buffer.alloc(20);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + bytes.length, 8);
  header.writeUInt32LE(bytes.length, 12);
  header.write('JSON', 16, 'ascii');
  return Buffer.concat([header, bytes]);
}
