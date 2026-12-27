import assert from 'node:assert/strict';
import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advanceVisual, completeUnit, initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { bindEvidence, bindImplementation, frozenReview, prepareExploration, prepareFormalVisualFixture, put, putJson, readWork, submitPassingUnits } from './controller-fixture.mjs';
import { moduleDecision } from './module-phase-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';

/** 以单画面棋盘作为玩法场景。每关复用同一入口和操作，只替换棋盘数据。 */
function boardScope() {
  const batch = { objectIds: ['board'], stepIds: ['enter'], transitionIds: [] };
  const content = { mode: 'configured', caseId: 'play' };
  return {
    schemaVersion: '1.0', scopeId: 'puzzle', stack: 'cocos', projectId: 'board-game',
    objects: [{ objectId: 'board', workItemType: 'SCENE', targetIds: ['pieces'] }],
    states: [{ stateId: 'ready', objectId: 'board', description: '棋盘就绪' }],
    steps: [{ stepId: 'enter', objectIds: ['board'], stateIds: ['ready'], caseId: 'play',
      precondition: '选关完成', action: '进入关卡', expectedResult: '加载所选棋盘' }],
    transitions: [],
    batches: [
      { ...batch, batchId: 'first', levelContent: { ...content, kind: 'first', levelIds: ['L01'] } },
      { ...batch, batchId: 'more', dependsOn: ['first'], levelContent: { ...content, kind: 'content', levelIds: ['L02', 'L03'] } },
    ],
  };
}

/** 只到正式送审入口，便于区分前置拒绝与后续提交、推进阶段的错误。 */
export async function showLevelPlan(repo, workPath) {
  const work = await readWork(repo, workPath);
  const prefix = 'review/' + work.workItemId;
  const item = work.visual ? (await createModuleDiagramFixture(repo, prefix)).item
    : { id: 'level-content', title: '追加两关', description: '只换棋盘配置，回归首关及解锁状态。', artifacts: [] };
  item.artifacts.push(work.productionScopeRef, work.visual?.modulePlanRef ?? work.modulePlanRef);
  const manifestPath = await putJson(repo, prefix + '/plan.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'module-plan',
    reviewId: 'module', mode: 'all', title: '本批关卡', productionBatchId: work.productionBatchId, items: [item], graybox: grayboxSkip,
  });
  const args = { workItemPath: workPath, manifestPath };
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', args);
  return { args, card, work };
}

/** 同一工坊入口分别提交首关设计图和后续纯数据说明，绑定当前批次与冻结范围。 */
export async function approveLevelPlan(repo, workPath) {
  const { args, card, work } = await showLevelPlan(repo, workPath);
  if (!work.visual) {
    assert.equal(card.items[0].hasImage, false);
    assert.match(card.items[0].description, /2 个关卡.*board.*复用 first/s);
  }
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED', ...grayboxConsent });
  const { decisionRef } = await callStage5ReviewTool(repo, 'read_stage5_review', args);
  return advanceVisual({ repo, workItem: workPath, to: 'V2', decision: decisionRef.path });
}

/** 给通用工程夹具补齐关卡运行输出及生产范围，不能用控制文件代替实际观察。 */
async function addBoardEvidence(repo, work, sourceRef) {
  const root = work.evidenceRoot;
  const run = await putJson(repo, root + '/levels.json', {
    schemaVersion: '1.0', status: 'PASS', workItemId: work.workItemId, caseId: 'play',
    scenes: [{ sceneId: 'board', sourceRef, levels: [{ levelId: 'L01', status: 'PASS', result: '首关棋盘已加载' }] }],
  });
  const path = await putJson(repo, root + '/coverage.json', {
    schemaVersion: '1.0', status: 'PASS', scopeId: 'puzzle', workItemId: work.workItemId, projectId: work.projectId,
    stack: work.stack, visualStage: 'V3', productionBatchId: work.productionBatchId,
    implementationPackageRef: work.implementationPackageRef.path,
    cases: [{ caseId: 'play', objectIds: ['board'], stepIds: ['enter'], stateIds: ['ready'], transitions: [],
      evidenceRef: await frozenReview(repo, run) }],
  });
  const manifest = await readWork(repo, work.evidenceRef.path);
  manifest.items.push({ category: 'production-coverage', path, status: 'PASS' },
    { category: 'production-output', path: run, status: 'PASS' });
  await putJson(repo, work.evidenceRef.path, manifest);
}

/** 在隔离目录中走到首关 V4，保留未审批状态，方便核对提交前后的区别。 */
export async function prepareFirstLevel(t) {
  const repo = await mkdtemp(join(tmpdir(), 'board-level-'));
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const scope = boardScope();
  const args = { stack: scope.stack, 'project-id': scope.projectId, 'production-scope': await putJson(repo, 'spec/scope.json', scope) };
  const result = await initializeWork({ repo, args: { ...args, id: 'board-first', type: 'SCENE', objective: '实现首关棋盘',
    'object-id': 'board', 'design-route': 'game-ui', 'production-batch': 'first' } });
  const workPath = result.metadata.workItemPath;
  const binding = { repo, workItem: workPath };
  await prepareExploration(repo, workPath);
  await prepareFormalVisualFixture({ repo, workPath });
  let work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  await putJson(repo, workPath, work);
  await approveLevelPlan(repo, workPath);
  work = await readWork(repo, workPath);
  const sourceRef = await frozenReview(repo, await putJson(repo, 'assets/first.json', { levelId: 'L01', cells: [1, 2] }));
  const groups = await putJson(repo, 'spec/groups.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual.modulePlanRef,
    groups: [
      { id: 'layout', name: '棋盘数据', kind: 'data', stateIds: [], dependsOn: [], sourceRef },
      { id: 'board', name: '棋盘', kind: 'ui', art: [{ target: '棋盘底色', kind: 'solid', color: '#DEBE74' }],
        stateIds: ['ready'], targetIds: ['pieces'], dependsOn: ['layout'],
        sourceRef: await frozenReview(repo, await put(repo, 'assets/board.ts')),
        feedbackEvents: [{ event: 'enter', functionId: 'open', gameFeel: '立即响应', juice: '高亮棋子', fallback: '显示棋子标记',
          level: 'L1', channels: ['visual'], timing: '棋盘就绪时高亮 200 毫秒', stop: '到时或离开棋盘时清除高亮' }] },
    ],
    states: [{ stateId: 'ready', groupIds: ['board'] }], gameStyle: '纸上棋局', noAssetsReason: '纯色棋盘底和文字棋子',
  });
  const { freezeTarget } = await import('./target-fixture.mjs');
  await advanceVisual({ ...binding, to: 'V3', groups: await freezeTarget(binding, groups) });
  work = await readWork(repo, workPath);
  work.gateStatus.F2 = 'PASS';
  await putJson(repo, workPath, work);
  await transitionWork({ ...binding, to: 'REVIEW', args: {} });
  work = await readWork(repo, workPath);
  const context = { repo, workPath, stage: 'V3' };
  const { packPath, units } = await bindImplementation({ ...context, work, unitPaths: ['assets/play.ts'] });
  const pack = await readWork(repo, packPath);
  pack.productionScopeRef = work.productionScopeRef;
  pack.productionBatchId = work.productionBatchId;
  await putJson(repo, packPath, pack);
  await transitionWork({ ...binding, to: 'IMPLEMENTING', args: {} });
  await submitPassingUnits({ ...context, work: await readWork(repo, workPath), packPath, units });
  await completeUnit({ ...binding, resultPath: units[0].resultPath });
  work = await readWork(repo, workPath);
  await bindEvidence({ ...context, work, packPath });
  await addBoardEvidence(repo, work, sourceRef);
  await transitionWork({ ...binding, to: 'VALIDATING', args: {} });
  await advanceVisual({ ...binding, to: 'V4' });
  return { repo, workPath, args };
}

/** 只有真实验收决定及完成归档都写入后，才把首关作为后续扩关的来源。 */
export async function acceptFirstLevel({ repo, workPath }) {
  const decision = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ repo, workItem: workPath, to: 'PASSED', args: { decision: decision.path } });
  await transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} });
  return readWork(repo, workPath);
}
