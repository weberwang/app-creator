import { approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { callV2SketchReviewTool, SHOW_V2_SKETCH_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-review-tools.mjs';
import { advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertGameModuleStates } from '../../skills/app-workflow-control/scripts/runtime/game-visible-states.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, prepareReviewAnalysis, putJson, readWork } from './controller-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';

/** 令牌与工作项都落在临时目录，避免正向送审用例影响本机工坊。 */
async function reviewFixture(t, stage, stack = 'cocos') {
  const type = stack === 'flutter' ? 'PAGE' : 'SCENE';
  const { repo, workPath } = await createFixture({ stack, type });
  const key = stage === 'V1' ? 'STAGE5_REVIEW_TOKENS_DIR' : 'V2_SKETCH_REVIEW_TOKENS_DIR';
  const previous = process.env[key];
  process.env[key] = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    await rm(repo, { recursive: true, force: true });
  });
  if (stage === 'V2') {
    // 先通过正式阶段推进冻结 V1，确保反例命中可见文案限制。
    await prepareFormalVisualFixture({ repo, workPath });
    await approvePlan(repo, workPath);
    return { repo, workItemPath: workPath, work: await readWork(repo, workPath) };
  }
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  work.visual.stage = stage;
  await putJson(repo, workPath, work);
  await prepareReviewAnalysis(repo, workPath, work);
  return { repo, workItemPath: workPath, work };
}

/** 通过真实卡片入口检查同一批次内的状态，违规项不能因排在正常项之后而被忽略。 */
async function showStates({ repo, workItemPath, work }, titles) {
  const manifestPath = await putJson(repo, 'reviews/states.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'display-requirements',
    reviewId: 'states', title: '入口状态', mode: 'all',
    items: titles.map((title, index) => ({ id: `view-${index}`, title })),
  });
  return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath, manifestPath });
}

// 逐一隔离两个原始故障标题，避免仅命中其中一项就让整批测试通过。
test('游戏 V1 拦截工程故障，保留正常等待、玩法失败和业务恢复', async (t) => {
  const fixture = await reviewFixture(t, 'V1');
  const normal = ['正在读取档案', '正在加载', '失败结算与重试', '断线重连', '尚未解锁，无法进入关卡', '合金待入账'];
  for (const title of ['04 · 无法读取档案', '05 · 未能进入城区']) {
    await assert.rejects(showStates(fixture, [...normal, title]), /工程故障/);
  }
  const card = await showStates(fixture, normal);
  assert.deepEqual(card.items.map(({ title }) => title), normal);
});

// 同样的文案在文件管理应用中属于用户实际需要处理的状态。
test('非游戏 V1 不套用游戏可见状态限制', async (t) => {
  const fixture = await reviewFixture(t, 'V1', 'flutter');
  const card = await showStates(fixture, ['正在读取档案', '无法读取档案']);
  assert.equal(card.decision, 'PENDING');
});

// 广告准备对游戏和应用均不可见，内部事件、实际观看入口和结果反馈仍可用。
test('广告准备不作为 V1 显示状态送审', async (t) => {
  for (const stack of ['cocos', 'flutter']) {
    const fixture = await reviewFixture(t, 'V1', stack);
    const { repo, work } = fixture;
    assert.throws(() => assertGameModuleStates(repo, work, [{ id: 'ad', kind: 'state', description: '广告准备中' }]),
      { code: 'AD_PREPARATION_VISIBLE' });
    assert.doesNotThrow(() => assertGameModuleStates(repo, work, [
      { id: 'request', kind: 'transition', trigger: '准备广告' },
      { id: 'result', kind: 'state', description: '结算页，后台预加载广告，不显示等待层' },
    ]));
    for (const title of ['准备广告', '广告加载中…', 'Loading rewarded ad...']) {
      await assert.rejects(showStates(fixture, [title]), { code: 'AD_PREPARATION_VISIBLE' });
    }
    const card = await showStates(fixture, ['正在加载', '观看广告', '广告暂不可用', '奖励已到账']);
    assert.equal(card.decision, 'PENDING');
  }
});

// 不能靠将故障改名为“重试”绕过方案中的真实触发条件。
test('送审前回查当前模块方案，标题中性也会检查转换', async (t) => {
  const fixture = await reviewFixture(t, 'V1');
  const { work, repo, workItemPath } = fixture;
  const path = await putJson(repo, 'plans/module.json', {
    productionAnalysis: productionAnalysisFixture('start'),
    entries: [{ kind: 'function', id: 'start' }, { kind: 'transition', id: 'retry', trigger: '本地场景加载失败' }],
  });
  work.visual.modulePlanRef = await frozenReview(repo, path);
  await putJson(repo, workItemPath, work);
  await assert.rejects(showStates(fixture, ['重新开始']), /retry.*工程故障/);
});

// 将故障分别放在名称和状态中，核对两条入口都在登记新轮次前拒绝。
test('游戏 V2 拒绝工程故障草图，不写入草图引用或推进修订号', async (t) => {
  const { repo, workItemPath, work } = await reviewFixture(t, 'V2');
  /** 同一草图只替换待测字段，正常草图验证其余送审条件均成立。 */
  async function show(fields) {
    const planPath = await putJson(repo, 'plans/sketch.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
      modulePlanRef: work.visual.modulePlanRef,
      designSummary: '选择关卡后等待进场', entities: [], noDisplayEntitiesReason: '沿用关卡配置',
      sketches: [{ id: 'scene', name: '进入关卡', stateId: 'ready', state: '正在加载', ...fields,
        regions: [{ label: '提示', x: 10, y: 40, width: 80, height: 20 }] }],
    });
    return callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  }
  for (const key of ['name', 'state']) {
    await assert.rejects(show({ [key]: '正在准备激励广告' }), { code: 'AD_PREPARATION_VISIBLE' });
    await assert.rejects(show({ [key]: '场景加载失败' }), /工程故障/);
    const current = await readWork(repo, workItemPath);
    assert.equal(current.revision, work.revision);
    assert.equal(current.visual.displayPlanDraftRef, undefined);
    assert.equal(current.visual.displayPlanDraftRevision, undefined);
  }
  const card = await show({});
  assert.equal(card.sketches[0].state, '正在加载');
});
