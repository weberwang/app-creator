import assert from 'node:assert/strict';
import test from 'node:test';
import { assertModuleDecision } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { advanceVisual, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertIncrementPlan, canFreezeIncrement } from '../../skills/app-workflow-control/scripts/runtime/module-increment.mjs';
import { assertBatchGraybox, needsGraybox } from '../../skills/app-workflow-control/scripts/runtime/game-graybox.mjs';
import { moduleChangeRoute } from '../../skills/app-workflow-control/scripts/runtime/module-change-policy.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { prepareFormalVisualFixture, put, readWork } from './controller-fixture.mjs';
import { grayboxConsent, grayboxSkip, playableFixture } from './graybox-fixture.mjs';
import { createWorld3DFixture } from './world3d-fixture.mjs';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';

test('五栈按游戏内容确认，场景与增量不能凭低风险或技术路线自动跳过', () => {
  for (const stack of ['unity', 'cocos', 'phaser', 'threejs', 'roblox']) {
    for (const designRoute of ['world-2d', 'world-3d', 'game-ui']) {
      const work = { stageId: 'scene-production', workItemType: 'SCENE', stack, visual: { designRoute } };
      assert.equal(needsGraybox('.', work), true);
      assert.equal(canFreezeIncrement('.', work), false);
      assert.throws(() => assertIncrementPlan('.', work), /灰盒/);
      const spec = { reason: '更改跳跃距离', changes: [{ id: 'jump', kind: 'feature', object: '跳跃距离',
        source: '本次需求', before: '两格', after: '四格', verification: ['重试跳跃'] }] };
      work.visual.stage = 'V3';
      assert.equal(moduleChangeRoute(work, spec, [], undefined, '.').phase, 'V1');
      const art = { ...spec, changes: [{ ...spec.changes[0], kind: 'design', object: '平台贴图' }] };
      assert.equal(moduleChangeRoute(work, art, [], undefined, '.').phase, 'V2');
      assert.equal(needsGraybox('.', { ...work, gameMount: 'hud' }), false);
      assert.equal(needsGraybox('.', { ...work, stack: 'flutter' }), false);
    }
  }
});

test('V1 灰盒不按美术稿搭建，正式出稿要求留到 V2', () => {
  for (const designRoute of ['world-2d', 'world-3d', 'game-ui']) {
    const work = { stack: 'cocos', stageId: 'scene-production', workItemType: 'SCENE',
      workflowMode: 'standard', globalState: 'PROPOSAL', visual: { stage: 'V1', designRoute } };
    const guidance = response({ status: 'PASS', work }).next.join('\n');
    assert.match(guidance, /无需出稿.*不按设计稿反推/);
    assert.doesNotMatch(guidance, /须先出设计稿|程序仅可绘制|art-library 核对共享美术资产/);
  }
});

test('三维方向稿和外层合同换版不影响本轮决定，灰模或空间规格路径须与当前灰盒一致', t => {
  const { repo, work, write, contract } = createWorld3DFixture(t, { spatialRisk: 'high' });
  const { spatialSpecRef, blockoutRef } = contract;
  const manifest = { stage: 'V1', kind: 'module-plan', mode: 'all', items: [{ title: '关卡' }],
    graybox: { ...grayboxSkip, spatialSpecRef, blockoutRef } };
  const decision = { ...grayboxConsent, decision: 'APPROVED', grayboxMode: 'skip', userMessageRef: 'codex-panel:12345678-1234-4321-8123-123456789abc', userText: '跳过灰盒申请：我明确同意本批跳过灰盒验证' };
  /** 复用同一份用户决定，只有当前场景合同发生改变。 */
  const check = () => assertBatchGraybox(repo, work, manifest, decision);
  assert.doesNotThrow(check);
  const directionRef = write('spec/direction.json', { style: '新配色' });
  work.visual.domainEvidenceRef = write('spec/revised.json', { ...contract, directionRef });
  assert.doesNotThrow(check);
  work.visual.domainEvidenceRef = write('spec/revised.json', { ...contract, blockoutRef: write('src/change.ts', '新路线') });
  assert.throws(check, /灰盒 blockoutRef/);
  work.visual.domainEvidenceRef = write('spec/revised.json', { ...contract, spatialSpecRef: write('spec/new.json', { units: 'm' }) });
  assert.throws(check, /灰盒 spatialSpecRef/);
});

test('汇总本版交付不能把其他题、其他批次或普通批准当作跳过决定', () => {
  const work = { stageId: 'scene-production', stack: 'unity', workItemType: 'SCENE', productionBatchId: 'second' };
  const manifest = { stage: 'V1', kind: 'module-plan', mode: 'all', productionBatchId: 'second',
    graybox: grayboxSkip, items: [{ title: '第二关' }] };
  const decision = { decision: 'APPROVED', grayboxMode: 'skip', userMessageRef: 'codex-panel:12345678-1234-4321-8123-123456789abc' };
  assert.throws(() => assertBatchGraybox('.', work, manifest, decision), /每一项选择/);
  Object.assign(decision, grayboxConsent, { userText: '普通题：同意' });
  assert.throws(() => assertBatchGraybox('.', work, manifest, decision), /灰盒体验或跳过决定/);
  decision.userText = '跳过灰盒申请：我明确同意本批跳过灰盒验证';
  assert.doesNotThrow(() => assertBatchGraybox('.', work, manifest, decision));
  assert.throws(() => assertBatchGraybox('.', { ...work, productionBatchId: 'third' }, manifest, decision), /productionBatchId/);
});

test('V1 缺少判断、普通批准、退修和过期凭据均不能进入 V2，实际试玩确认后放行', async t => {
  const f = await setup(t, { type: 'SCENE', stack: 'cocos', designRoute: 'world-2d' });
  const { repo, workPath, save, call, manifest } = f;
  await prepareFormalVisualFixture(f);
  const work = await readWork(repo, workPath);
  const { modulePlanRef } = work.visual;
  manifest.items[0].artifacts = [...manifest.items[0].artifacts.slice(0, -1), modulePlanRef];
  /** 走正式送审、决定与阶段推进入口，只在临时项目模拟用户和引擎。 */
  const show = () => call('show_stage5_review');
  const advance = decision => advanceVisual({ repo, workItem: workPath, to: 'V2', decision: decision?.path });
  await save();
  await assert.rejects(show(), /graybox/);
  await assert.rejects(advance(), /灰盒/);
  await save({ graybox: { ...grayboxSkip, risks: '' } });
  await assert.rejects(show(), /风险/);
  await save({ graybox: grayboxSkip });
  const skip = await show();
  assert.equal(skip.choiceGroups.at(-1).graybox, 'skip');
  assert.match(skip.graybox.risks, /新布局未试玩/);
  await assert.rejects(call('submit_stage5_review', { token: skip.token, decision: 'APPROVED' }), /每一项选择/);
  const rejected = await call('submit_stage5_review', { token: skip.token, decision: 'REJECTED', feedback: '请先制作灰盒' });
  await assert.rejects(advance(rejected.decisionRef), /已退回/);

  const { sampleRef, entry, submit } = await playableFixture(f);
  await assert.rejects(submit({ run: { status: 'PENDING' } }), /运行记录/);
  await assert.rejects(submit({ run: { productionBatchId: 'other' } }), /批次/);
  await assert.rejects(submit({ run: { sampleRef: modulePlanRef } }), /灰盒/);
  const play = await submit();
  assert.deepEqual(play.graybox.statuses, ['完整可玩', '自动验证通过', '等待人工试玩']);
  assert.equal(play.graybox.scores.at(-1).value, '待验证');
  await assert.rejects(advance(), /灰盒|确认|审阅/);
  assert.match(play.graybox.controls, /按空格操作/);
  assert.equal(play.choiceGroups.at(-1).graybox, 'play');
  await assert.rejects(call('submit_stage5_review', { token: skip.token, decision: 'APPROVED', ...grayboxConsent }), /变化|版本/);
  const result = await call('submit_stage5_review', { token: play.token, decision: 'APPROVED', ...grayboxConsent });
  await put(repo, sampleRef.path, '换版');
  await assert.rejects(advance(result.decisionRef), /实际入口与可玩样本内容不一致/);
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V1');
  assert.equal(result.graybox.scores.at(-1).value, '用户试玩通过');
  // 入口和样本同步原地修改后，仍沿用原确认和实测范围。
  const revised = entry + '\n';
  await put(repo, sampleRef.path, revised);
  await put(repo, 'src/index.html', revised);
  await advance(result.decisionRef);
  const archive = loadWork(repo, workPath);
  assert.equal(archive.visual.stage, 'V2');
  // 正式表现可替换工程入口。回放只检查独立样本和原始运行记录，不能接受空文件。
  await put(repo, 'src/index.html', '正式表现替换');
  const replay = () => assertModuleDecision(repo, archive, 'V1', 'module-plan', archive.modulePlanDecisionRef);
  assert.doesNotThrow(replay);
  await put(repo, sampleRef.path, entry);
  assert.doesNotThrow(replay);
  await put(repo, sampleRef.path, '');
  assert.throws(replay, /灰盒可玩样本为空/);
});
