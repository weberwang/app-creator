import { join } from 'node:path';
import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';
import { freezeTarget } from './target-fixture.mjs';
import { GAME_STACKS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { needsGraybox } from '../../skills/app-workflow-control/scripts/runtime/game-graybox.mjs';
import { advanceVisual, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { prepareExploration, prepareFormalVisualFixture, put, frozenReview, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { environmentPlanFixture } from './world3d-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';

/** 在隔离项目通过实际工坊接口提交决定，避免把人工批准字段伪造为机器结果。 */
export async function moduleDecision(repo, workPath, stage, feedback = '') {
  const first = stage === 'V1';
  if (first) await prepareExploration(repo, workPath);
  const work = loadWork(repo, workPath);
  const prefix = 'approval/' + work.workItemId + '-' + stage + '-' + work.revision;
  const manifestPath = prefix + '/manifest.json';
  // 纯数据的游戏模块也可能需要试玩，按正式生产范围决定是否附带跳过申请。
  const graybox = first && needsGraybox(repo, work);
  // 试玩只引用实际空间文件，不把设计稿、方向审批或整个合同放进灰盒申请。
  const scene = graybox && work.visual && (work.visual.designRoute === 'world-3d' ? work.visual.domainEvidenceRef : work.visual.sceneDesignRef);
  const { spatialSpecRef, layoutRef, blockoutRef } = scene ? await readWork(repo, scene.path) : {};
  const item = first ? (await createModuleDiagramFixture(repo, prefix)).item
    : { id: 'runtime', title: '实际体验与验收', description: '验证各操作状态及恢复', artifacts: [] };
  const ref = first ? work.visual?.modulePlanRef ?? work.modulePlanRef : await frozenReview(repo, work.evidenceRef.path);
  item.artifacts.push(ref);
  // 带集合的模块在方案和验收卡均须展示同一批次的范围原件。
  if (work.productionScopeRef) item.artifacts.push(work.productionScopeRef);
  if (!first && work.visual?.designRoute === 'world-3d') {
    const evidence = await readWork(repo, work.evidenceRef.path);
    const capture = evidence.items.find(row => ['world-capture', 'runtime-capture'].includes(row.category));
    item.image = await frozenReview(repo, capture.path);
  }
  await putJson(repo, manifestPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, stage, kind: first ? 'module-plan' : 'runtime-acceptance',
    reviewId: 'module', mode: 'all', title: first ? '模块方案' : '审阅与定稿', items: [item],
    ...(graybox && { graybox: { ...grayboxSkip, spatialSpecRef, layoutRef, blockoutRef }, productionBatchId: work.productionBatchId }),
    ...(!first && { evidenceRef: ref, productionGroupsRef: work.productionGroupsRef }),
  });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  try {
    const args = { workItemPath: workPath, manifestPath };
    const card = await callStage5ReviewTool(repo, 'show_stage5_review', args);
    await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token,
      ...(feedback ? { decision: 'REJECTED', feedback } : { decision: 'APPROVED', ...(graybox && grayboxConsent) }) });
    return callStage5ReviewTool(repo, 'read_stage5_review', args).decisionRef;
  } finally {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  }
}

/** 复用已准备的 V1 方案及项目基线，只在工坊审批后推进生产。 */
export async function approvePlan(repo, workPath) {
  const work = await readWork(repo, workPath);
  if (['INTAKE', 'BASELINE'].includes(work.globalState)) {
    work.globalState = 'PROPOSAL';
    await putJson(repo, workPath, work);
  }
  const ref = await moduleDecision(repo, workPath, 'V1');
  return advanceVisual({ repo, workItem: workPath, to: 'V2', decision: ref.path });
}

/** 创建一套最小正式生产材料，支持普通业务、应用页面和游戏界面共用。 */
export async function prepareImplementation(repo, workPath, { command = 'node --version' } = {}) {
  let work = await readWork(repo, workPath);
  // 增量重编方案时，保留原生产组文件，供历史交付复验。
  const prefix = 'fixture-production/' + work.workItemId + (work.moduleIncrementRef ? '-r' + work.revision : '');
  if (work.visual && !work.visual.modulePlanRef) await prepareFormalVisualFixture({ repo, workPath });
  else if (!work.visual && !work.modulePlanRef) {
    const path = await putJson(repo, prefix + '/plan.json', {
      schemaVersion: '1.0', workItemId: work.workItemId,
      productionAnalysis: productionAnalysisFixture('feature'),
      entries: [{ kind: 'function', id: 'feature', requirementId: 'fixture-requirement-1', command }],
    });
    work.modulePlanRef = await frozenReview(repo, path);
    work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
    await putJson(repo, workPath, work);
  }
  if ((work.visual?.stage ?? work.moduleStage) === 'V1') await approvePlan(repo, workPath);
  work = await readWork(repo, workPath);
  const ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
  const sourceRef = await frozenReview(repo, await put(repo, prefix + '/component.txt'));
  const { entries } = await readWork(repo, ref.path);
  // 仅游戏显示模块的新增入口交给主体组，跨状态复用同一响应，纯数据扩关不生成事件。
  const game = work.visual && GAME_STACKS.includes(work.stack);
  const feedbackEvents = game ? entries.filter(row => row.kind === 'function').flatMap(({ id, design }) =>
    design.feedbackCases.filter(row => row.mode === 'new').map(({ event }) => ({
      event, functionId: id, gameFeel: '接收输入后立即切换', juice: '入口高亮', fallback: '保留状态文字',
      level: 'L1', channels: ['visual'], timing: '进入时立即高亮 200 毫秒', stop: '到时或退出时清除高亮',
    }))) : [];
  const stateIds = entries.filter(row => row.kind === 'state').map(row => row.id);
  const hud = work.visual?.hud?.scopeIds?.length ? [{
    id: 'overlay', name: '常驻 HUD', kind: 'hud', art: [], stateIds, dependsOn: ['main'],
    hudRestoration: stateIds.map(stateId => ({ stateId, source: 'annotation', viewport: { width: 320, height: 480 },
      regions: [{ id: 'score', role: 'text', stateId, value: '99', bounds: { x: 18, y: 15, width: 22, height: 18 },
        text: { value: '99', dynamic: true, fontSize: 18, fontFamily: 'Arial', color: '#ffffff' } }] })),
    sourceRef: await frozenReview(repo, await put(repo, prefix + '/hud.txt')),
  }] : [];
  const groups = await putJson(repo, prefix + '/groups.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: ref,
    ...(game && { gameStyle: '剪纸冒险' }),
    ...(work.visual?.designRoute === 'world-3d' && { environmentPlan: environmentPlanFixture() }),
    groups: [{ id: 'main', name: '主体', kind: work.visual?.designRoute?.startsWith('world-') ? 'world' : work.visual ? 'ui' : 'logic',
      ...(work.visual && { art: [{ target: '底色', kind: 'solid', color: '#1C3640' }] }), stateIds, dependsOn: [], sourceRef,
      ...(feedbackEvents.length && { feedbackEvents }) }, ...hud],
    states: stateIds.map(stateId => ({ stateId, groupIds: ['main', ...hud.map(item => item.id)] })), noAssetsReason: '复用原生控件',
  });
  await advanceVisual({ repo, workItem: workPath, to: 'V3', groups: await freezeTarget({ repo, workItem: workPath }, groups) });
  return readWork(repo, workPath);
}

/** 首次审阅通过正式生产链，实施返修沿用已冻结的 V2，两个入口均实际冻结本轮运行报告。 */
export async function prepareRuntimeReview(repo, workPath) {
  const work = await readWork(repo, workPath);
  if (work.visual.stage !== 'V3') await prepareImplementation(repo, workPath);
  await runEngineeringStage({ repo, workPath }, 'V3');
  await advanceVisual({ repo, workItem: workPath, to: 'V4' });
  return readWork(repo, workPath);
}
