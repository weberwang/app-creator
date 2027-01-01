import { stage4ArtFixture } from './stage4-art-fixture.mjs';
import assert from 'node:assert/strict';
import { readFile, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { advanceVisual, completeUnit, inspect, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareWorkRecords, reassessWork, recordWorkResult } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { assertPlanningArtFiles } from '../../skills/app-workflow-control/scripts/runtime/planning-review-files.mjs';
import { loadProfile } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { createFixture, frozenReview, prepareExploration, put, putJson, readWork, writeRuntimeFixture } from './controller-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 不提前生成实施包，先在隔离项目中完成适用的卡片送审。 */
async function planningFixture(t, type) {
  const { repo, workPath: workItem } = await createFixture({ type });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const input = { repo, workItem };
  /** 每次从磁盘读取已提交的版本。 */
  const read = () => loadWork(repo, workItem);
  /** 依照控制器实际迁移，避免手工伪造规划状态。 */
  const move = (to) => transitionWork({ ...input, to, args: {} });
  const specPath = await putJson(repo, 'docs/facts.json', { gateAssessments: {
    F0: { status: 'PASS', reason: '核对本地任务范围' }, F1: { status: 'PASS', reason: '确认输入和验收要求' },
  } });
  await reassessWork({ ...input, specPath });
  await move('BASELINE');
  await move('PROPOSAL');
  const work = read();
  if (type === 'MODULE') {
    work.modulePlanRef = await frozenReview(repo, await putJson(repo, 'docs/feature.json', {
      schemaVersion: '1.0', workItemId: work.workItemId,
      productionAnalysis: productionAnalysisFixture('feature'),
      entries: [{ kind: 'function', id: 'feature', requirementId: 'fixture-requirement-1', command: 'node --version' }],
    }));
    await putJson(repo, workItem, work);
    await prepareExploration(repo, workItem);
  }
  /** 各卡分别保存，历史退回文件允许保留，当前槽必须能核对。 */
  async function show(kind, items, options = {}) {
    const manifestPath = await putJson(repo, 'docs/' + (options.reviewId ?? kind) + '.json', {
      schemaVersion: '1.0', stage: type === 'FOUNDATION' ? '4' : 'V1', kind, reviewId: kind,
      workItemId: work.workItemId, title: '审阅' + kind, mode: 'all', items, ...options,
    });
    return callStage5ReviewTool(repo, type === 'FOUNDATION' ? 'show_art_review' : 'show_stage5_review', { workItemPath: workItem, manifestPath });
  }
  /** 真实生成决定文件和登记槽，决定内容仅用于合成项目。 */
  function submit(card, decision = 'APPROVED') {
    return callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision, ...(decision === 'REJECTED' && { feedback: '补全细节' }) });
  }
  /** 通过已确认引用冻结计划，再按原证据清单提交单元和工程验收。 */
  async function complete(decisions, beforeImplementation, illustration) {
    const work = read();
    const executionUnits = [{ unitId: 'main', owner: 'test', paths: ['lib/main.dart'], acceptanceCommands: ['node --version'] }];
    const systemCoverage = createSystemCoverage(repo, work, executionUnits);
    systemCoverage.modules[0].designRefs.push(...decisions.map(({ decisionRef }) => decisionRef));
    const planPath = await putJson(repo, 'docs/plan.json', { executionUnits, systemCoverage,
      gateAssessments: { F2: { status: 'PASS', reason: '已按确认稿冻结任务和验收命令' } } });
    const prepared = await prepareWorkRecords({ ...input, planPath });
    assert.equal(prepared.status, 'PASS');
    await assert.rejects(prepareWorkRecords({ ...input, planPath }), /拒绝覆盖/);
    await move('REVIEW');
    if (beforeImplementation) await beforeImplementation({ input, move });
    await move('IMPLEMENTING');
    // 在工程快照之后重建已签方案的预览，不能把它算作待认领的实现文件。
    if (illustration) await put(repo, illustration, syntheticDesignPng('恢复预览'));
    const evidence = [];
    for (const category of loadProfile(repo, work.stack).evidenceRequirements.engineering) {
      evidence.push({ category, path: await put(repo, work.evidenceRoot + '/' + category + '.txt') });
    }
    const entryRef = await frozenReview(repo, await put(repo, 'lib/main.dart'));
    if (type === 'MODULE') {
      // 实施包在计划冻结后才绑定，提交运行记录时需要重读当前版本。
      evidence.push(...await writeRuntimeFixture(repo, read(), {
        entryRef,
        observations: [{ groupId: 'main', consumer: '主体', action: '执行入口调用', result: '返回本次操作数据' }],
      }));
    }
    // 执行报告归入本轮证据目录，避免把验证记录计作未登记的工程文档。
    const reportPath = await putJson(repo, work.evidenceRoot + '/report.json', {
      files: [entryRef.path], evidence,
      commandOutputs: [{ commandIndex: 1, exitCode: 0, outputFile: await put(repo, work.evidenceRoot + '/command.log', 'node --version\nv22') }],
    });
    const result = await recordWorkResult({ ...input, unitId: 'main', reportPath });
    await completeUnit({ ...input, resultPath: result.metadata.resultPath });
    if (illustration) await put(repo, illustration, syntheticDesignPng('更新预览'));
    // 合成执行者在实际单元通过后单独提交 F3，不能由计划或审阅代签。
    const finished = read();
    finished.gateStatus.F3 = 'PASS';
    await putJson(repo, workItem, finished);
    await move('VALIDATING');
    if (type === 'MODULE') {
      await advanceVisual({ ...input, to: 'V4' });
      const decision = await moduleDecision(repo, workItem, 'V4');
      await transitionWork({ ...input, to: 'PASSED', args: { decision: decision.path } });
    } else await move('PASSED');
    await move('COMPLETE');
    assert.equal(inspect({ ...input, check: true }).status, 'PASS');
    for (const { decisionRef } of decisions) assert.equal((await readWork(repo, decisionRef.path)).decision, 'APPROVED');
  }
  return { repo, workItem, work, show, submit, complete, read };
}

test('V1 方案批准后清理展示材料仍可实施并关闭，缺正式方案或混入旧执行状态仍阻断', async (t) => {
  const { repo, workItem, work: initial, show, submit, complete, read } = await planningFixture(t, 'MODULE');
  const { item, diagramPath } = await createModuleDiagramFixture(repo, 'docs/module');
  const note = await put(repo, 'docs/module/extra.md', '补充图例');
  item.children = [{ id: 'extra', title: '图例', artifacts: [{ path: note }] }];
  item.artifacts.push(initial.modulePlanRef);
  await submit(await show('module-plan', [item]), 'REJECTED');
  const current = await show('module-plan', [item], { title: '已补齐的模块方案' });
  const result = await submit(current);
  // 批准后不再依赖图件和子项说明，仍需绑定完整的模块方案原件。
  for (const path of [diagramPath, item.image.path, note]) await rm(join(repo, path));
  const plan = initial.modulePlanRef.path;
  const original = await readFile(join(repo, plan));
  await rm(join(repo, plan));
  await assert.rejects(advanceVisual({ repo, workItem, to: 'V2', decision: result.decisionRef.path }), /不存在|缺失|读取|ENOENT/);
  await put(repo, plan, original);
  await advanceVisual({ repo, workItem, to: 'V2', decision: result.decisionRef.path });
  const work = await prepareImplementation(repo, workItem);
  for (const name of ['execution-state.json', 'old-result.json', 'stage5-card-reviews/foreign.json', 'stage5-card-reviews/' + 'f'.repeat(64) + '.json']) {
    const path = await putJson(repo, work.evidenceRoot + '/' + name, { schemaVersion: '1.0' });
    await assert.rejects(complete([result]), /拒绝复用|审阅/);
    assert.equal(read().planningRef, null);
    await rm(join(repo, path));
  }
  // V3 与 V1 的证据目录隔离，合成污染项移除后也要清理空目录。
  await rmdir(join(repo, work.evidenceRoot, 'stage5-card-reviews'));
  await rmdir(join(repo, work.evidenceRoot));
  await complete([result], undefined, item.image.path);
});

test('阶段 4 全局视觉确认、加载稿与 Toast 同卡通过后可冻结计划并完成工程验收', async (t) => {
  const { repo, show, submit, complete, work, workItem } = await planningFixture(t, 'FOUNDATION');
  const art = await stage4ArtFixture(t, work.stack, {
    repo, work, workPath: workItem,
    save: (patch, path) => putJson(repo, path, { schemaVersion: '1.0', workItemId: work.workItemId, mode: 'all', ...patch }),
    call: (name, args) => callStage5ReviewTool(repo, name, args),
  });
  /** 图片只提供测试用文件身份，显示效果不在此断言。 */
  const image = async (id) => frozenReview(repo, await put(repo, 'docs/' + id + '.png', syntheticDesignPng(id, 6, 6)));
  const { board, standards, baseline: base, spec } = await art.approveUI('ui-b');
  // 计划只能复用工坊写出的附件，混入未知文件或更换所属工作项时必须拒绝。
  const foreign = await put(repo, work.evidenceRoot + '/visual-standards/unknown.json', '{}');
  assert.throws(() => assertPlanningArtFiles(repo, work, 'visual-standards'), /拒绝复用/);
  await rm(join(repo, foreign));
  assert.throws(() => assertPlanningArtFiles(repo, { ...work, workItemId: 'other' }, 'visual-standards'), /拒绝复用/);
  const items = [
    { id: 'scene-wait', title: '场景内等待', description: '接口等待层', image: await image('wait') },
    { id: 'navigation-progress', title: '跳转进度', description: '地图加载', image: await image('progress') },
    { id: 'toast', title: 'Toast 提示', description: '标记地点后短暂提示保存成功', image: await image('toast') },
  ];
  const loadingCard = await show('loading-design', items, {
    baselineDecisionRef: base.decisionRef, recommendationReason: '地图包支持连续进度',
    loadingIdeas: [
      { name: '航行', source: '海图', 'scene-wait': '罗盘转动', 'navigation-progress': '航线推进' },
      { name: '折纸', source: '信纸', 'scene-wait': '纸角翻开', 'navigation-progress': '折出纸船' },
    ],
  });
  // 保留未采用的本地精调，避免仅因历史草稿存在就阻止正式实施。
  await art.call('save_stage5_visual_tuning', { token: loadingCard.token, itemId: 'toast', scope: 'object',
    recipe: globalThis.WorkshopVisualTunerCore.normalize({ params: { contrast: -7 } }) });
  const loading = await submit(loadingCard);
  await complete([base, loading], async ({ input, move }) => {
    // 冻结计划后追加的设计批次也属于实施前置，不能等到工程做完才发现退回。
    const extra = await art.uiManifest('ui-b', board.decisionRef, spec, standards.decisionRef, '-extra');
    extra.reviewId = 'extra';
    const card = await art.show(extra);
    assert.equal(inspect(input).status, 'BLOCKED');
    await assert.rejects(move('IMPLEMENTING'), /待用户确认/);
    await submit(card, 'REJECTED');
    await assert.rejects(move('IMPLEMENTING'), /已退回/);
    await submit(await art.show({ ...extra, title: '修订后方向' }));
  });
});
