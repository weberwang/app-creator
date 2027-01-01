import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listGenericWorkshopReviewResults, readStage5Submission, resetGenericWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { assertWorldReviewCards } from '../../skills/app-workflow-control/scripts/runtime/v3-world-review.mjs';
import { freezeReviewContent } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-content.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { encodePng } from '../../skills/app-domain-toolkit/scripts/animation/atlas-editor/workflow.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { setup, glb } from './stage5-review-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';
import { previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';

test('V1 模块方案须在首项呈现完整设计图并冻结可编辑源', async (t) => {
  const { repo, manifest, image, diagramPath, call, save } = await setup(t);
  const diagram = manifest.items[0];
  await save({ mode: 'select-one' });
  await assert.rejects(call('show_stage5_review'), /模块|整卡|整组/);
  await save({ items: [{ id: 'other', title: '其他资料' }, diagram] });
  await assert.rejects(call('show_stage5_review'), /模块设计图/);
  const { image: _image, ...withoutImage } = diagram;
  await save({ items: [withoutImage] });
  await assert.rejects(call('show_stage5_review'), /模块设计图/);
  await save({ items: [{ ...diagram, artifacts: diagram.artifacts.filter(({ path }) => !path.endsWith('.drawio')) }] });
  await assert.rejects(call('show_stage5_review'), /模块设计图/);
  await save();
  const card = await call('show_stage5_review');
  assert.equal(card.items[0].id, 'module-design-diagram');
  assert.equal(card.workItemId, manifest.workItemId);
  assert.deepEqual(call('read_stage5_review_image', { token: card.token, itemId: diagram.id }), {
    mimeType: 'image/png', data: image.toString('base64'),
  });
  await put(repo, diagramPath, '<mxGraphModel><root/></mxGraphModel>');
  assert.equal((await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' })).decision, 'APPROVED');
});

test('V1 设计图随已绑定的当前方案送审，换版后旧卡不能代为确认', async (t) => {
  const { repo, work, workPath, manifest, call, save } = await setup(t);
  delete work.visual.modulePlanRef;
  await putJson(repo, workPath, work);
  await assert.rejects(call('show_stage5_review'), /V0 生产分析.*modulePlanRef/);
  const path = 'approval/plan.json';
  const plan = moduleCardPlanFixture('dash', '冲刺冷却');
  await putJson(repo, path, plan);
  work.visual.modulePlanRef = await frozenReview(repo, path);
  await putJson(repo, workPath, work);
  await assert.rejects(call('show_stage5_review'), /modulePlanRef/);
  manifest.items[0].artifacts.push(work.visual.modulePlanRef);
  await save();
  const card = await call('show_stage5_review');
  // 内容相同的其他方案也不能替换已绑定的工作项来源。
  const other = 'approval/revised.json';
  await putJson(repo, other, plan);
  work.visual.modulePlanRef = await frozenReview(repo, other);
  await putJson(repo, workPath, work);
  await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /modulePlanRef|变化/);
});

test('V1 待审仍须图源和附件，批准后仅展示材料缺失不影响阶段核验', async (t) => {
  const { repo, workPath, manifest, reportPath, diagramPath, call, save } = await setup(t);
  const card = await call('show_stage5_review');
  for (const path of [diagramPath, reportPath, manifest.items[0].image.path]) {
    const bytes = await readFile(join(repo, path));
    await rm(join(repo, path));
    await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /不存在/);
    await writeFile(join(repo, path), bytes);
  }
  await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  for (const path of [reportPath, manifest.items[0].image.path]) await rm(join(repo, path));
  const work = loadWork(repo, workPath);
  assert.doesNotThrow(() => assertEngineeringReviews(repo, work));
  assert.equal(call('read_stage5_review').decision, 'APPROVED');
  assert.equal(readStage5Submission(card.token).decision, 'APPROVED');
  assert.throws(() => call('read_stage5_review_image', { token: card.token, itemId: manifest.items[0].id }), /审阅图片不存在/);
  // 保留方案原件却在清单中解除绑定，同样不能借已有批准推进。
  manifest.items[0].artifacts = manifest.items[0].artifacts.filter(ref => ref.path !== work.visual.modulePlanRef.path);
  await save();
  assert.throws(() => assertEngineeringReviews(repo, work), /modulePlanRef/);
  assert.throws(() => call('read_stage5_review'), /modulePlanRef/);
});

// V1 退修会阻断推进，使用独立项目验证 V2，不能覆盖未处理的退修记录。
const stageKinds = {
  V1: ['module-plan', 'display-requirements', 'blockout'], V2: ['formal-design', 'asset-review', 'integration-review'],
};
for (const [stage, kinds] of Object.entries(stageKinds)) {
  test(stage + ' 通用卡片在适用阶段送审，用户决定不会推进工作项', async (t) => {
    const { repo, workPath, call, save } = await setup(t, { stage });
    for (const kind of kinds) {
      await save({ stage, kind });
      const opened = await call(kind === 'asset-review' ? 'show_production_asset_review' : 'show_stage5_review');
      assert.equal(opened.decision, 'PENDING');
      assert.equal(opened.stage, stage);
      assert.equal(opened.kind, kind);
      await assert.rejects(call('submit_stage5_review', { token: opened.token, decision: 'REJECTED' }), /填写修改意见/);
      const decided = await call('submit_stage5_review', { token: opened.token, decision: 'REJECTED', feedback: '请修订对应条目' });
      assert.equal(decided.decision, 'REJECTED');
      const state = call('read_stage5_review');
      if (kind === 'asset-review') {
        assert.equal(decided.feedbackOnly, true);
        assert.equal(state.decision, 'PENDING');
      } else {
        assert.match(decided.userMessageRef, /^codex-panel:/);
        assert.equal(state.feedback, '请修订对应条目');
      }
      assert.equal(state.token, undefined);
      assert.equal((await readWork(repo, workPath)).visual.stage, stage);
    }
    const current = await readWork(repo, workPath);
    const allReviews = listGenericWorkshopReviewResults(repo, workPath, current);
    // 按阶段读取必须保留与完整列表相同的审阅决定及重置资格。
    for (const visualStage of Object.keys(stageKinds)) {
      assert.deepEqual(listGenericWorkshopReviewResults(repo, workPath, current, { phaseId: 'scene-production', visualStage }),
        allReviews.filter((row) => row.visualStage === visualStage));
    }
    assert.deepEqual(listGenericWorkshopReviewResults(repo, workPath, current, { phaseId: 'commercial-initiation' }), []);
    await save({ stage: 'V3', kind: 'decomposition' });
    await assert.rejects(call('show_stage5_review'), /阶段或类别/);
  });
}

test('手填 V2 而未冻结 V1 方案时，工坊拒绝正式资产送审', async t => {
  const { repo, work, workPath, call, save } = await setup(t);
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  await save({ stage: 'V2', kind: 'asset-review' });
  await assert.rejects(call('show_production_asset_review'), { code: 'PRODUCTION_INCOMPLETE' });
});

test('V2 资产纯文字返修只返回用户意见，槽和决定文件均不改变', async (t) => {
  const { repo, work, workPath, manifestPath, call, save } = await setup(t, { stage: 'V2' });
  await save({ stage: 'V2', kind: 'asset-review' });
  const opened = await call('show_production_asset_review');
  const directory = join(repo, work.evidenceRoot, 'stage5-card-reviews');
  const before = await readdir(directory);
  const slotBefore = await readFile(join(directory, before[0]));
  const submitted = await call('submit_stage5_review', {
    token: opened.token, decision: 'REJECTED', feedback: '对比三视图修改prb纹理',
  });
  assert.equal(submitted.feedbackOnly, true);
  assert.equal(submitted.feedback, '对比三视图修改prb纹理');
  assert.equal(submitted.decisionRef, undefined);
  assert.equal(submitted.projectPath, repo);
  assert.equal(submitted.workItemPath, workPath);
  assert.deepEqual(await readdir(directory), before);
  assert.deepEqual(await readFile(join(directory, before[0])), slotBefore);
  assert.equal(call('read_stage5_review', { workItemPath: workPath, manifestPath }).decision, 'PENDING');
  await call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' });
  await assert.rejects(call('submit_stage5_review', { token: opened.token, decision: 'REJECTED', feedback: '不能覆盖确认' }), /已有审阅决定/);
  await save({ stage: 'V2', kind: 'asset-review', title: '返修后的资产' });
  assert.equal((await call('show_production_asset_review')).title, '返修后的资产');
  await assert.rejects(call('submit_stage5_review', { token: opened.token, decision: 'REJECTED', feedback: '过期意见' }), /已有审阅决定/);
});

test('通用卡片安全渲染当前路径的 Markdown 方案与子项', async (t) => {
  const { repo, manifest, call, save } = await setup(t);
  const path = await put(repo, 'approval/plan.md', '# 方案\n\n| 属性 | 值 |\n| --- | --- |\n| 状态 | 完成 |\n\n<script>禁止执行</script>');
  const artifact = await frozenReview(repo, path);
  await save({ items: [{ ...manifest.items[0], description: '**交互说明**',
    artifacts: [...manifest.items[0].artifacts, artifact], children: [{ id: 'child', title: '流程', description: '*填写表单*', artifacts: [artifact] }] }] });
  const card = await call('show_stage5_review');
  assert.match(card.items[0].descriptionHtml, /<strong>交互说明<\/strong>/);
  const rendered = card.items[0].artifacts.find(({ path: artifactPath }) => artifactPath === path).html;
  assert.match(rendered, /<table>/);
  assert.match(rendered, /&lt;script&gt;/);
  assert.doesNotMatch(rendered, /<script>/);
  assert.match(card.items[0].children[0].descriptionHtml, /<em>填写表单<\/em>/);
  await put(repo, path, '替换后的内容');
  // 逐图读取绑定图片本身，不应反复读取与图片无关的 Markdown 附件。
  const image = await call('read_stage5_review_image', { token: card.token, itemId: 'module-design-diagram' });
  assert.equal(image.mimeType, 'image/png');
  assert.equal((await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' })).decision, 'APPROVED');
});

test('同阶段各卡审阅可独立预览与重置，旧令牌失效且兄弟卡的决定保持有效', async (t) => {
  const { repo, workPath, manifestPath, call, save } = await setup(t);
  const otherPath = 'approval/display.json';
  await save({ reviewId: 'main', title: '模块方案' });
  await save({ reviewId: 'display', title: '显示需求', kind: 'display-requirements' }, otherPath);
  const first = await call('show_stage5_review');
  const other = await call('show_stage5_review', { workItemPath: workPath, manifestPath: otherPath });
  const firstDecision = await call('submit_stage5_review', { token: first.token, decision: 'APPROVED' });
  await waitForReviewCleanup();
  await call('submit_stage5_review', { token: other.token, decision: 'REJECTED', feedback: '调整失败状态' });
  const work = await readWork(repo, workPath);
  const original = await readFile(join(repo, firstDecision.decisionRef.path));
  const rows = listGenericWorkshopReviewResults(repo, workPath, work);
  assert.equal(rows.length, 2);
  const main = rows.find(({ title }) => title === '模块方案');
  assert.equal(main.decision, 'APPROVED');
  assert.equal(main.visualStage, 'V1');
  assert.equal(main.phaseId, 'scene-production');
  assert.equal(main.resettable, true, main.resetReason);
  assert.equal(rows.find(({ title }) => title === '显示需求').feedback, '调整失败状态');
  await withWorkLock(repo, workPath, () => resetGenericWorkshopReview(repo, workPath, work, main));
  await assert.rejects(call('submit_stage5_review', { token: first.token, decision: 'APPROVED' }), /审阅版本已变化/);
  await assert.rejects(resetGenericWorkshopReview(repo, workPath, work, main), /请重新预览/);
  assert.deepEqual(await readFile(join(repo, firstDecision.decisionRef.path)), original);
  assert.equal(call('read_stage5_review').decision, 'PENDING');
  assert.equal(call('read_stage5_review', { workItemPath: workPath, manifestPath: otherPath }).decision, 'REJECTED');
  const refreshed = listGenericWorkshopReviewResults(repo, workPath, work);
  assert.equal(refreshed.find(({ id }) => id === main.id).decision, 'PENDING');
  const reopened = await call('show_stage5_review');
  assert.equal(reopened.decision, 'PENDING');
});

test('冻结引用已消费决定时禁止单卡重置，切换轮次后不加载旧卡', async (t) => {
  const { repo, workPath, call } = await setup(t);
  const card = await call('show_stage5_review');
  const decided = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  const frozen = await putJson(repo, 'approval/frozen.json', { approval: { userMessageRef: decided.userMessageRef } });
  const work = await readWork(repo, workPath);
  work.planningRef = await frozenReview(repo, frozen);
  await putJson(repo, workPath, work);
  let row = listGenericWorkshopReviewResults(repo, workPath, work)[0];
  assert.equal(row.resettable, false);
  assert.match(row.resetReason, /已被.*使用/);
  await assert.rejects(resetGenericWorkshopReview(repo, workPath, work, row), /已被.*使用/);
  delete work.planningRef;
  work.evidenceRoot += '-V2-r1';
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  assert.deepEqual(listGenericWorkshopReviewResults(repo, workPath, work), []);
});

test('新确认后只清理未引用且同一审阅的过期决定', async (t) => {
  const { repo, workPath, call, save } = await setup(t);
  const first = await call('show_stage5_review');
  const approved = await call('submit_stage5_review', { token: first.token, decision: 'APPROVED' });
  await waitForReviewCleanup();
  const work = await readWork(repo, workPath);
  const row = listGenericWorkshopReviewResults(repo, workPath, work)[0];
  await withWorkLock(repo, workPath, () => resetGenericWorkshopReview(repo, workPath, work, row));
  const reopened = await call('show_stage5_review');
  await access(join(repo, approved.decisionRef.path));
  const rejected = await call('submit_stage5_review', {
    token: reopened.token, decision: 'REJECTED', feedback: '请调整模块显示',
  });
  await save({ kind: 'display-requirements', title: '其他审阅' }, 'approval/other.json');
  const other = await call('show_stage5_review', { workItemPath: workPath, manifestPath: 'approval/other.json' });
  const otherDecision = await call('submit_stage5_review', { token: other.token, decision: 'APPROVED' });
  await waitForReviewCleanup();
  await access(join(repo, approved.decisionRef.path));
  await access(join(repo, rejected.decisionRef.path));
  await put(repo, 'approval/consumer.md', `当前方案引用：${approved.decisionRef.path}`);
  await save({ title: '修订后的模块方案' });
  const revised = await call('show_stage5_review');
  await access(join(repo, rejected.decisionRef.path));
  const current = await call('submit_stage5_review', { token: revised.token, decision: 'APPROVED' });
  assert.equal(Object.hasOwn(current, 'cleanup'), false);
  await waitForReviewCleanup();
  await access(join(repo, approved.decisionRef.path));
  await access(join(repo, current.decisionRef.path));
  await access(join(repo, otherDecision.decisionRef.path));
  await assert.rejects(access(join(repo, rejected.decisionRef.path)), { code: 'ENOENT' });
  const rows = listGenericWorkshopReviewResults(repo, workPath, await readWork(repo, workPath));
  assert.equal(rows.length, 2);
  assert.ok(rows.every(({ decision }) => decision === 'APPROVED'));
});

test('阶段 4、6、7 的工程证据按工作项和层级绑定，统一确认只登记本卡决定', async (t) => {
  const { repo, workPath: foundation, save, call } = await setup(t, { type: 'FOUNDATION' });
  const cases = [
    { stage: '4', kind: 'foundation-review', workItemPath: foundation },
    { stage: '6', kind: 'cross-module-review', purpose: 'feature' },
    { stage: '7', kind: 'final-acceptance', purpose: 'final' },
  ];
  for (const { stage, kind, purpose, workItemPath } of cases) {
    const workPath = workItemPath || (await initializeWork({ repo, args: {
      id: `integration-${stage}`, stack: 'flutter', type: 'INTEGRATION',
      'integration-purpose': purpose, objective: '验证实际组合',
    } })).metadata.workItemPath;
    const work = await readWork(repo, workPath);
    const manifestPath = `approval/stage-${stage}.json`;
    const item = { id: 'flow', title: '正式入口', children: [{ id: 'sync', title: '状态同步' }, { id: 'failure', title: '失败恢复' }] };
    const manifest = { workItemId: work.workItemId, stage, kind, items: [item] };
    const params = { workItemPath: workPath, manifestPath };
    await save(manifest, manifestPath);
    await assert.rejects(call('show_workflow_evidence_review', params), /验证状态/);
    await putJson(repo, workPath, { ...work, globalState: 'VALIDATING' });
    await assert.rejects(call('show_stage5_review', params), /对应阶段/);
    await save({ ...manifest, items: [{ ...item, children: [{ id: 'flow', title: '重名项' }] }] }, manifestPath);
    await assert.rejects(call('show_workflow_evidence_review', params), /标识重复/);
    await save(manifest, manifestPath);
    await assert.rejects(call('show_art_review', params), /类别与卡片入口不匹配/);
    const card = await call('show_workflow_evidence_review', params);
    assert.deepEqual(card.items[0].children.map(({ id }) => id), ['sync', 'failure']);
    assert.match(card.stageLabel, new RegExp(`阶段 ${stage}`));
    await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
    assert.equal(call('read_workflow_evidence_review', params).decision, 'APPROVED');
    assert.equal((await readWork(repo, workPath)).globalState, 'VALIDATING');
  }
});

test('V2 正式稿送审拒绝阶段 4 原图和分组中的副本，允许独立稿', async (t) => {
  const { repo, work, manifest, call, save } = await setup(t, { stage: 'V2', type: 'SCENE', stack: 'cocos' });
  const baseline = await readWork(repo, work.globalVisualBaselineRef.path);
  const { path } = baseline.candidates.find(item => item.candidateId === baseline.selectedCandidateId);
  const data = await readFile(join(repo, path));
  const copy = await put(repo, 'approval/renamed.png', data);
  const card = { stage: 'V2', kind: 'formal-design' };
  const item = { id: 'play', title: '游玩中', image: await frozenReview(repo, path) };
  await save({ ...card, items: [item] });
  await assert.rejects(call('show_stage5_review'), /阶段 4 全局稿/);
  item.image = manifest.items[0].image;
  await save({ ...card, items: [{ ...item, children: [
    { id: 'full', title: '满载', artifacts: [await frozenReview(repo, copy)] },
  ] }] });
  await assert.rejects(call('show_stage5_review'), /阶段 4 全局稿/);
  await save({ ...card, items: [item] });
  assert.equal((await call('show_stage5_review')).kind, 'formal-design');
});

test('V2 选稿须明确选择，原地更新不撤销已选项', async (t) => {
  const { repo, reportPath, manifest, image, call, save } = await setup(t, { stage: 'V2' });
  const variant = { stage: 'V2', kind: 'formal-design', mode: 'select-one', items: [
    ...manifest.items, { id: 'alt', title: '另一候选', description: '核对新布局' },
  ] };
  await save(variant);
  const initial = await call('show_stage5_review');
  const preview = call('read_stage5_review_image', { token: initial.token, itemId: 'module-design-diagram' });
  assert.equal(preview.mimeType, 'image/png');
  assert.deepEqual(Buffer.from(preview.data, 'base64'), image);
  await assert.rejects(call('submit_stage5_review', { token: initial.token, decision: 'APPROVED' }), /选择一个审阅项/);
  await save({ ...variant, title: '修订选稿' });
  const current = await call('show_stage5_review');
  const decide = { decision: 'APPROVED', selectedId: 'alt' };
  assert.equal(current.reviewVersion, initial.reviewVersion);
  const approved = await call('submit_stage5_review', { token: current.token, ...decide });
  assert.equal(approved.selectedId, decide.selectedId);
  assert.deepEqual(approved.decisionRef, await frozenReview(repo, approved.decisionRef.path));
  const receipt = JSON.parse(await readFile(join(repo, approved.decisionRef.path), 'utf8'));
  assert.equal(receipt.userMessageRef, approved.userMessageRef);
  assert.ok(Number.isFinite(Date.parse(receipt.submittedAt)));
  assert.deepEqual((await call('submit_stage5_review', { token: current.token, ...decide })).decisionRef, approved.decisionRef);
  await save(variant);
  const reopened = await call('show_stage5_review');
  assert.equal(reopened.decision, 'APPROVED');
  assert.deepEqual(reopened.decisionRef, approved.decisionRef);
  await put(repo, reportPath, '证据已变化');
  assert.deepEqual((await call('submit_stage5_review', { token: initial.token, ...decide })).decisionRef, approved.decisionRef);
});

test('无视觉模块可审阅方案，但不会获得可见对象的正式稿入口', async (t) => {
  const { call, save } = await setup(t, { type: 'MODULE' });
  assert.equal((await call('show_stage5_review')).kind, 'module-plan');
  await save({ stage: 'V2', kind: 'formal-design' });
  await assert.rejects(call('show_stage5_review'), /无视觉模块/);
});

test('V2 通过同一卡片提供实际 GIF 文件', async (t) => {
  const { repo, manifest, call, save } = await setup(t, { stage: 'V2' });
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  const path = 'approval/animation.gif';
  await writeFile(join(repo, path), gif);
  await save({ stage: 'V2', kind: 'asset-review', items: [{ ...manifest.items[0], image: await frozenReview(repo, path) }] });
  const card = await call('show_production_asset_review');
  assert.deepEqual(call('read_stage5_review_image', { token: card.token, itemId: 'module-design-diagram' }), {
    mimeType: 'image/gif', data: gif.toString('base64'),
  });
});

test('V2 逐项绑定实际模型和原图尺寸，外部资源不能作为模型预览', async (t) => {
  const { repo, workPath, manifest, call, save } = await setup(t, { stage: 'V2' });
  await writeFile(join(repo, 'approval/card.glb'), glb({}));
  await writeFile(join(repo, 'approval/thumbnail.png'), syntheticDesignPng('预览', 39, 84));
  const assets = { stage: 'V2', kind: 'asset-review', items: [
    { ...manifest.items[0], imagePreview: await frozenReview(repo, 'approval/thumbnail.png') },
    { id: 'character', title: '正式模型', model: await frozenReview(repo, 'approval/card.glb') },
  ] };
  await save(assets);
  await assert.rejects(call('show_stage5_review'), /使用 V2 正式资产卡片/);
  const card = await call('show_production_asset_review');
  assert.deepEqual(card.items[0].imageDimensions, { width: 390, height: 844 });
  assert.equal(card.items[1].hasModel, true);
  const model = call('read_stage5_review_model', { token: card.token, itemId: 'character' });
  assert.deepEqual(model, { mimeType: 'model/gltf-binary', data: glb({}).toString('base64') });
  await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  await writeFile(join(repo, 'approval/card.glb'), glb({ images: [{ uri: 'https://example.invalid/image.png' }] }));
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  assert.throws(() => call('read_stage5_review_model', { token: card.token, itemId: 'character' }), /不能使用外部 URI/);
  assets.items[1].model = await frozenReview(repo, 'approval/card.glb');
  await save(assets);
  await assert.rejects(call('show_production_asset_review'), /不能使用外部 URI/);
});

test('V2 音视频只按本轮条目按需读取，格式损坏时阻止提交', async (t) => {
  const { repo, call, save } = await setup(t, { stage: 'V2' });
  const bytes = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex');
  const path = 'approval/voice.wav';
  await writeFile(join(repo, path), bytes);
  const media = await frozenReview(repo, path);
  const item = { id: 'sound', title: '成功音效', media };
  await save({ stage: 'V2', kind: 'integration-review', items: [item] });
  await assert.rejects(call('show_stage5_review'), /音视频预览须使用 V2/);
  await save({ stage: 'V2', kind: 'asset-review', items: [item] });
  const card = await call('show_production_asset_review');
  assert.equal(card.items[0].hasMedia, true);
  assert.equal(card.items[0].media, undefined);
  const args = { token: card.token, itemId: item.id };
  assert.deepEqual(call('read_stage5_review_media', args), { mimeType: 'audio/wav', data: bytes.toString('base64') });
  assert.throws(() => call('read_stage5_review_media', { ...args, itemId: path }), /没有音视频/);
  await writeFile(join(repo, path), '<html>不是音频</html>');
  assert.throws(() => call('read_stage5_review_media', args), /须为有效的 WAV/);
  await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /须为有效的 WAV/);
  await save({ stage: 'V2', kind: 'asset-review', items: [{ ...item, media: await frozenReview(repo, path) }] });
  await assert.rejects(call('show_production_asset_review'), /须为有效/);
});

test('V2 帧动画卡片确认本轮实际导出并带目标适配器，旧导出不能提交', async (t) => {
  const { repo, work, workPath, call, save } = await setup(t, { stage: 'V2', type: 'SCENE', stack: 'threejs' });
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, targets: [{ targetId: 'scene-view' }] } });
  const frames = [];
  for (const [index, value] of [120, 200].entries()) {
    const path = `approval/frame-${index}.png`;
    const pixels = Buffer.alloc(8 * 8 * 4);
    pixels.set([value, 10, 5, 255], (2 * 8 + 3) * 4);
    await writeFile(join(repo, path), await encodePng({ width: 8, height: 8, data: pixels }));
    frames.push({ file: path });
  }
  await putJson(repo, 'approval/source.json', { schema: 'frame-atlas-source/1', name: 'walk', fps: 12, loop: true,
    canvas: { width: 8, height: 8 }, anchor: { x: 4, y: 7 }, frames });
  const animation = { sourceKind: 'source', source: await frozenReview(repo, 'approval/source.json'), target: 'threejs' };
  await save({ stage: 'V2', kind: 'frame-animation', animation: { ...animation, target: 'unity' } });
  await assert.rejects(call('show_production_frame_animation_review'), /匹配当前工作项的目标引擎/);
  await save({ stage: 'V2', kind: 'frame-animation', animation });
  const card = await call('show_production_frame_animation_review');
  assert.equal(card.animation.frames.length, 2);
  const frame = await call('read_production_animation_frame', { token: card.token, frameId: 'frame-1' });
  assert.equal(frame.mimeType, 'image/png');
  const approve = (exportRef) => call('submit_stage5_review', { token: card.token, decision: 'APPROVED', ...(exportRef && { exportRef }) });
  await assert.rejects(approve(), /先导出/);
  const edits = { frames: [{ id: 'frame-1', x: 2, y: -1 }], allowRotation: true };
  const first = await call('export_production_animation_atlas', { token: card.token, edits });
  const second = await call('export_production_animation_atlas', { token: card.token, edits });
  assert.equal(second.frameCount, 1);
  assert.ok(second.files.some(({ path }) => path.endsWith('/adapter/threejs/frame-atlas.mjs')));
  await assert.rejects(approve(first.exportRef), /先导出当前/);
  const reopened = await call('show_production_frame_animation_review');
  assert.deepEqual(reopened.exported.edits, edits);
  const actual = await approve(second.exportRef);
  assert.deepEqual(actual.exportRef, second.exportRef);
  assert.equal((await call('read_stage5_review')).decision, 'APPROVED');
  await assert.rejects(call('export_production_animation_atlas', { token: card.token, edits }), /仅待审阅/);
  const adapter = second.files.find(({ path }) => path.endsWith('/adapter/threejs/frame-atlas.mjs'));
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  await writeFile(join(repo, adapter.path), '适配器已修改');
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  await assert.rejects(call('read_stage5_review'), /缺少匹配的目标引擎适配器/);
  await assert.rejects(call('show_production_frame_animation_review'), /缺少匹配的目标引擎适配器/);
});

test('V2 修订图供拆解与布局共用，原稿仍需有效，旧图不能代替失效的修订图', async (t) => {
  const { repo, workPath, manifestPath, manifest, image, call, save } = await setup(t, { stage: 'V2' });
  const itemId = 'approved-v2-source';
  const original = { ...manifest.items[0], id: itemId };
  const canvas = { width: 300, height: 500 };
  const bytes = syntheticDesignPng('新版', canvas.width, canvas.height);
  const revisionImage = await frozenReview(repo, await put(repo, 'approval/revision.png', bytes));
  const elements = [{ id: 'home', number: '10', title: '回大厅', assembly: 'fixed',
    bounds: { x: 10, y: 20, width: 78, height: 58 } }];
  const v3 = { canvas, elements, revisionImage };
  const card = { stage: 'V2', kind: 'decomposition', items: [original], v3 };
  await save({ ...card, items: manifest.items });
  await assert.rejects(call('show_production_decomposition_review'), /approved-v2-source/);
  await save({ ...card, v3: { ...v3, canvas: { width: 320, height: 500 } } });
  await assert.rejects(call('show_production_decomposition_review'), /像素尺寸/);
  await save({ ...card, v3: { ...v3, revisionImage: await frozenReview(repo, 'approval/report.txt') } });
  await assert.rejects(call('show_production_decomposition_review'), /审阅图片/);
  await save(card);
  const opened = await call('show_production_decomposition_review');
  assert.equal(opened.v3.revised, true);
  const request = { token: opened.token, itemId };
  assert.equal(call('read_stage5_review_image', request).data, bytes.toString('base64'));
  // 原图与修订图各按路径回读，底图始终使用实际展示的修订图。
  await put(repo, original.image.path, bytes);
  assert.equal(call('read_stage5_review_image', request).data, bytes.toString('base64'));
  await put(repo, original.image.path, image);
  await put(repo, revisionImage.path, image);
  assert.equal(call('read_stage5_review_image', request).data, image.toString('base64'));
  await put(repo, revisionImage.path, bytes);
  await call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' });
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  const args = { workItemPath: workPath, manifestPath: 'approval/layout.json' };
  const nodes = [{ id: 'home', title: '回大厅', parentId: null, anchorMin: [0, 1], anchorMax: [0, 1],
    pivot: [0.5, 0.5], anchoredPosition: [49, -49], sizeDelta: [78, 58] }];
  const layout = { stage: 'V2', kind: 'layout', items: [{ ...original, image: revisionImage }],
    v3: { canvas, nodes, decompositionReview: await frozenReview(repo, manifestPath) } };
  await save({ ...layout, v3: { ...layout.v3, revisionImage: original.image } }, args.manifestPath);
  await assert.rejects(call('show_production_layout_review', args), /沿用已确认的拆解图/);
  await save(layout, args.manifestPath);
  const editable = await call('show_production_layout_review', args);
  assert.equal(editable.items[0].shownInLayout, true);
  assert.equal(editable.v3.design.revised, true);
  assert.deepEqual(editable.v3.design.elements[0].bounds, elements[0].bounds);
  const design = { token: editable.token, itemId, source: 'approved-design' };
  assert.equal(call('read_stage5_review_image', design).data, bytes.toString('base64'));
  // 历史应保存用户看到的字节，即使原图仍在清单中也不能把它归档成当前底图。
  for (const panel of [opened, editable]) {
    const { assets } = await freezeReviewContent(repo, panel, (data) => data.toString('base64'));
    assert.deepEqual(assets.map(({ id }) => id), [bytes.toString('base64')]);
  }
  await call('submit_stage5_review', { token: editable.token, decision: 'APPROVED' });
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  await rm(join(repo, revisionImage.path));
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
  assert.throws(() => call('read_stage5_review_image', design), /不存在/);
  await assert.rejects(call('submit_stage5_review', { token: editable.token, decision: 'APPROVED' }), /不存在/);
});

test('V2 未审拆解也可直接编辑布局，修改和删除按编号绑定，沿用原路径的拆解决定', async (t) => {
  const { repo, workPath, manifestPath, manifest, image, call, save } = await setup(t, { stage: 'V2' });
  const canvas = { width: 600, height: 400 };
  const elements = [
    { id: 'panel', number: '01', assembly: 'fixed', title: '面板', bounds: { x: 10, y: 10, width: 300, height: 200 } },
    { id: 'label', number: '02', assembly: 'fixed', title: '标题' },
    { id: 'decoration', number: '03', assembly: 'fixed', title: '装饰' },
  ];
  const decomposition = { stage: 'V2', kind: 'decomposition', reviewId: 'main',
    items: [{ ...manifest.items[0], id: 'approved-v2-source' }] };
  const layout = { stage: 'V2', kind: 'layout', reviewId: 'main' };
  const layoutPath = 'approval/layout.json';
  const layoutArgs = { workItemPath: workPath, manifestPath: layoutPath };
  const positioned = { anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5], pivot: [0.5, 0.5], anchoredPosition: [0, 0] };
  const nodes = [
    { id: 'panel', title: '面板', parentId: null, ...positioned, sizeDelta: [300, 200] },
    { id: 'label', title: '标题', parentId: 'panel', ...positioned, sizeDelta: [100, 30] },
  ];
  await save({ ...decomposition, v3: { canvas, elements } });
  await assert.rejects(call('show_stage5_review'), /专用审阅卡片/);
  const initial = await call('show_production_decomposition_review');
  const changes = [
    { id: 'panel', action: 'edit', description: '面板仅包含标题与内容', bounds: { x: 14, y: 12, width: 320, height: 200 } },
    { id: 'decoration', action: 'delete' },
  ];
  /** 两张卡都绑定当前真实清单和上游审阅版本。 */
  const saveLayout = async (extra = {}) => save({ ...layout, ...extra,
    v3: { engine: 'unity', canvas, nodes, decompositionReview: await frozenReview(repo, manifestPath) } }, layoutPath);
  await saveLayout();
  await assert.rejects(call('show_production_layout_review', layoutArgs), /一一对应/);
  await save({ ...layout, v3: { canvas, nodes: [...nodes, { ...nodes[1], id: 'decoration' }],
    decompositionReview: await frozenReview(repo, manifestPath) } }, layoutPath);
  const independent = await call('show_production_layout_review', layoutArgs);
  assert.equal(independent.decision, 'PENDING');
  await assert.rejects(call('submit_stage5_review', { token: initial.token, decision: 'APPROVED', changes }), /先提交修改/);
  // 直接经过 MCP 入口校验结构化数组，覆盖卡片在真实宿主中的调用方式。
  const server = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'submit_stage5_review',
      arguments: { token: initial.token, decision: 'REJECTED', changes } } },
  ].map((message) => JSON.stringify(message)).join('\n') + '\n';
  const replies = execFileSync(process.execPath, [server], { cwd: repo, input, encoding: 'utf8' })
    .trim().split('\n').map((line) => JSON.parse(line));
  const result = replies.find(({ id }) => id === 2).result;
  assert.equal(result.isError, undefined, JSON.stringify(result));
  const returned = result.structuredContent;
  assert.deepEqual(returned.changes, changes);
  assert.deepEqual(call('read_stage5_review').changes, changes);
  const updated = [{ ...elements[0], description: changes[0].description, bounds: changes[0].bounds }, elements[1]];
  await save({ ...decomposition, v3: { canvas, elements: updated } });
  await assert.rejects(call('submit_stage5_review', { token: initial.token, decision: 'APPROVED' }), /已有审阅决定/);
  const reviewed = await call('show_production_decomposition_review');
  const approved = await call('submit_stage5_review', { token: reviewed.token, decision: 'APPROVED' });
  await saveLayout({ reviewId: 'other-target' });
  await assert.rejects(call('show_production_layout_review', layoutArgs), /同一审阅范围/);
  await save({ ...layout, v3: { canvas, nodes: [...nodes, { ...nodes[1], id: 'decoration' }],
    decompositionReview: await frozenReview(repo, manifestPath) } }, layoutPath);
  await assert.rejects(call('show_production_layout_review', layoutArgs), /一一对应/);
  await saveLayout();
  const editable = await call('show_production_layout_review', layoutArgs);
  assert.equal(editable.items[0].shownInLayout, true);
  assert.equal(editable.v3.design.itemId, 'approved-v2-source');
  assert.deepEqual(editable.v3.design.canvas, canvas);
  assert.equal(editable.v3.design.elements[0].number, '01');
  assert.deepEqual(editable.v3.design.elements[0].bounds, changes[0].bounds);
  const designRequest = { token: editable.token, itemId: 'approved-v2-source', source: 'approved-design' };
  assert.equal((await call('read_stage5_review_image', designRequest)).data, image.toString('base64'));
  assert.throws(() => call('read_stage5_review_image', { ...designRequest, itemId: 'main' }), /当前审阅项没有图片/);
  assert.equal(editable.v3.engine, 'flutter');
  const adjustment = { id: 'label', action: 'layout', parentId: null,
    anchorMin: [0, 1], anchorMax: [1, 1], pivot: [0.5, 1], anchoredPosition: [0, -12], sizeDelta: [-24, 30] };
  const decision = await call('submit_stage5_review', { token: editable.token, decision: 'REJECTED', changes: [adjustment] });
  assert.deepEqual(decision.changes, [{ ...adjustment, anchoredPositionZ: 0,
    localEulerAngles: [0, 0, 0], localScale: [1, 1, 1] }]);
  const receipt = JSON.parse(await readFile(join(repo, decision.decisionRef.path), 'utf8'));
  assert.deepEqual(receipt.decompositionDecisionRef, approved.decisionRef);
  assert.equal(call('read_stage5_review').decision, 'APPROVED');
  const decompositionRow = listGenericWorkshopReviewResults(repo, workPath, await readWork(repo, workPath))
    .find(({ kind }) => kind === 'decomposition');
  assert.equal(decompositionRow.resettable, false);
  assert.match(decompositionRow.resetReason, /布局卡使用/);
  const scopedDecomposition = listGenericWorkshopReviewResults(repo, workPath, await readWork(repo, workPath),
    { phaseId: 'scene-production', visualStage: 'V2' }).find(({ kind }) => kind === 'decomposition');
  assert.deepEqual(scopedDecomposition, decompositionRow);
  // 布局版本改号并保留实际修改参数，从独立卡片确认返工后的版本。
  const { action: _action, ...adjustedNode } = adjustment;
  await save({ ...layout, title: '调整后的正式布局', v3: { canvas, nodes: [nodes[0], { ...nodes[1], ...adjustedNode }],
    decompositionReview: await frozenReview(repo, manifestPath) } }, layoutPath);
  const revised = await call('show_production_layout_review', layoutArgs);
  const layoutApproved = await call('submit_stage5_review', { token: revised.token, decision: 'APPROVED' });
  assert.equal(layoutApproved.decision, 'APPROVED');
  const request = { workItemPath: workPath, reviewId: decompositionRow.id, reason: '调整拆解' };
  const impact = await previewWorkshopReviewReset(repo, request);
  assert.equal(impact.affectedReviews.length, 2);
  const layoutOnly = await previewWorkshopReviewReset(repo, {
    ...request, reviewId: impact.affectedReviews.find(({ id }) => id !== decompositionRow.id).id,
  });
  assert.equal(layoutOnly.affectedReviews.length, 1);
  assert.deepEqual(layoutOnly.retainedReviews.filter(row => row.stage === 'V2').map(row => row.id), [decompositionRow.id]);
  await save({ ...decomposition, title: '后续拆解变化', v3: { canvas, elements: updated } });
  const nextDecomposition = await call('show_production_decomposition_review');
  assert.deepEqual(nextDecomposition.decisionRef, approved.decisionRef);
  assert.deepEqual((await call('submit_stage5_review', { token: revised.token, decision: 'APPROVED' })).decisionRef, layoutApproved.decisionRef);
  // 标题更新不影响布局已采用的拆解决定。
  await waitForReviewCleanup();
  await access(join(repo, approved.decisionRef.path));
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V2');
});


test('V2 动态棋盘交给关卡设计师，首关状态样本随原稿复核，编号布局只包含 HUD', async (t) => {
  const { repo, work, workPath, manifestPath, manifest, call, save } = await setup(t, {
    stage: 'V2', type: 'SCENE', stack: 'phaser', designRoute: 'world-2d',
    /** 复用关卡的正式入口须在 V1 送审时已存在。 */
    async preparePlan(root, plan) {
      const entryPath = await put(root, 'src/levels.ts', 'export const levels = [1];');
      return { ...plan, levelAssembly: { scope: 'unchanged', entryPath, reason: '本轮只调整外观' } };
    },
  });
  const sceneDesignRef = await frozenReview(repo, await putJson(repo, 'scene.json', { designRoute: 'world-2d' }));
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, sceneDesignRef,
    targets: [{ targetId: 'board', referenceTarget: manifest.items[0].image }] } });
  const canvas = { width: 600, height: 400 };
  const board = { id: 'board', number: '01', title: '棋盘', bounds: { x: 0, y: 0, ...canvas } };
  const card = { stage: 'V2', kind: 'decomposition', reviewId: 'board',
    items: [{ ...manifest.items[0], id: 'approved-v2-source', artifacts: [sceneDesignRef] }] };
  await save({ ...card, v3: { canvas, elements: [board] } });
  await assert.rejects(call('show_production_decomposition_review'), /assembly/);

  const first = await putJson(repo, 'levels/1.json', { cats: [{ x: 1 }] });
  const variant = { cats: [{ x: 2 }, { x: 3 }] };
  const variantPath = await putJson(repo, 'samples/first-level-after-move.json', variant);
  const dynamic = { source: 'level-data', dataSource: 'levels', rule: '按格装配',
    templates: [{ collection: '/cats', templateId: 'cat' }],
    samples: [await frozenReview(repo, first), await frozenReview(repo, variantPath)] };
  const sceneHandoff = { owner: 'level_designer_2d', ui: 'hud', assemblySource: 'level-data', levelData: dynamic };
  const elements = [{ id: 'total', scope: 'ui', number: '1', title: '余量', assembly: 'fixed' }];
  await save({ ...card, v3: { canvas, elements } });
  await assert.rejects(call('show_production_decomposition_review'), /level_designer_2d/);
  await save({ ...card, sceneHandoff, v3: { canvas, elements: [{ ...board, assembly: 'fixed' }] } });
  await assert.rejects(call('show_production_decomposition_review'), /scope/);
  await save({ ...card, sceneHandoff, v3: { canvas, elements: [{ ...board, scope: 'ui', assembly: 'dynamic-container', dynamic }] } });
  await assert.rejects(call('show_production_decomposition_review'), /关卡装配/);
  const revised = await put(repo, 'approval/board-revised.png', syntheticDesignPng('新版棋盘', canvas.width, canvas.height));
  await save({ ...card, sceneHandoff, v3: { canvas, elements, revisionImage: await frozenReview(repo, revised) } });
  const opened = await call('show_production_decomposition_review');
  assert.deepEqual(opened.v3.elements.map(({ id, assembly }) => [id, assembly]), [['total', 'fixed']]);
  // 同一状态样本更新后由原卡继续确认，进入布局时回读当前内容。
  await putJson(repo, variantPath, { cats: [{ x: 4 }] });
  assert.equal(call('read_stage5_review').decision, 'PENDING');
  const approved = await call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' });

  const args = { workItemPath: workPath, manifestPath: 'approval/board-layout.json' };
  const node = { id: 'total', title: '余量', parentId: null, anchoredPosition: [0, 0], sizeDelta: [80, 40] };
  const layout = { stage: 'V2', kind: 'layout', reviewId: 'board' };
  const decompositionReview = await frozenReview(repo, manifestPath);
  await save({ ...layout, v3: { canvas, decompositionReview, nodes: [node,
    { ...node, id: 'cat-1', title: '首关猫咪', parentId: 'total' }] } }, args.manifestPath);
  await assert.rejects(call('show_production_layout_review', args), /一一对应/);
  await save({ ...layout, v3: { canvas, decompositionReview, nodes: [node] } }, args.manifestPath);
  const live = await call('show_production_layout_review', args);
  assert.deepEqual(live.v3.nodes.map(({ id }) => id), ['total']);
  const confirmed = await call('submit_stage5_review', { token: live.token, decision: 'APPROVED' });
  // 晋级重新读取活动决定和原始样本，不能只检查已有的人工确认文本。
  const current = loadWork(repo, workPath);
  current.visual.targets[0].reviews = {
    LAYOUTDecomposition: { path: await putJson(repo, 'review/source.json', { workItemId: work.workItemId, userMessageRef: approved.userMessageRef }) },
    LAYOUTLayout: { path: await putJson(repo, 'review/layout.json', { workItemId: work.workItemId, userMessageRef: confirmed.userMessageRef }) },
  };
  assert.doesNotThrow(() => assertWorldReviewCards(repo, current));
  const approvedBoard = await readFile(join(repo, revised));
  await put(repo, revised, syntheticDesignPng('替换棋盘', canvas.width, canvas.height));
  assert.doesNotThrow(() => assertWorldReviewCards(repo, current));
  await put(repo, revised, approvedBoard);
  await rm(join(repo, variantPath));
  assert.throws(() => assertWorldReviewCards(repo, current), /不存在|缺失|读取/);
});

test('纯二维编辑器场景整体交接，不创建拆解、布局或跨关样本', async (t) => {
  const { repo, work, workPath, manifest, call, save } = await setup(t,
    { stage: 'V2', type: 'SCENE', stack: 'phaser', designRoute: 'world-2d' });
  const sceneDesignRef = await frozenReview(repo, await putJson(repo, 'scene.json', { designRoute: 'world-2d' }));
  const referenceTarget = manifest.items[0].image;
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, sceneDesignRef,
    targets: [{ targetId: 'garden', referenceTarget }] } });
  const sceneHandoff = { owner: 'level_designer_2d', ui: 'none', assemblySource: 'editor' };
  const card = { stage: 'V2', kind: 'native-handoff', reviewId: 'garden', sceneHandoff,
    items: [{ ...manifest.items[0], id: 'approved-v2-source', artifacts: [sceneDesignRef] }] };
  await save({ ...card, sceneHandoff: { ...sceneHandoff, ui: 'hud' } });
  await assert.rejects(call('show_stage5_review'), /只拆界面/);
  await save({ ...card, sceneHandoff: { ...sceneHandoff, owner: 'level_designer_3d' } });
  await assert.rejects(call('show_stage5_review'), /level_designer_2d/);
  await save({ ...card, v3: { elements: [] } });
  await assert.rejects(call('show_stage5_review'), /不接收/);
  await save(card);
  const opened = await call('show_stage5_review');
  assert.equal(opened.v3, undefined);
  const decision = await call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' });
  const current = loadWork(repo, workPath);
  const identity = { workItemId: work.workItemId, userMessageRef: decision.userMessageRef };
  current.visual.targets[0].reviews = {
    LAYOUTDecomposition: { path: await putJson(repo, 'review/materials.json', { ...identity, purpose: 'decomposition' }) },
    LAYOUTLayout: { path: await putJson(repo, 'review/space.json', { ...identity, purpose: 'layout' }) },
  };
  assert.doesNotThrow(() => assertWorldReviewCards(repo, current));
  await putJson(repo, 'review/space.json', { ...identity, userMessageRef: 'unrelated' });
  assert.throws(() => assertWorldReviewCards(repo, current), /同一交接决定/);
});

test('三维场景不能拿机位图做拆解，只允许已登记的界面稿', async (t) => {
  const { repo, work, workPath, manifest, call, save } = await setup(t,
    { stage: 'V2', type: 'SCENE', stack: 'threejs', designRoute: 'world-3d',
      // 生产目标在 V2 登记，常驻层本身必须在 V1 审批前声明。
      beforeEngineering({ work, stage }) {
        if (stage === 'V1') work.visual.hud = { scopeIds: ['score'] };
      } });
  const { visual } = work;
  const { domainEvidenceRef } = visual;
  const image = manifest.items[0].image;
  const items = [{ ...manifest.items[0], id: 'approved-v2-source', artifacts: [domainEvidenceRef] }];
  const card = { stage: 'V2', kind: 'decomposition', reviewId: 'hud', items,
    v3: { elements: [{ id: 'score', scope: 'ui', number: '1', assembly: 'fixed', title: '分数' }] } };
  await save(card);
  await assert.rejects(call('show_production_decomposition_review'), /level_designer_3d/);
  await save({ stage: 'V2', kind: 'native-handoff', reviewId: 'city', items });
  assert.equal((await call('show_stage5_review')).kind, 'native-handoff');
  const hud = { ...visual.hud, targets: [{ targetId: 'overlay', referenceTarget: image }] };
  await putJson(repo, workPath, { ...work, visual: { ...visual, hud } });
  await save(card);
  assert.equal((await call('show_production_decomposition_review')).v3.elements[0].id, 'score');
  // 两张图都能用于 HUD，但指名具体状态后仍须对应本目标的原图。
  const another = await frozenReview(repo, await put(repo, 'approval/another.png', syntheticDesignPng('另一状态')));
  hud.targets.push({ targetId: 'other', referenceTarget: another });
  await putJson(repo, workPath, { ...work, visual: { ...visual, hud } });
  await save({ ...card, reviewId: 'other' });
  await assert.rejects(call('show_production_decomposition_review'), /当前目标的 V2 原图/);
});

test('V2 按已确认拆解的稳定编号约束背景，改名或省略角色不能改成拉伸', async (t) => {
  const { repo, work, workPath, manifestPath, call, save } = await setup(t, { stage: 'V2', type: 'SCENE', stack: 'unity' });
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, targets: [{ targetId: 'fixture' }] } });
  const canvas = { width: 600, height: 400 };
  const elements = [{ id: 'sky', number: '01', assembly: 'fixed', title: '天空', role: 'background', bounds: { x: 0, y: 0, ...canvas } }];
  await save({ stage: 'V2', kind: 'decomposition', reviewId: 'sky', v3: { canvas, elements } });
  const source = await call('show_production_decomposition_review');
  assert.equal(source.v3.elements[0].role, 'background');
  await call('submit_stage5_review', { token: source.token, decision: 'APPROVED' });
  const args = { workItemPath: workPath, manifestPath: 'approval/sky-layout.json' };
  const decompositionReview = await frozenReview(repo, manifestPath);
  const node = { id: 'sky', title: '夜色', parentId: null, anchoredPosition: [0, 0], sizeDelta: [600, 400] };
  const stretch = { anchorMin: [0, 0.5], anchorMax: [1, 0.5], sizeDelta: [0, 400] };
  const layout = { stage: 'V2', kind: 'layout', reviewId: 'sky' };
  await save({ ...layout, v3: { canvas, decompositionReview, nodes: [{ ...node, ...stretch }] } }, args.manifestPath);
  await assert.rejects(call('show_production_layout_review', args), /背景节点 sky 必须居中/);
  await save({ ...layout, v3: { canvas, decompositionReview, nodes: [node] } }, args.manifestPath);
  const opened = await call('show_production_layout_review', args);
  assert.equal(opened.v3.nodes[0].role, 'background');
  assert.deepEqual(opened.v3.nodes[0].anchorMax, [0.5, 0.5]);
  await assert.rejects(call('submit_stage5_review', { token: opened.token, decision: 'REJECTED',
    changes: [{ ...node, ...stretch, role: 'panel', action: 'layout' }] }), /背景节点 sky 必须居中/);
  assert.equal((await call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' })).decision, 'APPROVED');
});

test('V2 布局引擎取自工作项并在审阅收据保留 Unity 三维参数', async (t) => {
  const { repo, work, workPath, manifestPath, call, save } = await setup(t, { stage: 'V2', type: 'SCENE', stack: 'unity' });
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, targets: [{ targetId: 'fixture' }] } });
  const canvas = { width: 600, height: 400 };
  const elements = [{ id: 'panel', number: '01', assembly: 'fixed', title: '面板',
    bounds: { x: 100, y: 80, width: 300, height: 200 } }];
  await save({ stage: 'V2', kind: 'decomposition', reviewId: 'unity-rect',
    v3: { canvas, elements } });
  const decomposed = await call('show_production_decomposition_review');
  await call('submit_stage5_review', { token: decomposed.token, decision: 'APPROVED' });
  const node = { id: 'panel', title: '面板', parentId: null,
    anchoredPosition: [0, 0], sizeDelta: [300, 200], anchoredPositionZ: -9,
    localEulerAngles: [2, 3, 4], localScale: [1, 2, 3] };
  const layoutPath = 'approval/unity-layout.json';
  await save({ stage: 'V2', kind: 'layout', reviewId: 'unity-rect',
    v3: { engine: 'flutter', canvas, nodes: [node], decompositionReview: await frozenReview(repo, manifestPath) } },
  layoutPath);
  const opened = await call('show_production_layout_review', { workItemPath: workPath, manifestPath: layoutPath });
  assert.equal(opened.v3.engine, 'unity');
  assert.deepEqual(opened.v3.nodes[0].anchorMin, [0.5, 0.5]);
  const adjustment = { id: 'panel', action: 'layout', parentId: null,
    anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5], pivot: [0.5, 0.5],
    anchoredPosition: [3, 4], sizeDelta: [300, 200] };
  const decided = await call('submit_stage5_review', {
    token: opened.token, decision: 'REJECTED', changes: [adjustment],
  });
  assert.deepEqual(decided.changes[0], { ...adjustment, anchoredPositionZ: -9,
    localEulerAngles: [2, 3, 4], localScale: [1, 2, 3] });
  const receipt = JSON.parse(await readFile(join(repo, decided.decisionRef.path), 'utf8'));
  assert.deepEqual(receipt.changes, decided.changes);
});
