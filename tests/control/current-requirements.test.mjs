import { confirmFixtureArt } from './foundation-art-fixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { currentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { exportCurrentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements-export.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { gameArchitectureTemplate, readGameRequirements } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { advanceVisual, assessChange, completeUnit, initializeWork, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { commitWorkshopReset, planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { bindEvidence, bindImplementation, createFixture, frozenReview, prepareExploration, prepareGlobalVisualFixture, put, putFoundationDataFixture,
  putJson, readWork, runEngineeringStage, submitPassingUnits } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { miningPlan } from './stage2-gdd-fixture.mjs';
import { requirementExploration } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { routeFixture } from './stage3-route-fixture.mjs';

test('两版导出使用固定文件，重试不写相同内容，部分发布后可按索引恢复', async t => {
  const { repo } = await createFixture({ type: 'MODULE', id: 'orders' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const folder = '.workflow-control/current-requirements/orders';
  const index = folder + '/.index.json';
  const markdown = { PRD: '产品', architecture: '架构', dataDictionary: '数据', design: '设计' };
  const workingMarkdown = { ...markdown };
  const result = { metadata: { workItemId: 'orders', markdown, workingMarkdown } };
  assert.equal(exportCurrentRequirements(repo, result).changed, true);
  const { files, workingFiles } = result.metadata;
  for (const key of Object.keys(markdown)) {
    assert.equal(files[key], folder + '/' + key + '.md');
    assert.equal(workingFiles[key], folder + '/working-' + key + '.md');
  }
  const paths = [...Object.values(files), ...Object.values(workingFiles), index];
  // 固定到整秒，不依赖文件系统时钟精度区分相邻的两次写入。
  const epoch = 946684800;
  for (const path of paths) await utimes(join(repo, path), epoch, epoch);
  assert.equal(exportCurrentRequirements(repo, result).changed, false);
  for (const path of paths) assert.equal((await stat(join(repo, path))).mtimeMs, epoch * 1000);
  const prior = await readWork(repo, index);
  workingMarkdown.PRD = '调整产品';
  workingMarkdown.architecture = '调整架构';
  await withWorkLock(repo, index, () => {
    assert.throws(() => exportCurrentRequirements(repo, result), { code: 'BUSY' });
  });
  assert.deepEqual(await readWork(repo, index), prior);
  assert.equal(exportCurrentRequirements(repo, result).changed, true);
  assert.deepEqual(result.metadata.files, files);
  assert.deepEqual(result.metadata.workingFiles, workingFiles);
  for (const path of paths) {
    if (![workingFiles.PRD, workingFiles.architecture, index].includes(path)) {
      assert.equal((await stat(join(repo, path))).mtimeMs, epoch * 1000);
    }
  }
  // 模拟刚替换第一份正文时进程退出。续写前若发现额外手改，其他文件也不能被提前替换。
  const latest = await readWork(repo, index);
  await putJson(repo, index, { ...prior, pending: latest.files });
  await put(repo, workingFiles.architecture, markdown.architecture);
  await put(repo, workingFiles.design, '手改');
  assert.throws(() => exportCurrentRequirements(repo, result), /拒绝覆盖/);
  assert.equal(await readFile(join(repo, workingFiles.architecture), 'utf8'), markdown.architecture);
  await put(repo, workingFiles.design, markdown.design);
  assert.equal(exportCurrentRequirements(repo, result).changed, true);
  assert.deepEqual(await readWork(repo, index), latest);
  assert.equal(await readFile(join(repo, workingFiles.architecture), 'utf8'), workingMarkdown.architecture);
  assert.deepEqual((await readdir(join(repo, folder))).sort(), paths.map(path => path.slice(folder.length + 1)).sort());
});

/** 用真实增量冻结入口登记点位和实体。改变产品承诺的指令必须和本轮同步记录一致。 */
async function freezeReward(repo, workItem) {
  const source = loadWork(repo, workItem);
  source.globalState = 'PROPOSAL';
  source.gateStatus.F0 = source.gateStatus.F1 = 'PASS';
  source.modulePlanRef = await frozenReview(repo, await putJson(repo, 'docs/quest-reward.json', {
    schemaVersion: '1.0', workItemId: source.workItemId, purpose: '任务奖励复核',
    productionAnalysis: productionAnalysisFixture('feature'),
    entries: [{ kind: 'function', id: 'feature', requirementId: 'fixture-requirement-1', command: 'node --version',
      trigger: '主动领取', resolution: '有效确认后发放一次', acceptance: '取消不发放，重复领取不增加库存' }],
    dataLayer: { records: [{ id: 'shield-ledger', name: '护盾发放记录', fields: [{ id: 'claimId', type: 'string', meaning: '唯一领取号' }] }] },
    placements: [{ id: 'quest.reward', channel: '首版 Web', format: 'rewarded', delivery: 'simulated', functionId: 'feature',
      eligibility: '已完成任务且未领取', fallback: '取消后保留基础奖励', exceptionCase: '重放确认仍只发一件',
      benefit: { id: 'shield', type: '护盾', operation: 'add', value: 1, unit: '个', owner: '背包', duration: '使用前', dedupeKey: '任务和领取号' } }],
    monetizationAssessment: { decision: 'adopted', opportunities: [{ decision: 'adopted', opportunityId: 'bonus-shield',
      placementId: 'quest.reward', type: 'bonus', scenario: '完成任务后主动领取', value: '额外一件护盾' }],
      changes: [{ action: 'add', opportunityId: 'bonus-shield', channel: '首版 Web', reason: '领取额外奖励',
        userDecision: { source: '用户要求 R2', request: '允许主动观看激励视频领取护盾', mode: 'ads', safeguards: '基础奖励始终免费' } }] },
  }));
  await putJson(repo, workItem, source);
  await prepareExploration(repo, workItem);
  return advanceVisual({ repo, workItem, to: 'V2' });
}

/** 用签署的原稿和实际基础工程进入正式阶段 5，游戏另需固定入口及显示挂载的回读。 */
async function registeredModule(t, stack) {
  const { repo, scope, advance } = await routeFixture(t, stack, { ideas: [
    { id: 'history', title: '个人回顾', description: '只对照最近一次记录' },
    { id: 'save', title: '保存结果', description: '手动保存本轮结果' },
  ] });
  const game = stack === 'phaser';
  const body = '订单状态由业务模块独立维护。\n\n' + (game ? miningPlan : '## 接口\n本地读取订单');
  const architecturePath = await put(repo, 'docs/architecture.md', body);
  const review = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  await advance(await callStage3ReviewTool(repo, 'submit_stage3_review', { token: review.token, decision: 'APPROVED' }));
  const initialized = await initializeWork({ repo, args: { id: 'foundation', stack, type: 'FOUNDATION', objective: '建立公共宿主' } });
  const workPath = initialized.metadata.workItemPath;
  const foundation = loadWork(repo, workPath);
  await putFoundationDataFixture(repo, foundation);
  const ref = await prepareGlobalVisualFixture(repo, { ...foundation, visual: {} });
  foundation.foundationVisualRef = await frozenReview(repo, await putJson(repo, 'docs/visual.json', {
    schemaVersion: '1.0', projectId: foundation.projectId, stack, foundationWorkItemPath: workPath,
    baselineDecisionRef: await confirmFixtureArt(repo, workPath, foundation, [ref]),
    baselines: [{ route: game ? 'image' : 'figma-app', ref }],
  }));
  Object.assign(foundation.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, foundation);
  const binding = { repo, workItem: workPath, args: {} };
  for (const to of ['BASELINE', 'PROPOSAL', 'REVIEW']) await transitionWork({ ...binding, to });
  const template = game && gameArchitectureTemplate(repo, stack).template;
  const unitPaths = game ? template.project.entryPoints : ['lib/foundation.dart'];
  const { packPath, units } = await bindImplementation({ repo, workPath, work: loadWork(repo, workPath), stage: 'foundation', unitPaths });
  const pack = await readWork(repo, packPath);
  pack.systemCoverage.modules[0].designRefs.push(foundation.foundationVisualRef);
  await putJson(repo, packPath, pack);
  await transitionWork({ ...binding, to: 'IMPLEMENTING' });
  await submitPassingUnits({ repo, workPath, work: loadWork(repo, workPath), packPath, units });
  await completeUnit({ repo, workItem: workPath, resultPath: units[0].resultPath });
  await bindEvidence({ repo, workPath, work: loadWork(repo, workPath), packPath, stage: 'foundation' });
  if (game) {
    const manifest = await readWork(repo, loadWork(repo, workPath).evidenceRef.path);
    await putJson(repo, manifest.items.find(row => row.category === 'architecture-structure').path, {
      schemaVersion: '1.0', workItemId: foundation.workItemId, stack, templateVersion: template.templateVersion,
      entryPoints: unitPaths, nativeSourceRef: await frozenReview(repo, await put(repo, 'src/game/ui.ts', '测试宿主')),
      layers: template.display.layers.filter(row => !row.optional).map(({ id, mount }) => ({
        id, mount, nativePath: id === 'content' ? 'Play/ContentRoot' : mount, ...(id === 'popups' && { childCount: 0 }),
      })),
    });
  }
  for (const to of ['VALIDATING', 'PASSED', 'COMPLETE']) await transitionWork({ ...binding, to });
  const module = await initializeWork({ repo, args: { id: 'orders', stack, type: 'MODULE', objective: '读取订单' } });
  return { repo, workItem: module.metadata.workItemPath, body, architecturePath };
}

for (const stack of ['flutter', 'phaser']) {
  test(stack + ' 从签署的产品和架构正文、正式基础工程生成四份当前文档，已变更原件不能降级成缺省内容', async t => {
    const { repo, workItem, body, architecturePath } = await registeredModule(t, stack);
    const product = stack === 'phaser' ? 'GDD' : 'PRD';
    const original = await readFile(join(repo, 'docs/product.md'), 'utf8');
    const snapshot = currentRequirements(repo, workItem, loadWork, verifyFoundation);
    assert.equal(snapshot.changed, false);
    assert.equal(existsSync(join(repo, '.workflow-control/current-requirements')), false);
    assert.deepEqual(snapshot.metadata.workingMarkdown, snapshot.metadata.markdown);
    const { markdown } = snapshot.metadata;
    assert.deepEqual(Object.keys(markdown), [product, 'architecture', 'dataDictionary', 'design']);
    assert.ok(markdown[product].includes(original));
    // 交付、工程回读和 V0 使用同一份批准的原稿，不再单独拼接创意副本。
    assert.match(original, /## 已选创意[\s\S]*只对照最近一次记录[\s\S]*手动保存本轮结果/);
    assert.equal(markdown[product].split('只对照最近一次记录').length, 2);
    assert.equal(markdown[product].split('手动保存本轮结果').length, 2);
    assert.deepEqual(Object.keys(snapshot.metadata.baseline).sort(), ['foundation', 'projectRef', 'stages']);
    const work = loadWork(repo, workItem);
    if (stack === 'phaser') assert.equal(readGameRequirements(repo, work), original);
    const v0 = requirementExploration(repo, work, workItem, { resolvePlan: true });
    assert.equal(v0.project.state, 'inherited');
    assert.equal(v0.project.basisVersion, snapshot.metadata.baseline.projectRef.path);
    assert.equal(v0.module.moduleOnly, true);
    assert.doesNotMatch(JSON.stringify(v0), /只对照最近一次记录|手动保存本轮结果/);
    assert.deepEqual(v0.handoff, []);
    assert.ok(markdown[product].includes(stack === 'phaser' ? '采矿' : '待办'));
    assert.ok(markdown.architecture.includes(body));
    assert.match(markdown.dataDictionary, /测试场景无需单独共享实体/);
    assert.match(markdown.design, /合成美术参考观察/);
    assert.match(markdown.design, /direction-a/);
    assert.doesNotMatch(markdown.design, /direction-b|direction-c/);
    // 真实项目从原模块发起新机制，项目批准链和基础工程不得因新需求而被重新写入。
    const { projectRef, foundation } = snapshot.metadata.baseline;
    const frozen = [projectRef.path, foundation.path, workItem];
    /** 按字节比较原件，连轮次和审批时间也应保持不变。 */
    const originals = () => Promise.all(frozen.map(path => readFile(join(repo, path))));
    const before = await originals();
    const plan = { reason: '独立任务不改变原承诺', newModule: { id: 'quests', objective: '维护任务进度' },
      paths: [stack === 'phaser' ? 'src/quests.ts' : 'lib/quests.dart'],
      changes: [{ id: 'tracking', kind: 'new-module', object: '任务', before: '未登记', after: '追踪任务进度',
        source: '本批需求', verification: ['验证完成条件'] }] };
    const spec = await putJson(repo, 'new-module.json', plan);
    const { impact } = assessChange({ repo, workItem, spec }).metadata;
    plan.assessment = { basisVersion: impact.basisVersion, noDisplayReason: '仅登记独立逻辑' };
    await putJson(repo, spec, plan);
    const created = await reviseModule({ repo, workItem, spec });
    const next = currentRequirements(repo, created.metadata.workItemPath, loadWork, verifyFoundation);
    assert.equal(created.metadata.documentSyncError, undefined);
    const { files, workingFiles } = created.metadata.currentRequirements;
    assert.match(next.metadata.workingMarkdown[product], /待验证[\s\S]*追踪任务进度/);
    // 新模块尚无 V1，架构也要交接本轮影响，工程条款和 V0 不应重复列出相同规则。
    assert.match(next.metadata.workingMarkdown.architecture, /#### V0 生产分析[\s\S]*待验证/);
    assert.equal(next.metadata.workingMarkdown.architecture.split('追踪任务进度').length, 2);
    assert.equal(await readFile(join(repo, workingFiles.architecture), 'utf8'), next.metadata.workingMarkdown.architecture);
    assert.doesNotMatch(next.metadata.workingMarkdown[product], /取代原约定/);
    assert.equal(await readFile(join(repo, files[product]), 'utf8'), markdown[product]);
    assert.equal(await readFile(join(repo, workingFiles[product]), 'utf8'), next.metadata.workingMarkdown[product]);
    assert.equal(exportCurrentRequirements(repo, next).changed, false);
    assert.deepEqual(next.metadata.baseline, snapshot.metadata.baseline);
    assert.deepEqual(next.metadata.markdown, markdown);
    assert.deepEqual(await originals(), before);
    assert.equal(await readFile(join(repo, 'docs/product.md'), 'utf8'), original);
    const priorRule = stack === 'phaser' ? '核心规则与状态的具体方案。' : '处理待办';
    const changed = await propose(repo, created.metadata.workItemPath, {
      paths: [stack === 'phaser' ? 'src/state.ts' : 'lib/state.dart'],
      changes: [['product', priorRule, '允许主动观看激励视频领取护盾'], ['architecture', '订单状态由业务模块独立维护。', '钱包和背包核对同一笔发放。']]
        .map(([kind, before, after]) => ({ id: kind, kind, before, after, object: kind, resolution: 'sync-only',
          source: '用户要求 R2', verification: ['实际读取并核对领取状态'] })),
    });
    assert.equal(changed.metadata.documentSyncError, undefined);
    const latest = currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
    assert.deepEqual(latest.markdown, markdown);
    assert.ok(!latest.workingMarkdown[product].includes(priorRule));
    assert.equal(latest.workingMarkdown[product].split('允许主动观看激励视频领取护盾').length, 2);
    assert.doesNotMatch(latest.workingMarkdown.architecture, /订单状态由业务模块独立维护/);
    assert.equal(latest.workingMarkdown.architecture.split('钱包和背包核对同一笔发放').length, 2);
    assert.equal(await readFile(join(repo, architecturePath), 'utf8'), body);
    assert.equal(await readFile(join(repo, 'docs/product.md'), 'utf8'), original);
    const frozenPlan = await freezeReward(repo, created.metadata.workItemPath);
    assert.equal(frozenPlan.metadata.documentSyncError, undefined);
    const awaiting = currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
    assert.deepEqual(awaiting.markdown, markdown);
    assert.match(awaiting.workingMarkdown[product], /首版 Web \| bonus-shield .*激励视频 \| 采用 \| quests/);
    assert.match(awaiting.workingMarkdown[product], /quest\.reward/);
    assert.doesNotMatch(awaiting.workingMarkdown[product], /本版暂无商业化/);
    assert.match(awaiting.workingMarkdown.dataDictionary, /护盾发放记录[\s\S]*唯一领取号/);
    assert.equal(await readFile(join(repo, 'docs/product.md'), 'utf8'), original);
    assert.deepEqual(await originals(), before);
    // 同一产品文件按路径读取新条款，保留项目决定和模块归属。
    await put(repo, 'docs/product.md', original.replace('只对照最近一次记录', '对照所有历史记录'));
    assert.match(currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata.markdown[product], /对照所有历史记录/);
    const invalid = requirementExploration(repo, work, workItem, { resolvePlan: true });
    assert.equal(invalid.project.state, 'inherited');
    assert.equal(invalid.project.error, undefined);
    await put(repo, 'docs/product.md', original);
    await put(repo, architecturePath, body.replace('业务模块', '结果模块'));
    assert.match(currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata.markdown.architecture, /结果模块/);
  });
}

/** 通过实际影响评估和修订入口登记，待审及撤销均须由控制器生成。 */
async function propose(repo, workItem, overrides) {
  const changes = [['feature', '按订单分组'], ['private-data', '记录分页游标'], ['fix', '重试时只写入一次']].map(([kind, after]) => ({
    id: kind, kind, object: '订单/' + kind, source: '需求 R1', before: '尚未支持', after, verification: ['验证回读'],
  }));
  const plan = { reason: '细化订单规则', paths: ['lib/new.dart'], changes, ...overrides };
  const spec = await putJson(repo, 'changes.json', plan);
  const { impact } = assessChange({ repo, workItem, spec }).metadata;
  plan.assessment = { basisVersion: impact.basisVersion, decisions: [], noDisplayReason: '仅涉及逻辑模块',
    relatedWorkItems: impact.relatedWorkItems.map(row => ({ workItemPath: row.workItemPath, action: 'verify', reason: '复核关联入口' })) };
  await putJson(repo, spec, plan);
  return reviseModule({ repo, workItem, spec });
}

test('独立项目按真实 V4 验收合并增量，隔离跨项目模块，撤回后立即移除，导出不改原件', async t => {
  const { repo, workPath: workItem } = await createFixture({ type: 'MODULE', id: 'orders', objective: '订单查询' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  const other = await initializeWork({ repo, args: { type: 'MODULE', stack: 'flutter', id: 'other', objective: '独立项目的收款逻辑', 'project-id': 'other' } });
  await prepareImplementation(repo, other.metadata.workItemPath);
  await propose(repo, workItem);
  const work = await prepareImplementation(repo, workItem);
  /** 复用正式 CLI 的依赖，禁止用空函数跳过数据或验收门。 */
  const current = () => currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
  assert.doesNotMatch(Object.values(current().markdown).join('\n'), /按订单分组|记录分页游标|重试时只写入一次|独立项目的收款逻辑/);
  const pending = current();
  assert.match(pending.workingMarkdown.PRD, /按订单分组/);
  assert.match(pending.workingMarkdown.dataDictionary, /记录分页游标/);
  assert.match(pending.workingMarkdown.architecture, /#### V0 生产分析[\s\S]*按订单分组/);
  assert.equal(pending.workingMarkdown.architecture.split('按订单分组').length, 2);
  assert.equal(pending.workingMarkdown.architecture.split('重试时只写入一次').length, 2);
  assert.equal(pending.workingMarkdown.architecture.split('验证回读').length, 2);
  assert.deepEqual(pending.workingDocuments.PRD.map(row => row.status), ['pending']);
  // 阶段 2 展示当前工作版，不把原始审批决定重写成最新功能。
  const stage = readAppWorkshopStage(repo, { stageId: 'requirements-scope', workItemPath: workItem });
  assert.ok(stage.summaries?.some(row => row.title === '当前版变更' && row.items.some(text => /待验证.*按订单分组/.test(text))));
  assert.doesNotMatch(Object.values(pending.workingMarkdown).join('\n'), /独立项目的收款逻辑|尚未支持/);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  const approved = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: approved.path } });
  const { markdown } = current();
  assert.deepEqual(current().workingMarkdown, markdown);
  assert.match(markdown.PRD, /V4 人工验收/);
  assert.match(markdown.PRD, /未登记项目基线/);
  assert.match(markdown.PRD, /按订单分组/);
  assert.match(markdown.architecture, /#### V0 生产分析[\s\S]*已交付[\s\S]*按订单分组[\s\S]*重试时只写入一次/);
  assert.match(markdown.dataDictionary, /记录分页游标/);
  assert.doesNotMatch(Object.values(markdown).join('\n'), /独立项目的收款逻辑/);
  const original = await frozenReview(repo, work.modulePlanRef.path);
  const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [cli, 'current-requirements', '--repo', repo, '--work-item', workItem, '--write']));
  for (const [key, text] of Object.entries(markdown)) {
    assert.equal(await readFile(join(repo, result.metadata.files[key]), 'utf8'), text);
    assert.equal(await readFile(join(repo, result.metadata.workingFiles[key]), 'utf8'), text);
  }
  assert.deepEqual(await frozenReview(repo, original.path), original);
  const before = loadWork(repo, workItem);
  await commitWorkshopReset(repo, workItem, planWorkshopReset(repo, workItem, before, 'V4', '撤回本批验收'));
  assert.doesNotMatch(Object.values(current().markdown).join('\n'), /按订单分组|记录分页游标|重试时只写入一次/);
  assert.match(current().workingMarkdown.PRD, /待验证[\s\S]*按订单分组/);
  assert.match(current().workingMarkdown.architecture, /#### V0 生产分析[\s\S]*待验证[\s\S]*按订单分组/);
});

test('工程通过后自动交付，续做时保留旧交付，撤回只还原对应条款，工作版被改写时拒绝覆盖', async t => {
  const { repo, workPath: workItem } = await createFixture({ type: 'MODULE', id: 'delivery', objective: '分组查询' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  await propose(repo, workItem);
  await prepareImplementation(repo, workItem);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  const passed = await transitionWork({ repo, workItem, to: 'PASSED', args: {} });
  assert.equal(passed.metadata.documentSyncError, undefined);
  const prior = await readFile(join(repo, passed.metadata.currentRequirements.files.PRD), 'utf8');
  const priorArchitecture = await readFile(join(repo, passed.metadata.currentRequirements.files.architecture), 'utf8');
  assert.match(priorArchitecture, /#### V0 生产分析[\s\S]*已交付[\s\S]*按订单分组/);
  assert.match(prior, /工程验证/);
  assert.doesNotMatch(prior, /V4 人工验收/);
  const change = { id: 'customer', kind: 'feature', object: '订单/feature', source: '需求 R2', before: '按订单分组',
    after: '按客户分组', verification: ['逐客户核对'] };
  const second = await propose(repo, workItem, { changes: [change, { ...change, id: 'detail-2', kind: 'fix',
    object: '订单/空组', before: '不显示', after: '空组提示无订单' }] });
  assert.equal(second.metadata.documentSyncError, undefined);
  const { files, workingFiles } = second.metadata.currentRequirements;
  assert.deepEqual(second.metadata.currentRequirements, passed.metadata.currentRequirements);
  assert.equal(await readFile(join(repo, files.PRD), 'utf8'), prior);
  assert.equal(await readFile(join(repo, files.architecture), 'utf8'), priorArchitecture);
  const updated = await readFile(join(repo, workingFiles.architecture), 'utf8');
  assert.match(updated, /#### V0 生产分析[\s\S]*待验证[\s\S]*按客户分组/);
  assert.doesNotMatch(updated, /按订单分组/);
  const pending = await readFile(join(repo, workingFiles.PRD), 'utf8');
  assert.match(pending, /待验证[\s\S]*按客户分组/);
  assert.doesNotMatch(pending, /按订单分组/);
  await put(repo, workingFiles.PRD, '手工修改');
  const snapshot = currentRequirements(repo, workItem, loadWork, verifyFoundation);
  assert.equal(snapshot.metadata.workingMarkdown.PRD, pending);
  assert.throws(() => exportCurrentRequirements(repo, snapshot), /拒绝覆盖/);
  assert.equal(await readFile(join(repo, files.PRD), 'utf8'), prior);
  const withdrawn = await propose(repo, workItem, { changes: [{ ...change, id: 'cancel', kind: 'withdraw',
    before: change.after, after: change.before }] });
  assert.match(withdrawn.metadata.documentSyncError, /已登记.*拒绝覆盖/);
  assert.equal(await readFile(join(repo, workingFiles.PRD), 'utf8'), '手工修改');
  // 归档已经生效，恢复被手改的旧正文后只重试导出，不重复登记撤回。
  await put(repo, workingFiles.PRD, pending);
  const recovered = exportCurrentRequirements(repo, currentRequirements(repo, workItem, loadWork, verifyFoundation));
  assert.equal(recovered.changed, true);
  const { markdown, workingMarkdown } = recovered.metadata;
  assert.equal(await readFile(join(repo, workingFiles.PRD), 'utf8'), workingMarkdown.PRD);
  assert.equal(markdown.PRD, prior);
  assert.match(workingMarkdown.PRD, /按订单分组/);
  assert.doesNotMatch(workingMarkdown.PRD, /按客户分组/);
  assert.equal(markdown.architecture, priorArchitecture);
  assert.match(workingMarkdown.architecture, /已交付[\s\S]*按订单分组/);
  assert.doesNotMatch(workingMarkdown.architecture, /按客户分组/);
  assert.match(workingMarkdown.architecture, /空组提示无订单/);
  await transitionWork({ repo, workItem, to: 'BLOCKED', args: { reason: '空组回读验证失败' } });
  const blocked = currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
  assert.match(blocked.workingMarkdown.architecture, /验证未通过[\s\S]*空组回读验证失败/);
  assert.deepEqual(blocked.markdown, markdown);
});

test('更新完整方案前撤回全部变更，两版均恢复原方案且不重新签署', async t => {
  const { repo, workPath: workItem } = await createFixture({ type: 'MODULE', id: 'orders', objective: '原有订单方案' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const original = await prepareImplementation(repo, workItem);
  const before = currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
  const row = { id: 'advance', kind: 'feature', object: 'feature', source: '反馈 R3', before: '原有订单方案',
    after: '新增批量合并', consumers: ['订单列表'], verification: ['验证批量输入'] };
  const first = await propose(repo, workItem, { refreshPlan: true, changes: [row] });
  assert.equal(first.metadata.documentSyncError, undefined);
  const active = currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
  assert.deepEqual(active.markdown, before.markdown);
  assert.match(active.workingMarkdown.PRD, /新增批量合并/);
  assert.doesNotMatch(active.workingMarkdown.PRD, /原有订单方案/);
  const analysis = active.workingMarkdown.architecture.split('#### V0 生产分析')[1];
  assert.match(analysis, /新增批量合并[\s\S]*受影响功能[\s\S]*生产依赖[\s\S]*订单列表[\s\S]*复验要点[\s\S]*验证批量输入/);
  for (const text of ['新增批量合并', '订单列表', '验证批量输入']) assert.equal(analysis.split(text).length, 2);
  assert.ok(analysis.includes(productionAnalysisFixture('feature')[0].samples));
  assert.doesNotMatch(analysis, /feature|\.workflow-control|functionIds|原有订单方案/);
  const second = await propose(repo, workItem, { changes: [{ ...row, kind: 'withdraw', id: 'cancel', before: row.after, after: row.before }] });
  assert.equal(second.metadata.documentSyncError, undefined);
  const restored = currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata;
  assert.deepEqual(restored.markdown, before.markdown);
  assert.deepEqual(restored.workingMarkdown, before.markdown);
  assert.deepEqual(await frozenReview(repo, original.modulePlanDecisionRef.path), original.modulePlanDecisionRef);
  const resumed = loadWork(repo, workItem);
  assert.equal(resumed.moduleStage, original.moduleStage);
  assert.deepEqual(resumed.modulePlanDecisionRef, original.modulePlanDecisionRef);
  assert.deepEqual(resumed.productionGroupsRef, original.productionGroupsRef);
});
