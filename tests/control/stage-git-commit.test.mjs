import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { advanceVisual, completeUnit, inspect, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { bindEvidence, bindImplementation, createFixture, put, putJson, readWork, runEngineeringStage, submitPassingUnits } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';

/** 控制器使用绝对路径，子进程的工作目录始终限定在临时项目。 */
const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));

/** 创建有初始提交的独立仓库，避免依赖开发者身份、签名配置或本机钩子。 */
async function gitFixture(t, type) {
  const context = await createFixture({ type });
  const { repo, workPath } = context;
  t.after(() => rm(repo, { recursive: true, force: true, maxRetries: 3 }));
  /** 直接读取原始 Git 输出，核对历史和索引，不依赖控制器报告。 */
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trimEnd();
  git('init', '-q');
  git('config', '--local', 'user.name', 'Workflow Test');
  git('config', '--local', 'user.email', 'workflow@example.invalid');
  git('config', '--local', 'commit.gpgSign', 'false');
  git('config', '--local', 'core.hooksPath', join(repo, '.git', 'empty-hooks'));
  git('config', '--local', 'core.autocrlf', 'false');
  git('commit', '-q', '--allow-empty', '-m', '测试基线');
  const base = git('rev-parse', 'HEAD');
  /** 仅通过公开命令重试，确保参数路由及落盘的验收记录都可用。 */
  const retry = () => JSON.parse(execFileSync(process.execPath, [cli, 'git-commit', '--repo', repo, '--work-item', workPath],
    { cwd: repo, encoding: 'utf8', stdio: 'pipe' }));
  return { ...context, git, base, retry, binding: { repo, workItem: workPath } };
}

/** 业务模块走真实 V1 决定和 V3 工程验证，提前提交会改变基线。 */
async function prepareModule(t) {
  const context = await gitFixture(t, 'MODULE');
  const { repo, workPath, binding, git, base } = context;
  await put(repo, 'lib/unrelated.dart', '实施前已有的工作区文件');
  await prepareImplementation(repo, workPath);
  assert.equal(git('rev-parse', 'HEAD'), base);
  await runEngineeringStage(context, 'V3');
  assert.equal(git('rev-parse', 'HEAD'), base);
  await advanceVisual({ ...binding, to: 'V4' });
  return context;
}

test('模块仅在 V4 整卡批准并通过工程迁移后提交交付文件，查询与归档不重复提交', async t => {
  const { repo, workPath, git, base, binding } = await prepareModule(t);
  await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: {} }));
  const approved = await moduleDecision(repo, workPath, 'V4');
  assert.equal(git('rev-parse', 'HEAD'), base);
  await put(repo, 'lib/omitted.dart', '未纳入本次验收');
  // 验证后才出现的工程文件必须触发复验，不能沿用变更前的通过证据。
  await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: { decision: approved.path } }), /验证后工程内容已变化/);
  assert.equal(git('rev-parse', 'HEAD'), base);
  await rm(join(repo, 'lib/omitted.dart'));
  const passed = await transitionWork({ ...binding, to: 'PASSED', args: { decision: approved.path } });
  assert.equal(passed.metadata.gitCommit.status, 'committed');
  const head = git('rev-parse', 'HEAD');
  assert.equal(passed.metadata.gitCommit.commit, head);
  assert.equal(git('rev-parse', 'HEAD^'), base);
  // 夹具中的组源文件在运行根之外，连同审阅清单和未验收的同目录文件一并排除。
  assert.equal(git('ls-tree', '-r', '--name-only', 'HEAD'), 'lib/sample.dart');
  assert.equal(inspect(binding).status, 'PASS');
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  assert.equal(git('rev-parse', 'HEAD'), head);
});

test('V4 整卡退回后拒绝工程通过，仓库停留在基线', async t => {
  const { repo, workPath, git, base, binding } = await prepareModule(t);
  const rejected = await moduleDecision(repo, workPath, 'V4', '修复主体逻辑');
  await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: { decision: rejected.path } }));
  assert.equal((await readWork(repo, workPath)).globalState, 'VALIDATING');
  assert.equal(git('rev-parse', 'HEAD'), base);
});

test('验证前新增的未声明文件纳入实际交付，但不能随明确交付自动提交', async t => {
  const { repo, workPath, git, binding } = await gitFixture(t, 'FOUNDATION');
  let work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  const stage = 'foundation';
  const { packPath, units } = await bindImplementation({ repo, work, workPath, stage });
  await transitionWork({ ...binding, to: 'IMPLEMENTING', args: {} });
  work = await readWork(repo, workPath);
  const extra = 'lib/unplanned.dart';
  await put(repo, extra, '并行新增');
  await submitPassingUnits({ repo, work, workPath, packPath, units });
  // 新业务目录中的已确认交付与栈默认目录内的未归属变化应分别处理。
  const helper = 'shared/loading.dart';
  await put(repo, helper, '新加载器');
  const result = await readWork(repo, units[0].resultPath);
  result.files.push(helper);
  await putJson(repo, units[0].resultPath, result);
  await completeUnit({ ...binding, resultPath: units[0].resultPath });
  const state = await readWork(repo, work.evidenceRoot + '/execution-state.json');
  assert.ok(state.units[0].delivery.files.includes(extra));
  assert.ok(state.units[0].delivery.unattributedFiles.includes(extra));
  work = await readWork(repo, workPath);
  await bindEvidence({ repo, work, workPath, packPath, stage });
  await transitionWork({ ...binding, to: 'VALIDATING', args: {} });
  const passed = await transitionWork({ ...binding, to: 'PASSED', args: {} });
  assert.equal(passed.metadata.gitCommit.status, 'committed', passed.metadata.gitCommit.reason);
  assert.deepEqual(git('ls-tree', '-r', '--name-only', 'HEAD').split(/\r?\n/), ['lib/sample.dart', helper]);
  assert.equal(git('status', '--porcelain', '--', extra), '?? ' + extra);
});

test('基础工程提交遇到同路径暂存仍保留验收，拒绝重试时夹带新内容，恢复后只提交一次', async t => {
  const context = await gitFixture(t, 'FOUNDATION');
  const { repo, workPath, git, base, retry } = context;
  const work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, work);
  const path = 'lib/sample.dart';
  const passed = await runEngineeringStage(context, 'foundation', {
    /** 验收前的同路径暂存属于用户，控制器不得接管。 */
    beforePassed: () => git('add', '--', path),
  });
  assert.equal(passed.globalState, 'PASSED');
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.equal(git('diff', '--cached', '--name-only'), path);
  git('reset', '-q', 'HEAD', '--', path);
  const accepted = await readFile(join(repo, path), 'utf8');
  await put(repo, path, '验收之后修改的实现');
  assert.throws(retry, { status: 2 });
  assert.equal(git('rev-parse', 'HEAD'), base);
  await put(repo, path, accepted);
  const result = retry();
  const head = git('rev-parse', 'HEAD');
  assert.equal(result.metadata.gitCommit.status, 'committed');
  assert.equal(result.metadata.gitCommit.commit, head);
  assert.equal(git('rev-parse', 'HEAD^'), base);
  assert.equal(git('show', 'HEAD:' + path), accepted.trimEnd());
  assert.equal(retry().metadata.gitCommit.status, 'unchanged');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal((await readWork(repo, workPath)).globalState, 'PASSED');
});
