import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { createFixture, frozenReview, prepareExploration, put, putJson, readWork } from './controller-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';

/** 使用隔离的项目与令牌目录，所有审阅决定落在本测试的临时工作项。 */
export async function setup(t, { type = 'PAGE', stack, designRoute, designImageMethod, explore = true } = {}) {
  const { repo, workPath } = await createFixture({ type, designRoute, designImageMethod, ...(stack && { stack }) });
  const savedTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const previousPreviews = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(repo, 'previews');
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previousPreviews === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previousPreviews;
    if (savedTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = savedTokens;
    await rm(repo, { recursive: true, force: true });
  });
  // init 建立工作项后尚在接收状态，卡片测试从送审所处的方案状态开始。
  const work = { ...await readWork(repo, workPath), globalState: 'PROPOSAL' };
  const plan = await frozenReview(repo, await putJson(repo, 'approval/feature.json', moduleCardPlanFixture('submit', '模块功能方案')));
  if (work.visual || work.moduleStage) (work.visual ?? work).modulePlanRef = plan;
  await putJson(repo, workPath, work);
  if (explore && (work.visual || work.moduleStage)) await prepareExploration(repo, workPath);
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
