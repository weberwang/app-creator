import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { callStage5ReviewTool, listGenericWorkshopReviewResults, reopenStage5Review } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { collectWorld3DReferences, validateWorld3DStage } from '../../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { prepareWorld3DStage } from './world3d-completed-fixture.mjs';
import { attachWorld3DPhase, buildingBreakdown, createWorld3DFixture, syntheticCallbacks } from './world3d-fixture.mjs';

test('V4 使用冻结规格展示拆解、退回单件、重审并绑定实际决定，改图后失效', async (t) => {
  const { repo, workPath, work, fixture: f } = await prepareWorld3DStage(t, 'V4');
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  // 磁盘工作项仍处于刚进入 V4 的状态，卡片只能依赖 V3 归档，不要求先有成品。
  const draft = buildingBreakdown(f);
  const args = { workItemPath: workPath, manifestPath: 'reviews/new-parts.json' };
  /** 每轮保留同一资产标识，按变化后的字节开启新审阅。 */
  const show = (manifest) => {
    f.write(args.manifestPath, manifest);
    return callStage5ReviewTool(repo, 'show_stage5_review', args);
  };
  const [first, view] = draft.items;
  for (const [patch, expected] of [
    [{ mode: 'select-one' }, /整卡/],
    [{ reviewId: 'unknown' }, /assetId/],
    [{ items: [first] }, /参考视图/],
    [{ items: [{ ...first, image: undefined }, view] }, /拆解图/],
    [{ items: [{ ...first, children: undefined }, view] }, /部件/],
    [{ items: [{ ...first, artifacts: [] }, view] }, /V3 模型规格/],
    [{ items: [{ ...first, children: [first.children[0], first.children[0]] }, view] }, /重复/],
  ]) await assert.rejects(show({ ...draft, ...patch }), expected);
  const opened = await show(draft);
  assert.equal(opened.decision, 'PENDING');
  assert.deepEqual(opened.items[0].children.map(({ id }) => id), ['body', 'door']);
  assert.ok(opened.items.every(({ hasImage }) => hasImage));
  assert.equal((await reopenStage5Review(repo, args)).decision, 'PENDING');
  const rejected = await callStage5ReviewTool(repo, 'submit_stage5_review', {
    token: opened.token, decision: 'REJECTED', feedback: '门板需要右侧铰链',
  });
  assert.equal(callStage5ReviewTool(repo, 'read_stage5_review', args).feedback, '门板需要右侧铰链');
  first.children[1].description = '单独制作，门板右侧铰链接房体。';
  const revised = await show(draft);
  assert.equal(revised.decision, 'PENDING');
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: opened.token, decision: 'APPROVED' }), /变化/);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: revised.token, decision: 'APPROVED' });
  const result = callStage5ReviewTool(repo, 'read_stage5_review', args);
  assert.equal(result.decision, 'APPROVED');
  // 验证先审拆解再计划，只有本轮工坊记录允许预先占用证据目录。
  work.gateStatus.F2 = 'PASS';
  f.write(workPath, work);
  const executionUnits = [{ unitId: 'building', owner: 'fixture', paths: ['Assets/Models/building.glb'], acceptanceCommands: ['node --version'] }];
  const plan = f.write('spec/plan.json', { executionUnits, systemCoverage: createSystemCoverage(repo, work, executionUnits) });
  const planArgs = { repo, workItem: workPath, planPath: plan.path };
  const foreign = f.write(`${work.evidenceRoot}/stage5-card-reviews/other.json`, {});
  await assert.rejects(prepareWorkRecords(planArgs), /拒绝复用/);
  unlinkSync(join(repo, foreign.path));
  assert.equal((await prepareWorkRecords(planArgs)).status, 'PASS');
  f.breakdownDecisionRef = result.decisionRef;
  attachWorld3DPhase(f, 'V4', work);
  const review = f.read(work.assetReviewRef);
  /** 模拟正式资源验收，保持控制器校验真实清单、审阅槽和关联文件。 */
  const check = (decisionRef) => {
    review.assets[0].breakdownDecisionRef = decisionRef;
    work.assetReviewRef = f.write('reviews/current.json', review);
    validateWorld3DStage(repo, work, 'V4', syntheticCallbacks(f));
  };
  assert.throws(() => check(rejected.decisionRef), /主体拆解/);
  check(result.decisionRef);
  const paths = collectWorld3DReferences(repo, work);
  for (const path of [args.manifestPath, first.image.path, view.image.path]) assert.ok(paths.includes(path));
  assert.ok(listGenericWorkshopReviewResults(repo, workPath, work).some((row) => row.kind === draft.kind && row.decision === 'APPROVED'));
  f.write(view.image.path, '新版本参考视图');
  assert.throws(() => callStage5ReviewTool(repo, 'read_stage5_review', args), /变化/);
  assert.throws(() => check(result.decisionRef), /变化/);
});

test('V4 两条新制路线都要求拆解决定，原生和已有模型无需拆解', (t) => {
  for (const route of ['blender', 'meshy', 'native', 'existing']) {
    const f = createWorld3DFixture(t, { modelRoute: route });
    attachWorld3DPhase(f, 'V4');
    const review = f.read(f.work.assetReviewRef);
    const asset = review.assets[0];
    delete asset.breakdownDecisionRef;
    if (route === 'existing') asset.sourceKind = 'existing';
    if (route === 'meshy') {
      const record = f.write('spec/meshy.json', { assetId: asset.assetId, provider: route,
        originalOutputRef: { path: asset.sourceRef, sha256: asset.sourceSha256 } });
      Object.assign(asset, { sourceKind: 'ai-generated', generationRecord: record.path, generationRecordSha256: record.sha256 });
    }
    f.work.assetReviewRef = f.write('reviews/no-breakdown.json', review);
    /** 真实模型校验从 V3 的路线判断是否需要拆解。 */
    const check = () => validateWorld3DStage(f.repo, f.work, 'V4', syntheticCallbacks(f));
    if (['blender', 'meshy'].includes(route)) assert.throws(check, /主体拆解决定/);
    else assert.doesNotThrow(check);
  }
});
