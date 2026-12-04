import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { appWorkshopTools, callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

/** 经项目工具入口查询实际工作项已登记的阶段输出。 */
function preview(repo, stageId, workItemPath) {
  return callAppWorkshopTool('read_app_workshop_stage', { projectPath: repo, stageId, workItemPath });
}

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
  const work = await readWork(repo, workPath);
  const concept = await put(repo, 'spec/concept.md', '城市运送构想。\n');
  const stageRecord = await putJson(repo, 'spec/stage1.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId,
    stack: work.stack, stage: 1, conceptRef: await frozenReview(repo, concept),
  });
  work.stageId = 'requirements-scope';
  work.gameStageRefs = { 1: await frozenReview(repo, stageRecord) };
  await putJson(repo, workPath, work);

  const result = await preview(repo, 'commercial-initiation', workPath);
  assert.ok(result.outputs.some((entry) => entry.path === concept && entry.html.includes('城市运送构想')));
  const overview = () => callAppWorkshopTool('read_app_workshop', { projectPath: repo, workItemPath: workPath });
  assert.equal((await overview()).stages[0].status, 'completed');
  await put(repo, stageRecord, '{}');
  assert.equal((await overview()).stages[0].status, 'pending');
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
    { id: 11, method: 'resources/read', params: { uri: 'ui://app-workshop/project-workshop.html' } },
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
  assert.equal(entry.title, '打开当前项目的工作流');
  assert.ok(entry.inputSchema.required.includes('projectPath'));
  assert.equal(entry._meta.ui.resourceUri, 'ui://app-workshop/project-workshop.html');
  assert.equal(replies.get(3)._meta.ui.resourceUri, 'ui://app-workshop/project-workshop.html');
  assert.deepEqual(replies.get(3).structuredContent.workItems.map(({ id }) => id), ['second-project']);
  assert.deepEqual(replies.get(4).structuredContent.workItems.map(({ id }) => id), ['second-project']);
  assert.ok(replies.get(5).structuredContent.outputs.some(({ path, html }) => path === plan && html.includes('第二项目')));
  assert.equal(replies.get(6).isError, true);
  assert.deepEqual(replies.get(7).structuredContent.workItems.map(({ id }) => id), ['first-project']);
  for (const id of [8, 9, 10]) assert.equal(replies.get(id).isError, true, `请求 ${id} 应被拒绝`);
  assert.equal(replies.get(12).isError, true);
  assert.match(replies.get(11).contents[0].text, /read_app_workshop_stage/);
});
