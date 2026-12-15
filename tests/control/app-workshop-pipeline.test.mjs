import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { appWorkshopTools, callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { bindImplementation, createFixture, frozenReview, put, putJson, readWork, submitPassingUnits } from './controller-fixture.mjs';
import { completeUnit, initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { encodePngRgba } from '../../skills/app-asset-workflow/scripts/png-raster.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { pendingReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/workshop-pending-review.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';

const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

let resetPreviewDirectory;
const originalResetPreviewDirectory = process.env.WORKSHOP_RESET_PREVIEWS_DIR;

// 重置预览令牌写入临时插件目录，测试不会污染本机插件状态。
before(async () => {
  resetPreviewDirectory = await mkdtemp(join(tmpdir(), 'workshop-reset-previews-'));
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = resetPreviewDirectory;
});

after(async () => {
  if (originalResetPreviewDirectory === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  else process.env.WORKSHOP_RESET_PREVIEWS_DIR = originalResetPreviewDirectory;
  await rm(resetPreviewDirectory, { recursive: true, force: true });
});

/** 经项目工具入口查询实际工作项已登记的阶段输出。 */
function preview(repo, stageId, workItemPath) {
  return callAppWorkshopTool('read_app_workshop_stage', { projectPath: repo, stageId, workItemPath });
}

/** 在隔离工程中通过插件的真实工具入口预览与提交。 */
function resetTool(repo, operation, args) {
  return callAppWorkshopTool(`${operation}_app_workshop_reset`, { projectPath: repo, ...args });
}

/** 先取得真实总览会话，再发出依赖该会话身份的卡内调用。 */
async function withWorkshopMcp(repo, run) {
  const child = spawn(process.execPath, [MCP], { cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: process.env.WORKSHOP_REVIEW_TABS_DIR ?? join(repo, 'tabs') } });
  const exited = once(child, 'exit');
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  /** 串行匹配真实 MCP 响应，保持卡内调用顺序。 */
  async function request(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })}\n`);
    const { value } = await reader.next();
    const packet = JSON.parse(value);
    assert.equal(packet.id, id);
    assert.ifError(packet.error);
    return packet.result;
  }
  try {
    await request('initialize', { protocolVersion: '2025-11-25' });
    await run((name, args) => request('tools/call', { name, arguments: args }));
  } finally {
    child.stdin.end();
    assert.equal((await exited)[0], 0);
  }
}

test('阶段 5 概览隔离不同项目并包含同项目其他技术栈', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'overview-page' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const otherStack = await initializeWork({ repo, args: { id: 'overview-api', stack: 'nodejs', type: 'MODULE', objective: '接口' } });
  const another = await initializeWork({ repo, args: { id: 'overview-other', stack: 'flutter', type: 'PAGE', objective: '其他项目' } });
  const anchor = await readWork(repo, workPath);
  const api = await readWork(repo, otherStack.metadata.workItemPath);
  const foreign = await readWork(repo, another.metadata.workItemPath);
  api.projectId = anchor.projectId;
  foreign.projectId = 'different-project';
  await putJson(repo, otherStack.metadata.workItemPath, api);
  await putJson(repo, another.metadata.workItemPath, foreign);
  const result = callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: workPath, moduleOverview: true,
  });
  assert.deepEqual(new Set(result.moduleOverview.map(({ workItemPath: path }) => path)), new Set([workPath, otherStack.metadata.workItemPath]));
  assert.ok(result.moduleOverview.every(({ nextStep }) => nextStep.includes('/persistent')));
});

test('阶段 5 待审 V2 直达复核原轮次且不创建令牌文件', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'overview-v3' });
  const previousTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const previousTabs = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  process.env.WORKSHOP_REVIEW_TABS_DIR = join(repo, 'tabs');
  t.after(async () => {
    if (previousTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previousTokens;
    if (previousTabs === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previousTabs;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  const image = await put(repo, 'overview/screen.png', syntheticDesignPng('预览', 64, 64));
  const manifestPath = await putJson(repo, 'overview/v3.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', kind: 'decomposition',
    reviewId: 'main', title: '拆解审阅', mode: 'all',
    items: [{ id: 'approved-v2-source', title: '已确认稿', image: await frozenReview(repo, image) }],
    v3: { canvas: { width: 600, height: 400 }, elements: [{ id: 'panel', number: '01', assembly: 'fixed', title: '面板' }] },
  });
  const args = { projectPath: repo, workItemPath: workPath, manifestPath };
  const original = await callStage5ReviewTool(repo, 'show_production_decomposition_review', args);
  await attachWorkshopReviewTabs(original, [repo, 'show_production_decomposition_review', args]);
  await saveWorkshopReviewTab({ token: original.token, id: 'panel', operation: 'edit', description: '调整面板' });
  const beforeTokens = await readdir(join(repo, 'tokens'));
  const beforeWork = await readFile(join(repo, workPath), 'utf8');
  const beforeSlots = await readdir(join(repo, work.evidenceRoot, 'stage5-card-reviews'));
  const dashboard = readAppWorkshop(repo, { workItemPath: workPath });
  const session = { scope: { view: 'project-workshop.html', projectPath: repo }, snapshot: dashboard };
  const overview = callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: workPath, moduleOverview: true,
  });
  const review = overview.moduleOverview[0].reviews.find(({ decision }) => decision === 'PENDING');
  assert.equal(review.openable, true);
  const reopened = await pendingReviewSnapshot(session, { projectPath: repo, workItemPath: workPath, reviewId: review.id });
  assert.equal(reopened.snapshot.reviewVersion, original.reviewVersion);
  assert.notEqual(reopened.snapshot.token, original.token);
  assert.equal(reopened.snapshot.tabReview.edits[0].description, '调整面板');
  assert.deepEqual(await readdir(join(repo, 'tokens')), beforeTokens);
  assert.deepEqual(await readdir(join(repo, work.evidenceRoot, 'stage5-card-reviews')), beforeSlots);
  assert.equal(await readFile(join(repo, workPath), 'utf8'), beforeWork);
  await withWorkshopMcp(repo, async (call) => {
    const dashboard = await call('show_app_workshop', { projectPath: repo, workItemPath: workPath });
    const editorId = dashboard.structuredContent.editorSession;
    const target = { editorId, workItemPath: workPath, reviewId: review.id };
    assert.equal((await call('open_workshop_editor', { editorId })).isError, true);
    assert.equal((await call('open_workshop_inline_review', { ...target, reviewId: 'missing' })).isError, true);
    const result = await call('open_workshop_inline_review', target);
    assert.equal(result.isError, undefined, result.content[0].text);
    const { html, snapshot } = result.structuredContent;
    assert.match(html, /已确认|原图/);
    assert.deepEqual(Object.keys(result.structuredContent).sort(), ['html', 'snapshot']);
    assert.equal(snapshot.reviewVersion, original.reviewVersion);
    assert.notEqual(snapshot.editorSession, editorId);
    const input = { name: 'read_stage5_review_image', arguments: { token: snapshot.token, itemId: 'approved-v2-source' } };
    const read = await call('call_workshop_inline_review', { editorId: snapshot.editorSession, ...input });
    assert.equal(read.content[0].type, 'image', read.content[0].text);
    assert.equal(read.content[0].mimeType, 'image/png');
    assert.equal((await call('call_workshop_inline_review', { editorId, ...input })).isError, true);
    assert.equal((await call('call_workshop_inline_review', {
      editorId: snapshot.editorSession, ...input, arguments: { ...input.arguments, token: original.token },
    })).isError, true);
    const submit = { editorId: snapshot.editorSession, name: 'submit_stage5_review',
      arguments: { token: snapshot.token, decision: 'APPROVED' } };
    assert.match((await call('call_workshop_inline_review', submit)).content[0].text, /已保存标签意见/);
    const cleared = await call('call_workshop_inline_review', { editorId: snapshot.editorSession,
      name: 'save_workshop_review_tab', arguments: { token: snapshot.token, id: 'panel', operation: 'clear' } });
    assert.equal(cleared.isError, undefined, cleared.content[0].text);
    const approved = await call('call_workshop_inline_review', submit);
    assert.equal(approved.isError, undefined, approved.content[0].text);
    assert.equal(approved.structuredContent.decision, 'APPROVED');
    const { projectPath, workItemPath, requestId } = approved.structuredContent.workshopContinuation;
    const continuation = await call('call_workshop_inline_review', { editorId: snapshot.editorSession,
      name: 'read_workshop_continuation', arguments: { projectPath, workItemPath, requestId } });
    assert.equal(continuation.structuredContent?.requestId, requestId, continuation.content[0].text);
  });
  await assert.rejects(pendingReviewSnapshot(session, { projectPath: repo, workItemPath: workPath, reviewId: review.id }), /已变化|尚未送审/);
});

test('阶段 5 概览保留当前待审的 V2 帧动画', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'SCENE', stack: 'threejs', id: 'overview-animation' });
  const previousTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previousTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previousTokens;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  work.visual.stage = 'V2';
  work.visual.targets = [{ targetId: 'scene-view' }];
  await putJson(repo, workPath, work);
  const frames = [];
  for (const index of [0, 1]) {
    const path = await put(repo, `overview/frame-${index}.png`, encodePngRgba(8, 8, randomBytes(8 * 8 * 4)));
    frames.push({ file: path, sha256: `sha256:${(await frozenReview(repo, path)).sha256}` });
  }
  const source = await putJson(repo, 'overview/source.json', { schema: 'frame-atlas-source/1', name: 'walk', fps: 12, loop: true,
    canvas: { width: 8, height: 8 }, anchor: { x: 4, y: 7 }, frames });
  const manifestPath = await putJson(repo, 'overview/animation.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', kind: 'frame-animation',
    reviewId: 'walk', title: '行走动画', mode: 'all', items: [{ id: 'main', title: '动画' }],
    animation: { sourceKind: 'source', source: await frozenReview(repo, source), target: 'threejs' },
  });
  await callStage5ReviewTool(repo, 'show_production_frame_animation_review', { projectPath: repo, workItemPath: workPath, manifestPath });
  const result = callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: workPath, moduleOverview: true,
  });
  assert.equal(result.moduleOverview[0].reviews.find(({ title }) => title === '行走动画')?.openable, true);
});

test('阶段 5 的 V 阶段只读取指定模块的对应材料并安全展示图片', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'home-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const second = await initializeWork({ repo, args: {
    id: 'settings-preview', stack: 'flutter', type: 'PAGE', objective: '设置页面',
  } });
  const work = await readWork(repo, workPath);
  const other = await readWork(repo, second.metadata.workItemPath);
  for (const [item, label] of [[work, '首页'], [other, '设置']]) {
    item.visual.stage = 'V4';
    item.globalState = 'REVIEW';
    const plan = await putJson(repo, `preview/${item.workItemId}-plan.json`, {
      workItemId: item.workItemId, purpose: `${label} 方案`,
      // ThrowBall 的正式模块方案超出旧文本限额，仍应可读出人工审阅所需字段。
      description: '<script>alert(1)</script>' + '内部字段'.repeat(5000),
      dataLayer: { records: [{ name: `${label}设置` }] },
    });
    const target = await put(repo, `preview/${item.workItemId}-design.png`, syntheticDesignPng(label, 32, 32));
    const design = await putJson(repo, `preview/${item.workItemId}-design.json`, {
      workItemId: item.workItemId, entries: [{ id: 'view', targetRef: await frozenReview(repo, target) }],
    });
    const draft = await putJson(repo, `preview/${item.workItemId}-sketch.json`, {
      workItemId: item.workItemId, designSummary: `${label}布局顺序`, sketches: [{
        name: `${label}草图`, state: '常态', viewport: { width: 390, height: 844 }, regions: [
          { label: '操作区', x: 5, y: 75, width: 90, height: 20, feedback: '内部草稿' },
          { label: '超出画布', x: 95, y: 20, width: 20, height: 20 },
        ],
      }],
    });
    const assets = await put(repo, `preview/${item.workItemId}-assets.md`, `${label} 资源审阅`);
    item.visual.modulePlanRef = await frozenReview(repo, plan);
    item.visual.displayPlanDraftRef = await frozenReview(repo, draft);
    item.visual.moduleDesignRef = await frozenReview(repo, design);
    item.assetReviewRef = await frozenReview(repo, assets);
    await putJson(repo, item === work ? workPath : second.metadata.workItemPath, item);
  }
  const read = (path, visualStage) => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: path, visualStage,
  });
  const v1 = await read(workPath, 'V1');
  assert.equal(v1.workItemPath, workPath);
  assert.equal(v1.visualStage, 'V1');
  assert.deepEqual(v1.outputs, []);
  assert.deepEqual(v1.summaries, [{ title: '模块方案', text: '首页 方案', items: ['数据实体 · 首页设置'] }]);
  assert.deepEqual(v1.records, [{ title: '模块方案', path: 'preview/home-preview-plan.json' }]);
  assert.doesNotMatch(JSON.stringify(v1), /<script>|内部字段/u);
  const v2 = await read(workPath, 'V2');
  assert.deepEqual(v2.outputs.map(({ path }) => path), ['preview/home-preview-assets.md', 'preview/home-preview-design.png']);
  assert.deepEqual(v2.records.map(({ path }) => path), ['preview/home-preview-sketch.json', 'preview/home-preview-design.json']);
  assert.deepEqual(v2.summaries[0].sketches, [{
    title: '首页草图', state: '常态', viewport: { width: 390, height: 844 },
    regions: [{ label: '操作区', x: 5, y: 75, width: 90, height: 20 }],
  }]);
  assert.match(v2.outputs.find(({ imageData }) => imageData).imageData, /^data:image\/(?:png|jpeg|webp);base64,/);
  assert.deepEqual((await read(second.metadata.workItemPath, 'V2')).outputs.map(({ path }) => path),
    ['preview/settings-preview-assets.md', 'preview/settings-preview-design.png']);
  assert.deepEqual((await read(workPath, 'V4')).outputs, []);
  assert.throws(() => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'foundation-engineering', workItemPath: workPath, visualStage: 'V2',
  }), /阶段 5 的工作项和 V1–V4/u);
  assert.throws(() => read(workPath, 'V5'), /V1–V4/u);
  const originalDesign = work.visual.moduleDesignRef;
  work.invalidatedRefs = [{ path: originalDesign.path, state: 'V2' }];
  await putJson(repo, workPath, work);
  const invalidated = await read(workPath, 'V2');
  assert.deepEqual(invalidated.outputs.map(({path}) => path), ['preview/home-preview-assets.md']);
  assert.deepEqual(invalidated.records.map(({ path }) => path), ['preview/home-preview-sketch.json']);
});

test('阶段 5 非视觉模块直接展示已登记的实施方案', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'MODULE', id: 'api-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const plan = await putJson(repo, 'preview/api-plan.json', { workItemId: work.workItemId, title: '接口实施方案' });
  work.moduleStage = 'V3';
  work.planningRef = await frozenReview(repo, plan);
  await putJson(repo, workPath, work);
  const result = await callAppWorkshopTool('read_app_workshop_stage', { projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage: 'V3' });
  assert.equal(result.workItemPath, workPath);
  assert.equal(result.visualStage, 'V3');
  assert.ok(result.records.some(({ path }) => path === plan));
});

test('游戏多目标场景按阶段预览关联资源并跳过失效和损坏图片', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'SCENE', stack: 'phaser', id: 'scene-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.visual.stage = 'V4';
  const first = await put(repo, 'preview/scene-first.png', syntheticDesignPng('one', 32, 32));
  const second = await put(repo, 'preview/scene-second.png', syntheticDesignPng('two', 32, 32));
  const asset = await put(repo, 'preview/scene-asset.png', syntheticDesignPng('asset', 32, 32));
  const assetReview = await putJson(repo, 'preview/scene-assets.json', {
    workItemId: work.workItemId, objectId: work.visual.objectId, assets: [
      { assetId: 'enemy', assetType: 'image', output: asset, outputSha256: (await frozenReview(repo, asset)).sha256 },
    ],
  });
  work.visual.targets = [
    { targetId: 'one', referenceTarget: await frozenReview(repo, first), assetReviewRef: await frozenReview(repo, assetReview), reviews: {} },
    { targetId: 'two', referenceTarget: await frozenReview(repo, second), reviews: {} },
  ];
  work.invalidatedRefs = [{ path: second, state: 'V2' }];
  await putJson(repo, workPath, work);
  const read = (visualStage) => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage,
  });
  const production = await read('V2');
  assert.deepEqual(production.outputs.map(({ path }) => path), [first, asset]);
  assert.deepEqual(production.records.map(({ path }) => path), [assetReview]);
  assert.ok(production.summaries.some(({ items }) => items?.includes('已登记 1 项素材')));
  await put(repo, asset, syntheticDesignPng('modified', 32, 32));
  assert.deepEqual((await read('V2')).outputs.map(({path}) => path), [first]);

  // 即使摘要匹配，也不能展示仅有 PNG 文件头、实际无法解码的文件。
  await put(repo, asset, Buffer.from('89504e470d0a1a0a', 'hex'));
  const malformed = await putJson(repo, 'preview/scene-assets-malformed.json', {
    workItemId: work.workItemId, objectId: work.visual.objectId,
    assets: [{ assetId: 'enemy', assetType: 'image', output: asset, outputSha256: (await frozenReview(repo, asset)).sha256 }],
  });
  work.visual.targets[0].assetReviewRef = await frozenReview(repo, malformed);
  await putJson(repo, workPath, work);
  assert.deepEqual((await read('V2')).outputs.map(({path}) => path), [first]);
});

test('视觉阶段缩略图去重，保留拆解摘要及已冻结的 V4 运行画面', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'artifact-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.visual.stage = 'V4';
  const width = 960;
  const height = 720;
  // 用可完整解码的大图复现原有传输预算不足，文件内容只供测试使用。
  const source = encodePngRgba(width, height, randomBytes(width * height * 4));
  assert.ok(source.byteLength > 2 * 1024 * 1024);
  const images = await Promise.all([1, 2, 3].map(async (index) =>
    frozenReview(repo, await put(repo, `preview/design-${index}.png`, source))));
  const design = await putJson(repo, 'preview/design.json', {
    workItemId: work.workItemId,
    entries: [
      ...Array.from({ length: 65 }, () => ({ targetRef: images[0], designRef: images[0] })),
      ...images.slice(1).map((targetRef) => ({ targetRef })),
    ],
  });
  work.visual.moduleDesignRef = await frozenReview(repo, design);
  const layout = await putJson(repo, 'preview/layout.json', {
    workItemId: work.workItemId, v3: { nodes: [{ title: '跳转按钮', anchoredPosition: [12, 64] }] },
  });
  work.visual.levelAssemblySnapshotRef = await frozenReview(repo, layout);
  const screenshot = await put(repo, 'preview/runtime.png', syntheticDesignPng('play', 64, 48));
  const runtimeReport = await put(repo, 'preview/runtime-report.md', '首屏已运行，结算用例未通过。');
  const evidence = await putJson(repo, 'preview/verification.json', {
    workItemId: work.workItemId, items: [{ ...await frozenReview(repo, runtimeReport), status: 'FAIL' }],
  });
  work.evidenceRef = await frozenReview(repo, evidence);
  const run = await putJson(repo, 'preview/runtime.json', {
    workItemId: work.workItemId, evidence: [work.evidenceRef, await frozenReview(repo, screenshot)],
  });
  work.visual.moduleRuntimeRef = await frozenReview(repo, run);
  await putJson(repo, workPath, work);
  const read = (visualStage) => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage,
  });
  const v2 = await read('V2');
  assert.deepEqual(v2.outputs.map(({ path }) => path), images.map(({ path }) => path));
  assert.equal(v2.unavailableCount, 0);
  assert.ok(v2.outputs.every(({ imageData }) => imageData?.length < 400 * 1024));
  assert.equal((await stat(join(repo, images[0].path))).size, source.length);
  // 无效摘要的深层 JSON 不能中断同一清单的其他合法预览。
  const badRef = JSON.stringify({ targetRef: { path: 'preview/invalid.png', sha256: 'deep-tree' } })
    .replace('"deep-tree"', `${'['.repeat(15000)}0${']'.repeat(15000)}`);
  const invalidDigest = await put(repo, 'preview/invalid-digest.json',
    `{"workItemId":"${work.workItemId}","entries":[${badRef},${JSON.stringify({ targetRef: images[0] })}]}`);
  work.visual.moduleDesignRef = await frozenReview(repo, invalidDigest);
  await putJson(repo, workPath, work);
  const partial = await read('V2');
  assert.deepEqual(partial.outputs.map(({ path }) => path), [images[0].path]);
  assert.equal(partial.unavailableCount, 1);
  const v3 = await read('V2');
  assert.ok(v3.summaries.some(({ items }) => items?.includes('跳转按钮')));
  assert.doesNotMatch(JSON.stringify(v3), /anchoredPosition/u);
  const runtimeView = await read('V4');
  assert.deepEqual(runtimeView.outputs.map(({ path }) => path), [screenshot, runtimeReport]);
  assert.ok(runtimeView.summaries.some(({ items }) => items?.includes('已冻结 2 项运行证据')));
  assert.ok(runtimeView.summaries.some(({ items }) => items?.includes('1 项证据 · 0 项通过 · 1 项未通过')));
});

test('Flutter V4 从当前组合对照预览运行截图，拒绝错绑或复用目标图', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', stack: 'flutter', id: 'comparison-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.visual.stage = 'V4';
  work.visual.candidateId = 'current-layout';
  const identity = { schemaVersion: '1.0', workItemId: work.workItemId,
    objectId: work.visual.objectId, candidateId: work.visual.candidateId };
  const target = await frozenReview(repo, await put(repo, 'preview/target.png', syntheticDesignPng('target', 32, 32)));
  const runtime = await frozenReview(repo, await put(repo, 'preview/runtime.png', syntheticDesignPng('runtime', 32, 32)));
  const comparison = { ...identity, cases: [
    { conditionId: 'default-phone', targetRef: target, runtimeRef: runtime },
    { conditionId: 'reused-target', targetRef: target, runtimeRef: target },
  ] };
  /** 将组合对照重新冻结到当前视觉封套，使错绑用例只测试候选身份。 */
  async function previewComparison(value) {
    const report = await putJson(repo, 'preview/comparison.json', value);
    const comparisonRef = await frozenReview(repo, report);
    const domain = await putJson(repo, 'preview/domain.json', {
      ...identity, visualStage: 'V4', comparisonRef,
    });
    // 运行对照同时被验收清单收录时，原始记录应去重，仍须按组合对照展开截图。
    const evidence = await putJson(repo, 'preview/comparison-evidence.json', {
      workItemId: work.workItemId, items: [{ ...comparisonRef, status: 'PASS' }],
    });
    work.evidenceRef = await frozenReview(repo, evidence);
    work.visual.domainEvidenceRef = await frozenReview(repo, domain);
    await putJson(repo, workPath, work);
    return callAppWorkshopTool('read_app_workshop_stage', { projectPath: repo, workItemPath: workPath,
      stageId: 'scene-production', visualStage: 'V4' });
  }
  const current = await previewComparison(comparison);
  assert.deepEqual(current.outputs.map(({ path }) => path), [runtime.path]);
  assert.equal(current.records.filter(({ path }) => path === 'preview/comparison.json').length, 1);
  assert.deepEqual((await previewComparison({ ...comparison, candidateId: 'old-layout' })).outputs, []);
});

test('任务阶段重置先预览、默认保留文件，并拒绝过期或跨项目确认', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'reset-check' });
  const other = await mkdtemp(join(tmpdir(), 'workflow-reset-other-'));
  t.after(() => Promise.all([repo, other].map((directory) => rm(directory, { recursive: true, force: true }))));
  const work = await readWork(repo, workPath);
  work.visual.stage = 'V4';
  work.globalState = 'REVIEW';
  const original = await put(repo, `${work.evidenceRoot}/drafts/layout.md`, '未冻结的布局草稿');
  await putJson(repo, `${work.evidenceRoot}/stage-reset-cleanup.json`, {
    schemaVersion: '1.0', workItemId: work.workItemId,
    entries: [{ ...await frozenReview(repo, original), category: 'workflow', stage: 'V4', kind: 'draft' }],
  });
  await putJson(repo, workPath, work);
  const dashboard = callAppWorkshopTool('show_app_workshop', { projectPath: repo, workItemPath: workPath });
  assert.ok(dashboard.current.resetTargets.some(({ id }) => id === 'V3'));
  const inputs = { workItemPath: workPath, targetStage: 'V3', reason: '重新决定组件定位' };
  const first = await resetTool(repo, 'preview', inputs);
  assert.deepEqual(first.affectedStages.map(({ id }) => id), ['V3', 'V4']);
  assert.ok(first.files.some(({ path, action }) => path === original && action === 'keep'));
  assert.deepEqual(await readWork(repo, workPath), work);
  await assert.rejects(resetTool(other, 'apply', { token: first.token }), /请重新预览/);
  await putJson(repo, workPath, { ...work, revision: work.revision + 1 });
  await assert.rejects(resetTool(repo, 'apply', { token: first.token }), /请重新预览/);
  const ready = await resetTool(repo, 'preview', inputs);
  const result = await resetTool(repo, 'apply', { token: ready.token });
  assert.deepEqual(result.removed, []);
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V3');
  assert.equal(await readFile(join(repo, original), 'utf8'), '未冻结的布局草稿');
  assert.deepEqual(await resetTool(repo, 'apply', { token: ready.token }), result);
});

test('V1–V4 各自可成为重置起点，选择 V3 时只重置所选模块', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'reset-home' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { metadata } = await initializeWork({ repo, args: {
    id: 'reset-settings', stack: 'flutter', type: 'PAGE', objective: '设置页面',
  } });
  const otherPath = metadata.workItemPath;
  const work = await readWork(repo, workPath);
  const other = await readWork(repo, otherPath);
  assert.equal(other.projectId, work.projectId);
  for (const [path, item] of [[workPath, work], [otherPath, other]]) {
    item.globalState = 'REVIEW';
    item.visual.stage = 'V4';
    await putJson(repo, path, item);
  }
  const subjectDraft = await put(repo, `${work.evidenceRoot}/drafts/panel.md`, '本模块草稿');
  const otherDraft = await put(repo, `${other.evidenceRoot}/drafts/panel.md`, '另一个模块草稿');
  const upstreamDraft = await put(repo, `${work.evidenceRoot}/drafts/basis.md`, '本模块 V2 草稿');
  const entries = [];
  for (const [path, stage] of [[subjectDraft, 'V4'], [otherDraft, 'V4'], [upstreamDraft, 'V2']]) {
    entries.push({ ...await frozenReview(repo, path), category: 'workflow', kind: 'draft', stage });
  }
  await putJson(repo, `${work.evidenceRoot}/stage-reset-cleanup.json`, {
    schemaVersion: '1.0', workItemId: work.workItemId, entries,
  });
  const dashboard = callAppWorkshopTool('read_app_workshop', { projectPath: repo, workItemPath: otherPath });
  assert.equal(dashboard.current.path, otherPath);
  const targets = dashboard.workItems.find(({ path }) => path === workPath).resetTargets.map(({ id }) => id);
  assert.deepEqual(targets, ['V1', 'V2', 'V3', 'V4']);
  const inputs = { workItemPath: workPath, reason: '返工首页模块', deleteWorkflowFiles: true, deleteEngineeringFiles: true };
  for (const [index, targetStage] of targets.entries()) {
    const preview = await resetTool(repo, 'preview', { ...inputs, targetStage });
    assert.equal(preview.workItemId, work.workItemId);
    assert.deepEqual(preview.affectedStages.map(({ id }) => id), targets.slice(Math.min(index, 2)));
  }
  const ready = await resetTool(repo, 'preview', { ...inputs, targetStage: 'V3' });
  assert.deepEqual(ready.files.filter(({ action }) => action === 'delete').map(({ path }) => path), [subjectDraft]);
  const result = await resetTool(repo, 'apply', { token: ready.token });
  assert.deepEqual(result.removed, [subjectDraft]);
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V3');
  assert.deepEqual(await readWork(repo, otherPath), other);
  assert.equal(await readFile(join(repo, otherDraft), 'utf8'), '另一个模块草稿');
  assert.equal(await readFile(join(repo, upstreamDraft), 'utf8'), '本模块 V2 草稿');
});

test('同时确认两类清理后只移出预览中的文件，并在项目内保留恢复材料', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'MODULE', id: 'reset-both' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  let work = { ...await readWork(repo, workPath), globalState: 'REVIEW', workflowMode: 'light' };
  delete work.moduleStage;
  work.allowedPaths = ['lib/**'];
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' };
  const stage = work.stageId;
  const evidence = work.evidenceRoot;
  const newFile = 'lib/new.dart';
  const existing = await put(repo, 'lib/existing.dart', '实施前已有');
  const draft = await put(repo, `${evidence}/drafts/definition.md`, '本轮草稿');
  await putJson(repo, workPath, work);
  const { packPath, units } = await bindImplementation({ repo, work, workPath, stage, unitPaths: ['lib/**'] });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  await submitPassingUnits({ repo, work, workPath, packPath, units, declaredPaths: [[newFile, existing]] });
  await put(repo, newFile, '新建');
  await put(repo, existing, '已有且修改过');
  const engineering = { category: 'engineering', stage, unitId: units[0].unitId, consumerReview: '已检查该单元和其他调用者。' };
  await putJson(repo, `${evidence}/stage-reset-cleanup.json`, {
    schemaVersion: '1.0', workItemId: work.workItemId,
    entries: [
      { ...await frozenReview(repo, newFile), ...engineering },
      { ...await frozenReview(repo, existing), ...engineering },
      { ...await frozenReview(repo, draft), category: 'workflow', stage, kind: 'draft' },
    ],
  });
  const inputs = { workItemPath: workPath, targetStage: stage, reason: '重新整理范围',
    deleteWorkflowFiles: true, deleteEngineeringFiles: true };
  const active = await resetTool(repo, 'preview', inputs);
  assert.ok(active.files.every(({ action }) => action === 'keep'));
  await completeUnit({ repo, workItem: workPath, resultPath: units[0].resultPath });
  work = await readWork(repo, workPath);
  const reviewed = await resetTool(repo, 'preview', inputs);
  assert.deepEqual(new Set(reviewed.files.filter(({ action }) => action === 'delete').map(({ path }) => path)), new Set([draft, newFile]));
  assert.ok(reviewed.files.some(({ path, action }) => path === packPath && action === 'keep'));
  await put(repo, draft, '预览后有未核对的编辑');
  await assert.rejects(resetTool(repo, 'apply', { token: reviewed.token }), /请重新预览/);
  assert.equal((await readWork(repo, workPath)).revision, work.revision);
  assert.equal(await readFile(join(repo, newFile), 'utf8'), '新建');
  await put(repo, draft, '本轮草稿');
  const current = await resetTool(repo, 'preview', inputs);
  const reset = await resetTool(repo, 'apply', { token: current.token });
  assert.deepEqual(new Set(reset.removed), new Set([draft, newFile]));
  for (const file of reset.removed) {
    await assert.rejects(readFile(join(repo, file)), { code: 'ENOENT' });
    assert.equal(await readFile(join(repo, reset.recoveryPath, 'files', file), 'utf8'), file === newFile ? '新建' : '本轮草稿');
  }
  assert.equal(await readFile(join(repo, existing), 'utf8'), '已有且修改过');
  assert.equal((await readWork(repo, workPath)).globalState, 'RETURN');
  assert.deepEqual(JSON.parse(await readFile(join(repo, reset.recoveryPath, 'result.json'), 'utf8')).removed, reset.removed);
});

test('阶段输出只展示登记的 Markdown，并跳过失效、越界和其他格式', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'registration' });
  const outside = await mkdtemp(join(tmpdir(), 'workshop-pipeline-outside-'));
  t.after(() => Promise.all([repo, outside].map((path) => rm(path, { recursive: true, force: true }))));
  const work = await readWork(repo, workPath);

  const plan = await put(repo, 'spec/module-plan.md', `# 报名方案\n\n报名模块已经登记的 **文字方案**。\n${'文'.repeat(17_000)}`);
  const linked = await put(repo, 'spec/linked.MARKDOWN', '# 清单关联文档\n');
  const image = await put(repo, 'visual/registration.png', syntheticDesignPng('stage-preview', 32, 32));
  const imageRef = await frozenReview(repo, image);
  const retired = await put(repo, 'visual/retired.md', '失效文档');
  await put(outside, 'other.md', '# 项目外文档');
  await symlink(outside, join(repo, 'linked-project'), 'junction');
  const review = await putJson(repo, 'visual/v2-review.json', {
    schemaVersion: '1.0', stage: 'V2', purpose: 'target', decision: 'APPROVED',
    workItemId: work.workItemId, objectId: work.visual.objectId,
    userMessageRef: 'test-only://confirmed-design',
    targetRef: imageRef.path, targetSha256: imageRef.sha256, referenceTarget: imageRef,
    approvedTargetRefs: [imageRef, await frozenReview(repo, linked), { path: 'linked-project/other.md' }],
  });
  const unrelated = await putJson(repo, 'visual/unrelated-review.json', {
    schemaVersion: '1.0', workItemId: 'other-work', referenceTarget: imageRef,
  });
  work.visual.modulePlanRef = await frozenReview(repo, plan);
  work.visual.stage = 'V2';
  work.visual.moduleDesignRef = await frozenReview(repo, retired);
  work.visual.reviews.V2 = await frozenReview(repo, review);
  work.visual.reviews.V3Decomposition = await frozenReview(repo, unrelated);
  work.visual.targets = [null];
  work.invalidatedRefs = [{ path: retired, state: 'V2' }];
  await putJson(repo, workPath, work);
  const before = await readFile(join(repo, workPath));

  const result = await preview(repo, 'scene-production', workPath);
  assert.equal(result.stageId, 'scene-production');
  const planPreview = result.outputs.find((entry) => entry.path === plan);
  assert.equal(planPreview.kind, 'markdown');
  assert.match(planPreview.html, /<h1[^>]*>报名方案<\/h1>/);
  assert.match(planPreview.html, /<strong>文字方案<\/strong>/);
  assert.equal(planPreview.truncated, true);
  assert.ok(result.outputs.some(({ path, html }) => path === linked && html.includes('清单关联文档')));
  assert.ok(result.outputs.every(({ path }) => /\.(md|markdown)$/i.test(path)));
  assert.ok(!result.outputs.some(({ path }) => path === image || path === retired || path === unrelated || path.startsWith('linked-project/')));
  assert.deepEqual((await preview(repo, 'requirements-scope', workPath)).outputs, []);
  assert.deepEqual(await readFile(join(repo, workPath)), before);
  assert.equal(appWorkshopTools.find(({ name }) => name === 'read_app_workshop_stage').annotations.readOnlyHint, true);
});

test('同一个游戏项目推进后，阶段一仍可预览已冻结的立项输出', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'game-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const previous = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(repo, 'stage1-tokens');
  t.after(() => { if (previous === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR; else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previous; });
  const work = await readWork(repo, workPath);
  const concept = await put(repo, 'spec/concept.md', '城市运送构想。\n');
  const conceptRef = await frozenReview(repo, concept);
  const card = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { workItemPath: workPath, conceptPath: concept });
  const { approval } = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: card.token, decision: 'APPROVED' });
  const grilling = await putJson(repo, 'spec/grilling.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, status: 'CLOSED', userMessageRef: 'user:grilling',
    decisions: [{ question: '送到哪里？', answer: '城市中心', userMessageRef: 'user:grilling' }],
  });
  const stageRecord = await putJson(repo, 'spec/stage1.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId,
    stack: work.stack, stage: 1, conceptRef, grillingRef: await frozenReview(repo, grilling),
    approval, grillingAfterUserMessageRef: approval.userMessageRef,
  });
  work.stageId = 'requirements-scope';
  work.gameStageRefs = { 1: await frozenReview(repo, stageRecord) };
  await putJson(repo, workPath, work);

  const result = await preview(repo, 'commercial-initiation', workPath);
  assert.ok(result.outputs.some((entry) => entry.path === concept && entry.html.includes('城市运送构想')));
  const overview = () => callAppWorkshopTool('read_app_workshop', { projectPath: repo, workItemPath: workPath });
  assert.equal((await overview()).stages[0].status, 'completed');
  await put(repo, concept, '改变运输路线');
  const stale = await overview();
  assert.equal(stale.stages[0].status, 'stale');
  assert.deepEqual(stale.current.completedStageIds, []);
  assert.match(stale.warnings.join(''), /重新确认/);
  await put(repo, concept, '城市运送构想。\n');
  assert.equal((await overview()).stages[0].status, 'completed');
  await put(repo, stageRecord, '{}');
  assert.equal((await overview()).stages[0].status, 'stale');
  assert.deepEqual((await preview(repo, 'commercial-initiation', workPath)).outputs, []);
});

test('基础工程和整体验收只在对应的阶段节点展示登记产物', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'foundation-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const foundation = await readWork(repo, workPath);
  const template = await put(repo, 'spec/baseline.md', '已冻结的视觉方向。');
  const frozen = await putJson(repo, 'spec/foundation-visual.json', {
    schemaVersion: '1.0', projectId: foundation.projectId, stack: foundation.stack,
    foundationWorkItemPath: workPath, baselines: [{ route: 'figma-app', ref: await frozenReview(repo, template) }],
  });
  foundation.foundationVisualRef = await frozenReview(repo, frozen);
  await putJson(repo, workPath, foundation);

  const integrationPath = '.workflow-control/work-items/final.json';
  const integration = {
    ...foundation, workItemId: 'final', workItemType: 'INTEGRATION', foundationVisualRef: undefined,
    stageId: 'global-integration-validation', objective: '整体验收', integrationPurpose: 'final',
  };
  const report = await put(repo, 'spec/final-validation.md', '# 最终验收记录');
  const reportIndex = await putJson(repo, 'spec/final-validation.json', {
    schemaVersion: '1.0', workItemId: 'final', items: [{ path: report }],
  });
  integration.integrationEvidenceRef = await frozenReview(repo, reportIndex);
  await putJson(repo, integrationPath, integration);

  const baseline = await preview(repo, 'foundation-engineering', workPath);
  assert.ok(baseline.outputs.some(({ path }) => path === template));
  assert.ok(!baseline.outputs.some(({ path }) => path === report));
  const final = await preview(repo, 'global-integration-validation', integrationPath);
  assert.ok(final.outputs.some(({ path, html }) => path === report && html.includes('最终验收记录')));
  assert.ok(!final.outputs.some(({ path }) => path === reportIndex));
  assert.ok(!final.outputs.some(({ path }) => path === template));
});

test('第四阶段优先展示冻结的全局视觉选稿，并核对确认、摘要和失效记录', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'global-design-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const chosenPath = await put(repo, 'design/selected.png', syntheticDesignPng('selected', 32, 32));
  const otherPath = await put(repo, 'design/other.png', syntheticDesignPng('other', 32, 32));
  const chosen = await frozenReview(repo, chosenPath);
  const reviewPath = await putJson(repo, 'design/selection.json', {
    schemaVersion: '1.0', objectId: 'direction', workItemId: 'visual-design-source', stage: 'BASELINE', purpose: 'visual-baseline',
    candidateId: 'chosen', decision: 'APPROVED', userMessageRef: 'test://choice',
    targetRef: chosen.path, targetSha256: chosen.sha256,
  });
  const baselinePath = await putJson(repo, 'design/baseline.json', {
    schemaVersion: '1.0', baselineId: 'direction', projectId: work.projectId, stack: work.stack,
    candidates: [{ candidateId: 'chosen', path: chosenPath }, { candidateId: 'other', path: otherPath }],
    selectedCandidateId: 'chosen', selectionReviewRef: await frozenReview(repo, reviewPath),
  });
  const foundationPath = await putJson(repo, 'design/foundation.json', {
    schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, foundationWorkItemPath: workPath,
    baselines: [{ route: 'image', ref: await frozenReview(repo, baselinePath) }],
  });
  const plan = await put(repo, 'design/plan.md', '# 视觉方向');
  work.foundationVisualRef = await frozenReview(repo, foundationPath);
  work.planningRef = await frozenReview(repo, plan);
  await putJson(repo, workPath, work);

  const result = await preview(repo, 'foundation-engineering', workPath);
  assert.equal(result.outputs[0].path, chosenPath);
  assert.equal(result.outputs[0].kind, 'image');
  assert.equal(result.outputs[0].category, 'stage4-design');
  assert.match(result.outputs[0].imageData, /^data:image\/png;base64,/);
  assert.ok(result.outputs.some(({ path, kind }) => path === plan && kind === 'markdown'));
  assert.ok(!result.outputs.some(({ path }) => path === otherPath));
  assert.ok(!(await preview(repo, 'scene-production', workPath)).outputs.some(({ kind }) => kind === 'image'));

  work.invalidatedRefs = [{ path: chosenPath, state: 'V1' }];
  await putJson(repo, workPath, work);
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ kind }) => kind === 'image'));
  work.invalidatedRefs = [];
  await putJson(repo, workPath, work);
  await put(repo, chosenPath, syntheticDesignPng('changed', 32, 32));
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ kind }) => kind === 'image'));
});

test('第四阶段预览待审代表稿并在文件变化或阶段重置后隐藏', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'pending-stage4-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const imagePath = await put(repo, 'design/pending.png', syntheticDesignPng('candidate', 32, 32));
  const directionPath = await put(repo, 'design/direction.md', '# 代表稿方向\n日光与界面层次');
  const candidatePath = await putJson(repo, 'design/candidate.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, workItemPath: workPath,
    stage: 'foundation-engineering', purpose: 'representative-visual-direction', status: 'PENDING_USER_REVIEW',
    imageRef: await frozenReview(repo, imagePath),
    directionRef: await frozenReview(repo, directionPath),
  });
  work.foundationDesignPreviewRef = await frozenReview(repo, candidatePath);
  await putJson(repo, workPath, work);

  const { outputs } = await preview(repo, 'foundation-engineering', workPath);
  const [output, direction] = outputs;
  assert.equal(output.path, imagePath);
  assert.equal(output.category, 'stage4-design');
  assert.match(output.title, /待人工确认/);
  assert.match(output.imageData, /^data:image\/png;base64,/);
  assert.equal(direction.path, directionPath);
  assert.equal(direction.kind, 'markdown');
  assert.match(direction.html, /日光与界面层次/);
  assert.ok(!(await preview(repo, 'scene-production', workPath)).outputs.some(({ path }) => path === imagePath));

  await put(repo, imagePath, syntheticDesignPng('changed', 32, 32));
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ path }) => path === imagePath));
  await put(repo, imagePath, syntheticDesignPng('candidate', 32, 32));
  const candidate = JSON.parse(await readFile(join(repo, candidatePath), 'utf8'));
  await putJson(repo, candidatePath, { ...candidate, status: 'APPROVED' });
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ path }) => path === imagePath));
  work.foundationDesignPreviewRef = await frozenReview(repo, candidatePath);
  await putJson(repo, workPath, work);
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ path }) => path === imagePath));
  await putJson(repo, candidatePath, { ...candidate, workItemId: 'another-work-item' });
  work.foundationDesignPreviewRef = await frozenReview(repo, candidatePath);
  await putJson(repo, workPath, work);
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ path }) => path === imagePath));
  await putJson(repo, candidatePath, candidate);
  work.foundationDesignPreviewRef = await frozenReview(repo, candidatePath);
  await putJson(repo, workPath, work);

  const options = { workItemPath: workPath, targetStage: 'foundation-engineering', reason: '重审视觉方向' };
  const ready = await resetTool(repo, 'preview', options);
  assert.ok(ready.files.some(({ path, action }) => path === candidatePath && action === 'keep'));
  await resetTool(repo, 'apply', { token: ready.token });
  const resetWork = await readWork(repo, workPath);
  assert.equal(resetWork.foundationDesignPreviewRef, undefined);
  assert.ok(resetWork.invalidatedRefs.some(({ path }) => path === candidatePath));
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ path }) => [imagePath, directionPath].includes(path)));
});

test('第四阶段只加载所选基础工程的结果，浏览其他阶段时使用活跃基础工程', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'current-foundation' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const currentPlan = await put(repo, 'design/current.md', '当前基础工程结果');
  const oldPlan = await put(repo, 'design/old.md', '另一基础工程结果');
  await putJson(repo, workPath, { ...work, planningRef: await frozenReview(repo, currentPlan) });
  const oldPath = '.workflow-control/work-items/old-foundation.json';
  await putJson(repo, oldPath, { ...work, workItemId: 'old-foundation', globalState: 'COMPLETE',
    planningRef: await frozenReview(repo, oldPlan) });
  const { metadata } = await initializeWork({ repo, args: { id: 'another-stage', type: 'MODULE', stack: work.stack, objective: '另一个模块' } });
  for (const from of [workPath, metadata.workItemPath]) {
    const data = await preview(repo, 'foundation-engineering', from);
    assert.deepEqual(data.outputs.map(({ path }) => path), [currentPlan]);
  }
  assert.deepEqual((await preview(repo, 'foundation-engineering', oldPath)).outputs.map(({ path }) => path), [oldPlan]);
});

test('第四阶段按需分页读取已确认历史稿，过滤重复、当前稿和无效确认', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'history-current' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const image = await put(repo, 'design/one.png', syntheticDesignPng('one', 32, 32));
  const another = await put(repo, 'design/two.png', syntheticDesignPng('two', 32, 32));
  const unconfirmed = await put(repo, 'design/unconfirmed.png', syntheticDesignPng('pending', 32, 32));

  /** 每个基线绑定真实目标摘要及用户确认，修改决定后可检测历史过滤。 */
  async function baseline(id, imagePath, decision = 'APPROVED') {
    const target = await frozenReview(repo, imagePath);
    const reviewPath = await putJson(repo, `design/${id}-review.json`, {
      schemaVersion: '1.0', objectId: id, stage: 'BASELINE', purpose: 'visual-baseline',
      candidateId: 'selected', decision, userMessageRef: 'test://choice',
      targetRef: target.path, targetSha256: target.sha256,
    });
    const baselinePath = await putJson(repo, `design/${id}-baseline.json`, {
      schemaVersion: '1.0', baselineId: id, projectId: work.projectId, stack: work.stack,
      candidates: [{ candidateId: 'selected', path: imagePath }], selectedCandidateId: 'selected',
      selectionReviewRef: await frozenReview(repo, reviewPath),
    });
    return frozenReview(repo, baselinePath);
  }

  const first = await baseline('one', image);
  const second = await baseline('two', another);
  const pending = await baseline('unconfirmed', unconfirmed, 'REJECTED');
  /** 以项目工作项绑定构造不同轮次，状态和目录独立。 */
  async function foundation(id, visualRef) {
    await putJson(repo, `.workflow-control/work-items/${id}.json`, {
      ...work, workItemId: id, globalState: 'COMPLETE', globalVisualBaselineRef: visualRef,
    });
  }
  await foundation('old-one', first);
  await foundation('duplicate-one', first);
  await foundation('old-two', second);
  await foundation('old-unconfirmed', pending);

  /** 历史请求只返回图片，默认结果继续加载当前工作项。 */
  const history = (page) => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'foundation-engineering', workItemPath: workPath, designHistoryPage: page,
  });
  const firstPage = history(1);
  const secondPage = history(2);
  assert.deepEqual(firstPage.designHistory, { page: 1, total: 2 });
  assert.deepEqual(secondPage.designHistory, { page: 2, total: 2 });
  assert.deepEqual(new Set([firstPage.outputs[0].path, secondPage.outputs[0].path]), new Set([image, another]));
  assert.deepEqual(firstPage.reviews, []);
  assert.match(firstPage.outputs[0].imageData, /^data:image\/png;base64,/);
  assert.equal(history(99).designHistory.page, 2);
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ path }) => [image, another].includes(path)));
  assert.throws(() => callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, stageId: 'scene-production', workItemPath: workPath, designHistoryPage: 1,
  }), /历史设计稿须指定阶段 4/);
  assert.throws(() => history(0), /从 1 开始/);

  await putJson(repo, workPath, { ...work, globalVisualBaselineRef: first });
  assert.deepEqual(history(1).outputs.map(({ path }) => path), [another]);
  await put(repo, another, syntheticDesignPng('changed', 32, 32));
  assert.deepEqual(history(1).designHistory, { page: 1, total: 0 });
});

test('Figma 组合方向只展示有有效确认的组合稿', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'figma-combination-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const imagePath = await put(repo, 'design/combined.png', syntheticDesignPng('combination', 32, 32));
  const image = await frozenReview(repo, imagePath);
  const reviewPath = await putJson(repo, 'design/review.json', {
    objectId: 'figma-direction', stage: 'BASELINE', purpose: 'visual-baseline', candidateId: 'combined',
    decision: 'APPROVED', userMessageRef: 'test://choice', targetRef: image.path, targetSha256: image.sha256,
  });
  const baseline = {
    schemaVersion: '1.0', baselineId: 'figma-direction', projectId: work.projectId, stack: work.stack,
    designRoute: 'figma-app', selectedCandidateId: 'combined', candidates: [],
    combination: { candidateId: 'combined', path: imagePath }, selectionReviewRef: await frozenReview(repo, reviewPath),
  };
  const baselinePath = await putJson(repo, 'design/baseline.json', baseline);
  work.globalVisualBaselineRef = await frozenReview(repo, baselinePath);
  await putJson(repo, workPath, work);
  assert.equal((await preview(repo, 'foundation-engineering', workPath)).outputs[0].path, imagePath);
  baseline.selectedCandidateId = '';
  await putJson(repo, baselinePath, baseline);
  work.globalVisualBaselineRef = await frozenReview(repo, baselinePath);
  await putJson(repo, workPath, work);
  assert.ok(!(await preview(repo, 'foundation-engineering', workPath)).outputs.some(({ kind }) => kind === 'image'));
});

test('聊天工坊入口绑定指定项目，刷新和阶段预览保持同一项目', async (t) => {
  const first = await createFixture({ type: 'PAGE', id: 'first-project' });
  const second = await createFixture({ type: 'PAGE', id: 'second-project' });
  t.after(() => Promise.all([first.repo, second.repo].map((repo) => rm(repo, { recursive: true, force: true }))));

  const work = await readWork(second.repo, second.workPath);
  const plan = await put(second.repo, 'spec/second-plan.md', '第二项目的模块方案');
  work.visual.modulePlanRef = await frozenReview(second.repo, plan);
  await putJson(second.repo, second.workPath, work);

  const show = (projectPath, workItemPath) => ({ name: 'show_app_workshop', arguments: {
    projectPath, ...(workItemPath ? { workItemPath } : {}),
  } });
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: show(second.repo) },
    { id: 4, method: 'tools/call', params: { name: 'read_app_workshop', arguments: { projectPath: second.repo } } },
    { id: 5, method: 'tools/call', params: { name: 'read_app_workshop_stage', arguments: {
      projectPath: second.repo, workItemPath: second.workPath, stageId: 'scene-production',
    } } },
    { id: 6, method: 'tools/call', params: { name: 'read_app_workshop', arguments: {} } },
    { id: 7, method: 'tools/call', params: show(first.repo) },
    { id: 8, method: 'tools/call', params: show(second.repo, '../outside.json') },
    { id: 9, method: 'tools/call', params: show(join(second.repo, 'missing')) },
    { id: 10, method: 'tools/call', params: show('relative-project') },
    { id: 11, method: 'resources/read', params: { uri: 'ui://app-workshop/v3/project-workshop.html' } },
    { id: 12, method: 'tools/call', params: { name: 'read_app_workshop_stage', arguments: { stageId: 'scene-production' } } },
  ];
  // 服务进程启动目录属于第一个项目，入口显式传入第二个项目以检查项目隔离。
  const processResult = spawnSync(process.execPath, [MCP], {
    cwd: first.repo, encoding: 'utf8', windowsHide: true, timeout: 15000,
    input: `${requests.map((request) => JSON.stringify({ jsonrpc: '2.0', ...request })).join('\n')}\n`,
  });
  assert.equal(processResult.status, 0, processResult.error?.message || processResult.stderr);
  const replies = new Map(processResult.stdout.trim().split(/\r?\n/).map((line) => {
    const { id, result, error } = JSON.parse(line);
    assert.ifError(error);
    return [id, result];
  }));

  const tools = replies.get(2).tools;
  assert.equal(tools.find(({ name }) => name === 'open_app_workshop'), undefined);
  assert.ok(!tools.some((tool) => tool._meta?.['openai/ui']?.entrypoints?.some(({ type }) => type === 'global')));
  const entry = tools.find(({ name }) => name === 'show_app_workshop');
  assert.ok(tools.find(({ name }) => name === 'read_app_workshop').inputSchema.required.includes('projectPath'));
  assert.ok(tools.find(({ name }) => name === 'read_app_workshop_stage').inputSchema.required.includes('projectPath'));
  assert.equal(tools.find(({ name }) => name === 'preview_app_workshop_reset').annotations.readOnlyHint, true);
  const applyReset = tools.find(({ name }) => name === 'apply_app_workshop_reset');
  assert.equal(applyReset.annotations.destructiveHint, true);
  assert.deepEqual(applyReset._meta.ui.visibility, ['app']);
  const previewReviewReset = tools.find(({ name }) => name === 'preview_app_workshop_review_reset');
  assert.equal(previewReviewReset.annotations.readOnlyHint, true);
  assert.ok(previewReviewReset.inputSchema.required.includes('reviewId'));
  const applyReviewReset = tools.find(({ name }) => name === 'apply_app_workshop_review_reset');
  assert.equal(applyReviewReset.annotations.destructiveHint, true);
  assert.deepEqual(applyReviewReset._meta.ui.visibility, ['app']);
  for (const name of ['open_workshop_inline_review', 'call_workshop_inline_review']) {
    assert.deepEqual(tools.find((tool) => tool.name === name)._meta.ui.visibility, ['app']);
  }
  assert.ok(!tools.some(({ name }) => ['open_workshop_editor', 'read_workshop_editor_handoff'].includes(name)));
  assert.equal(entry.title, '应用创作工坊');
  assert.ok(entry.inputSchema.properties.review.enum.includes('stage5_review'));
  assert.equal(entry._meta.ui.resourceUri, 'ui://app-workshop/v3/project-workshop.html');
  assert.equal(replies.get(3)._meta.ui.resourceUri, 'ui://app-workshop/v3/project-workshop.html');
  assert.deepEqual(replies.get(3).structuredContent.workItems.map(({ id }) => id), ['second-project']);
  assert.match(replies.get(3).structuredContent.editorSession, /^[a-f0-9]{64}$/);
  assert.deepEqual(replies.get(4).structuredContent.workItems.map(({ id }) => id), ['second-project']);
  assert.ok(replies.get(5).structuredContent.outputs.some(({ path, html }) => path === plan && html.includes('第二项目')));
  assert.equal(replies.get(6).isError, true);
  assert.deepEqual(replies.get(7).structuredContent.workItems.map(({ id }) => id), ['first-project']);
  for (const id of [8, 9, 10]) assert.equal(replies.get(id).isError, true, `请求 ${id} 应被拒绝`);
  assert.equal(replies.get(12).isError, true);
  assert.match(replies.get(11).contents[0].text, /read_app_workshop_stage/);
  assert.match(replies.get(11).contents[0].text, /apply_app_workshop_review_reset/);
  assert.match(replies.get(11).contents[0].text, /open_workshop_inline_review/);
  assert.doesNotMatch(replies.get(11).contents[0].text, /open_workshop_editor/);
});

test('统一入口在当前工坊送审、恢复和提交立项，拒绝跨用途参数及过期入口', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'unified' });
  const previous = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(repo, 'stage1-tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previous;
    return rm(repo, { recursive: true, force: true });
  });
  await withWorkshopMcp(repo, async (call) => {
    const target = { projectPath: repo, workItemPath: workPath };
    const args = { ...target, review: 'stage1_concept_review', conceptText: '## 玩法\n沿着山谷收集萤火。\n\n## 目标\n照亮山间小路。' };
    assert.equal((await call('show_app_workshop', { ...args, manifestPath: 'wrong.json' })).isError, true);
    const first = await call('show_app_workshop', args);
    assert.equal(first.isError, undefined, first.content[0].text);
    const { editorSession, focusReviewId, reviewEntries } = first.structuredContent;
    assert.equal(reviewEntries[0].stageId, 'commercial-initiation');
    const open = { editorId: editorSession, workItemPath: workPath, reviewId: focusReviewId };
    const refreshed = await call('read_app_workshop', target);
    assert.equal(refreshed.structuredContent.reviewEntries[0].id, focusReviewId);
    // 另一个连接没有原进程的索引，必须由阶段记录恢复内联正文。
    await withWorkshopMcp(repo, async (resume) => {
      const overview = await resume('show_app_workshop', target);
      const phase = await resume('read_app_workshop_stage', { ...target, stageId: 'commercial-initiation' });
      const record = phase.structuredContent.reviews.find((entry) => entry.openable);
      const restored = await resume('open_workshop_inline_review', {
        editorId: overview.structuredContent.editorSession, workItemPath: workPath, reviewId: record.id });
      assert.equal(restored.structuredContent?.snapshot.conceptText, args.conceptText, restored.content[0].text);
    });
    const { snapshot } = (await call('open_workshop_inline_review', open)).structuredContent;
    assert.equal(snapshot.items.length, 2);
    assert.equal(snapshot.tabReview.token, snapshot.token);
    const submit = await call('call_workshop_inline_review', { editorId: snapshot.editorSession,
      name: 'submit_stage1_concept_review', arguments: { token: snapshot.token, decision: 'APPROVED' } });
    assert.equal(submit.isError, undefined, submit.content[0].text);
    assert.equal((await call('open_workshop_inline_review', open)).isError, true);
  });
});
