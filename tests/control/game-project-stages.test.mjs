import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';
import { confirmFixtureArt } from './foundation-art-fixture.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { readGameRequirements, assertGameArchitectureStructure, assertGameGrilling, assertGameMount, assertGameProjectReady, freezeGameGrilling, gameArchitectureTemplate } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { inspect, inspectWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { getWorkGameCamera, getWorkGameDisplay } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { issueDesignBrief } from '../../skills/app-workflow-control/scripts/runtime/target-design.mjs';
import { commitWorkshopReset, planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { assertGameIntegrationCoverage } from '../../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs';
import { fileIdentityKey } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { callStage3ReviewTool, SHOW_STAGE3_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { attachWorkshopReviewTabs, callStage3DeletionTool, saveWorkshopReviewTab } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';
import { callStage2ReviewTool, SHOW_STAGE2_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { bindImplementation, prepareExploration, prepareGlobalVisualFixture, putFoundationDataFixture, submitPassingUnits } from './controller-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { approveGdd, approveMonetization, gddText, miningChoice, miningPlan, prototypeHtml } from './stage2-gdd-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { callStage4StyleReviewTool, SHOW_STAGE4_STYLE_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { resolveWorkshopImageTargets } from '../../skills/app-workflow-control/scripts/runtime/workshop-image-targets.mjs';

const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));

/** 提供隔离项目及可核验的文件引用，避免触碰真实引擎。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'game-project-stages-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  return { repo, call: (command, ...args) => spawnSync(process.execPath, [cli, command, '--repo', repo, ...args], { encoding: 'utf8', windowsHide: true }) };
}

/** 写入夹具并返回项目内路径，原地修改不改变引用。 */
function write(repo, path, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
  return { path };
}

/** 提取成功命令的结构化结果，失败时保留实际诊断。 */
function passed(result) {
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

/** 主视角和辅助视角分别改参数，保留一项未被勾选的推荐，验证下游只接收用户实际选择。 */
async function approveMiningCamera(repo, workItemPath, briefPath) {
  const positioning = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath, kind: 'gdd-positioning', briefPath });
  await callStage2ReviewTool(repo, 'submit_stage2_review', { token: positioning.token, decision: 'APPROVED', ...miningChoice });
  await confirmExpansion(repo, workItemPath);
  const settings = { 运动: '平面八向', 朝向与镜像: '按移动方向旋转', 镜头移动: '跟随矿车', 显示范围: '周围十格', 遮挡: '无' };
  const candidates = [
    { id: 'side', view: '侧视', label: '侧视采矿', benefit: '便于判断落差', risk: '难判断纵深', controls: '左右移动和跳跃',
      cost: '需制作跳跃动作', settings: { ...settings, 运动: '横向跳跃', 朝向与镜像: '左右翻转' }, images: { 主图: 'docs/side.png' } },
    { id: 'top', view: '正俯视', label: '俯视矿区', benefit: '可观察各方向矿石', risk: '缺少落差提示', controls: '八向移动',
      cost: '需制作转向动画', settings, images: { 主图: 'docs/top.png' } },
    { id: 'map', view: '等距', label: '矿道总览', benefit: '便于规划返程', risk: '边缘目标较小', controls: '拖动查看矿道',
      cost: '需绘制回程标记', settings: { ...settings, 镜头移动: '拖动' }, images: { 主图: 'docs/map.png' } },
  ];
  for (const { label, images } of candidates) writeFileSync(join(repo, images.主图), syntheticDesignPng(label, 640, 360));
  const cameraRef = write(repo, 'docs/camera.json', {
    dimension: '2d', scene: '矿车抵达矿脉入口', recommendedIds: ['side', 'map'], reason: '侧视强调落差，总览便于规划路线', candidates,
  });
  const card = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath, kind: 'game-camera', briefPath: cameraRef.path });
  return callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: card.token, decision: 'APPROVED', selectedId: 'top', selectionDetails: { settings: { ...settings, 显示范围: '周围八格' },
      additionalViews: [{ id: 'map', settings: { ...candidates[2].settings, 显示范围: '整条矿道' } }] },
  });
}

test('从零游戏按人工确认推进 1–3，阶段 4 结构必须通过并持续有效', async (t) => {
  const { repo, call } = fixture(t);
  const previousTokens = process.env.STAGE3_REVIEW_TOKENS_DIR;
  const previousStage1 = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  const previousStage2Tokens = process.env.STAGE2_REVIEW_TOKENS_DIR;
  const previousStage4Tokens = process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
  const previousStage5Tokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const previousResets = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(repo, 'reset-tokens');
  const previousTabs = process.env.WORKSHOP_REVIEW_TABS_DIR;
  const reviewTabs = join(repo, 'review-tabs');
  process.env.STAGE3_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(repo, 'stage1-tokens');
  process.env.STAGE2_REVIEW_TOKENS_DIR = join(repo, 'stage2-tokens');
  process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = join(repo, 'stage4-tokens');
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'stage5-tokens');
  process.env.WORKSHOP_REVIEW_TABS_DIR = reviewTabs;
  t.after(() => {
    if (previousResets === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previousResets;
    if (previousTokens === undefined) delete process.env.STAGE3_REVIEW_TOKENS_DIR;
    else process.env.STAGE3_REVIEW_TOKENS_DIR = previousTokens;
    if (previousStage1 === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previousStage1;
    if (previousStage2Tokens === undefined) delete process.env.STAGE2_REVIEW_TOKENS_DIR;
    else process.env.STAGE2_REVIEW_TOKENS_DIR = previousStage2Tokens;
    if (previousStage4Tokens === undefined) delete process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
    else process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = previousStage4Tokens;
    if (previousStage5Tokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previousStage5Tokens;
    if (previousTabs === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previousTabs;
  });
  const initial = ['--stack', 'phaser', '--type', 'PROJECT', '--id', 'game', '--objective', '玩法题材'];
  const standalone = passed(call('init', '--stack', 'phaser', '--type', 'MODULE', '--id', 'standalone', '--objective', '登记项目之前的独立任务'));
  assert.notEqual(call('init', ...initial, '--stage', 'requirements-scope').status, 0);
  const started = passed(call('init', ...initial));
  const projectPath = started.metadata.workItemPath;
  const shared = ['--work-item', projectPath];
  assert.match(started.metadata.progress, /^进度 1·/);
  assert.ok(started.next.some((step) => step.includes('一套同类游戏的原创推荐构想')));
  assert.throws(() => assertGameProjectReady(repo, loadWork(repo, standalone.metadata.workItemPath)), /必须绑定游戏阶段基线/);
  assert.notEqual(call('init', '--stack', 'phaser', '--type', 'FOUNDATION', '--id', 'premature', '--objective', '过早生产').status, 0);
  const conceptRef = write(repo, 'docs/concept.md', '太空采矿与手动撤离');
  const conceptCard = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { workItemPath: projectPath, conceptPath: conceptRef.path });
  const { approval } = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: conceptCard.token, decision: 'APPROVED' });
  const grillingRef = write(repo, 'docs/grilling.json', {
    schemaVersion: '1.0', workItemId: 'game', status: 'CLOSED', userMessageRef: 'user:grilling',
    decisions: [{ question: '如何撤离？', answer: '返回飞船', userMessageRef: 'user:grilling' }],
  });
  const base = { schemaVersion: '1.0', workItemId: 'game', projectId: 'default-project', stack: 'phaser' };
  const submit = (name, spec) => call('game-stage', ...shared, '--spec', write(repo, `docs/${name}.json`, { ...base, ...spec }).path);
  const kickoff = { stage: 1, conceptRef, approval, grillingRef };
  const root = loadWork(repo, projectPath).evidenceRoot;
  const conceptPreview = write(repo, root + '/previews/abandoned.txt', '已替换的立项预览');
  write(repo, root + '/stage-reset-cleanup.json', { schemaVersion: '1.0', workItemId: 'game',
    entries: [{ ...conceptPreview, category: 'workflow', kind: 'preview', stage: 'commercial-initiation' }] });
  assert.notEqual(submit('missing-order', kickoff).status, 0);
  assert.equal(readFileSync(join(repo, conceptPreview.path), 'utf8'), '已替换的立项预览');
  assert.notEqual(submit('same-message', { ...kickoff, approval: { ...approval, userMessageRef: 'user:grilling' },
    grillingAfterUserMessageRef: 'user:grilling' }).status, 0);
  const productStage = passed(submit('kickoff', { ...kickoff, grillingAfterUserMessageRef: approval.userMessageRef }));
  assert.deepEqual(productStage.metadata.cleanup?.removed, [conceptPreview.path], JSON.stringify(productStage.metadata.cleanup));
  assert.match(productStage.metadata.progress, /^进度 2·/);
  assert.ok(productStage.next.some((step) => step.includes('一套原创推荐 GDD')));
  assert.ok(productStage.next.some((step) => /定位与体验表达.*创意确认或跳过.*核心流程/.test(step)));
  const workshop = readAppWorkshop(repo, { workItemPath: projectPath });
  assert.equal(workshop.current.stageId, 'requirements-scope');
  assert.equal(workshop.stages[0].status, 'completed');
  assert.equal(workshop.stages[1].status, 'current');

  const prototypeRef = write(repo, 'prototype.html', prototypeHtml);
  const flowSource = 'plans/game-loop.drawio';
  const flowPreview = 'plans/game-loop.png';
  const flowSourceText = '<mxfile><diagram>采矿与返航</diagram></mxfile>';
  const flowPreviewBytes = syntheticDesignPng('游戏循环', 6, 6);
  write(repo, flowSource, flowSourceText);
  writeFileSync(join(repo, flowPreview), flowPreviewBytes);
  const productWithDiagram = gddText().replace(/^视角豁免：.*$/mu, '驾驶矿车探索矿区。').replace('完整游戏循环的具体方案。', [
    '完整游戏循环的具体方案。', '', '[审阅图源文件](../plans/game-loop.drawio)', '[审阅图预览](../plans/game-loop.png)',
  ].join('\n'));
  const definition = {
    stage: 2, productRef: write(repo, 'docs/product.md', productWithDiagram),
    prototypeRef, gameLoop: { start: '进场', action: '采矿', resolution: '容量判定', feedback: '背包计数', result: '返航', next: '再玩一次' },
  };
  definition.monetizationReview = await approveMonetization(repo, projectPath, write(repo, 'docs/monetization.md', '本版暂无商业化').path);
  const camera = await approveMiningCamera(repo, projectPath, definition.productRef.path);
  const gameLoopCard = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, {
    workItemPath: projectPath, kind: 'gdd-game-loop', briefPath: definition.productRef.path,
  });
  assert.equal(gameLoopCard.reviewDiagram.sourceRef.path, flowSource);
  assert.deepEqual(Buffer.from(gameLoopCard.reviewDiagram.previewData, 'base64'), flowPreviewBytes);
  write(repo, flowSource, `${flowSourceText}\n`);
  assert.deepEqual((await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath: projectPath, kind: 'gdd-game-loop', briefPath: definition.productRef.path })).reviewRef, gameLoopCard.reviewRef);
  write(repo, flowSource, flowSourceText);
  definition.gddReviews = await approveGdd(repo, projectPath, definition.productRef.path);
  const gameLoopDecision = JSON.parse(readFileSync(join(repo, definition.gddReviews['gdd-game-loop'].cardDecisionRef.path), 'utf8'));
  assert.deepEqual(gameLoopDecision.basis.cameraDecisionRef, camera.decisionRef);
  const cameraDecision = JSON.parse(readFileSync(join(repo, camera.decisionRef.path), 'utf8'));
  assert.deepEqual(cameraDecision.basis.positioningRef, definition.gddReviews['gdd-positioning'].cardDecisionRef);
  assert.deepEqual(gameLoopDecision.basis.reviewDiagram.sourceRef, gameLoopCard.reviewDiagram.sourceRef);
  assert.deepEqual(gameLoopDecision.basis.reviewDiagram.previewRef, gameLoopCard.reviewDiagram.previewRef);
  const unapproved = submit('no-approval', definition);
  assert.notEqual(unapproved.status, 0);
  assert.equal(JSON.parse(unapproved.stderr).metadata.progress, '进度 2·进行中');
  passed(call('transition', ...shared, '--to', 'BLOCKED', '--reason', '等待人工试玩'));
  assert.match(passed(call('status', ...shared)).metadata.progress, /^进度 2·/);
  const loopBrief = write(repo, 'docs/loop.md', '采矿后结算并重开。').path;
  const pendingLoop = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, {
    workItemPath: projectPath, kind: 'core-loop', briefPath: loopBrief, prototypePath: prototypeRef.path,
  });
  const approvedLoop = await callStage2ReviewTool(repo, 'submit_stage2_review', { token: pendingLoop.token, decision: 'APPROVED' });
  // 即使替换整个玩法组决定，也不允许跳过视角或拼入另一轮的定位。
  const forged = structuredClone(definition);
  const forgedLoop = structuredClone(gameLoopDecision);
  delete forgedLoop.basis.cameraDecisionRef;
  const reviews = `${root}/stage2-reviews`;
  forged.gddReviews['gdd-game-loop'].cardDecisionRef = write(repo, reviews + '/forged-loop.json', forgedLoop);
  assert.match(submit('skip-camera', forged).stderr, /游戏视角.*卡片决定/);
  const alteredCamera = structuredClone(cameraDecision);
  alteredCamera.basis.positioningRef = definition.monetizationReview.cardDecisionRef;
  forgedLoop.basis.cameraDecisionRef = write(repo, reviews + '/forged-camera.json', alteredCamera);
  forged.gddReviews['gdd-game-loop'].cardDecisionRef = write(repo, reviews + '/forged-loop.json', forgedLoop);
  assert.match(submit('wrong-positioning', forged).stderr, /游戏视角.*产品方案/);
  // 主视角和签署原文不变时，单独篡改辅助视角的最终参数也不能通过。
  const forgedViews = structuredClone(cameraDecision);
  forgedViews.selectionDetails.additionalViews[0].settings.显示范围 = '整座矿山';
  forgedLoop.basis.cameraDecisionRef = write(repo, reviews + '/forged-views.json', forgedViews);
  forged.gddReviews['gdd-game-loop'].cardDecisionRef = write(repo, reviews + '/forged-loop.json', forgedLoop);
  assert.match(submit('wrong-extra-view', forged).stderr, /游戏视角.*实际确认/);
  // 按状态提示显式解除等待后，前面已确认的所有分组仍须属于同一审阅轮次。
  passed(call('transition', ...shared, '--to', 'INTAKE', '--return-resolution', '原试玩稿已经确认'));
  const existingLoop = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, {
    workItemPath: projectPath, kind: 'core-loop', briefPath: loopBrief, prototypePath: prototypeRef.path,
  });
  assert.deepEqual(existingLoop.decisionRef, approvedLoop.decisionRef);
  // 删除原型和流程图后，阶段推进、进度检查和基础工程绑定仍读取正式产品定义。
  for (const path of [flowSource, flowPreview, prototypeRef.path, cameraDecision.basis.cameraRefs[0].path]) rmSync(join(repo, path));
  const technicalStage = passed(submit('product', {
    ...definition, approval: approvedLoop.approval,
  }));
  assert.match(technicalStage.metadata.progress, /^进度 3·/);
  assert.equal(technicalStage.metadata.gameCamera.settings.显示范围, '周围八格');
  assert.deepEqual(technicalStage.metadata.gameDisplay, { orientation: 'landscape', label: '横屏 · 1920×1080 · 按高适配',
    width: 1920, height: 1080, fitAxis: 'height' });
  const [extra] = technicalStage.metadata.gameCamera.additionalViews;
  assert.equal(technicalStage.metadata.gameCamera.additionalViews.length, 1);
  assert.equal(extra.id, 'map');
  assert.equal(extra.view, '等距');
  assert.equal(extra.controls, '拖动查看矿道');
  assert.equal(extra.settings.显示范围, '整条矿道');
  assert.match(technicalStage.next[0], /多条可行路线.*technicalRoutes.*直接送 stage3_review 同卡选择/u);
  assert.ok(technicalStage.next.some((step) => step.includes('一套推荐技术方案')));

  const { template } = gameArchitectureTemplate(repo, 'phaser');
  const architecturePath = 'docs/architecture.md';
  const architectureTarget = { workItemPath: projectPath, architecturePath };
  // 未决目标如果只有自然语言，没有对应的结构化候选，不能发出无效的选择卡。
  write(repo, architecturePath, '# 技术方案\n- 已选路线：角色跑步采用骨骼动画\n- 待选路线：水花使用视频抽帧或直接绘制多帧\n* 待选路线：烟尘使用粒子或序列帧');
  await assert.rejects(callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, architectureTarget), /技术路线.*未绑定的待选路线：水花.*烟尘/u);
  write(repo, architecturePath, '## 模块规划\n采矿模块负责矿区开采。');
  await assert.rejects(callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, architectureTarget), /内容扩展规划/u);
  const globalDataPath = 'plans/global-data.json';
  const globalData = { schemaVersion: '1.0', scope: 'global', projectId: base.projectId, stack: 'phaser',
    checkedFlows: [{ id: 'restore', description: '重启后可恢复关卡和余额' }],
    dataLayer: { records: [{ id: 'progress', name: '玩家进度', verification: 'restore', fields: [
      { id: 'coins', name: '金币', type: '整数', meaning: '当前余额' },
      { id: 'level', name: '关卡', type: '标识', meaning: '当前关卡' },
    ] }] } };
  const link = '[全局数据实体草案](../plans/global-data.json)';
  const diagramLinks = '[审阅图源文件](../plans/architecture.drawio)\n[审阅图预览](../plans/architecture.png)';
  const architectureDiagramSource = 'plans/architecture.drawio';
  const architectureDiagramPreview = 'plans/architecture.png';
  const architectureDiagramText = '<mxfile><diagram>玩法模块关系</diagram></mxfile>';
  const architectureDiagramBytes = syntheticDesignPng('游戏架构', 6, 6);
  write(repo, architectureDiagramSource, architectureDiagramText);
  writeFileSync(join(repo, architectureDiagramPreview), architectureDiagramBytes);
  const globalDataText = `\uFEFF${JSON.stringify(globalData)}`;
  const globalDataRef = write(repo, globalDataPath, globalDataText);
  const draft = write(repo, architecturePath, [
    '# 技术方案', '采矿、撤离和显示挂载。', '- 已选路线：用户选择角色跑步采用骨骼动画，水花直接绘制多帧。', '', '## 模块接口', '采矿模块和撤离接口。', '',
    miningPlan, '', '## 全局数据', '| 数据实体 | 所有者 |', '| --- | --- |', '| 玩家进度 | **进度服务** |',
    '', '<script>保留原文</script>', '', link, '', diagramLinks,
  ].join('\n'));
  const architecture = { stage: 3, architectureRef: draft, templateVersion: template.templateVersion };
  assert.match(submit('unapproved-architecture', architecture).stderr, /人工确认/);
  assert.match(submit('plain-approval', { ...architecture, approval: {
    decision: 'APPROVED', targetRef: draft, userMessageRef: 'user:approval', userText: '确认方案',
  } }).stderr, /卡片决定/);
  const card = await callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, architectureTarget);
  assert.deepEqual(card.reviewRef, draft);
  assert.equal(card.templateVersion, template.templateVersion);
  assert.deepEqual(card.globalDataDraftRef, { path: globalDataPath });
  assert.equal(card.reviewDiagram.sourceRef.path, architectureDiagramSource);
  assert.deepEqual(Buffer.from(card.reviewDiagram.previewData, 'base64'), architectureDiagramBytes);
  assert.match(card.reviewBodyHtml, /<h1>技术方案<\/h1>/u);
  assert.match(card.items.find(item => item.title === '内容扩展规划').descriptionHtml, /<td>mine1<\/td>/u);
  const dataSection = card.items.find(({ title }) => title === '全局数据');
  assert.match(dataSection.descriptionHtml, /<table>[\s\S]*<th>数据实体<\/th>[\s\S]*<td><strong>进度服务<\/strong><\/td>/u);
  assert.match(dataSection.descriptionHtml, /&lt;script&gt;保留原文&lt;\/script&gt;/u);
  assert.match(dataSection.description, /\| 玩家进度 \| \*\*进度服务\*\* \|/u);
  const fields = dataSection.globalEntities[0].children;
  assert.deepEqual(fields.map(({ id }) => id), ['global-field:progress:coins', 'global-field:progress:level']);
  assert.equal(card.items.some(({ title }) => title === '全局数据字段'), false);

  /** 模拟旧版只登记具体属性的卡片，保留原始审阅令牌与草稿范围。 */
  async function useFieldOnlyBinding(snapshot) {
    await attachWorkshopReviewTabs(snapshot, [repo, SHOW_STAGE3_REVIEW, architectureTarget]);
    const path = join(reviewTabs, 'bindings', `${snapshot.token}.json`);
    const binding = JSON.parse(readFileSync(path, 'utf8'));
    binding.tabs = binding.tabs.filter(({ id }) => !id.startsWith('global-entity:'));
    writeFileSync(path, JSON.stringify(binding));
    return { path, scope: binding.scope };
  }

  const originalBinding = await useFieldOnlyBinding(card);
  await assert.rejects(saveWorkshopReviewTab({ token: card.token, id: 'global-entity:unlisted', operation: 'delete' }), /不包含该标签操作/);
  const deletion = await saveWorkshopReviewTab({ token: card.token, id: 'global-entity:progress', operation: 'delete' });
  assert.deepEqual(deletion.edits, [{ id: 'global-entity:progress', label: '玩家进度', operation: 'delete' }]);
  assert.equal(JSON.parse(readFileSync(originalBinding.path, 'utf8')).scope, originalBinding.scope);
  const feedbackText = '补充撤离失败后的恢复规则\n删除「玩家进度」[global-entity:progress]';
  const submission = { token: card.token, decision: 'REJECTED', feedback: feedbackText };
  await assert.rejects(callStage3ReviewTool(repo, 'submit_stage3_review', submission), /先在实体卡确认删除影响/u);
  const { token } = card;
  const { id } = deletion.edits[0];
  const checked = await callStage3DeletionTool('read_stage3_entity_deletions', { token });
  assert.deepEqual(checked.globalDataDraftRef, globalDataRef);
  const prepared = await callStage3DeletionTool('prepare_stage3_entity_deletion', { token, id, impacts: [
    { id: 'progress', function: '恢复玩家进度', design: '关卡存档模型', acceptance: '重启后可恢复关卡和余额',
      takeover: '由关卡模块存储并恢复关卡和余额', entries: [{ kind: 'flow', id: 'restore' }] },
  ] });
  assert.equal(readFileSync(join(repo, globalDataPath), 'utf8'), globalDataText);
  const { version: planVersion } = prepared.edits[0].deletionPlan;
  const confirmImpact = { token, id, planVersion, cancelImpactIds: [] };
  await assert.rejects(callStage3DeletionTool('approve_stage3_entity_deletion', {
    ...confirmImpact, planVersion: 'stale',
  }), /已变化/u);
  await assert.rejects(callStage3DeletionTool('approve_stage3_entity_deletion', {
    ...confirmImpact, cancelImpactIds: ['unlisted'],
  }), /无效或重复/u);
  await callStage3DeletionTool('approve_stage3_entity_deletion', confirmImpact);
  const feedback = await callStage3ReviewTool(repo, 'submit_stage3_review', submission);
  assert.equal(feedback.feedback, feedbackText);
  assert.deepEqual(feedback.deletionPlans[0].approval.cancelImpactIds, []);
  assert.equal(feedback.deletionPlans[0].impacts[0].takeover, '由关卡模块存储并恢复关卡和余额');
  architecture.architectureRef = write(repo, architecturePath, `采矿模块、撤离接口、显示挂载和撤离失败恢复规则\n\n${miningPlan}\n\n${link}\n\n${diagramLinks}`);
  const oldFieldsCard = await callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, architectureTarget);
  // 退修会产生新一轮，旧令牌不能决定新一轮；当前令牌可继续操作原地修订的实体。
  await assert.rejects(callStage3ReviewTool(repo, 'submit_stage3_review', { token: card.token, decision: 'APPROVED' }), /方案.*已变化/);
  await useFieldOnlyBinding(oldFieldsCard);
  write(repo, globalDataPath, { ...globalData, version: 2 });
  const currentTab = { token: oldFieldsCard.token, id: 'global-entity:progress' };
  assert.deepEqual((await saveWorkshopReviewTab({ ...currentTab, operation: 'delete' })).edits, deletion.edits);
  assert.deepEqual((await saveWorkshopReviewTab({ ...currentTab, operation: 'clear' })).edits, []);
  const approvedFields = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: oldFieldsCard.token, decision: 'APPROVED' });
  write(repo, globalDataPath, globalDataText);

  /** 模拟卡片确认并通过只读入口回读可提交的阶段证据。 */
  async function confirmArchitecture() {
    const pending = await callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, architectureTarget);
    await callStage3ReviewTool(repo, 'submit_stage3_review', { token: pending.token, decision: 'APPROVED' });
    return callStage3ReviewTool(repo, 'read_stage3_review', architectureTarget);
  }

  const confirmed = await callStage3ReviewTool(repo, 'read_stage3_review', architectureTarget);
  assert.deepEqual(confirmed.decisionRef, approvedFields.decisionRef);
  const accepted = { ...architecture, approval: confirmed.approval };
  assert.match(submit('wrong-template', { ...accepted, templateVersion: 'unity-game-1.0' }).stderr, /模板版本/);
  // 模板版本和架构文件路径仍须属于当前项目。
  const reviewedText = readFileSync(join(repo, architecturePath), 'utf8');
  const copiedPlan = write(repo, 'docs/copied-architecture.md', reviewedText);
  assert.notEqual(copiedPlan.path, accepted.architectureRef.path);
  assert.match(submit('copied-plan', { ...accepted, architectureRef: copiedPlan }).stderr, /缺少对当前目标的明确人工通过/);
  const revisedPlan = write(repo, architecturePath, reviewedText + '\n调整启动入口');
  assert.deepEqual(revisedPlan, accepted.architectureRef);
  assert.deepEqual((await callStage3ReviewTool(repo, 'read_stage3_review', architectureTarget)).decisionRef, confirmed.decisionRef);
  const receipt = JSON.parse(readFileSync(join(repo, confirmed.decisionRef.path), 'utf8'));
  assert.deepEqual(receipt.basis.globalDataDraftRef, globalDataRef);
  assert.equal(receipt.basis.reviewDiagram.sourceRef.path, architectureDiagramSource);
  const wrongReceipt = write(repo, confirmed.decisionRef.path.replace(/[^/]+$/, 'wrong-template.json'),
    { ...receipt, basis: { ...receipt.basis, templateVersion: 'wrong' } });
  assert.match(submit('wrong-receipt', { ...accepted, approval: { ...accepted.approval, cardDecisionRef: wrongReceipt } }).stderr,
    /卡片决定与当前固定架构模板不匹配/);
  writeFileSync(join(repo, architectureDiagramPreview), syntheticDesignPng('游戏架构修订', 6, 6));
  assert.deepEqual(receipt.basis.reviewDiagram.previewRef, { path: architectureDiagramPreview });
  assert.deepEqual((await callStage3ReviewTool(repo, 'read_stage3_review', architectureTarget)).decisionRef, confirmed.decisionRef);
  const alternate = write(repo, 'docs/alternate-architecture.md', `替代技术方案\n\n${miningPlan}`);
  const newerCard = await callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, { workItemPath: projectPath, architecturePath: alternate.path });
  await callStage3ReviewTool(repo, 'submit_stage3_review', { token: newerCard.token, decision: 'REJECTED', feedback: '需要调整' });
  assert.match(submit('old-confirmed-architecture', accepted).stderr, /当前阶段的审阅卡/);
  const renewed = await callStage3ReviewTool(repo, SHOW_STAGE3_REVIEW, architectureTarget);
  const renewedDecision = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: renewed.token, decision: 'APPROVED' });
  accepted.approval = renewedDecision.approval;
  assert.equal(passed(submit('architecture', accepted)).metadata.progress, '进度 3·已完成');
  assert.equal(passed(call('check', ...shared)).metadata.progress, '进度 3·已完成');
  const compactProgress = call('status', ...shared, '--progress');
  assert.equal(compactProgress.status, 0);
  assert.equal(compactProgress.stdout.trim(), '进度 3·已完成');

  write(repo, '.workflow-control/work-items/unrelated-broken.json', '{');
  const created = passed(call('init', '--stack', 'phaser', '--type', 'FOUNDATION', '--id', 'foundation', '--objective', '架构回读',
    '--design-image-method', 'prompt-handoff'));
  // 后续测试显式退回产品定义并送审新一轮材料。
  write(repo, flowSource, flowSourceText);
  writeFileSync(join(repo, flowPreview), flowPreviewBytes);
  write(repo, prototypeRef.path, prototypeHtml);
  assert.deepEqual(created.metadata.gameCamera, technicalStage.metadata.gameCamera);
  assert.deepEqual(created.metadata.gameDisplay, technicalStage.metadata.gameDisplay);
  assert.ok(created.next.some((step) => step.includes('只推荐画法，确认后用三张草图探索不同的配色、光影和氛围组合')));
  assert.ok(created.next.some((step) => step.includes('只换时段、天气、光源或滤镜不算新方向')));
  const foundation = loadWork(repo, created.metadata.workItemPath);
  assert.equal(foundation.gameProjectRef.path, projectPath);
  assert.doesNotThrow(() => assertGameProjectReady(repo, foundation));
  assert.equal(getWorkGameCamera(foundation).selectedId, 'top');
  assert.equal(getWorkGameCamera(foundation).settings.显示范围, '周围八格');
  assert.deepEqual(getWorkGameCamera(foundation).cameraDecisionRef, camera.decisionRef);
  // 重新打开工作项制作草图时仍应拿到实际确认的参数，不能沿用推荐视角或调整前的值。
  const styleProposal = write(repo, 'docs/mining-style.json', {
    schemaVersion: '1.0', workItemId: foundation.workItemId, projectId: foundation.projectId, stack: foundation.stack,
    visualResearchRef: visualResearchFixture(repo, foundation.projectId, foundation.stack),
    recommendedId: 'pixel-art', reason: '用像素块区分矿石和轨道。',
  });
  const scope = { workItemPath: created.metadata.workItemPath, stageId: foundation.stageId };
  const style = await callStage4StyleReviewTool(repo, SHOW_STAGE4_STYLE_REVIEW, {
    workItemPath: scope.workItemPath, proposalPath: styleProposal.path,
  });
  assert.deepEqual(style.gameDisplay, technicalStage.metadata.gameDisplay);
  await callStage4StyleReviewTool(repo, 'submit_stage4_style_review', { token: style.token, decision: 'APPROVED', selectedId: 'pixel-art' });
  // 使用真实项目签署的方向，故意带入非法 artReferences 作为下一道校验，避免写入测试设计稿。
  const moduleWork = { ...foundation, workItemType: 'SCENE', globalVisualBaselineRef: styleProposal };
  const plan = { entries: [{ kind: 'state', id: 'mining' }] };
  /** 测试实际设备宽高与设计基准不同的两种情况。 */
  const issue = (width, height) => issueDesignBrief(repo, moduleWork, plan, { mode: 'new', scope: 'scene',
    stateId: 'mining', composition: '矿车和轨道', constraints: '安全区内显示道具', viewport: { width, height },
    safeArea: { x: 0, y: 0, width, height }, artReferences: [] });
  await assert.rejects(issue(390, 844), /屏幕朝向不符/);
  await assert.rejects(issue(844, 390), /artReferences/);
  const { targets } = resolveWorkshopImageTargets(repo, scope);
  assert.equal(targets.length, 3);
  for (const target of targets) {
    assert.match(target.promptFocus, /正俯视.*周围八格.*等距.*整条矿道/);
    assert.match(target.promptFocus, /横屏 · 1920×1080 · 按高适配/);
    assert.doesNotMatch(target.promptFocus, /侧视采矿|左右移动和跳跃/);
  }
  // 过期的对比图不影响已选视角。实际候选清单损坏时仍须拦截，不能沿用缓存。
  const sidePath = join(repo, 'docs/side.png');
  writeFileSync(sidePath, syntheticDesignPng('修改的侧视', 640, 360));
  assert.doesNotThrow(() => assertGameProjectReady(repo, foundation));
  assert.equal(getWorkGameCamera(foundation).selectedId, 'top');
  writeFileSync(sidePath, '损坏的视角图');
  assert.doesNotThrow(() => assertGameProjectReady(repo, foundation));
  assert.deepEqual(resolveWorkshopImageTargets(repo, scope).targets, targets);
  const cameraPath = join(repo, cameraDecision.targetRef.path);
  const cameraSource = readFileSync(cameraPath);
  writeFileSync(cameraPath, '{');
  assert.throws(() => assertGameProjectReady(repo, foundation), /游戏视角清单/);
  assert.throws(() => resolveWorkshopImageTargets(repo, scope), /游戏视角清单/);
  assert.equal(getWorkGameCamera(foundation), undefined);
  assert.equal(getWorkGameDisplay(foundation), undefined);
  writeFileSync(cameraPath, cameraSource);
  assert.doesNotThrow(() => assertGameProjectReady(repo, foundation));
  const report = {
    schemaVersion: '1.0', workItemId: 'foundation', stack: 'phaser', templateVersion: template.templateVersion,
    entryPoints: template.project.entryPoints, nativeSourceRef: write(repo, 'src/game/ui.ts', '正式宿主'),
    layers: template.display.layers.filter(({ optional }) => !optional)
      .map(({ id, mount }) => ({ id, mount, nativePath: { content: 'Play/ContentRoot', popups: 'UI/PopupLayer', loading: 'UI/LoadingLayer' }[id],
        ...(id === 'popups' ? { childCount: 0 } : {}) })),
  };
  const path = `${foundation.evidenceRoot}/display.json`;
  const manifest = { items: [{ path, category: 'architecture-structure', status: 'PASS' }] };
  write(repo, path, { ...report, layers: report.layers.toReversed() });
  assert.throws(() => assertGameArchitectureStructure(repo, foundation, manifest), /缺少.*挂载点/);
  write(repo, path, report);
  assert.throws(() => assertGameArchitectureStructure(repo, foundation, manifest), /正式启动源码/);
  write(repo, report.entryPoints[0], '正式入口');
  assert.doesNotThrow(() => assertGameArchitectureStructure(repo, foundation, manifest));
  // 提示层可省略。一旦挂载，提示层和弹窗层都需要独立提供数值零的回读，HUD 可以有常驻子节点。
  const allLayers = template.display.layers.map(({ id, mount }) => ({
    id, mount, nativePath: id === 'content' ? 'Play/ContentRoot' : mount, childCount: id === 'hud' ? 1 : 0,
  }));
  write(repo, path, { ...report, layers: allLayers });
  assert.doesNotThrow(() => assertGameArchitectureStructure(repo, foundation, manifest));
  for (const id of ['popups', 'toasts']) {
    for (const childCount of [1, undefined, '0']) {
      const layers = allLayers.map((layer) => layer.id === id ? { ...layer, childCount } : layer);
      write(repo, path, { ...report, layers });
      assert.throws(() => assertGameArchitectureStructure(repo, foundation, manifest), /childCount 为 0/, `${id}=${childCount}`);
    }
  }
  write(repo, path, { ...report, layers: report.layers.map((layer) => ({ ...layer, nativePath: layer.nativePath.replace('UI/', 'WrongHost/') })) });
  assert.throws(() => assertGameArchitectureStructure(repo, foundation, manifest), /缺少.*挂载点/);
  const sceneArgs = ['--stack', 'phaser', '--type', 'SCENE', '--id', 'level', '--objective', '采矿场景'];
  assert.match(call('init', ...sceneArgs).stderr, /生产总范围/);
  const scopePath = write(repo, 'docs/production.json', {
    schemaVersion: '1.0', scopeId: 'first', projectId: base.projectId, stack: base.stack,
    objects: [{ objectId: 'level', workItemType: 'SCENE', targetIds: ['mine'] }],
    states: [{ stateId: 'ready', objectId: 'level', description: '已进场' }],
    steps: [{ stepId: 'dig', objectIds: ['level'], stateIds: ['ready'], precondition: '抵达', action: '采矿', expectedResult: '获得矿石', caseId: 'collect' }],
    transitions: [], batches: [{ batchId: 'first', contentIds: ['mine1'], objectIds: ['level'], stepIds: ['dig'], transitionIds: [] }],
  }).path;
  const module = passed(call('init', ...sceneArgs, '--production-scope', scopePath, '--production-batch', 'first')).metadata.workItemPath;
  const scene = loadWork(repo, module);
  assert.equal(scene.gameMount, 'content');
  assert.equal(scene.visual.levelAssemblyRequired, true);
  // 独立 HUD 使用同一游戏架构，无需再为计数器设计一个二维世界和一套关卡。
  const hudScope = write(repo, 'docs/hud-production.json', {
    schemaVersion: '1.0', scopeId: 'counters', projectId: base.projectId, stack: base.stack,
    objects: [{ objectId: 'score', workItemType: 'SCENE', targetIds: ['count'] }],
    states: [{ stateId: 'active', objectId: 'score', description: '显示数量' }],
    steps: [{ stepId: 'gain', objectIds: ['score'], stateIds: ['active'], precondition: '已进场', action: '拾取', expectedResult: '数量增加', caseId: 'gain' }],
    transitions: [], batches: [{ batchId: 'counter', objectIds: ['score'], stepIds: ['gain'], transitionIds: [] }],
  }).path;
  const hudArgs = ['--stack', 'phaser', '--type', 'SCENE', '--id', 'score', '--objective', '采矿计数器',
    '--mount-layer', 'hud', '--production-scope', hudScope, '--production-batch', 'counter'];
  assert.match(call('init', ...hudArgs, '--design-route', 'world-2d').stderr, /独立 HUD.*game-ui/);
  const counter = passed(call('init', ...hudArgs));
  const overlay = loadWork(repo, counter.metadata.workItemPath);
  assert.equal(overlay.gameMount, 'hud');
  assert.equal(overlay.visual.designRoute, 'game-ui');
  assert.equal(overlay.visual.levelAssemblyRequired, undefined);
  assert.doesNotMatch(counter.next.join(' '), /场景／关卡设计/);
  // 已确认免费版本的 HUD 只核对体验，不主动安排商业入口。
  assert.match(counter.next.join(' '), /本版暂无商业化，不新增收费或广告入口/u);
  assert.doesNotMatch(counter.next.join(' '), /主动分析盈利机会/u);
  await prepareExploration(repo, module);
  assert.match(call('visual-stage', '--work-item', module, '--to', 'V2').stderr, /阶段 4 基础工程/);
  const facts = write(repo, 'docs/scene-facts.json', { gateAssessments: {
    F0: { status: 'PASS', reason: '首批范围已确认' }, F1: { status: 'PASS', reason: '已核对入口和批次' },
  } });
  passed(call('reassess', '--work-item', module, '--spec', facts.path));
  for (const state of ['BASELINE', 'PROPOSAL']) passed(call('transition', '--work-item', module, '--to', state));
  const { item } = await createModuleDiagramFixture(repo, 'docs/scene');
  const proposal = loadWork(repo, module);
  // 沿用生产范围的采矿步骤，确保基础工程放行后送审的仍是带有真实反馈决定的原稿。
  const levelPlan = withModuleRules({
    schemaVersion: '1.0', workItemId: proposal.workItemId, objectId: proposal.visual.objectId,
    purpose: '首批采矿场景', dependencies: [],
    entries: [['function', 'collect', '收取矿石'], ['state', 'ready', '已进场'], ['step', 'dig', '采矿']]
      .map(([kind, id, description]) => ({ kind, id, description, requirementId: 'collect',
        acceptance: '确认采矿后背包计数增加', command: 'node --test' })),
  }, { game: true });
  const collect = levelPlan.entries[0];
  collect.trigger = '玩家确认采矿';
  collect.design.feedback = '矿石入账时更新背包总数，连续收取时合并增量提示';
  collect.design.feedbackCases = [{ event: 'ore.collected', trigger: '矿石确认入账', targets: ['step:dig'], notice: 'none', mode: 'new', checks: ['rapid'] }];
  proposal.visual.modulePlanRef = write(repo, 'docs/level.json', levelPlan);
  item.artifacts.push(proposal.visual.modulePlanRef, scene.productionScopeRef);
  write(repo, module, proposal);
  const scenePlan = write(repo, 'docs/scene-plan.json', { schemaVersion: '1.0', stage: 'V1', kind: 'module-plan', graybox: grayboxSkip,
    workItemId: scene.workItemId, productionBatchId: 'first', reviewId: 'level', title: '首批采矿场景', mode: 'all', items: [item] });
  /** 同一份 V1 正式稿应在工程完成后才能送审。 */
  const reviewScene = () => callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: module, manifestPath: scenePlan.path });
  await assert.rejects(reviewScene(), /阶段 4 基础工程/);
  const foundationPath = created.metadata.workItemPath;
  const foundationArgs = ['--work-item', foundationPath];
  Object.assign(foundation.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  write(repo, foundationPath, foundation);
  for (const state of ['BASELINE', 'PROPOSAL', 'REVIEW']) passed(call('transition', ...foundationArgs, '--to', state));
  const review = loadWork(repo, foundationPath);
  await putFoundationDataFixture(repo, review);
  const { packPath, units } = await bindImplementation({ repo, work: review, workPath: foundationPath, stage: 'foundation',
    unitPaths: [report.entryPoints[0]] });
  assert.match(call('transition', ...foundationArgs, '--to', 'IMPLEMENTING').stderr, /基础视觉冻结清单/);
  const baseline = await prepareGlobalVisualFixture(repo, scene);
  review.foundationVisualRef = write(repo, 'docs/foundation-visual.json', { schemaVersion: '1.0', projectId: review.projectId,
    stack: review.stack, foundationWorkItemPath: foundationPath, baselineDecisionRef: await confirmFixtureArt(repo, foundationPath, review, [baseline]),
    baselines: [{ route: 'image', ref: baseline }] });
  write(repo, foundationPath, review);
  assert.match(call('transition', ...foundationArgs, '--to', 'IMPLEMENTING').stderr, /实施包缺少当前全局视觉/);
  const pack = JSON.parse(readFileSync(join(repo, packPath), 'utf8'));
  pack.systemCoverage.modules[0].designRefs.push(review.foundationVisualRef);
  write(repo, packPath, pack);
  passed(call('transition', ...foundationArgs, '--to', 'IMPLEMENTING'));
  await submitPassingUnits({ repo, work: loadWork(repo, foundationPath), workPath: foundationPath, packPath, units });
  passed(call('unit-check', ...foundationArgs, '--result', units[0].resultPath));
  const implementation = loadWork(repo, foundationPath);
  const manifestPath = `${foundation.evidenceRoot}/manifest.json`;
  write(repo, manifestPath, { ...manifest, schemaVersion: '1.0', workItemId: foundation.workItemId, stack: 'phaser', implementationPackageRef: packPath });
  write(repo, path, report);
  write(repo, foundationPath, { ...implementation, evidenceRef: { path: manifestPath }, gateStatus: { ...implementation.gateStatus, F3: 'PASS' } });
  for (const state of ['VALIDATING', 'PASSED']) passed(call('transition', ...foundationArgs, '--to', state));
  await assert.rejects(reviewScene(), /阶段 4 基础工程/);
  const completed = passed(call('transition', ...foundationArgs, '--to', 'COMPLETE'));
  assert.match(completed.next.join(' '), /--production-scope.*--production-batch.*init/);
  const proposed = await reviewScene();
  assert.equal(proposed.decision, 'PENDING');
  assert.match(proposed.items[0].feedbackPlan.details.join(' '), /矿石确认入账.*连续高频/);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: proposed.token, decision: 'APPROVED', ...grayboxConsent });
  assert.doesNotThrow(() => assertGameProjectReady(repo, scene, verifyFoundation));
  write(repo, report.nativeSourceRef.path, '已变化的正式宿主');
  assert.doesNotThrow(() => assertGameProjectReady(repo, scene, verifyFoundation));
  // 同一份架构重新签署后，原基础工程和已送审的场景仍须能通过所有实际证据检查。
  passed(call('game-stage', ...shared, '--return-to', '3', '--reason', '复核原架构'));
  assert.throws(() => assertGameProjectReady(repo, foundation), /阶段 3/);
  // 重审期间基础工程保持完成，等待项目确认后再判断能否继续使用。
  const waiting = inspectWork(repo, loadWork(repo, foundationPath));
  assert.equal(waiting.status, 'BLOCKED');
  assert.match(waiting.next.join(' '), /先完成项目审阅/);
  assert.doesNotMatch(waiting.next.join(' '), /重置|rebind-upstream/);
  const sameArchitecture = await confirmArchitecture();
  assert.notEqual(sameArchitecture.approval.userMessageRef, renewedDecision.approval.userMessageRef);
  passed(submit('same-architecture', { ...architecture, approval: sameArchitecture.approval }));
  assert.deepEqual(foundation.gameProjectRef, { path: projectPath });
  assert.doesNotThrow(() => assertGameProjectReady(repo, scene, verifyFoundation));
  // 视角、定位和玩法组原稿重签后，生产依据不变，回读应指向新的真实决定。
  passed(call('game-stage', ...shared, '--return-to', '2', '--reason', '复核相同视角与产品方案'));
  const sameCamera = await approveMiningCamera(repo, projectPath, definition.productRef.path);
  assert.notDeepEqual(sameCamera.decisionRef, camera.decisionRef);
  definition.gddReviews = await approveGdd(repo, projectPath, definition.productRef.path);
  const sameLoop = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, {
    workItemPath: projectPath, kind: 'core-loop', briefPath: loopBrief, prototypePath: prototypeRef.path,
  });
  const samePlaytest = await callStage2ReviewTool(repo, 'submit_stage2_review', { token: sameLoop.token, decision: 'APPROVED' });
  passed(submit('same-product', { ...definition, approval: samePlaytest.approval }));
  passed(submit('same-camera-architecture', { ...architecture, approval: (await confirmArchitecture()).approval }));
  assert.doesNotThrow(() => assertGameProjectReady(repo, foundation));
  assert.deepEqual(getWorkGameCamera(foundation).cameraDecisionRef, sameCamera.decisionRef);
  // 经济规则只改已有奖励，原技术路线、全局实体和基础工程交付不变。用真实单卡重审走完阶段 2 到 4。
  const priorFoundation = readFileSync(join(repo, foundationPath));
  const decisions = listProjectWorkshopReviewResults(repo, projectPath, loadWork(repo, projectPath));
  const reset = await previewWorkshopReviewReset(repo, { workItemPath: projectPath,
    reviewId: decisions.find(row => row.kind === 'gdd-game-loop').id, reason: '调整矿石兑换比例' });
  assert.ok(reset.affectedStages.every(entry => entry.id === 'requirements-scope'));
  await applyWorkshopReviewReset(repo, reset.token);
  definition.productRef = write(repo, definition.productRef.path, productWithDiagram.replace('核心规则与状态的具体方案。', '采矿每次结算 20 金币。'));
  definition.gddReviews = await approveGdd(repo, projectPath, definition.productRef.path);
  const playtest = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, {
    workItemPath: projectPath, kind: 'core-loop', briefPath: loopBrief, prototypePath: prototypeRef.path,
  });
  assert.equal(playtest.decision, 'APPROVED');
  passed(submit('same-product', { ...definition, approval: playtest.approval }));
  const preserved = await callStage3ReviewTool(repo, 'read_stage3_review', architectureTarget);
  assert.equal(preserved.decision, 'APPROVED');
  // 阶段 2 规格仍在同一路径，保留原技术方案决定及实际确认人消息。
  const technicalDecision = decisions.find(row => row.kind === 'technical-plan');
  assert.deepEqual(preserved.decisionRef, technicalDecision.reviewRef);
  assert.equal(preserved.userMessageRef, technicalDecision.userMessageRef);
  passed(submit('economy-architecture', { ...architecture, approval: preserved.approval }));
  assert.deepEqual(readFileSync(join(repo, foundationPath)), priorFoundation);
  assert.doesNotThrow(() => assertGameProjectReady(repo, scene, verifyFoundation));
  assert.match(readGameRequirements(repo, scene), /20 金币/);
  write(repo, report.nativeSourceRef.path, '');
  assert.throws(() => assertGameProjectReady(repo, scene, verifyFoundation), /宿主来源.*为空/);
  write(repo, report.nativeSourceRef.path, '正式宿主');
  const rolledBack = passed(call('game-stage', ...shared, '--return-to', '2', '--reason', '核心循环变更'));
  assert.equal(rolledBack.metadata.progress, '进度 2·返工中');
  assert.deepEqual(Object.keys(loadWork(repo, projectPath).gameStageRefs), ['1']);
  const reopened = readAppWorkshop(repo, { workItemPath: projectPath });
  assert.equal(reopened.stages[0].status, 'completed');
  assert.equal(reopened.stages[2].status, 'pending');
  assert.throws(() => assertGameProjectReady(repo, foundation), /阶段 3 方案尚未完成/);
  assert.match(call('visual-stage', '--work-item', module, '--to', 'V2').stderr, /技术方案|阶段 3/);
  assert.match(call('reuse-visual', '--work-item', module, '--source-work-item', standalone.metadata.workItemPath,
    '--impact', 'target', '--reason', '旧项目已回退').stderr, /阶段 3/);
  write(repo, module, { ...scene, globalState: 'IMPLEMENTING' });
  const resumed = call('run', '--work-item', module);
  assert.equal(resumed.status, 2);
  assert.match(JSON.parse(resumed.stdout).blocking[0], /阶段 3/);
  write(repo, module, { ...scene, globalState: 'IMPLEMENTING', action: { actionId: 'write', effects: ['external-write'], target: 'fixture' } });
  const blockedAction = call('check-action', '--work-item', module, '--action-id', 'write', '--effect', 'external-write', '--target', 'fixture');
  assert.match(blockedAction.stderr, /阶段 3/);
  const changedPrototype = write(repo, 'prototype-v2.html', prototypeHtml.replace('采矿原型', '修改后采矿原型'));
  assert.match(submit('old-product', { ...definition, approval: {
    ...approval, targetRef: definition.prototypeRef, userMessageRef: 'user:loop', userText: '核心循环通过',
  } }).stderr, /试玩.*卡片决定/);
  const briefPath = write(repo, 'docs/loop-v2.md', '修改后的核心循环说明').path;
  await approveMiningCamera(repo, projectPath, definition.productRef.path);
  definition.gddReviews = await approveGdd(repo, projectPath, definition.productRef.path);
  const loopCard = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath: projectPath, kind: 'core-loop', briefPath, prototypePath: changedPrototype.path });
  const loop = await callStage2ReviewTool(repo, 'submit_stage2_review', { token: loopCard.token, decision: 'APPROVED' });
  passed(submit('new-product', { ...definition, prototypeRef: changedPrototype,
    approval: loop.approval }));
  assert.equal(loadWork(repo, projectPath).gameReturnReason, '核心循环变更');
  assert.match(submit('old-architecture-approval', accepted).stderr, /当前阶段 2 产品基线/);
  // 原型换版只需复核技术方案，定位未变时不再询问创意。
  assert.match(inspect({ repo, workItem: projectPath }).next[0], /technicalRoutes.*stage3_review/u);
  passed(submit('architecture-v2', { ...architecture, approval: (await confirmArchitecture()).approval }));
  assert.equal(loadWork(repo, projectPath).gameReturnReason, undefined);
  assert.doesNotThrow(() => assertGameProjectReady(repo, foundation));
  assert.doesNotThrow(() => assertGameProjectReady(repo, scene, verifyFoundation));
  // 项目路径未变，无需重绑。用户仍可显式重置，清理旧工程执行结果。
  const rebind = ['rebind-upstream', ...foundationArgs, '--reason', '按新架构重验基础工程'];
  assert.match(call(...rebind).stderr, /重置/);
  const previous = loadWork(repo, foundationPath);
  await commitWorkshopReset(repo, foundationPath, planWorkshopReset(repo, foundationPath, previous, 'foundation-engineering', '架构变更'));
  assert.match(call(...rebind).stderr, /上游绑定未变化/);
  const renewedFoundation = loadWork(repo, foundationPath);
  assert.deepEqual(renewedFoundation.gameProjectRef, previous.gameProjectRef);
  assert.doesNotThrow(() => assertGameProjectReady(repo, renewedFoundation));
  assert.ok(!renewedFoundation.globalVisualBaselineRef && !renewedFoundation.foundationVisualRef && !renewedFoundation.globalDataRef);
  assert.ok(!renewedFoundation.implementationPackageRef && !renewedFoundation.evidenceRef);
  // 仅重做基础工程时保留立项和范围检查，方案至交付须重新执行。
  assert.deepEqual(renewedFoundation.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'NOT_RUN', F3: 'NOT_RUN', F4: 'NOT_RUN' });
  assert.equal(renewedFoundation.returnRecord.returnState, 'PROPOSAL');
  // 原场景可以保留挂载和生产批次。传错新范围时先拒绝，不能破坏重置后可重试的状态。
  await commitWorkshopReset(repo, module, planWorkshopReset(repo, module, loadWork(repo, module), 'V1', '重做首批关卡'));
  const pendingScene = loadWork(repo, module);
  const sceneRebind = ['rebind-upstream', '--work-item', module, '--reason', '更新首批关卡架构'];
  assert.match(call(...sceneRebind, '--production-scope', scopePath, '--production-batch', 'unknown').stderr, /未知生产批次/);
  assert.deepEqual(loadWork(repo, module), pendingScene);
  assert.match(call(...sceneRebind).stderr, /上游绑定未变化/);
  // 显式切换范围文件路径时才需要重绑，继续核对原有批次和挂载点。
  const newScope = write(repo, 'docs/production-v2.json', readFileSync(join(repo, scopePath), 'utf8'));
  passed(call(...sceneRebind, '--production-scope', newScope.path, '--production-batch', 'first'));
  const renewedScene = loadWork(repo, module);
  assert.deepEqual(renewedScene.gameProjectRef, renewedFoundation.gameProjectRef);
  assert.deepEqual(renewedScene.productionScopeRef, newScope);
  assert.equal(renewedScene.productionBatchId, scene.productionBatchId);
  assert.equal(renewedScene.gameMount, scene.gameMount);
  assert.throws(() => assertGameProjectReady(repo, renewedScene, verifyFoundation), /阶段 4 基础工程/);
});

/** 对照同一既有工程在绑定模板前后的证据要求，避免局部改动被强制迁移。 */
test('E02 未绑定模板的游戏沿用原生结构，绑定后须提供固定挂载证据', (t) => {
  const { repo } = fixture(t);
  const foundation = { workItemId: 'base', stack: 'phaser' };
  const scene = { workItemId: 'scene', stack: 'phaser', visual: { objectId: 'level' } };
  assert.doesNotThrow(() => assertGameArchitectureStructure(repo, foundation, { items: [] }));
  assert.doesNotThrow(() => assertGameMount(repo, scene, []));

  // 显式绑定后，同样的空证据不能通过模板检查。
  foundation.gameProjectRef = write(repo, 'project.json', { stack: 'phaser' });
  scene.gameMount = 'content';
  assert.throws(() => assertGameArchitectureStructure(repo, foundation, { items: [] }), /缺少与模板匹配的入口/);
  assert.throws(() => assertGameMount(repo, scene, []), /缺少.*挂载点/);
});

/** Roblox 的保存模板和玩家实例有不同的根，层名一致仍须核对实际宿主。 */
test('E02 Roblox V4 拒绝 StarterGui 模板路径，只接受玩家实例挂载', (t) => {
  const { repo } = fixture(t);
  const work = { workItemId: 'hud', stack: 'roblox', gameMount: 'hud', visual: { objectId: 'score' } };
  const path = 'evidence/mount.json';
  const evidence = [{ path, category: 'architecture-mount' }];
  const report = {
    schemaVersion: '1.0', workItemId: 'hud', stack: 'roblox', hostId: 'score', layer: 'hud',
    nativeSourceRef: write(repo, 'evidence/tree.json', { name: 'Score' }),
  };
  write(repo, path, { ...report, nativePath: 'StarterGui/GameUI/HudLayer/Score' });
  assert.throws(() => assertGameMount(repo, work, evidence), /缺少.*挂载点/);
  write(repo, path, { ...report, nativePath: 'Players/Test/PlayerGui/GameUI/HudLayer/Score' });
  assert.doesNotThrow(() => assertGameMount(repo, work, evidence));
});

test('V4 回读须匹配冻结挂载层和实际宿主', (t) => {
  const { repo } = fixture(t);
  const work = { workItemId: 'hud', stack: 'phaser', gameMount: 'hud', visual: { objectId: 'hud-display' } };
  const report = { schemaVersion: '1.0', workItemId: 'hud', stack: 'phaser', hostId: 'hud-display',
    layer: 'hud', nativeSourceRef: write(repo, 'ui.ts', '实际 UI'), nativePath: 'UI/PopupLayer/Hud' };
  const path = 'evidence/mount.json';
  write(repo, path, report);
  assert.throws(() => assertGameMount(repo, work, [{ path, category: 'architecture-mount' }]), /缺少.*挂载点/);
  write(repo, path, { ...report, nativePath: 'UI/HudLayer/Hud' });
  assert.doesNotThrow(() => assertGameMount(repo, work, [{ path, category: 'architecture-mount' }]));
  write(repo, path, { ...report, nativePath: 'UI/HudLayer' });
  assert.throws(() => assertGameMount(repo, work, [{ path, category: 'architecture-mount' }]), /缺少.*挂载点/);
  work.gameMount = 'content';
  write(repo, path, { ...report, layer: 'content', nativePath: 'Level/Unrelated' });
  assert.throws(() => assertGameMount(repo, work, [{ path, category: 'architecture-mount' }]), /缺少.*挂载点/);
  write(repo, path, { ...report, layer: 'content', nativePath: 'Level/ContentRoot/Object' });
  assert.doesNotThrow(() => assertGameMount(repo, work, [{ path, category: 'architecture-mount' }]));
});

test('游戏 V1 离开后冻结 Grilling，并约束变更后的复用', (t) => {
  const { repo } = fixture(t);
  const work = { stack: 'phaser', visual: { stage: 'V1' } };
  freezeGameGrilling(repo, work);
  work.visual.stage = 'V2';
  work.grillingRef = write(repo, 'grilling.json', '新的拷问');
  assert.throws(() => assertGameGrilling(repo, work), /仅在 V1/);
  delete work.gameGrillingRef;
  work.visual.stage = 'V1';
  const previous = work.grillingRef;
  freezeGameGrilling(repo, work);
  work.visual.stage = 'V3';
  assert.doesNotThrow(() => assertGameGrilling(repo, work));
  write(repo, previous.path, '替换旧答复');
  assert.doesNotThrow(() => assertGameGrilling(repo, work));
});

test('阶段 7 只为真实跨模块用例要求对应的阶段 6 覆盖', (t) => {
  const { repo } = fixture(t);
  const work = { gameProjectRef: { path: 'project.json' } };
  const sourcePackageRef = write(repo, 'feature.json', '阶段 6 的已冻结包');
  const key = fileIdentityKey(repo, sourcePackageRef.path);
  const features = new Set([key]);
  const packages = new Map([[key, { packRef: sourcePackageRef, objectIds: ['level', 'results'] }]]);
  const cases = [{ caseId: 'cross', objectIds: ['level', 'results'] }, { caseId: 'single', objectIds: ['level'] }];
  assert.doesNotThrow(() => assertGameIntegrationCoverage(repo, work, { cases: [cases[1]] }, packages, new Set()));
  assert.throws(() => assertGameIntegrationCoverage(repo, work, { cases: [{ ...cases[1], crossModule: true }] }, packages, new Set()), /阶段 6 集成证据/);
  assert.throws(() => assertGameIntegrationCoverage(repo, work, { cases }, packages, features), /阶段 6 集成证据/);
  const scope = { cases, systemCoverageMappings: [{ sourcePackageRef, objectIds: ['level', 'results'], verifications: [{ caseId: 'cross' }] }] };
  assert.throws(() => assertGameIntegrationCoverage(repo, work, scope, packages, new Set()), /阶段 6 集成证据/);
  assert.doesNotThrow(() => assertGameIntegrationCoverage(repo, work, scope, packages, features));
});

test('游戏立项走查原地修订后保留已有决定，未送审的产品阶段不显示为过期', async (t) => {
  const { repo, call } = fixture(t);
  const previous = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(repo, 'stage1-tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previous;
  });
  const { metadata: { workItemPath } } = passed(call('init', '--stack', 'phaser', '--type', 'PROJECT',
    '--id', 'game', '--objective', '采集与撤离'));
  const conceptRef = write(repo, 'docs/concept.md', '星际采矿。');
  const prior = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { workItemPath, conceptPath: conceptRef.path });
  const { approval } = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: prior.token, decision: 'APPROVED' });
  const grilling = { schemaVersion: '1.0', workItemId: 'game', status: 'CLOSED', userMessageRef: 'user:round',
    decisions: [{ question: '如何撤离？', answer: '返回飞船', userMessageRef: 'user:answer' }] };
  const grillingRef = write(repo, 'docs/grilling.json', grilling);
  const kickoff = write(repo, 'docs/kickoff.json', { schemaVersion: '1.0', workItemId: 'game', projectId: 'default-project',
    stack: 'phaser', stage: 1, conceptRef, approval, grillingRef, grillingAfterUserMessageRef: approval.userMessageRef });
  passed(call('game-stage', '--work-item', workItemPath, '--spec', kickoff.path));
  // 只调整走查，立项稿件本身保持不变。
  write(repo, grillingRef.path, { ...grilling, userMessageRef: 'user:next-round' });
  const { reviews: [row] } = readAppWorkshopStage(repo, { workItemPath, stageId: 'commercial-initiation' });
  assert.equal(row.recheck, undefined);
  assert.equal(row.decision, 'APPROVED');
  assert.notEqual(readAppWorkshop(repo, { workItemPath }).current.state, 'RETURN');
});
