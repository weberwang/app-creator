import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFixture, putJson } from './controller-fixture.mjs';
import { prepareImplementation } from './module-phase-fixture.mjs';
import { initializeWork, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { exploreRequirements, requirementExploration } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { currentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements.mjs';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';

/** 一条可讨论的机制建议，优先级再高也没有批准效力。 */
function suggestion(id) {
  return { id, title: '满包处理 ' + id, priority: 'essential', design: '满包停手并自动返航',
    benefit: '避免丢矿', cost: '增加一次容量判断和导航', impact: '联动背包和矿脉' };
}

/** 隔离对话和实际 V1 决定目录，每次修改前从公共读取入口取得当前依据。 */
async function setup(t, options = {}) {
  const { repo, workPath: workItem, result } = await createFixture({ id: 'mining', type: 'MODULE', ...options });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'reviews');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  let index = 0;
  /** 保留可指定的旧摘要，以覆盖同一轮两个提交的竞争。 */
  async function run(scope, update, path = workItem) {
    const args = { repo, workItem: path, scope, loadWork };
    const before = await exploreRequirements(args);
    if (!update) return before;
    const basisSha256 = before.metadata.requirementExploration[scope].basisSha256;
    const spec = await putJson(repo, 'round-' + ++index + '.json', { basisSha256, ...update });
    return exploreRequirements({ ...args, spec });
  }
  return { repo, workItem, result, run };
}

test('首次启动主动推荐两级 V0，讨论和部分采纳不改工作项、正式文档或生产分析', async t => {
  const { repo, workItem, result, run } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  const initial = result.metadata.requirementExploration;
  assert.equal(initial.project.state, 'suggest');
  assert.equal(initial.module.state, 'suggest');
  assert.match(result.next.join(''), /项目全局.*开发顺序.*当前模块专项设计/);
  const original = await readFile(join(repo, workItem));
  const before = await run('project');
  assert.equal(before.changed, false);
  assert.equal(existsSync(join(repo, '.workflow-control/requirement-exploration')), false);
  await run('project', { action: 'propose', analysis: '先打通核心，再做任务', proposals: [suggestion('quests')] });
  const decided = await run('project', { action: 'decide', userMessageRef: '用户选择 1',
    choices: [{ id: 'quests', decision: 'deferred' }] });
  assert.equal(decided.metadata.requirementExploration.project.state, 'deferred');
  assert.match(decided.next.join(''), /当前模块.*跨模块联动/);
  const proposals = ['stop', 'auto', 'drop'].map(suggestion);
  const first = await run('module', { action: 'propose', analysis: '满包时保留矿脉', proposals });
  assert.deepEqual(first.metadata.requirementExploration.handoff, []);
  await run('module', { action: 'propose', analysis: '更新推荐', proposals: [{ ...suggestion('stop'), design: '满包停手并标记营地' }] });
  const selection = { action: 'decide', userMessageRef: '用户选择 2',
    choices: [{ id: 'stop', decision: 'accepted', adjustment: '只停手，保留余矿' }, { id: 'auto', decision: 'declined' }] };
  const partial = await run('module', selection);
  const view = partial.metadata.requirementExploration;
  assert.equal(view.module.state, 'discussing');
  assert.deepEqual(view.module.proposals.map(row => row.decision), ['accepted', 'declined', 'pending']);
  assert.deepEqual(view.handoff, [{ scope: 'module', id: 'stop', title: '满包处理 stop', design: '只停手，保留余矿', userMessageRef: '用户选择 2' }]);
  const final = await run('module', { action: 'decide', userMessageRef: '用户选择 3', choices: [{ id: 'drop', decision: 'deferred' }] });
  assert.equal(final.metadata.requirementExploration.module.state, 'settled');
  const check = inspect({ repo, workItem });
  assert.deepEqual(check.metadata.requirementExploration.handoff, view.handoff);
  assert.doesNotMatch(check.next.join(''), /主动分析当前模块/);
  const card = readAppWorkshopStage(repo, { stageId: 'scene-production', workItemPath: workItem, visualStage: 'V0' });
  assert.deepEqual(card.requirementExploration, check.metadata.requirementExploration);
  assert.deepEqual(card.reviews, []);
  assert.equal(card.productionAnalysis.status, 'missing');
  const formal = currentRequirements(repo, workItem, loadWork, verifyFoundation);
  assert.doesNotMatch(JSON.stringify(formal.metadata.markdown), /只停手|自动返航|满包处理/);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('项目讨论跨模块复用，模块、项目、技术栈和批准版本彼此隔离，并发结果不得相互覆盖', async t => {
  const { repo, workItem, run } = await setup(t);
  const other = await initializeWork({ repo, args: { type: 'MODULE', id: 'store', stack: 'flutter', objective: '出售矿石' } });
  const path = other.metadata.workItemPath;
  const project = { action: 'propose', analysis: '两端共用背包', proposals: [suggestion('bag')] };
  const saved = await run('project', project);
  const first = saved.metadata.requirementExploration.project;
  const second = (await run('project', undefined, path)).metadata.requirementExploration.project;
  assert.deepEqual(second.proposals, first.proposals);
  const decide = { action: 'decide', userMessageRef: '用户答复', choices: [{ id: 'bag', decision: 'accepted' }] };
  const results = await Promise.allSettled([run('project', { ...decide, basisSha256: first.basisSha256 }),
    run('project', { ...decide, basisSha256: second.basisSha256 }, path)]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  assert.match(results.find(row => row.status === 'rejected').reason.message, /依据已变化/);
  await run('module', { action: 'skip', reason: '按原范围' });
  const current = (await run('module', undefined, path)).metadata.requirementExploration;
  assert.equal(current.project.state, 'settled');
  assert.equal(current.module.state, 'suggest');
  assert.equal(current.handoff[0].scope, 'project');
  const work = loadWork(repo, workItem);
  for (const patch of [{ projectId: 'other' }, { stack: 'expo' }, { productProjectRef: { path: 'project.json', sha256: 'a'.repeat(64) } }]) {
    const isolated = requirementExploration(repo, { ...work, ...patch }, workItem);
    assert.deepEqual(isolated.handoff, []);
    assert.equal(isolated.module.revision, 0);
  }
});

test('拒绝未授权状态、陈旧决定及改写已选项，讨论文件损坏不阻断业务工作项', async t => {
  const { repo, workItem, run } = await setup(t);
  const row = suggestion('reward');
  const propose = { action: 'propose', analysis: '独立奖励', proposals: [row] };
  await assert.rejects(run('module', { ...propose, proposals: [{ ...row, decision: 'accepted' }] }), /未知字段/);
  await assert.rejects(run('module', { ...propose, proposals: [row, row] }), /重复/);
  await assert.rejects(run('module', { ...propose, gateStatus: 'PASS' }), /未知字段/);
  await run('module', propose);
  const accept = { action: 'decide', choices: [{ id: 'reward', decision: 'accepted' }] };
  await assert.rejects(run('module', accept), /userMessageRef/);
  await assert.rejects(run('module', { ...accept, userMessageRef: '原反馈', basisSha256: '0'.repeat(64) }), /依据已变化/);
  await run('module', { ...accept, userMessageRef: '用户反馈' });
  await assert.rejects(run('module', propose), /已决定/);
  const directory = '.workflow-control/requirement-exploration';
  const [file] = await readdir(join(repo, directory));
  await putJson(repo, directory + '/' + file, { path: 'other', rounds: [] });
  await assert.rejects(run('module'), /不一致/);
  const status = inspect({ repo, workItem });
  assert.equal(status.status, 'PASS');
  assert.match(status.metadata.requirementExploration.module.error, /不一致/);
  assert.deepEqual(status.metadata.requirementExploration.handoff, []);
});

test('跳过后可以直接进入 V1 审阅，V3 可按需重开，不重置原进度和已确认方案', async t => {
  const { repo, workItem, run } = await setup(t);
  await run('project', { action: 'skip', reason: '只做核心' });
  await run('module', { action: 'skip', reason: '沿用已有规则' });
  assert.doesNotMatch(inspect({ repo, workItem }).next.join(''), /主动分析当前模块|主动分析项目全局/);
  const actual = await prepareImplementation(repo, workItem);
  assert.equal(actual.moduleStage, 'V3');
  const proposal = await run('module', { action: 'propose', analysis: '实测发现新机会', proposals: [suggestion('tip')] });
  assert.match(proposal.next[0], /继续当前模块/);
  await run('module', { action: 'defer', reason: '下轮再考虑' });
  assert.deepEqual(loadWork(repo, workItem), actual);
  assert.equal(inspect({ repo, workItem }).metadata.requirementExploration.module.state, 'deferred');
});

test('CLI 支持读取和写入，轻量修复、设计提案及未完成基础工程没有拓展入口', async t => {
  const { repo, workItem, run } = await setup(t, { type: 'FOUNDATION' });
  await assert.rejects(run('project'), /正式模块/);
  for (const args of [{ type: 'MODULE', mode: 'light', id: 'fix' }, { type: 'PAGE', 'design-intent': 'proposal', id: 'design' }]) {
    const init = await initializeWork({ repo, args: { stack: 'flutter', objective: '限定交付', ...args } });
    assert.equal(init.metadata.requirementExploration, undefined);
    await assert.rejects(run('module', undefined, init.metadata.workItemPath), /正式模块/);
  }
  const init = await initializeWork({ repo, args: { type: 'MODULE', stack: 'flutter', id: 'new', objective: '新业务' } });
  const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
  /** 通过真实参数解析入口校验可选输入不会改变只读语义。 */
  const command = extra => JSON.parse(execFileSync(process.execPath, [cli, 'explore-requirements', '--repo', repo,
    '--scope', 'module', '--work-item', init.metadata.workItemPath, ...extra]));
  const read = command([]);
  assert.equal(read.changed, false);
  const spec = await putJson(repo, 'skip.json', { action: 'skip', reason: '本轮按既定需求推进',
    basisSha256: read.metadata.requirementExploration.module.basisSha256 });
  const saved = command(['--spec', spec]);
  assert.equal(saved.changed, true);
  assert.equal(saved.metadata.requirementExploration.module.state, 'skipped');
  assert.equal(loadWork(repo, workItem).workItemType, 'FOUNDATION');
});
